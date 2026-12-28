import { randomUUID, createHash } from "node:crypto";
import {
  createReadStream,
  createWriteStream,
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
  mkdirSync,
} from "node:fs";
import { rm, stat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { launchJob } from "./job-process.js";
import { createWorkingDirectory } from "./working-directories.js";
import { pipeline } from "node:stream/promises";
import type { Storage } from "../shared/storage.js";
import type { Workspace } from "../shared/domain.js";
import {
  canDiscardMedia,
  mediaEntries,
  mediaRecord,
  mediaPolicy,
  mediaVersion,
  mediaPolicyVersion,
  type MediaRecord,
  type MediaRequest,
  type MediaJob,
  type MediaStatus,
} from "../shared/media.js";
import { canonical, check, integer, object, text } from "../shared/validation.js";
import { workspaceData, type DocumentRef, type IntakeItem } from "../shared/workspace.js";
import type { ExtractedDocument } from "../shared/document-review.js";
import { MAX_ANALYSIS_BYTES } from "../shared/document-review.js";
import { DocumentStore, DOCUMENT_CHUNK_BYTES } from "./documents.js";

export class MediaService {
  private jobs: MediaJob[] = [];
  private requests = new Map<
    string,
    { request: MediaRequest; records: Map<string, string>; names: Map<string, string> }
  >();
  private active?: { id: string; controller: AbortController };
  private activeRun?: Promise<void>;
  private videoChild?: ReturnType<typeof spawn>;
  private timer?: ReturnType<typeof setInterval>;
  private closed = false;
  private video?: Promise<{ usable: boolean; message: string }>;
  private policyRunning = false;
  private policyCursor?: { slotId: string; id: string };
  private policyActivation?: { slotId: string; stateId: string; policyVersion: string };
  constructor(
    private store: Storage,
    private documents: DocumentStore,
    private data: string,
    autostart = true,
  ) {
    mkdirSync(data, { recursive: true, mode: 0o700 });
    const path = join(data, "media-jobs.json");
    if (existsSync(path)) {
      this.jobs = JSON.parse(readFileSync(path, "utf8")) as MediaJob[];
      check(Array.isArray(this.jobs), "Invalid media job history.");
      for (const job of this.jobs)
        if (job.status === "queued" || job.status === "running") {
          job.status = "interrupted";
          job.finishedAt = new Date().toISOString();
          this.reportUnprocessed(
            job,
            new Map(job.results.map((r) => [r.id, r.name])),
            "Completion was not recorded before the service restarted. Check the document's current state before retrying.",
          );
        }
      this.persist();
    }
    const activationPath = join(data, "media-policy-activation.json");
    if (existsSync(activationPath)) {
      const activation = object(JSON.parse(readFileSync(activationPath, "utf8")));
      this.policyActivation = {
        slotId: text(activation.slotId, "Policy workspace", 100),
        stateId: text(activation.stateId, "Policy household", 100),
        policyVersion: text(activation.policyVersion, "Policy version", 100),
      };
    }
    if (autostart) {
      this.timer = setInterval(() => void this.autoDelete().catch(() => {}), 60000);
      this.timer.unref();
    }
  }
  private policyIsActive(w: Workspace): boolean {
    return (
      !!this.policyActivation &&
      this.policyActivation.slotId === w.slotId &&
      this.policyActivation.stateId === w.state.id &&
      this.policyActivation.policyVersion === mediaPolicyVersion(w.state)
    );
  }
  private persist() {
    const path = join(this.data, "media-jobs.json");
    writeFileSync(`${path}.tmp`, JSON.stringify(this.jobs), { mode: 0o600 });
    renameSync(`${path}.tmp`, path);
  }
  stopAccepting() {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.active?.controller.abort();
    try {
      this.videoChild?.kill("SIGKILL");
    } catch {
      /* exited */
    }
  }
  async close() {
    this.stopAccepting();
    if (this.activeRun) await this.activeRun.catch(() => {});
  }
  private async workspace() {
    const w = await this.store.load();
    check(w, "Create or open a household first.");
    return w;
  }
  private probeVideo() {
    return (this.video ??= new Promise((resolve) => {
      if (this.closed) {
        resolve({
          usable: false,
          message:
            "Video optimization requires a usable host ffmpeg with libx264 and AAC encoders.",
        });
        return;
      }
      const child = spawn("ffmpeg", ["-hide_banner", "-encoders"], {
        stdio: ["ignore", "pipe", "ignore"],
      });
      this.videoChild = child;
      let output = "";
      const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
      timer.unref();
      child.stdout.on("data", (bytes) => {
        output += String(bytes);
        if (output.length > 200000) child.kill("SIGKILL");
      });
      child.on("error", () => {
        clearTimeout(timer);
        if (this.videoChild === child) this.videoChild = undefined;
        resolve({
          usable: false,
          message:
            "Video optimization requires a usable host ffmpeg with libx264 and AAC encoders.",
        });
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (this.videoChild === child) this.videoChild = undefined;
        const usable = code === 0 && /\blibx264\b/.test(output) && /\baac\b/.test(output);
        resolve({
          usable,
          message: usable
            ? "Host ffmpeg is available (H.264 / AAC MP4)."
            : "Video optimization requires a usable host ffmpeg with libx264 and AAC encoders.",
        });
      });
    }));
  }
  async status(): Promise<MediaStatus> {
    const w = await this.workspace(),
      entries = mediaEntries(w.state),
      inventory = await this.documents.inventory(),
      video = await this.probeVideo();
    const sizes = new Map(inventory.files.map((f) => [f.id, f.bytes]));
    for (const entry of entries) entry.originalPresent = sizes.has(entry.document.id);
    const replacements = new Set(
      entries.flatMap((e) => (e.record.replacement ? [e.record.replacement.id] : [])),
    );
    const originals = new Set(entries.map((e) => e.document.id));
    const originalBytes = entries.reduce((n, e) => n + (sizes.get(e.document.id) ?? 0), 0);
    const replacementBytes = inventory.files
      .filter((f) => replacements.has(f.id))
      .reduce((n, f) => n + f.bytes, 0);
    let databaseBytes = 0;
    for (const name of await readdir(this.data))
      if (/\.sqlite(?:-wal|-shm)?$/.test(name)) {
        try {
          databaseBytes += (await stat(join(this.data, name))).size;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
      }
    const jobs = this.jobs.filter((j) => j.slotId === w.slotId);
    const groups = new Map<string, { type: string; count: number; bytes: number }>();
    for (const e of entries) {
      const type = e.document.type.startsWith("image/")
        ? "Images"
        : e.document.type.startsWith("video/")
          ? "Video"
          : e.document.type === "application/pdf"
            ? "PDF"
            : "Other documents";
      const group = groups.get(type) ?? { type, count: 0, bytes: 0 };
      group.count++;
      group.bytes += sizes.get(e.document.id) ?? 0;
      groups.set(type, group);
    }
    const textBytes = entries.reduce(
      (n, e) =>
        n +
        Buffer.byteLength(e.record.ocr?.text ?? "") +
        Buffer.byteLength(e.record.correctedText ?? ""),
      0,
    );
    return {
      slotId: w.slotId,
      workspaceRevision: w.state.revision,
      entries,
      policy: mediaPolicy(w.state),
      policyActive: this.policyIsActive(w),
      jobs,
      capabilities: {
        image: true,
        ocr: true,
        cleanup: !!this.store.otherDocumentReferences && !!this.store.withDocumentDeletion,
        video: video.usable,
        videoMessage: video.message,
      },
      usage: {
        measuredAt: new Date().toISOString(),
        originals: entries.length,
        replacements: replacements.size,
        originalBytes,
        replacementBytes,
        trashBytes: entries
          .filter((e) => e.record.retiredAt && !e.record.deletedAt)
          .reduce((n, e) => n + (sizes.get(e.document.id) ?? 0), 0),
        textBytes,
        databaseBytes,
        otherManagedBytes:
          inventory.otherBytes +
          inventory.files
            .filter((f) => !originals.has(f.id) && !replacements.has(f.id))
            .reduce((n, f) => n + f.bytes, 0),
        availableBytes: inventory.availableBytes,
        storedFiles: inventory.files.length,
        missingFiles:
          entries.filter((e) => !e.record.deletedAt && !sizes.has(e.document.id)).length +
          entries.filter((e) => e.record.replacement && !sizes.has(e.record.replacement.id)).length,
        reclaimedBytes: jobs
          .flatMap((j) => j.results)
          .reduce((n, r) => n + (r.reclaimedBytes ?? 0), 0),
        physicalBytes:
          inventory.files.reduce((n, f) => n + f.bytes, 0) + inventory.otherBytes + databaseBytes,
        byType: [...groups.values()],
      },
    };
  }
  async policy(value: unknown) {
    const v = object(value),
      w = await this.workspace();
    check(
      v.slotId === w.slotId && v.expectedRevision === w.state.revision,
      "Workspace changed. Refresh storage usage before changing retention.",
    );
    integer(v.autoDeleteDays, 0, 3650);
    const saved = await this.store.execute(w.slotId, {
      id: randomUUID(),
      expectedRevision: w.state.revision,
      type: "workspace-change",
      payload: {
        kind: "media-policy",
        value: {
          id: "media-policy",
          autoDeleteDays: v.autoDeleteDays as number,
          updatedAt: new Date().toISOString(),
        },
      },
    });
    const activation = {
      slotId: saved.slotId,
      stateId: saved.state.id,
      policyVersion: mediaPolicyVersion(saved.state),
    };
    const path = join(this.data, "media-policy-activation.json");
    writeFileSync(`${path}.tmp`, JSON.stringify(activation), { mode: 0o600 });
    renameSync(`${path}.tmp`, path);
    this.policyActivation = activation;
    return this.status();
  }
  async start(value: unknown) {
    const v = object(value),
      w = await this.workspace();
    check(!this.closed, "The service is stopping.");
    check(
      !this.active && !this.requests.size,
      "A media job is already running. Wait or cancel it first.",
    );
    check(
      v.slotId === w.slotId && v.expectedRevision === w.state.revision,
      "Workspace changed. Refresh before starting media maintenance.",
    );
    check(
      ["protect", "unprotect", "optimize", "ocr", "review", "retire", "restore", "delete"].includes(
        v.operation as string,
      ),
      "Choose a media operation.",
    );
    check(
      Array.isArray(v.ids) &&
        v.ids.length > 0 &&
        v.ids.length <= 100 &&
        new Set(v.ids).size === v.ids.length,
      "Select between 1 and 100 distinct documents.",
    );
    if (v.operation === "delete")
      check(v.confirm === true, "Confirm permanent deletion of the selected originals.");
    if (v.operation === "review")
      check(v.ids.length === 1 && v.confirm === true, "Review one document and confirm its text.");
    const request: MediaRequest = {
      operation: v.operation as MediaRequest["operation"],
      ids: v.ids as string[],
      slotId: w.slotId,
      expectedRevision: w.state.revision,
      quality: v.quality === undefined ? 80 : integer(v.quality, 30, 95),
      maxDimension: v.maxDimension === undefined ? 2048 : integer(v.maxDimension, 640, 4096),
      reason: text(v.reason ?? "User media maintenance", "Maintenance reason", 1000, true),
      confirm: v.confirm === true,
      discardAsJunk: v.discardAsJunk === true,
      ...(v.reviewVersion === undefined
        ? {}
        : { reviewVersion: text(v.reviewVersion, "Reading version", 100) }),
      ...(v.retentionDays === undefined
        ? {}
        : { retentionDays: integer(v.retentionDays, 1, 3650) }),
      ...(v.correctedText === undefined
        ? {}
        : { correctedText: text(v.correctedText, "Corrected text", 100000) }),
    };
    const entries = mediaEntries(w.state),
      records = new Map<string, string>();
    for (const id of request.ids) {
      const entry = entries.find((e) => e.document.id === id);
      check(entry, "Choose a saved original document.");
      if (request.operation === "review")
        check(
          request.reviewVersion === mediaVersion(w.state, id),
          "Reading or reviewed text changed. Reopen the current text review before approving it.",
        );
      records.set(id, this.fingerprint(w, id));
    }
    const job: MediaJob = {
      id: randomUUID(),
      slotId: w.slotId,
      operation: request.operation,
      ids: request.ids,
      status: "queued",
      startedAt: new Date().toISOString(),
      results: [],
    };
    const previousJobs = this.jobs;
    this.jobs = [job, ...this.jobs].slice(0, 50);
    const names = new Map(entries.map((e) => [e.document.id, e.document.name]));
    this.requests.set(job.id, { request, records, names });
    try {
      this.persist();
    } catch (error) {
      this.jobs = previousJobs;
      this.requests.delete(job.id);
      throw error;
    }
    const running = this.run(job)
      .catch((error) => {
        job.status = "interrupted";
        job.finishedAt = new Date().toISOString();
        job.results.push({
          id: "job",
          name: "Media job",
          outcome: "failed",
          detail: error instanceof Error ? error.message : "Media job interrupted.",
        });
        this.reportUnprocessed(
          job,
          names,
          "Completion was not confirmed because this job was interrupted. Check the document's current state before retrying.",
        );
        this.active = undefined;
        this.requests.delete(job.id);
        try {
          this.persist();
        } catch {
          /* Storage unavailable; startup reports interruption. */
        }
      })
      .finally(() => {
        if (this.activeRun === running) this.activeRun = undefined;
      });
    this.activeRun = running;
    return job;
  }
  private reportUnprocessed(job: MediaJob, names: Map<string, string>, detail: string) {
    const processed = new Set(job.results.map((r) => r.id));
    for (const id of job.ids)
      if (!processed.has(id))
        job.results.push({ id, name: names.get(id) ?? id, outcome: "skipped", detail });
  }
  private fingerprint(w: Workspace, id: string) {
    return canonical({
      record: mediaRecord(w.state, id),
      sources: workspaceData(w.state).inbox.filter((i) => i.documents.some((d) => d.id === id)),
    });
  }
  async cancel(id: string) {
    const w = await this.workspace();
    check(
      this.jobs.some((j) => j.id === id && j.slotId === w.slotId),
      "Choose a current media job.",
    );
    if (this.active?.id === id) this.active.controller.abort();
    return this.status();
  }
  async wait(id: string) {
    while (
      this.jobs.find((j) => j.id === id)?.status === "running" ||
      this.jobs.find((j) => j.id === id)?.status === "queued"
    )
      await new Promise((r) => setTimeout(r, 25));
    return this.jobs.find((j) => j.id === id)!;
  }
  private async save(w: Workspace, record: MediaRecord) {
    return this.store.execute(w.slotId, {
      id: randomUUID(),
      expectedRevision: w.state.revision,
      type: "workspace-change",
      payload: { kind: "media", value: record },
    });
  }
  private async current(request: MediaRequest) {
    const w = await this.workspace();
    check(
      !this.closed && w.slotId === request.slotId,
      "Workspace changed or service is stopping; original retained.",
    );
    return w;
  }
  private async verifyRetained(record: MediaRecord) {
    if (record.replacement) {
      await this.documents.verify(record.replacement);
      const { stream } = await this.documents.download(record.replacement.id);
      const hash = createHash("sha256");
      for await (const bytes of stream) hash.update(bytes);
      check(
        hash.digest("hex") === record.replacement.sha256,
        "Replacement checksum failed. Keep the original.",
      );
    }
  }
  private async run(job: MediaJob) {
    const pending = this.requests.get(job.id)!;
    const { request } = pending,
      controller = new AbortController();
    this.active = { id: job.id, controller };
    job.status = "running";
    this.persist();
    try {
      for (const id of request.ids) {
        if (controller.signal.aborted) break;
        let name = id;
        try {
          let w = await this.current(request);
          const entry = mediaEntries(w.state).find((e) => e.document.id === id)!;
          check(entry, "Original not found.");
          name = entry.document.name;
          job.current = name;
          this.persist();
          const before = entry.record;
          check(
            this.fingerprint(w, id) === pending.records.get(id),
            "Document protection or maintenance state changed. Refresh and retry.",
          );
          const now = new Date().toISOString();
          let record: MediaRecord = {
            ...before,
            updatedAt: now,
            reason: request.reason ?? "Media maintenance",
          };
          let reclaimedBytes = 0;
          if (request.operation === "delete") {
            check(
              this.store.otherDocumentReferences && this.store.withDocumentDeletion,
              "Permanent deletion is unavailable for this storage adapter.",
            );
            check(
              !mediaEntries(w.state).some((e) => e.record.replacement?.id === id),
              "This file is retained as another document's replacement. Keep it as evidence.",
            );
            check(
              !(await this.store.otherDocumentReferences(w.slotId, id)),
              "Another saved workspace retains this original. Keep it while that workspace still requires its bytes.",
            );
            if (request.retentionDays) {
              const policy = mediaPolicy(w.state);
              check(
                this.policyIsActive(w) &&
                  policy.autoDeleteDays === request.retentionDays &&
                  before.retiredAt &&
                  Date.parse(before.retiredAt) + policy.autoDeleteDays * 86400000 <= Date.now(),
                "Retention policy changed; deletion deferred.",
              );
            }
            if (before.discardedAsJunk)
              check(
                canDiscardMedia(w.state, id),
                "A source item was restored or linked to active records; keep the original.",
              );
            await this.verifyRetained(before);
            controller.signal.throwIfAborted();
            if (!before.deletedAt) {
              record.deletedAt = now;
              w = await this.save(w, record);
            } else record = before;
            reclaimedBytes = await this.documents.purge(entry.document, async (remove) => {
              const latest = await this.current(request);
              controller.signal.throwIfAborted();
              check(
                canonical(mediaRecord(latest.state, id)) === canonical(record) &&
                  canonical(
                    workspaceData(latest.state).inbox.filter((i) =>
                      i.documents.some((d) => d.id === id),
                    ),
                  ) ===
                    canonical(
                      workspaceData(w.state).inbox.filter((i) =>
                        i.documents.some((d) => d.id === id),
                      ),
                    ),
                "Media state changed before deletion.",
              );
              if (record.discardedAsJunk)
                check(
                  canDiscardMedia(latest.state, id),
                  "Junk evidence scope changed; original retained.",
                );
              if (request.retentionDays)
                check(
                  this.policyIsActive(latest) &&
                    mediaPolicy(latest.state).autoDeleteDays === request.retentionDays,
                  "Retention policy changed before deletion.",
                );
              check(
                !(await this.store.otherDocumentReferences!(latest.slotId, id)),
                "Another workspace needs this original.",
              );
              controller.signal.throwIfAborted();
              return this.store.withDocumentDeletion!(latest, id, remove);
            });
          } else {
            check(
              !before.deletedAt,
              "Original was permanently deleted. Retained evidence is still available.",
            );
            if (request.operation === "protect") {
              record.permanent = true;
              delete record.retiredAt;
              delete record.discardedAsJunk;
            }
            if (request.operation === "unprotect") record.permanent = false;
            if (request.operation === "restore") {
              delete record.retiredAt;
              delete record.discardedAsJunk;
            }
            if (request.operation === "retire") {
              if (request.discardAsJunk) {
                check(
                  request.confirm === true && canDiscardMedia(w.state, id),
                  "Explicit junk retirement requires inbox Trash and no active linked financial records.",
                );
                record.discardedAsJunk = true;
              }
              await this.verifyRetained(before);
              record.retiredAt = now;
            }
            if (request.operation === "review") {
              check(before.ocr, "Read the original first.");
              record.correctedText = request.correctedText;
              record.reviewedAt = now;
            }
            if (request.operation === "optimize" || request.operation === "ocr") {
              check(
                request.operation === "ocr" || !before.permanent,
                "Permanent originals are excluded from optimization. Unprotect it first.",
              );
              check(!before.retiredAt, "Restore the original before processing it again.");
              if (request.operation === "optimize")
                check(
                  !before.replacement,
                  "A verified replacement already exists; review it below.",
                );
              const result = await this.process(
                entry.document,
                request,
                controller.signal,
                (stage) => {
                  job.current = `${name} · ${stage}`;
                  this.persist();
                },
              );
              if (request.operation === "ocr") {
                record.ocr = result as ExtractedDocument;
                record.correctedText = record.ocr.text;
                delete record.reviewedAt;
              } else record.replacement = result as DocumentRef;
            }
            controller.signal.throwIfAborted();
            w = await this.current(request);
            check(
              this.fingerprint(w, id) === pending.records.get(id),
              "Document changed during processing; original retained.",
            );
            await this.save(w, record);
          }
          job.results.push({
            id,
            name,
            outcome: "applied",
            detail:
              request.operation === "delete"
                ? "Original permanently deleted; retained evidence and audit history preserved."
                : request.operation === "optimize"
                  ? "Smaller replacement saved. Review it before retiring the original."
                  : request.operation === "ocr"
                    ? "Reading saved. Compare and correct the text before approving it."
                    : "Media record updated.",
            reclaimedBytes,
          });
        } catch (error) {
          job.results.push({
            id,
            name,
            outcome: controller.signal.aborted ? "skipped" : "failed",
            detail:
              error instanceof Error ? error.message : "Media operation failed; original retained.",
          });
        }
        this.persist();
      }
    } finally {
      job.status = controller.signal.aborted ? "cancelled" : "completed";
      if (controller.signal.aborted)
        this.reportUnprocessed(
          job,
          pending.names,
          "Not processed because this job was cancelled. The original was retained.",
        );
      job.finishedAt = new Date().toISOString();
      delete job.current;
      this.requests.delete(job.id);
      this.active = undefined;
      this.persist();
    }
  }
  private async process(
    ref: DocumentRef,
    request: MediaRequest,
    signal: AbortSignal,
    progress: (stage: string) => void,
  ): Promise<DocumentRef | ExtractedDocument> {
    const video = ref.type.startsWith("video/") && /\.(mp4|mov|m4v|webm|mkv)$/i.test(ref.name);
    if (request.operation === "optimize") {
      check(
        video || ["image/jpeg", "image/png"].includes(ref.type),
        "Optimize PNG/JPEG images or MP4/MOV/WebM/MKV video. Other originals remain available.",
      );
      if (video)
        check((await this.probeVideo()).usable, "Host ffmpeg video processing is unavailable.");
    }
    check(
      (request.operation === "optimize" && video) || ref.size <= MAX_ANALYSIS_BYTES,
      "Image/OCR processing accepts up to 50 MB per original.",
    );
    const directory = await createWorkingDirectory(this.data, "media-work");
    try {
      await this.documents.verify(ref);
      const { stream } = await this.documents.download(ref.id);
      const input = join(directory, "source"),
        output = join(directory, "replacement");
      const hash = createHash("sha256");
      stream.on("data", (bytes) => hash.update(bytes));
      await pipeline(stream, createWriteStream(input, { flags: "wx", mode: 0o600 }), { signal });
      check(hash.digest("hex") === ref.sha256, "Original checksum failed; original retained.");
      const result = await new Promise<unknown>((resolve, reject) => {
        const child = launchJob("media", [
          input,
          output,
          JSON.stringify(ref),
          request.operation === "ocr" ? "ocr" : video ? "video" : "image",
          JSON.stringify({ quality: request.quality, maxDimension: request.maxDimension }),
        ]);
        let value: unknown, error: Error | undefined;
        const kill = () => {
          try {
            if (process.platform !== "win32" && child.pid) process.kill(-child.pid, "SIGKILL");
            else child.kill("SIGKILL");
          } catch {
            /* exited */
          }
        };
        const abort = () => {
          error = new Error("Media job cancelled; original retained.");
          kill();
        };
        const timeout = setTimeout(
          () => {
            error = new Error("Media processing exceeded its time limit; original retained.");
            kill();
          },
          video ? 600000 : 120000,
        );
        const outputLimit = video
          ? setInterval(() => {
              void stat(output)
                .then((info) => {
                  if (child.exitCode === null && info.size >= ref.size) {
                    error = new Error("Video output would not save space; original retained.");
                    kill();
                  }
                })
                .catch(() => {
                  /* Output may not exist yet. */
                });
            }, 250)
          : undefined;
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) abort();
        child.on("message", (m: { result?: unknown; error?: string; progress?: string }) => {
          if (m.result) value = m.result;
          if (m.error) error = new Error(m.error);
          if (m.progress) {
            try {
              progress(m.progress);
            } catch {
              error = new Error("Unable to save media progress; original retained.");
              kill();
            }
          }
        });
        child.on("error", (e) => {
          error = e;
        });
        child.on("close", (code) => {
          clearTimeout(timeout);
          if (outputLimit) clearInterval(outputLimit);
          signal.removeEventListener("abort", abort);
          if (!error && code === 0 && value) resolve(value);
          else reject(error ?? new Error("Media worker stopped; original retained."));
        });
      });
      signal.throwIfAborted();
      if (request.operation === "ocr") return result as ExtractedDocument;
      const size = (await stat(output)).size;
      check(
        size > 0 && size < ref.size,
        "This preset did not produce a smaller file. Original retained; try another quality or size.",
      );
      const digest = createHash("sha256");
      for await (const bytes of createReadStream(output)) digest.update(bytes);
      const id = randomUUID(),
        format = result as { type: string; extension: string };
      const replacement: DocumentRef = {
        id,
        storageKey: id,
        name: `${ref.name.replace(/\.[^.]+$/, "").slice(0, 200)}-optimized${format.extension}`,
        type: format.type,
        size,
        sha256: digest.digest("hex"),
        location: "server",
      };
      await this.documents.start(replacement);
      try {
        let offset = 0;
        for await (const bytes of createReadStream(output, {
          highWaterMark: DOCUMENT_CHUNK_BYTES,
        })) {
          signal.throwIfAborted();
          await this.documents.append(id, offset, bytes);
          offset += bytes.length;
        }
        await this.documents.finish(id);
      } catch (error) {
        await this.documents.cancel(id).catch(() => {});
        throw error;
      }
      return replacement;
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
  async autoDelete() {
    if (this.closed || this.active || this.policyRunning || !this.policyActivation) return;
    this.policyRunning = true;
    try {
      const w = await this.store.load();
      if (!w) return;
      const days = mediaPolicy(w.state).autoDeleteDays;
      if (!days || !this.policyIsActive(w)) return;
      const eligible = mediaEntries(w.state)
        .filter(
          (e) =>
            e.record.retiredAt &&
            !e.record.deletedAt &&
            !e.record.permanent &&
            Date.parse(e.record.retiredAt) + days * 86400000 <= Date.now(),
        )
        .map((e) => e.document.id);
      const cursor =
        this.policyCursor?.slotId === w.slotId ? eligible.indexOf(this.policyCursor.id) : -1;
      const ordered =
        cursor < 0 ? eligible : [...eligible.slice(cursor + 1), ...eligible.slice(0, cursor + 1)];
      const ids = ordered.slice(0, 100);
      if (ids.length) {
        await this.start({
          operation: "delete",
          ids,
          slotId: w.slotId,
          expectedRevision: w.state.revision,
          confirm: true,
          reason: `User retention policy: ${days} days in Media trash`,
          retentionDays: days,
        });
        this.policyCursor = { slotId: w.slotId, id: ids.at(-1)! };
      }
    } finally {
      this.policyRunning = false;
    }
  }
  async secretary(
    operation: "optimize" | "ocr" | "retire" | "discard" | "delete",
    id: string,
    slotId: string,
    expected: MediaRecord,
    expectedSources: IntakeItem[],
    reason: string,
  ) {
    const w = await this.workspace();
    check(
      w.slotId === slotId && canonical(mediaRecord(w.state, id)) === canonical(expected),
      "Media state changed during the Secretary task.",
    );
    check(
      canonical(
        workspaceData(w.state).inbox.filter((i) => i.documents.some((d) => d.id === id)),
      ) === canonical(expectedSources),
      "Inbox evidence or instructions changed during the Secretary task; original retained.",
    );
    const job = await this.start({
      operation: operation === "discard" ? "retire" : operation,
      ids: [id],
      slotId,
      expectedRevision: w.state.revision,
      reason,
      confirm: operation === "delete" || operation === "discard",
      discardAsJunk: operation === "discard",
    });
    const result = await this.wait(job.id);
    const item = result.results[0];
    check(item?.outcome === "applied", item?.detail ?? "Media task interrupted.");
    return {
      detail: `${item.detail} Media job: ${job.id}.`,
      record: mediaRecord((await this.workspace()).state, id),
    };
  }
}

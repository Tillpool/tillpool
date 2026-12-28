import {
  buildInboxApprovalPrompt,
  INBOX_APPROVAL_SCHEMA,
  validateInboxApproval,
  type InboxApprovalInput,
  type InboxApproval,
} from "../shared/inbox-approval.js";
import { mediaRecord } from "../shared/media.js";
import type { State } from "../shared/domain.js";
import { DatabaseSync } from "node:sqlite";
import { chmodSync, mkdirSync, readFileSync } from "node:fs";
import { createWriteStream } from "node:fs";
import { rm, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { launchJob } from "./job-process.js";
import { createWorkingDirectory } from "./working-directories.js";
import { pipeline } from "node:stream/promises";
import { DomainError } from "../shared/domain.js";
import type { Storage } from "../shared/storage.js";
import { workspaceData, type IntakeItem, type DocumentRef } from "../shared/workspace.js";
import {
  MAX_ANALYSIS_BYTES,
  MAX_ANALYSIS_TEXT,
  inboxTextLength,
  reviewDocuments,
  type ExtractedDocument,
} from "../shared/document-review.js";
import {
  defaultAgentSettings,
  validateAgentSettings,
  type AnalysisJob,
  type AgentStatus,
  type AgentModelCatalog,
  type AgentUseCase,
} from "../shared/analysis.js";
import type { ExtractionProgress } from "../shared/extraction.js";
import { documentFormat } from "../shared/extraction.js";
import type { DocumentStore } from "./documents.js";
import {
  probeRunner,
  runAgent,
  runAgentJson,
  runnerExecutable,
  type RunnerConfig,
} from "./agent-runner.js";
import {
  buildSecretaryTaskPrompt,
  secretaryTaskSchema,
  checkSecretaryTaskSize,
  validateSecretaryTaskDecision,
  type SecretaryTaskContext,
  type SecretaryTaskRequest,
} from "../shared/secretary-tasks.js";
import {
  buildPermissionGenerationPrompt,
  buildPermissionApprovalPrompt,
  PERMISSION_GENERATION_SCHEMA,
  PERMISSION_APPROVAL_SCHEMA,
  validatePermissionGeneration,
  validatePermissionApproval,
  type PermissionGeneration,
  type PermissionApproval,
  type PermissionReviewInput,
  type PermissionAgentResult,
} from "../shared/secretary-permissions.js";
import { listRunnerModels } from "./agent-models.js";
import type { SecretaryAgentContext } from "../shared/secretary.js";
import { modelUseCase, modelPolicy, selectAgentModel } from "../shared/agent-policy.js";
export interface InstructionSession {
  approveInbox?: (input: InboxApprovalInput) => Promise<PermissionAgentResult<InboxApproval>>;
  checkActive: () => void;
  processInstruction: (
    request: SecretaryTaskRequest,
    context: SecretaryTaskContext,
  ) => Promise<{
    decision: import("../shared/secretary-tasks.js").SecretaryTaskDecision;
    modelSelection: import("../shared/analysis.js").AgentModelSelection;
    runner: string;
    readingCount?: number;
  }>;
  generatePermissions: (
    request: SecretaryTaskRequest,
  ) => Promise<PermissionAgentResult<PermissionGeneration>>;
  approvePermissions: (
    input: PermissionReviewInput,
  ) => Promise<PermissionAgentResult<PermissionApproval>>;
}
interface StoredJob {
  workspace: string;
  hash: string;
  extractionId?: string;
  secretary?: SecretaryAgentContext;
  runnerConfig?: RunnerConfig;
  job: AnalysisJob;
}
export const inboxFingerprint = (
  item: IntakeItem,
  state?: State,
  mediaById?: Map<string, import("../shared/media.js").MediaRecord>,
) => {
  let media: import("../shared/media.js").MediaRecord[] | undefined;
  if (state && item.documents.length) {
    const records = item.documents.map(
      (d) =>
        mediaById?.get(d.id) ??
        (mediaById
          ? { id: d.id, permanent: false, updatedAt: "", reason: "" }
          : mediaRecord(state, d.id)),
    );
    if (records.some((r) => r.updatedAt)) media = records;
  }
  return createHash("sha256")
    .update(
      JSON.stringify({
        id: item.id,
        title: item.title,
        text: item.text,
        kind: item.kind,
        bookId: item.bookId,
        personId: item.personId,
        documents: item.documents,
        ...(media ? { media } : {}),
        ...(item.instructions ? { instructions: item.instructions } : {}),
        ...(item.replies !== undefined ? { replies: item.replies } : {}),
        ...(item.draftControl ? { draftVersion: item.draftControl.version } : {}),
      }),
    )
    .digest("hex");
};
const unfinished = (job: AnalysisJob) => job.status === "queued" || job.status === "running";
export class AnalysisJobError extends DomainError {
  constructor(readonly job: AnalysisJob) {
    super(job.error || "Document analysis did not complete.");
  }
}
export class AnalysisService {
  private db: DatabaseSync;
  private config: RunnerConfig = { settings: defaultAgentSettings() };
  private jobs = new Map<string, StoredJob>();
  private active?: AbortController;
  private instructionActive?: AbortController;
  private probeController?: AbortController;
  private activePump?: Promise<void>;
  private activeInstruction?: Promise<unknown>;
  private pumping = false;
  private closed = false;
  private dbClosed = false;
  private probe?: { version?: string; error?: string };
  private probing = false;
  private modelRequests = new Map<
    string,
    { controller: AbortController; result: Promise<AgentModelCatalog>; waiters: number }
  >();
  private modelCache = new Map<string, { until: number; catalog: AgentModelCatalog }>();
  private configPath: string;
  private dataDirectory: string;
  constructor(
    private store: Storage,
    private documents: DocumentStore,
    data: string,
  ) {
    this.dataDirectory = data;
    mkdirSync(data, { recursive: true, mode: 0o700 });
    this.configPath = join(data, "analysis-settings.json");
    try {
      const config = JSON.parse(readFileSync(this.configPath, "utf8")) as RunnerConfig;
      this.config.settings = validateAgentSettings(config.settings);
      if (config.executables) {
        for (const runner of ["codex", "opencode"] as const)
          if (config.executables[runner])
            runnerExecutable({ ...config, settings: { ...this.config.settings, runner } });
        this.config.executables = config.executables;
      }
      chmodSync(this.configPath, 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT")
        throw new Error(
          "Invalid analysis-settings.json. Check the private host agent configuration.",
        );
    }
    const path = join(data, "analysis.sqlite");
    this.db = new DatabaseSync(path);
    chmodSync(path, 0o600);
    this.db.exec(
      "PRAGMA journal_mode=DELETE; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, payload TEXT NOT NULL)",
    );
    for (const row of this.db.prepare("SELECT payload FROM jobs").all() as { payload: string }[]) {
      const stored = JSON.parse(row.payload) as StoredJob;
      const interrupted = unfinished(stored.job);
      if (interrupted) {
        stored.job.status = "interrupted";
        stored.job.error = "Service restarted before this job finished. Start a new job to retry.";
        stored.job.stage = "Interrupted";
        stored.job.finishedAt = new Date().toISOString();
      }
      this.jobs.set(stored.job.id, stored);
      if (interrupted) this.persist(stored);
    }
    this.prune();
  }
  status(): AgentStatus {
    return {
      settings: this.config.settings,
      executable:
        this.config.settings.runner === "disabled" ? "Not selected" : runnerExecutable(this.config),
      ...this.probe,
    };
  }
  async configure(value: unknown) {
    if (this.closed) throw new DomainError("The service is stopping.");
    if (this.isBusy())
      throw new DomainError(
        "Wait for active analysis or the runner check before changing its settings.",
      );
    this.probing = true;
    try {
      let settings;
      try {
        settings = validateAgentSettings(value);
      } catch (error) {
        throw new DomainError((error as Error).message);
      }
      const next = { ...this.config, settings },
        temp = `${this.configPath}.tmp`;
      await writeFile(temp, JSON.stringify(next), { mode: 0o600 });
      await rename(temp, this.configPath);
      this.config = next;
      this.modelCache.clear();
      this.probe = undefined;
      return this.status();
    } finally {
      this.probing = false;
    }
  }
  async checkRunner() {
    if (this.closed) throw new DomainError("The service is stopping.");
    if (this.probing) throw new DomainError("A runner check is already in progress.");
    this.probing = true;
    const controller = new AbortController();
    this.probeController = controller;
    try {
      this.probe = { version: await probeRunner(this.config, controller.signal) };
    } catch (error) {
      this.probe = { error: (error as Error).message };
    } finally {
      if (this.probeController === controller) this.probeController = undefined;
      this.probing = false;
    }
    return this.status();
  }
  async models(
    value: unknown,
    config = this.config,
    options?: { signal?: AbortSignal; internal?: boolean },
  ): Promise<AgentModelCatalog> {
    let settings;
    try {
      settings = validateAgentSettings(value);
    } catch (error) {
      throw new DomainError((error as Error).message);
    }
    if (settings.runner !== "codex") settings.profile = "";
    const { runner, profile } = settings;
    if (runner === "disabled") return { runner, profile, models: [] };
    if (this.closed) throw new DomainError("The service is stopping. Try again after it restarts.");
    options?.signal?.throwIfAborted();
    const key = this.catalogKey({ ...config, settings });
    let entry = this.modelRequests.get(key);
    if (!entry) {
      if (!options?.internal && this.modelRequests.size >= 2)
        throw new DomainError("Model lists are already loading. Wait a moment, then refresh.");
      const controller = new AbortController();
      const result = listRunnerModels({ ...config, settings }, controller.signal)
        .then((catalog) => {
          if (!this.closed) {
            if (this.modelCache.size >= 16) this.modelCache.clear();
            this.modelCache.set(key, { until: Date.now() + 5 * 60000, catalog });
          }
          return catalog;
        })
        .catch((error: Error) => ({ runner, profile, models: [], error: error.message }))
        .finally(() => this.modelRequests.delete(key));
      entry = { controller, result, waiters: 0 };
      this.modelRequests.set(key, entry);
    }
    const current = entry;
    current.waiters++;
    if (!options?.signal) {
      return current.result.finally(() => {
        current.waiters = Math.max(0, current.waiters - 1);
      });
    }
    const signal = options.signal;
    return new Promise<AgentModelCatalog>((resolve, reject) => {
      let settled = false;
      const done = () => {
        if (settled) return false;
        settled = true;
        signal.removeEventListener("abort", onAbort);
        current.waiters = Math.max(0, current.waiters - 1);
        return true;
      };
      const onAbort = () => {
        if (!done()) return;
        if (current.waiters === 0) current.controller.abort();
        reject(signal.reason instanceof Error ? signal.reason : new Error("Cancelled."));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      void current.result.then(
        (catalog) => {
          if (done()) resolve(catalog);
        },
        (error) => {
          if (done()) reject(error);
        },
      );
    });
  }
  private catalogKey(config: RunnerConfig) {
    return JSON.stringify([
      config.settings.runner,
      config.settings.profile,
      runnerExecutable(config),
    ]);
  }
  private persist(stored: StoredJob) {
    if (!this.dbClosed)
      this.db
        .prepare("INSERT OR REPLACE INTO jobs VALUES (?, ?)")
        .run(stored.job.id, JSON.stringify(stored));
  }
  private prune() {
    if (this.closed || this.dbClosed) return;
    const referenced = new Set<string>();
    for (const stored of this.jobs.values())
      if (unfinished(stored.job) && stored.extractionId) referenced.add(stored.extractionId);
    const terminal = [...this.jobs.values()]
      .filter((s) => !unfinished(s.job))
      .sort((a, b) => b.job.createdAt.localeCompare(a.job.createdAt));
    for (const [index, stored] of terminal.entries())
      if (
        !referenced.has(stored.job.id) &&
        (index >= 30 || Date.parse(stored.job.createdAt) < Date.now() - 7 * 86400000)
      ) {
        this.jobs.delete(stored.job.id);
        this.db.prepare("DELETE FROM jobs WHERE id=?").run(stored.job.id);
      }
  }
  private async context(itemId: unknown) {
    const workspace = await this.store.load();
    const item = workspace && workspaceData(workspace.state).inbox.find((i) => i.id === itemId);
    if (!workspace || !item) throw new DomainError("Choose an inbox item in the active workspace.");
    return { workspace, item, hash: inboxFingerprint(item, workspace.state) };
  }
  private async authorizeWorkspace(stored: StoredJob) {
    const context = await this.context(stored.job.itemId);
    if (stored.workspace !== context.workspace.slotId)
      throw new DomainError(
        "This analysis belongs to an earlier source or workspace. Read the current inbox item again.",
      );
    return context;
  }
  private async authorize(stored: StoredJob) {
    const context = await this.authorizeWorkspace(stored);
    if (stored.hash !== context.hash)
      throw new DomainError(
        "This analysis belongs to an earlier source or workspace. Read the current inbox item again.",
      );
    return context;
  }
  private metadata(stored: StoredJob, hash: string): AnalysisJob {
    const job = stored.job;
    if (stored.hash === hash) return { ...job, result: undefined };
    // Stale work can be monitored/stopped without returning findings or source-derived errors.
    return {
      id: job.id,
      itemId: job.itemId,
      mode: job.mode,
      status: job.status,
      createdAt: job.createdAt,
      finishedAt: job.finishedAt,
      stage: job.stage,
      page: job.page,
      pages: job.pages,
      progress: job.progress,
      runner: job.runner,
      staleSource: true,
    };
  }
  async list(itemId: unknown) {
    this.prune();
    const context = await this.context(itemId);
    return [...this.jobs.values()]
      .filter(
        (s) =>
          s.workspace === context.workspace.slotId &&
          s.job.itemId === itemId &&
          (s.hash === context.hash || unfinished(s.job)),
      )
      .map((s) => this.metadata(s, context.hash))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async get(id: string) {
    this.prune();
    const stored = this.jobs.get(id);
    if (!stored)
      throw new DomainError("This job has expired or is unavailable. Read the documents again.");
    const context = await this.authorizeWorkspace(stored);
    if (stored.hash !== context.hash && unfinished(stored.job))
      return this.metadata(stored, context.hash);
    if (stored.hash !== context.hash)
      throw new DomainError(
        "This analysis belongs to an earlier source or workspace. Read the current inbox item again.",
      );
    return stored.job;
  }
  isBusy() {
    return (
      !!this.instructionActive ||
      this.pumping ||
      this.probing ||
      [...this.jobs.values()].some((s) => unfinished(s.job))
    );
  }
  async processInstruction(request: SecretaryTaskRequest, context: SecretaryTaskContext) {
    return this.withInstructionSession((session) => session.processInstruction(request, context));
  }
  async generatePermissions(request: SecretaryTaskRequest) {
    return this.withInstructionSession((session) => session.generatePermissions(request));
  }
  async approveInbox(input: InboxApprovalInput) {
    return this.withInstructionSession((session) => session.approveInbox!(input));
  }
  /** One lease covers generation, work, independent review and follow-ups. Interactive jobs wait. */
  async withInstructionSession<T>(work: (session: InstructionSession) => Promise<T>): Promise<T> {
    if (this.closed || this.isBusy())
      throw new DomainError(
        "Wait for active analysis to finish before starting an instruction task.",
      );
    const controller = new AbortController();
    this.instructionActive = controller;
    const deadline = setTimeout(() => controller.abort(), 10 * 60000);
    const config = structuredClone(this.config);
    const checkActive = () => {
      if (this.closed || this.instructionActive !== controller || controller.signal.aborted)
        throw new DomainError(
          "The instruction task reached its deadline or the service is stopping. Review completed actions before trying again.",
        );
    };
    const workPromise = (async () => {
      try {
        if (config.settings.runner === "disabled")
          throw new DomainError("Enable a host agent in Settings first.");
        const run = async (useCase: AgentUseCase, prompt: string, schema: object) => {
          checkActive();
          const policy = modelPolicy(config.settings, useCase);
          let catalog: AgentModelCatalog | undefined;
          if (
            policy.mode === "economy" ||
            policy.mode === "recommended" ||
            (!policy.reasoning && (policy.mode !== "default" || !config.settings.reasoning))
          ) {
            const cached = this.modelCache.get(this.catalogKey(config));
            catalog =
              cached && cached.until > Date.now()
                ? cached.catalog
                : await this.models(config.settings, config, {
                    signal: controller.signal,
                    internal: true,
                  });
          }
          checkActive();
          const modelSelection = selectAgentModel(config.settings, useCase, prompt.length, catalog);
          const { model, reasoning } = modelSelection;
          const result = await runAgentJson(
            { ...config, settings: { ...config.settings, model, reasoning } },
            prompt,
            schema,
            controller.signal,
          );
          checkActive();
          return {
            result,
            modelSelection,
            runner: `${config.settings.runner} / ${model || "host default model"}${reasoning ? ` / ${reasoning}` : ""}`,
          };
        };
        const session: InstructionSession = {
          approveInbox: async (input) => {
            const prompt = buildInboxApprovalPrompt(input);
            if (prompt.length > 200000)
              throw new DomainError(
                "Inbox approval context is too large. Split this item into smaller purchase groups.",
              );
            const { result, ...metadata } = await run("approval", prompt, INBOX_APPROVAL_SCHEMA);
            return { ...metadata, decision: validateInboxApproval(result, input) };
          },
          checkActive,
          processInstruction: async (request, originalContext) => {
            const context = originalContext.taxReview
              ? await this.taxReadingContext(originalContext)
              : originalContext;
            const { result, ...metadata } = await run(
              "secretary",
              buildSecretaryTaskPrompt(request, context),
              secretaryTaskSchema(context),
            );
            return {
              ...metadata,
              decision: validateSecretaryTaskDecision(result, context),
              ...(context.taxReview
                ? {
                    readingCount:
                      context.readings?.reduce((n, r) => n + r.documents.length, 0) ?? 0,
                  }
                : {}),
            };
          },
          generatePermissions: async (request) => {
            const { result, ...metadata } = await run(
              "permission-generation",
              buildPermissionGenerationPrompt(request),
              PERMISSION_GENERATION_SCHEMA,
            );
            return { ...metadata, decision: validatePermissionGeneration(result) };
          },
          approvePermissions: async (input) => {
            const { result, ...metadata } = await run(
              "approval",
              buildPermissionApprovalPrompt(input),
              PERMISSION_APPROVAL_SCHEMA,
            );
            return { ...metadata, decision: validatePermissionApproval(result, input) };
          },
        };
        const result = await work(session);
        checkActive();
        return result;
      } finally {
        clearTimeout(deadline);
        this.instructionActive = undefined;
        if (!this.closed) void this.pump();
      }
    })();
    this.activeInstruction = workPromise;
    return workPromise.finally(() => {
      if (this.activeInstruction === workPromise) this.activeInstruction = undefined;
    });
  }
  private async taxReadingContext(context: SecretaryTaskContext): Promise<SecretaryTaskContext> {
    this.prune();
    const workspace = await this.store.load();
    if (
      !workspace ||
      workspace.slotId !== context.workspaceId ||
      workspace.state.revision !== context.taxReview?.workspaceRevision
    )
      throw new DomainError(
        "Records changed before the tax review started. Refresh and try again.",
      );
    const readings: NonNullable<SecretaryTaskContext["readings"]> = [];
    const items = workspaceData(workspace.state).inbox;
    for (const selected of context.inbox) {
      const item = items.find((i) => i.id === selected.id);
      if (!item) continue;
      const hash = inboxFingerprint(item, workspace.state);
      const stored = [...this.jobs.values()]
        .filter(
          (s) =>
            s.workspace === workspace.slotId &&
            s.hash === hash &&
            s.job.itemId === item.id &&
            s.job.status === "completed" &&
            s.job.result?.documents.length,
        )
        .sort((a, b) => b.job.createdAt.localeCompare(a.job.createdAt))[0];
      const documents = stored?.job.result?.documents.filter(
        (d) =>
          item.documents.some((ref) => ref.id === d.sourceId) &&
          !context.media.some((m) => m.id === d.sourceId && (m.ocrReviewed || m.readingText)),
      );
      if (stored && documents?.length)
        readings.push({ itemId: item.id, jobId: stored.job.id, documents });
    }
    const enriched = { ...context, readings };
    checkSecretaryTaskSize(enriched);
    return enriched;
  }
  async processSecretary(
    itemId: string,
    mode: "extract" | "agent",
    extractionId?: string,
    context?: SecretaryAgentContext,
  ) {
    const job = await this.start({ itemId, mode, extractionId }, context);
    while (unfinished(job)) {
      if (this.closed)
        throw new DomainError("The service is stopping. Secretary work was interrupted.");
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (job.status !== "completed") throw new AnalysisJobError(job);
    return this.get(job.id);
  }
  async start(value: Record<string, unknown>, secretary?: SecretaryAgentContext) {
    if (this.closed) throw new DomainError("The service is stopping.");
    this.prune();
    const { workspace, item, hash } = await this.context(value.itemId);
    if (this.probing)
      throw new DomainError("Wait for agent settings or its runner check to finish.");
    if (value.mode !== "extract" && value.mode !== "agent")
      throw new DomainError("Choose document reading or host agent analysis.");
    if (value.mode === "agent") {
      if (this.config.settings.runner === "disabled")
        throw new DomainError("Enable a host agent in Settings first.");
      if (item.documents.length) {
        const source = typeof value.extractionId === "string" && this.jobs.get(value.extractionId);
        if (!source || source.job.status !== "completed" || source.job.mode !== "extract")
          throw new DomainError("Read the attached documents before asking the host agent.");
        await this.authorize(source);
        if (source.job.itemId !== item.id)
          throw new DomainError("Choose this inbox item's document reading result.");
      }
    }
    // Recheck admission after asynchronous source authorization; concurrent tabs must share the same bounds.
    if (this.closed) throw new DomainError("The service is stopping.");
    if (this.probing)
      throw new DomainError("Wait for agent settings or its runner check to finish.");
    if ([...this.jobs.values()].filter((s) => unfinished(s.job)).length >= 4)
      throw new DomainError("The analysis queue is full. Wait for a job to finish or cancel one.");
    if (
      [...this.jobs.values()].some(
        (s) => s.workspace === workspace.slotId && s.job.itemId === item.id && unfinished(s.job),
      )
    )
      throw new DomainError("This inbox item already has an active analysis job.");
    if (value.mode === "agent" && this.config.settings.runner === "disabled")
      throw new DomainError("Enable a host agent in Settings first.");
    const job: AnalysisJob = {
      id: randomUUID(),
      itemId: item.id,
      mode: value.mode,
      status: "queued",
      createdAt: new Date().toISOString(),
      stage: "Waiting in queue",
      ...(value.mode === "agent"
        ? {
            runner: `${this.config.settings.runner} / model selection pending`,
          }
        : {}),
    };
    const stored: StoredJob = {
      workspace: workspace.slotId,
      hash,
      job,
      ...(value.mode === "agent" ? { runnerConfig: structuredClone(this.config) } : {}),
      ...(secretary ? { secretary } : {}),
      ...(typeof value.extractionId === "string" ? { extractionId: value.extractionId } : {}),
    };
    this.jobs.set(job.id, stored);
    this.persist(stored);
    void this.pump();
    return job;
  }
  async cancel(id: string) {
    this.prune();
    const stored = this.jobs.get(id);
    if (!stored)
      throw new DomainError("This job has expired or is unavailable. Read the documents again.");
    const context = await this.authorizeWorkspace(stored);
    const job = stored.job;
    if (unfinished(job)) {
      if (job.status === "running") this.active?.abort();
      job.status = "cancelled";
      job.stage = "Cancelled";
      job.result = undefined;
      job.finishedAt = new Date().toISOString();
      this.persist(stored);
    }
    return this.metadata(stored, context.hash);
  }
  private async read(
    ref: DocumentRef,
    signal: AbortSignal,
    progress: (p: ExtractionProgress) => void,
  ): Promise<ExtractedDocument> {
    const workspace = await this.store.load();
    const media = workspace && mediaRecord(workspace.state, ref.id);
    if (media?.reviewedAt && media.ocr && media.correctedText)
      return {
        ...media.ocr,
        text: media.correctedText,
        warnings: [
          ...media.ocr.warnings,
          `Reviewed transcription saved ${media.reviewedAt}.${media.deletedAt ? " Original deliberately deleted; retained text used." : ""}`,
        ],
      };
    if (media?.deletedAt) {
      if (media.replacement) {
        const reading = await this.read(media.replacement, signal, progress);
        return {
          ...reading,
          sourceId: ref.id,
          sourceName: ref.name,
          warnings: [
            ...reading.warnings,
            `Read optimized replacement ${media.replacement.name} (${media.replacement.id}); original deliberately deleted.`,
          ],
        };
      }
      throw new DomainError(
        "This original was deliberately deleted; review retained text in Storage & media.",
      );
    }
    const directory = await createWorkingDirectory(this.dataDirectory, "reading-work");
    try {
      signal.throwIfAborted();
      await this.documents.verify(ref);
      signal.throwIfAborted();
      const { stream } = await this.documents.download(ref.id),
        path = join(directory, "source");
      const hash = createHash("sha256");
      let size = 0;
      stream.on("data", (bytes) => {
        size += bytes.length;
        if (size > ref.size) stream.destroy(new DomainError("Document size changed on disk."));
        else hash.update(bytes);
      });
      await pipeline(stream, createWriteStream(path, { mode: 0o600, flags: "wx" }), { signal });
      if (size !== ref.size || hash.digest("hex") !== ref.sha256)
        throw new DomainError("Document checksum failed. Review the stored original or a backup.");
      signal.throwIfAborted();
      return await new Promise((resolve, reject) => {
        const child = launchJob("analysis", [path, JSON.stringify(ref)]);
        let result: ExtractedDocument | undefined, failure: Error | undefined;
        const kill = () => {
          try {
            if (process.platform !== "win32" && child.pid) process.kill(-child.pid, "SIGKILL");
            else child.kill("SIGKILL");
          } catch {
            /* Exited. */
          }
        };
        const timeout = setTimeout(() => {
          failure = new Error("Document reading exceeded two minutes. Try a smaller copy.");
          kill();
        }, 120000);
        const abort = () => {
          failure = new Error("Analysis cancelled.");
          kill();
        };
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) abort();
        child.on(
          "message",
          (message: {
            result?: ExtractedDocument;
            progress?: ExtractionProgress;
            error?: string;
          }) => {
            if (message.progress) progress(message.progress);
            if (message.result) result = message.result;
            if (message.error) failure = new Error(message.error);
          },
        );
        child.on("error", () => {
          failure = new Error("Document reader could not start. Check the server installation.");
        });
        child.on("close", (code) => {
          clearTimeout(timeout);
          signal.removeEventListener("abort", abort);
          if (!failure && result && code === 0) resolve(result);
          else
            reject(
              failure ??
                new Error("Document reader stopped. Try a smaller copy or review manually."),
            );
        });
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
  private pump() {
    if (this.pumping || this.instructionActive || this.closed) return Promise.resolve();
    this.pumping = true;
    const run = (async () => {
      try {
        for (const stored of this.jobs.values()) {
          const job = stored.job;
          if (job.status !== "queued" || this.closed) continue;
          const controller = new AbortController();
          this.active = controller;
          job.status = "running";
          job.stage = job.mode === "agent" ? "Asking host agent" : "Checking originals";
          this.persist(stored);
          const deadline = setTimeout(() => controller.abort(), 5 * 60000);
          try {
            const { item, workspace } = await this.authorize(stored);
            let documents: ExtractedDocument[] = [];
            if (job.mode === "extract") {
              let bytes = 0,
                text = inboxTextLength(item);
              for (const ref of item.documents) {
                controller.signal.throwIfAborted();
                const media = mediaRecord(workspace.state, ref.id);
                const reviewedText = !!(media.reviewedAt && media.ocr && media.correctedText);
                const effective = media.deletedAt && media.replacement ? media.replacement : ref;
                const inputBytes = reviewedText ? 0 : effective.size;
                if (
                  inputBytes > MAX_ANALYSIS_BYTES ||
                  bytes + inputBytes > 100 * 1024 * 1024 ||
                  text >= MAX_ANALYSIS_TEXT ||
                  (!reviewedText && documentFormat(effective) === "unsupported")
                ) {
                  documents.push({
                    sourceId: ref.id,
                    sourceName: ref.name,
                    text: "",
                    method: "unavailable",
                    warnings: [
                      !reviewedText && documentFormat(effective) === "unsupported"
                        ? "Automatic reading supports text, PDF, PNG and JPEG. Open this original or paste its text into notes."
                        : "Reading limit reached: 50 MB per file, 100 MB per job and 50,000 text characters. The complete original remains stored.",
                    ],
                  });
                  continue;
                }
                bytes += inputBytes;
                let lastUpdate = 0;
                job.page = undefined;
                job.pages = undefined;
                job.progress = undefined;
                job.stage = `Reading ${ref.name}`;
                this.persist(stored);
                let source: ExtractedDocument;
                try {
                  source = await this.read(ref, controller.signal, (p) => {
                    if (job.status !== "running") return;
                    job.stage = `${ref.name}: ${p.stage}`;
                    job.page = p.page;
                    job.pages = p.pages;
                    job.progress = p.progress;
                    if (Date.now() - lastUpdate > 500 || p.progress === 1) {
                      this.persist(stored);
                      lastUpdate = Date.now();
                    }
                  });
                } catch {
                  controller.signal.throwIfAborted();
                  source = {
                    sourceId: ref.id,
                    sourceName: ref.name,
                    text: "",
                    method: "unavailable",
                    warnings: [
                      "Could not read or verify this document. Check its stored original or a backup and review it manually.",
                    ],
                  };
                }
                const remaining = Math.max(0, MAX_ANALYSIS_TEXT - text);
                if (source.text.length > remaining)
                  source.warnings.push("Combined text limit reached. Some text was omitted.");
                documents.push({ ...source, text: source.text.slice(0, remaining) });
                text += source.text.length;
              }
              job.result = { documents };
            } else {
              if (item.documents.length) {
                const extraction = stored.extractionId
                  ? this.jobs.get(stored.extractionId)
                  : undefined;
                if (!extraction?.job.result?.documents)
                  throw new DomainError(
                    "The extracted document text is no longer available. Read the documents again.",
                  );
                documents = extraction.job.result.documents;
              }
              const sources = reviewDocuments(item, documents).sources;
              if (!sources.some((s) => s.text.trim()))
                throw new Error(
                  "There is no readable source text. Add notes or read the documents first.",
                );
              const config = stored.runnerConfig;
              if (!config) throw new Error("Agent job is missing its admitted settings snapshot.");
              const sourceCharacters = sources.reduce((n, s) => n + s.text.length, 0);
              const useCase = modelUseCase(!!stored.secretary, sourceCharacters);
              const policy = modelPolicy(config.settings, useCase);
              let catalog: AgentModelCatalog | undefined;
              if (
                policy.mode === "economy" ||
                policy.mode === "recommended" ||
                (!policy.reasoning && (policy.mode !== "default" || !config.settings.reasoning))
              ) {
                job.stage = "Choosing model settings";
                this.persist(stored);
                const cached = this.modelCache.get(this.catalogKey(config));
                catalog =
                  cached && cached.until > Date.now()
                    ? cached.catalog
                    : await this.models(config.settings, config, {
                        signal: controller.signal,
                        internal: true,
                      });
                controller.signal.throwIfAborted();
              }
              try {
                job.modelSelection = selectAgentModel(
                  config.settings,
                  useCase,
                  sourceCharacters,
                  catalog,
                );
              } catch (error) {
                job.runner = `${config.settings.runner} / model not selected`;
                job.modelSelection = {
                  useCase,
                  mode: modelPolicy(config.settings, useCase).mode,
                  model: "",
                  reasoning: "",
                  sourceCharacters,
                  explanation: "Model selection unavailable; no provider call was made.",
                };
                throw error;
              }
              const { model, reasoning } = job.modelSelection;
              const selected = { ...config, settings: { ...config.settings, model, reasoning } };
              job.runner = `${config.settings.runner} / ${model || "host default model"}${reasoning ? ` / ${reasoning}` : ""}`;
              job.stage = "Asking host agent";
              this.persist(stored);
              const agent = await runAgent(
                selected,
                sources,
                item.title,
                job.id,
                controller.signal,
                stored.secretary,
              );
              job.result = { documents, agent };
            }
            controller.signal.throwIfAborted();
            await this.authorize(stored);
            job.status = "completed";
            job.stage = "Ready to review";
          } catch (error) {
            job.result = undefined;
            if ((job as AnalysisJob).status !== "cancelled") {
              job.status = "failed";
              job.stage = "Needs attention";
              job.error = controller.signal.aborted
                ? "Analysis reached its deadline or the service is stopping. Start a new job to retry."
                : error instanceof Error
                  ? error.message
                  : "Analysis failed. Retry or review manually.";
            }
          } finally {
            clearTimeout(deadline);
            job.finishedAt = new Date().toISOString();
            this.persist(stored);
            this.active = undefined;
          }
        }
      } finally {
        this.pumping = false;
        if (!this.closed) this.prune();
      }
    })();
    this.activePump = run;
    return run.finally(() => {
      if (this.activePump === run) this.activePump = undefined;
    });
  }
  stopAccepting() {
    if (this.closed) return;
    this.closed = true;
    this.active?.abort();
    this.instructionActive?.abort();
    this.probeController?.abort();
    for (const request of this.modelRequests.values()) request.controller.abort();
  }
  private closeDb() {
    if (this.dbClosed) return;
    this.dbClosed = true;
    this.db.close();
  }
  close() {
    this.stopAccepting();
    if (!this.pumping && !this.instructionActive) {
      this.closeDb();
      return Promise.resolve();
    }
    return Promise.allSettled([
      this.activePump ?? Promise.resolve(),
      this.activeInstruction ?? Promise.resolve(),
    ]).then(() => {
      this.closeDb();
    });
  }
}

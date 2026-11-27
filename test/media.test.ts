import { defaultAgentSettings } from "../src/shared/analysis.js";
import { readDocumentDownload } from "./support/document-download.js";
import { once } from "node:events";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { mkdtemp, mkdir, rm, readFile, writeFile, truncate } from "node:fs/promises";
import { fork } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createCanvas } from "@napi-rs/canvas";
import { SQLiteStore } from "../src/server/store.js";
import { DocumentStore, DOCUMENT_CHUNK_BYTES } from "../src/server/documents.js";
import { MediaService } from "../src/server/media.js";
import {
  mediaRecord,
  mediaEntries,
  mediaPolicy,
  mediaCanRetire,
  mediaVersion,
} from "../src/shared/media.js";
import { validateState, applyCommand, type Command } from "../src/shared/domain.js";
import { workspaceData, type DocumentRef } from "../src/shared/workspace.js";
import {
  exportRecovery,
  prepareRecovery,
  recoveryDocuments,
  type RecoverySink,
} from "../src/shared/recovery.js";
import { nativeRecoveryHash } from "../src/server/recovery.js";
import {
  secretaryTaskContext,
  validateSecretaryTaskDecision,
} from "../src/shared/secretary-tasks.js";
async function fixture(bytes: Uint8Array, name = "receipt.png", type = "image/png") {
  const directory = await mkdtemp(join(tmpdir(), "tillpool-media-test-"));
  const store = new SQLiteStore(join(directory, "ledger.sqlite"));
  await store.create({
    people: ["Alex", "Sam"],
    businesses: [
      { name: "Studio", owner: "Alex", balance: "0", cardBalance: "0" },
      { name: "Shop", owner: "Sam", balance: "0", cardBalance: "0" },
    ],

    name: "Media household",

    mainBalance: "100",
    mainCardBalance: "0",
  });
  const root = join(directory, "documents"),
    documents = new DocumentStore(join(directory, "documents.json"), root);
  const ref: DocumentRef = {
    id: randomUUID(),
    storageKey: "",
    name,
    type,
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    location: "server",
  };
  ref.storageKey = ref.id;
  await documents.start(ref);
  for (let n = 0; n < bytes.length; n += DOCUMENT_CHUNK_BYTES)
    await documents.append(ref.id, n, bytes.slice(n, n + DOCUMENT_CHUNK_BYTES));
  await documents.finish(ref.id);
  const initial = (await store.load())!;
  const item = {
    id: "item",
    title: "Synthetic receipt",
    text: "Keep financial evidence",
    kind: "expense" as const,
    bookId: "business-a",
    personId: "",
    documents: [ref],
    status: "new" as const,
    recordedAt: "2026-01-01T00:00:00.000Z",
    transactionIds: [],
  };
  await store.execute(initial.slotId, {
    id: randomUUID(),
    expectedRevision: initial.state.revision,
    type: "workspace-change",
    payload: { kind: "intake", value: item },
  });
  const media = new MediaService(store, documents, directory, false);
  async function run(operation: string, extra: Record<string, unknown> = {}) {
    const w = (await store.load())!;
    const job = await media.start({
      operation,
      ids: [ref.id],
      slotId: w.slotId,
      expectedRevision: w.state.revision,
      ...(operation === "review" ? { reviewVersion: mediaVersion(w.state, ref.id) } : {}),
      ...extra,
    });
    return media.wait(job.id);
  }
  return {
    directory,
    root,
    store,
    documents,
    ref,
    media,
    run,
    async close() {
      media.close();
      store.close();
      await rm(directory, { recursive: true, force: true });
    },
  };
}
function noisyImage() {
  const canvas = createCanvas(800, 600),
    context = canvas.getContext("2d"),
    pixels = context.createImageData(800, 600);
  let seed = 1;
  for (let i = 0; i < pixels.data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    pixels.data[i] = seed & 255;
    pixels.data[i + 1] = (seed >>> 8) & 255;
    pixels.data[i + 2] = (seed >>> 16) & 255;
    pixels.data[i + 3] = 255;
  }
  context.putImageData(pixels, 0, 0);
  context.fillStyle = "white";
  context.fillRect(50, 50, 700, 180);
  context.fillStyle = "black";
  context.font = "30px sans-serif";
  context.fillText("SYNTHETIC RECEIPT  $12.34", 70, 110);
  return canvas.toBuffer("image/png");
}

test("media usage deduplicates references, protection blocks optimization, replacements retain originals until approved deletion and v3 recovery survives", async () => {
  const f = await fixture(noisyImage());
  try {
    let w = (await f.store.load())!;
    const source = workspaceData(w.state).inbox[0]!;
    await f.store.execute(w.slotId, {
      id: randomUUID(),
      expectedRevision: w.state.revision,
      type: "workspace-change",
      payload: { kind: "intake", value: { ...source, id: "second-item" } },
    });
    assert.equal((await f.media.status()).usage.originals, 1);
    assert.equal((await f.media.status()).usage.originalBytes, f.ref.size);
    assert.equal(mediaPolicy((await f.store.load())!.state).autoDeleteDays, 0);
    assert.equal((await f.run("protect")).results[0]!.outcome, "applied");
    assert.equal((await f.run("optimize")).results[0]!.outcome, "failed");
    assert.equal((await f.run("retire")).results[0]!.outcome, "failed");
    await f.run("unprotect");
    const optimized = await f.run("optimize", { quality: 70, maxDimension: 1280 });
    assert.equal(optimized.results[0]!.outcome, "applied", optimized.results[0]!.detail);
    w = (await f.store.load())!;
    const record = mediaRecord(w.state, f.ref.id);
    assert.ok(record.replacement && record.replacement.size < f.ref.size);
    assert.equal((await readFile(join(f.root, `${f.ref.id}.blob`))).length, f.ref.size);
    assert.equal((await f.run("retire")).results[0]!.outcome, "applied");
    await f.media.autoDelete();
    assert.equal((await readDocumentDownload(f.documents, f.ref.id)).doc.id, f.ref.id);
    await assert.rejects(f.run("delete"), /Confirm permanent/);
    const deleted = await f.run("delete", { confirm: true });
    assert.equal(deleted.results[0]!.outcome, "applied", deleted.results[0]!.detail);
    assert.equal(deleted.results[0]!.reclaimedBytes, f.ref.size);
    await assert.rejects(readFile(join(f.root, `${f.ref.id}.blob`)), /ENOENT/);
    await f.documents.verify(record.replacement);
    const state = (await f.store.load())!.state;
    assert.ok(mediaRecord(state, f.ref.id).deletedAt);
    assert.equal(mediaEntries(state).length, 1);
    assert.equal(recoveryDocuments(state).length, 1);
    assert.equal(recoveryDocuments(state)[0]!.id, record.replacement.id);
    assert.deepEqual(validateState(structuredClone(state)), state);
    const parts: Uint8Array[] = [];
    for await (const bytes of exportRecovery(
      state,
      "synthetic recovery passphrase",
      async (d) => (await f.documents.download(d.id)).stream,
      { hash: nativeRecoveryHash },
    ))
      parts.push(bytes);
    assert.equal(new TextDecoder().decode(parts[0]!.slice(0, 8)), "FINREC03");
    const staged = new Map<string, Uint8Array[]>();
    const sink: RecoverySink = {
      async begin(doc) {
        const chunks: Uint8Array[] = [];
        staged.set(doc.id, chunks);
        return {
          async write(bytes) {
            chunks.push(bytes);
          },
          async finish() {},
        };
      },
      async commit() {},
      async abort() {},
    };
    const restored = await prepareRecovery(
      (async function* () {
        yield* parts;
      })(),
      "synthetic recovery passphrase",
      sink,
      "browser",
      { hash: nativeRecoveryHash },
    );
    assert.equal(restored.documents.length, 1);
    assert.equal(mediaRecord(restored.state, f.ref.id).replacement!.location, "browser");
    assert.equal(workspaceData(restored.state).inbox[0]!.documents[0]!.location, "browser");
    assert.ok(mediaRecord(restored.state, f.ref.id).deletedAt);
    assert.deepEqual(restored.state.entries, state.entries);
    await restored.discard();
    assert.equal((await f.media.status()).usage.originalBytes, 0);
    assert.equal((await f.media.status()).usage.reclaimedBytes, f.ref.size);
  } finally {
    await f.close();
  }
});

test("OCR-first retirement requires corrected reviewed text; policy defaults Never and protected originals survive age cleanup", async () => {
  const f = await fixture(
    new TextEncoder().encode("Synthetic receipt\nAmount: $12.34\n"),
    "receipt.txt",
    "text/plain",
  );
  try {
    await f.run("protect");
    assert.equal((await f.run("ocr")).results[0]!.outcome, "applied");
    assert.equal(mediaRecord((await f.store.load())!.state, f.ref.id).permanent, true);
    await f.run("unprotect");
    let state = (await f.store.load())!.state;
    assert.equal(mediaCanRetire(mediaRecord(state, f.ref.id)), false);
    assert.equal((await f.run("retire")).results[0]!.outcome, "failed");
    await f.run("review", { confirm: true, correctedText: "Synthetic receipt\nAmount: $12.34" });
    state = (await f.store.load())!.state;
    assert.equal(mediaCanRetire(mediaRecord(state, f.ref.id)), true);
    await f.run("retire");
    await f.run("protect");
    state = (await f.store.load())!.state;
    assert.equal(mediaRecord(state, f.ref.id).retiredAt, undefined);
    assert.equal(mediaRecord(state, f.ref.id).permanent, true);
    let w = (await f.store.load())!;
    await f.media.policy({
      slotId: w.slotId,
      expectedRevision: w.state.revision,
      autoDeleteDays: 7,
    });
    await f.media.autoDelete();
    assert.equal((await readDocumentDownload(f.documents, f.ref.id)).doc.id, f.ref.id);
    await f.run("unprotect");
    await f.run("retire");
    w = (await f.store.load())!;
    const aged = {
      ...mediaRecord(w.state, f.ref.id),
      retiredAt: "2026-01-01T00:00:00.000Z",
      updatedAt: new Date().toISOString(),
    };
    await f.store.execute(w.slotId, {
      id: randomUUID(),
      expectedRevision: w.state.revision,
      type: "workspace-change",
      payload: { kind: "media", value: aged },
    });
    await f.media.autoDelete();
    const job = (await f.media.status()).jobs[0]!;
    await f.media.wait(job.id);
    assert.equal((await f.media.status()).usage.originalBytes, 0);
    assert.ok(mediaRecord((await f.store.load())!.state, f.ref.id).correctedText);
  } finally {
    await f.close();
  }
});

test("shared workspaces and corrupt replacements block physical deletion; source scope and permanent flags reach Secretary", async () => {
  const f = await fixture(noisyImage());
  try {
    await f.run("optimize");
    let w = (await f.store.load())!;
    const replacement = mediaRecord(w.state, f.ref.id).replacement!;
    const originalBytes = await readFile(join(f.root, `${replacement.id}.blob`));
    await rm(join(f.root, `${replacement.id}.blob`));
    assert.equal((await f.media.status()).usage.missingFiles, 1);
    assert.equal((await f.run("retire")).results[0]!.outcome, "failed");
    await writeFile(join(f.root, `${replacement.id}.blob`), new Uint8Array(replacement.size));
    assert.equal((await f.run("retire")).results[0]!.outcome, "failed");
    await writeFile(join(f.root, `${replacement.id}.blob`), originalBytes);
    await f.run("retire");
    w = (await f.store.load())!;
    const second = await f.store.restore(w.state, w.slotId, w.state.revision);
    assert.equal((await f.run("delete", { confirm: true })).results[0]!.outcome, "failed");
    assert.equal((await readDocumentDownload(f.documents, f.ref.id)).doc.size, f.ref.size);
    const request = {
      instructions: "Optimize receipt photos, keep Permanent originals",
      bookId: "business-a",
      matchText: "receipt",
      allowTrash: false,
      allowVoid: false,
      allowMedia: true,
    };
    const context = secretaryTaskContext(second.state, request);
    assert.equal(context.media.length, 1);
    assert.equal(context.media[0]!.hasReplacement, true);
    assert.equal(
      validateSecretaryTaskDecision(
        {
          summary: "Read the receipt",
          actions: [{ action: "ocr", targetId: f.ref.id, reason: "Review receipt text" }],
        },
        context,
      ).actions.length,
      1,
    );
    assert.throws(
      () =>
        validateSecretaryTaskDecision(
          {
            summary: "Bad target",
            actions: [{ action: "delete-media", targetId: "outside-scope", reason: "delete" }],
          },
          context,
        ),
      /outside/,
    );
    assert.throws(
      () =>
        validateSecretaryTaskDecision(
          {
            summary: "Bad action",
            actions: [{ action: "unprotect", targetId: f.ref.id, reason: "delete" }],
          },
          context,
        ),
      /Unsupported/,
    );
    const protectedState = applyCommand(second.state, {
      id: randomUUID(),
      expectedRevision: second.state.revision,
      type: "workspace-change",
      payload: {
        kind: "media",
        value: {
          ...mediaRecord(second.state, f.ref.id),
          retiredAt: undefined,
          permanent: true,
          updatedAt: new Date().toISOString(),
          reason: "Keep",
        },
      },
    });
    assert.equal(secretaryTaskContext(protectedState, request).media[0]!.permanent, true);
  } finally {
    await f.close();
  }
});

test("Secretary media permissions default to proposals, enabled processing uses guarded jobs and cannot self-approve OCR", async () => {
  const f = await fixture(
    new TextEncoder().encode("Synthetic receipt\nTotal: $12.34"),
    "receipt.txt",
    "text/plain",
  );
  const { SecretaryService } = await import("../src/server/secretary.js");
  const { defaultSecretarySettings } = await import("../src/shared/secretary.js");
  let changeSource = false;
  const service = new SecretaryService(
    f.store,
    {
      isBusy: () => false,
      status: () => ({
        settings: { ...defaultAgentSettings(), runner: "codex", model: "synthetic", profile: "" },
        executable: "synthetic",
      }),
      processSecretary: async () => {
        throw new Error("Unexpected inbox processing");
      },
      processInstruction: async () => {
        if (changeSource) {
          const current = (await f.store.load())!;
          await f.store.execute(current.slotId, {
            id: randomUUID(),
            expectedRevision: current.state.revision,
            type: "workspace-change",
            payload: {
              kind: "intake",
              value: {
                ...workspaceData(current.state).inbox[0]!,
                text: "Changed instructions: keep original",
              },
            },
          });
        }
        return {
          decision: {
            summary: "Read then retire this receipt",
            actions: [
              { action: "retire" as const, targetId: f.ref.id, reason: "Keep transcript" },
              { action: "ocr" as const, targetId: f.ref.id, reason: "Read source" },
            ],
          },
          runner: "synthetic",
          modelSelection: {
            useCase: "secretary",
            mode: "default",
            model: "synthetic",
            reasoning: "high",
            sourceCharacters: 10,
            explanation: "Synthetic runner only.",
          },
        };
      },
    },
    f.directory,
    undefined,
    false,
    f.media,
  );
  async function wait() {
    while ((await service.status()).activeTaskId) await new Promise((r) => setTimeout(r, 10));
    return (await service.status()).instructionReports![0]!;
  }
  try {
    await service.configure({
      revision: 0,
      settings: { ...defaultSecretarySettings(), enabled: true, mode: "off" },
    });
    const request = {
      instructions: "Read receipt text; retire only if eligible",
      bookId: "",
      matchText: "",
      allowTrash: false,
      allowVoid: false,
    };
    await service.instruct(request);
    let report = await wait();
    assert.ok(report.actions.every((a) => a.result === "proposed"));
    assert.equal(mediaRecord((await f.store.load())!.state, f.ref.id).ocr, undefined);
    await service.instruct({ ...request, allowMedia: true, allowMediaRetire: true });
    report = await wait();
    assert.equal(report.actions.find((a) => a.action === "ocr")!.result, "applied");
    assert.equal(report.actions.find((a) => a.action === "retire")!.result, "blocked");
    assert.equal(mediaRecord((await f.store.load())!.state, f.ref.id).reviewedAt, undefined);
    assert.equal(mediaRecord((await f.store.load())!.state, f.ref.id).retiredAt, undefined);
    const context = secretaryTaskContext((await f.store.load())!.state, request);
    assert.match(context.media[0]!.readingText, /Total: \$12.34/);
    assert.equal(context.media[0]!.recordedAt, "2026-01-01T00:00:00.000Z");
    assert.equal(context.media[0]!.ocrReviewed, false);
    const before = mediaRecord((await f.store.load())!.state, f.ref.id);
    changeSource = true;
    await service.instruct({ ...request, allowMedia: true, allowMediaRetire: true });
    report = await wait();
    assert.ok(
      report.actions.every(
        (a) => a.result === "blocked" && /instructions changed/.test(a.detail ?? ""),
      ),
    );
    assert.deepEqual(mediaRecord((await f.store.load())!.state, f.ref.id), before);
  } finally {
    service.close();
    await f.close();
  }
});

test("retained corrected OCR supports fresh document analysis after original deletion and media changes invalidate prior jobs", async () => {
  const f = await fixture(
    new TextEncoder().encode("Original receipt\nTotal: $12.34"),
    "receipt.txt",
    "text/plain",
  );
  const { AnalysisService, inboxFingerprint } = await import("../src/server/analysis-service.js");
  const analysis = new AnalysisService(f.store, f.documents, f.directory);
  try {
    const before = (await f.store.load())!.state;
    const item = workspaceData(before).inbox[0]!;
    const originalFingerprint = inboxFingerprint(item, before);
    await f.run("ocr");
    await f.run("review", { confirm: true, correctedText: "Corrected receipt\nTotal: $12.34" });
    await f.run("retire");
    await f.run("delete", { confirm: true });
    const state = (await f.store.load())!.state;
    assert.notEqual(inboxFingerprint(item, state), originalFingerprint);
    let job = await analysis.start({ itemId: item.id, mode: "extract" });
    while (job.status === "queued" || job.status === "running") {
      await new Promise((r) => setTimeout(r, 10));
      job = await analysis.get(job.id);
    }
    assert.equal(job.status, "completed", job.error);
    assert.equal(job.result!.documents[0]!.text, "Corrected receipt\nTotal: $12.34");
    assert.match(job.result!.documents[0]!.warnings.join(" "), /Original deliberately deleted/);
  } finally {
    analysis.close();
    await f.close();
  }
});

test("media HTTP endpoints require authentication and same-origin writes; cancellation leaves originals intact", async () => {
  const f = await fixture(noisyImage());
  const { appServer } = await import("../src/server/http.js");
  const key = "synthetic-media-service-key-0123456789-0123456789";
  const server = appServer(
    f.store,
    key,
    "dist/web",
    undefined,
    "media_test",
    f.documents,
    undefined,
    undefined,
    undefined,
    f.media,
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  try {
    assert.equal((await fetch(`${base}/api/media/status`)).status, 401);
    const login = await fetch(`${base}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Tillpool-Request": "1" },
      body: JSON.stringify({ key }),
    });
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    const headers = {
      Cookie: cookie,
      "Content-Type": "application/json",
      "X-Tillpool-Request": "1",
    };
    const w = (await f.store.load())!;
    const value = {
      operation: "optimize",
      ids: [f.ref.id],
      slotId: w.slotId,
      expectedRevision: w.state.revision,
    };
    assert.equal((await fetch(`${base}/api/media/status`, { headers })).status, 200);
    assert.equal(
      (
        await fetch(`${base}/api/media/jobs`, {
          method: "POST",
          headers: { ...headers, Origin: "https://wrong.example" },
          body: JSON.stringify(value),
        })
      ).status,
      403,
    );
    const started = await fetch(`${base}/api/media/jobs`, {
      method: "POST",
      headers,
      body: JSON.stringify(value),
    });
    assert.equal(started.status, 202);
    const job = (await started.json()) as { id: string };
    await fetch(`${base}/api/media/jobs/${job.id}/cancel`, { method: "POST", headers, body: "{}" });
    assert.equal((await f.media.wait(job.id)).status, "cancelled");
    assert.equal((await readDocumentDownload(f.documents, f.ref.id)).doc.size, f.ref.size);
    assert.equal(mediaRecord((await f.store.load())!.state, f.ref.id).deletedAt, undefined);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    await f.close();
  }
});

test("large video OCR is rejected before reading and workers independently cap input allocation", async () => {
  const f = await fixture(new Uint8Array([1]), "receipt.txt", "text/plain");
  try {
    const large = {
      ...f.ref,
      id: "large-video",
      storageKey: "large-video",
      name: "clip.mp4",
      type: "video/mp4",
      size: 50 * 1024 * 1024 + 1,
    };
    let w = (await f.store.load())!;
    const item = workspaceData(w.state).inbox[0]!;
    w = await f.store.execute(w.slotId, {
      id: randomUUID(),
      expectedRevision: w.state.revision,
      type: "workspace-change",
      payload: { kind: "intake", value: { ...item, id: "video-item", documents: [large] } },
    });
    let accessed = false;
    const verify = f.documents.verify.bind(f.documents);
    f.documents.verify = async (doc) => {
      accessed = true;
      return verify(doc);
    };
    const job = await f.media.start({
      operation: "ocr",
      ids: [large.id],
      slotId: w.slotId,
      expectedRevision: w.state.revision,
    });
    await f.media.wait(job.id);
    assert.equal(accessed, false, "oversized OCR must not access original bytes");
    assert.equal(job.results[0]!.outcome, "failed");
    assert.match(job.results[0]!.detail, /50 MB/);
    assert.deepEqual(await f.store.load(), w);

    const input = join(f.directory, "oversized-source");
    await writeFile(input, new Uint8Array());
    await truncate(input, large.size);
    const worker = fork(
      new URL("../src/server/media-worker.js", import.meta.url),
      [
        input,
        join(f.directory, "unused-output"),
        JSON.stringify(f.ref),
        "ocr",
        JSON.stringify({ quality: 80, maxDimension: 2048 }),
      ],
      { execArgv: ["--max-old-space-size=64"], stdio: ["ignore", "ignore", "ignore", "ipc"] },
    );
    const messages: { error?: string }[] = [];
    worker.on("message", (m: { error?: string }) => messages.push(m));
    const [code] = await once(worker, "close");
    assert.equal(code, 1);
    assert.match(messages.map((m) => m.error ?? "").join(" "), /50 MB/);
  } finally {
    await f.close();
  }
});

test("optional host ffmpeg produces a smaller valid MP4 without retiring its original", async (t) => {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const run = promisify(execFile);
  try {
    await run("ffmpeg", ["-version"]);
  } catch {
    t.skip("Host ffmpeg is unavailable");
    return;
  }
  const dir = await mkdtemp(join(tmpdir(), "tillpool-media-video-"));
  let f: Awaited<ReturnType<typeof fixture>> | undefined;
  try {
    const video = join(dir, "source.mp4");
    await run("ffmpeg", [
      "-nostdin",
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=640x480:rate=15",
      "-t",
      "1",
      "-c:v",
      "libx264",
      "-crf",
      "0",
      "-threads",
      "1",
      video,
    ]);
    f = await fixture(await readFile(video), "synthetic.mp4", "video/mp4");
    const status = await f.media.status();
    if (!status.capabilities.video) {
      t.skip(status.capabilities.videoMessage);
      return;
    }
    const job = await f.run("optimize", { quality: 70, maxDimension: 640 });
    assert.equal(job.results[0]!.outcome, "applied", job.results[0]!.detail);
    const record = mediaRecord((await f.store.load())!.state, f.ref.id);
    assert.equal(record.replacement!.type, "video/mp4");
    assert.ok(record.replacement!.size < f.ref.size);
    await run("ffmpeg", [
      "-nostdin",
      "-v",
      "error",
      "-i",
      join(f.root, `${record.replacement!.id}.blob`),
      "-f",
      "null",
      "-",
    ]);
    assert.equal(record.retiredAt, undefined);
    assert.equal((await readDocumentDownload(f.documents, f.ref.id)).doc.size, f.ref.size);
  } finally {
    await f?.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("junk can be retired without a replacement only from inbox Trash, restoration cancels eligibility and deletion retains a tombstone", async () => {
  const f = await fixture(new Uint8Array([1, 2, 3, 4]), "junk.bin", "application/octet-stream");
  try {
    assert.equal(
      (await f.run("retire", { discardAsJunk: true, confirm: true })).results[0]!.outcome,
      "failed",
    );
    let w = (await f.store.load())!;
    let item = workspaceData(w.state).inbox[0]!;
    await f.store.execute(w.slotId, {
      id: randomUUID(),
      expectedRevision: w.state.revision,
      type: "workspace-change",
      payload: { kind: "intake", value: { ...item, status: "trashed" } },
    });
    assert.equal(
      (await f.run("retire", { discardAsJunk: true, confirm: true })).results[0]!.outcome,
      "applied",
    );
    w = (await f.store.load())!;
    item = workspaceData(w.state).inbox[0]!;
    await f.store.execute(w.slotId, {
      id: randomUUID(),
      expectedRevision: w.state.revision,
      type: "workspace-change",
      payload: { kind: "intake", value: { ...item, status: "reviewed" } },
    });
    assert.equal((await f.run("delete", { confirm: true })).results[0]!.outcome, "failed");
    assert.equal((await readDocumentDownload(f.documents, f.ref.id)).doc.size, 4);
    w = (await f.store.load())!;
    await f.store.execute(w.slotId, {
      id: randomUUID(),
      expectedRevision: w.state.revision,
      type: "workspace-change",
      payload: { kind: "intake", value: { ...item, status: "trashed" } },
    });
    assert.equal((await f.run("delete", { confirm: true })).results[0]!.outcome, "applied");
    const state = (await f.store.load())!.state;
    assert.ok(mediaRecord(state, f.ref.id).deletedAt);
    assert.equal(recoveryDocuments(state).length, 0);
    assert.equal(mediaRecord(state, f.ref.id).discardedAsJunk, true);
  } finally {
    await f.close();
  }
});

test("text review rejects a stale reading version without losing current extraction or approving old text", async () => {
  const f = await fixture(
    new TextEncoder().encode("Receipt total: $12.34"),
    "receipt.txt",
    "text/plain",
  );
  try {
    await f.run("ocr");
    const first = (await f.media.status()).entries[0]!;
    await f.run("ocr");
    const current = (await f.media.status()).entries[0]!;
    assert.notEqual(first.version, current.version);
    // A refreshed workspace revision cannot silently approve a superseded reading.
    await assert.rejects(
      f.run("review", {
        confirm: true,
        reviewVersion: first.version,
        correctedText: "Outdated total: $99.00",
      }),
      /Reading or reviewed text changed/,
    );
    assert.deepEqual(mediaRecord((await f.store.load())!.state, f.ref.id), current.record);
    assert.equal(current.record.reviewedAt, undefined);
    const w = (await f.store.load())!;
    await f.media.policy({
      slotId: w.slotId,
      expectedRevision: w.state.revision,
      autoDeleteDays: 0,
    });
    const reviewed = await f.run("review", {
      confirm: true,
      reviewVersion: current.version,
      correctedText: "Receipt total: $12.34",
    });
    assert.equal(reviewed.results[0]!.outcome, "applied");
    assert.ok(mediaRecord((await f.store.load())!.state, f.ref.id).reviewedAt);
  } finally {
    await f.close();
  }
});

test("age deletion approval survives restart but never follows a restored workspace until explicitly reconfirmed", async () => {
  const f = await fixture(
    new TextEncoder().encode("Receipt total: $12.34"),
    "receipt.txt",
    "text/plain",
  );
  let restarted: MediaService | undefined;
  try {
    await f.run("ocr");
    await f.run("review", { confirm: true, correctedText: "Receipt total: $12.34" });
    await f.run("retire");
    let w = (await f.store.load())!;
    await f.store.execute(w.slotId, {
      id: randomUUID(),
      expectedRevision: w.state.revision,
      type: "workspace-change",
      payload: {
        kind: "media",
        value: {
          ...mediaRecord(w.state, f.ref.id),
          retiredAt: "2026-01-01T00:00:00.000Z",
          updatedAt: new Date().toISOString(),
        },
      },
    });
    w = (await f.store.load())!;
    await f.media.policy({
      slotId: w.slotId,
      expectedRevision: w.state.revision,
      autoDeleteDays: 7,
    });
    assert.equal((await f.media.status()).policyActive, true);
    f.media.close();
    restarted = new MediaService(f.store, f.documents, f.directory, false);
    assert.equal((await restarted.status()).policyActive, true);
    w = (await f.store.load())!;
    const restored = await f.store.restore(w.state, w.slotId, w.state.revision);
    assert.equal((await restarted.status()).slotId, restored.slotId);
    assert.equal((await restarted.status()).policy.autoDeleteDays, 7);
    assert.equal((await restarted.status()).policyActive, false);
    await restarted.autoDelete();
    assert.equal((await restarted.status()).jobs.length, 0);
    assert.equal((await readDocumentDownload(f.documents, f.ref.id)).doc.size, f.ref.size);
    restarted.close();
    restarted = new MediaService(f.store, f.documents, f.directory, false);
    assert.equal((await restarted.status()).policyActive, false);
    await restarted.policy({
      slotId: restored.slotId,
      expectedRevision: restored.state.revision,
      autoDeleteDays: 7,
    });
    assert.equal((await restarted.status()).policyActive, true);
    await restarted.autoDelete();
    const job = (await restarted.status()).jobs[0]!;
    assert.ok(job);
    await restarted.wait(job.id);
    // A different saved workspace still retains this file, so even reconfirmation cannot bypass evidence protection.
    assert.equal(job.results[0]!.outcome, "failed");
    assert.match(job.results[0]!.detail, /Another saved workspace/);
    assert.equal((await readDocumentDownload(f.documents, f.ref.id)).doc.size, f.ref.size);
  } finally {
    restarted?.close();
    await f.close();
  }
});

test("failed durable media writes leave the queue usable and cannot activate an unpersisted deletion policy", async () => {
  const f = await fixture(
    new TextEncoder().encode("Receipt total: $12.34"),
    "receipt.txt",
    "text/plain",
  );
  try {
    const jobTemp = join(f.directory, "media-jobs.json.tmp");
    await mkdir(jobTemp);
    await assert.rejects(f.run("ocr"), /EISDIR|directory/i);
    await rm(jobTemp, { recursive: true });
    assert.equal((await f.media.status()).jobs.length, 0);
    assert.equal((await f.run("ocr")).results[0]!.outcome, "applied");
    const policyTemp = join(f.directory, "media-policy-activation.json.tmp");
    await mkdir(policyTemp);
    let w = (await f.store.load())!;
    await assert.rejects(
      f.media.policy({ slotId: w.slotId, expectedRevision: w.state.revision, autoDeleteDays: 7 }),
      /EISDIR|directory/i,
    );
    assert.equal((await f.media.status()).policy.autoDeleteDays, 7);
    assert.equal((await f.media.status()).policyActive, false);
    const count = (await f.media.status()).jobs.length;
    await f.media.autoDelete();
    assert.equal((await f.media.status()).jobs.length, count);
    await rm(policyTemp, { recursive: true });
    w = (await f.store.load())!;
    await f.media.policy({
      slotId: w.slotId,
      expectedRevision: w.state.revision,
      autoDeleteDays: 7,
    });
    assert.equal((await f.media.status()).policyActive, true);
    assert.equal((await readDocumentDownload(f.documents, f.ref.id)).doc.size, f.ref.size);
  } finally {
    await f.close();
  }
});

test("a restore between deletion checks cannot remove a newly active workspace's evidence", async () => {
  const f = await fixture(
    new TextEncoder().encode("Receipt total $12.34"),
    "receipt.txt",
    "text/plain",
  );
  try {
    await f.run("ocr");
    await f.run("review", { confirm: true, correctedText: "Receipt total $12.34" });
    await f.run("retire");
    const retained = (await f.store.load())!.state;
    const references = f.store.otherDocumentReferences.bind(f.store);
    let checks = 0;
    f.store.otherDocumentReferences = async (slot, id) => {
      const result = await references(slot, id);
      if (++checks === 2) {
        const current = (await f.store.load())!;
        await f.store.restore(retained, current.slotId, current.state.revision);
      }
      return result;
    };
    const job = await f.run("delete", { confirm: true });
    assert.equal(checks, 2);
    assert.equal(job.results[0]!.outcome, "failed");
    assert.equal(mediaRecord((await f.store.load())!.state, f.ref.id).deletedAt, undefined);
    assert.equal((await readDocumentDownload(f.documents, f.ref.id)).doc.size, f.ref.size);
  } finally {
    await f.close();
  }
});

for (const ordering of ["delete-first", "restore-first", "corrupt-file"] as const)
  test(`complete recovery activation protects published files: ${ordering}`, async () => {
    const f = await fixture(
      new TextEncoder().encode("Receipt $12.34"),
      "receipt.txt",
      "text/plain",
    );
    const { appServer } = await import("../src/server/http.js");
    const server = appServer(
      f.store,
      "synthetic-key",
      f.directory,
      undefined,
      undefined,
      f.documents,
    );
    let release = () => {};
    try {
      await f.run("ocr");
      await f.run("review", { confirm: true, correctedText: "Receipt $12.34" });
      await f.run("retire");
      const retained = (await f.store.load())!.state;
      let captured = (await f.store.load())!;
      captured = await f.store.execute(captured.slotId, {
        id: randomUUID(),
        expectedRevision: captured.state.revision,
        type: "workspace-change",
        payload: {
          kind: "media",
          value: {
            ...mediaRecord(captured.state, f.ref.id),
            deletedAt: "2026-10-20T12:00:00.000Z",
          },
        },
      });
      // The complete recovery's publication has finished; its original is present.
      await f.documents.verify(f.ref);
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      assert(address && typeof address !== "string");
      const base = `http://127.0.0.1:${address.port}`,
        headers = { "Content-Type": "application/json", "X-Tillpool-Request": "1" };
      const login = await fetch(`${base}/api/login`, {
        method: "POST",
        headers,
        body: JSON.stringify({ key: "synthetic-key" }),
      });
      const auth = { ...headers, Cookie: login.headers.get("set-cookie")!.split(";")[0]! };
      const activate = () =>
        fetch(`${base}/api/restore`, {
          method: "POST",
          headers: auth,
          body: JSON.stringify({
            state: retained,
            expectedSlot: captured.slotId,
            expectedRevision: captured.state.revision,
            verifyDocuments: true,
          }),
        });
      if (ordering === "restore-first") {
        let entered!: () => void, deleting!: () => void;
        const entering = new Promise<void>((resolve) => (entered = resolve));
        const purging = new Promise<void>((resolve) => (deleting = resolve));
        const gate = new Promise<void>((resolve) => (release = resolve));
        const restore = f.store.restore.bind(f.store),
          purge = f.documents.purge.bind(f.documents);
        f.store.restore = async (...args) => {
          entered();
          await gate;
          return restore(...args);
        };
        f.documents.purge = (...args) => {
          deleting();
          return purge(...args);
        };
        const pending = activate();
        await entering;
        const deletion = f.run("delete", { confirm: true });
        await purging;
        release();
        const response = await pending;
        assert.equal(response.status, 200, await response.text());
        assert.equal((await deletion).results[0]!.outcome, "failed");
        assert.equal(mediaRecord((await f.store.load())!.state, f.ref.id).deletedAt, undefined);
        assert.equal((await readDocumentDownload(f.documents, f.ref.id)).doc.sha256, f.ref.sha256);
      } else {
        if (ordering === "delete-first") {
          const job = await f.run("delete", { confirm: true });
          assert.equal(job.results[0]!.outcome, "applied", job.results[0]!.detail);
          assert.equal((await f.store.load())!.state.revision, captured.state.revision);
        } else await writeFile(join(f.root, `${f.ref.id}.blob`), new Uint8Array(f.ref.size));
        const response = await activate();
        assert.equal(response.status, 400);
        assert.match((await response.json()).error, /Retained document unavailable or changed/);
        assert.deepEqual(await f.store.load(), captured);
        if (ordering === "delete-first") {
          const ledgerOnly = await fetch(`${base}/api/restore`, {
            method: "POST",
            headers: auth,
            body: JSON.stringify({
              state: retained,
              expectedSlot: captured.slotId,
              expectedRevision: captured.state.revision,
            }),
          });
          assert.equal(ledgerOnly.status, 200, await ledgerOnly.text());
          assert.deepEqual((await f.store.load())!.state, retained);
        }
      }
    } finally {
      release();
      if (server.listening) {
        server.close();
        await once(server, "close");
      }
      await f.close();
    }
  });

test("cancellation during final deletion authorization retains the original bytes", async () => {
  const f = await fixture(new TextEncoder().encode("Receipt $12.34"), "receipt.txt", "text/plain");
  try {
    await f.run("ocr");
    await f.run("review", { confirm: true, correctedText: "Receipt $12.34" });
    await f.run("retire");
    const references = f.store.otherDocumentReferences.bind(f.store);
    let checks = 0,
      jobId = "";
    let cancellation: ReturnType<MediaService["cancel"]> | undefined;
    f.store.otherDocumentReferences = async (slot, id) => {
      const result = await references(slot, id);
      if (++checks === 2) {
        cancellation = f.media.cancel(jobId);
        // Let cancellation reach its abort check, without awaiting the status
        // inventory queued behind this in-flight document-store operation.
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      return result;
    };
    const w = (await f.store.load())!;
    const job = await f.media.start({
      operation: "delete",
      ids: [f.ref.id],
      confirm: true,
      slotId: w.slotId,
      expectedRevision: w.state.revision,
    });
    jobId = job.id;
    await f.media.wait(job.id);
    await cancellation;
    assert.equal(checks, 2);
    assert.equal(job.status, "cancelled");
    assert.equal(job.results[0]!.outcome, "skipped");
    assert.equal((await readDocumentDownload(f.documents, f.ref.id)).doc.size, f.ref.size);
  } finally {
    await f.close();
  }
});

test("an original that also serves as another document's replacement cannot be purged", async () => {
  const f = await fixture(noisyImage());
  try {
    await f.run("optimize");
    let w = (await f.store.load())!;
    const replacement = mediaRecord(w.state, f.ref.id).replacement!;
    await f.store.execute(w.slotId, {
      id: randomUUID(),
      expectedRevision: w.state.revision,
      type: "workspace-change",
      payload: {
        kind: "intake",
        value: {
          ...workspaceData(w.state).inbox[0]!,
          id: "copy",
          status: "trashed",
          documents: [replacement],
        },
      },
    });
    await f.run("retire", { ids: [replacement.id], discardAsJunk: true, confirm: true });
    const job = await f.run("delete", { ids: [replacement.id], confirm: true });
    assert.equal(job.results[0]!.outcome, "failed");
    w = (await f.store.load())!;
    assert.equal(mediaRecord(w.state, replacement.id).deletedAt, undefined);
    assert.ok(recoveryDocuments(w.state).some((d) => d.id === replacement.id));
    await f.documents.verify(replacement);
    // Even if metadata records deletion in the original role, the file must
    // remain available in its independent role as replacement evidence.
    const before = mediaRecord(w.state, replacement.id);
    const sharedEvidence = applyCommand(w.state, {
      id: randomUUID(),
      expectedRevision: w.state.revision,
      type: "workspace-change",
      payload: {
        kind: "media",
        value: {
          ...before,
          deletedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      },
    });
    assert.ok(
      recoveryDocuments(validateState(sharedEvidence)).some((d) => d.id === replacement.id),
    );
    await f.store.restore(sharedEvidence, w.slotId, w.state.revision);
    const { appServer } = await import("../src/server/http.js");
    const server = appServer(
      f.store,
      "synthetic-key",
      "dist/web",
      undefined,
      "media_shared",
      f.documents,
    );
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const address = server.address();
      assert(address && typeof address !== "string");
      const base = `http://127.0.0.1:${address.port}`;
      const login = await fetch(`${base}/api/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Tillpool-Request": "1" },
        body: JSON.stringify({ key: "synthetic-key" }),
      });
      const response = await fetch(`${base}/api/documents/${replacement.id}`, {
        headers: { Cookie: login.headers.get("set-cookie")!.split(";")[0]! },
      });
      assert.equal(response.status, 200);
      assert.equal(
        createHash("sha256")
          .update(new Uint8Array(await response.arrayBuffer()))
          .digest("hex"),
        replacement.sha256,
      );
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  } finally {
    await f.close();
  }
});

test("cancelled media reports account for every selected document", async () => {
  const f = await fixture(new TextEncoder().encode("Receipt"), "receipt.txt", "text/plain");
  try {
    let w = (await f.store.load())!;
    const second = { ...f.ref, id: randomUUID() };
    second.storageKey = second.id;
    w = await f.store.execute(w.slotId, {
      id: randomUUID(),
      expectedRevision: w.state.revision,
      type: "workspace-change",
      payload: {
        kind: "intake",
        value: { ...workspaceData(w.state).inbox[0]!, id: "second", documents: [second] },
      },
    });
    const job = await f.media.start({
      operation: "protect",
      ids: [f.ref.id, second.id],
      slotId: w.slotId,
      expectedRevision: w.state.revision,
    });
    await f.media.cancel(job.id);
    await f.media.wait(job.id);
    assert.equal(job.status, "cancelled");
    assert.deepEqual(new Set(job.results.map((r) => r.id)), new Set(job.ids));
    assert.ok(job.results.every((r) => r.outcome === "applied" || r.outcome === "skipped"));
  } finally {
    await f.close();
  }
});

test("age cleanup advances past a full batch blocked by other saved workspaces", async () => {
  const f = await fixture(new TextEncoder().encode("Receipt"), "receipt.txt", "text/plain");
  try {
    async function post(payload: Extract<Command, { type: "workspace-change" }>["payload"]) {
      const w = (await f.store.load())!;
      return f.store.execute(w.slotId, {
        id: randomUUID(),
        expectedRevision: w.state.revision,
        type: "workspace-change",
        payload,
      } as Command);
    }
    let w = (await f.store.load())!;
    const source = workspaceData(w.state).inbox[0]!;
    const blocked = Array.from({ length: 100 }, () => {
      const id = randomUUID();
      return { ...f.ref, id, storageKey: id };
    });
    await post({
      kind: "intake",
      value: { ...source, id: "blocked", status: "trashed", documents: blocked },
    });
    const old = "2026-01-01T00:00:00.000Z";
    for (const d of blocked)
      await post({
        kind: "media",
        value: {
          id: d.id,
          permanent: false,
          retiredAt: old,
          discardedAsJunk: true,
          updatedAt: old,
          reason: "Synthetic old junk",
        },
      });
    w = (await f.store.load())!;
    await f.store.restore(w.state, w.slotId, w.state.revision);
    const id = randomUUID(),
      target = { ...f.ref, id, storageKey: id };
    await f.documents.start(target);
    await f.documents.append(id, 0, new TextEncoder().encode("Receipt"));
    await f.documents.finish(id);
    await post({
      kind: "intake",
      value: { ...source, id: "eligible", status: "trashed", documents: [target] },
    });
    await post({
      kind: "media",
      value: {
        id,
        permanent: false,
        retiredAt: old,
        discardedAsJunk: true,
        updatedAt: old,
        reason: "Synthetic old junk",
      },
    });
    w = (await f.store.load())!;
    await f.media.policy({
      slotId: w.slotId,
      expectedRevision: w.state.revision,
      autoDeleteDays: 7,
    });
    await f.media.autoDelete();
    await f.media.wait((await f.media.status()).jobs[0]!.id);
    assert.equal(mediaRecord((await f.store.load())!.state, id).deletedAt, undefined);
    await f.media.autoDelete();
    await f.media.wait((await f.media.status()).jobs[0]!.id);
    assert.ok(mediaRecord((await f.store.load())!.state, id).deletedAt);
    assert.equal((await f.media.status()).usage.reclaimedBytes, target.size);
  } finally {
    await f.close();
  }
});

test("a failed asynchronous text-review write leaves saved evidence unchanged and can be retried", async () => {
  const f = await fixture(new TextEncoder().encode("Receipt $12.34"), "receipt.txt", "text/plain");
  try {
    await f.run("ocr");
    const before = mediaRecord((await f.store.load())!.state, f.ref.id);
    const execute = f.store.execute.bind(f.store);
    f.store.execute = async () => {
      throw new Error("Synthetic review write refused");
    };
    const failed = await f.run("review", {
      confirm: true,
      correctedText: "Corrected receipt $12.34",
    });
    assert.equal(failed.results[0]!.outcome, "failed");
    assert.match(failed.results[0]!.detail, /Synthetic review write refused/);
    assert.deepEqual(mediaRecord((await f.store.load())!.state, f.ref.id), before);
    f.store.execute = execute;
    assert.equal(
      (await f.run("review", { confirm: true, correctedText: "Corrected receipt $12.34" }))
        .results[0]!.outcome,
      "applied",
    );
    assert.equal(
      mediaRecord((await f.store.load())!.state, f.ref.id).correctedText,
      "Corrected receipt $12.34",
    );
  } finally {
    await f.close();
  }
});

test("restart reports preserve confirmed work and account for unconfirmed documents", async () => {
  const f = await fixture(new TextEncoder().encode("Receipt"), "receipt.txt", "text/plain");
  let restarted: MediaService | undefined;
  try {
    const w = (await f.store.load())!;
    f.media.close();
    await writeFile(
      join(f.directory, "media-jobs.json"),
      JSON.stringify([
        {
          id: randomUUID(),
          slotId: w.slotId,
          operation: "protect",
          ids: [f.ref.id, "not-confirmed"],
          status: "running",
          startedAt: new Date().toISOString(),
          results: [
            {
              id: f.ref.id,
              name: f.ref.name,
              outcome: "applied",
              detail: "Saved before interruption",
            },
          ],
        },
      ]),
    );
    restarted = new MediaService(f.store, f.documents, f.directory, false);
    const report = (await restarted.status()).jobs[0]!;
    assert.equal(report.status, "interrupted");
    assert.equal(report.results[0]!.outcome, "applied");
    assert.deepEqual(new Set(report.results.map((r) => r.id)), new Set(report.ids));
    assert.match(report.results[1]!.detail, /Check the document's current state/);
  } finally {
    restarted?.close();
    await f.close();
  }
});

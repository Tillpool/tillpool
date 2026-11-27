import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createState, applyCommand, validateState, type State } from "../src/shared/domain.js";
import { decryptBackup, encryptBackup } from "../src/shared/backup.js";
import {
  exportRecovery,
  prepareRecovery,
  recoveryDocuments,
  remapRecoveryState,
  RECOVERY_CHUNK_BYTES,
  type RecoverySink,
} from "../src/shared/recovery.js";
import { RecoveryService, nativeRecoveryHash } from "../src/server/recovery.js";
import { DocumentStore, DOCUMENT_CHUNK_BYTES } from "../src/server/documents.js";
import { intakeSource, workspaceData, type DocumentRef } from "../src/shared/workspace.js";
import { intakeDraft } from "../src/shared/secretary.js";
import { browserRecoveryHash, createBrowserRecoverySink } from "../src/web/recovery.js";
import { revisionTarget } from "../src/shared/document-transactions.js";

const password = "correct recovery passphrase";
const options = { hash: nativeRecoveryHash };
function doc(bytes: Uint8Array, location: DocumentRef["location"] = "server"): DocumentRef {
  return {
    id: "original-1",
    storageKey: "original-1",
    name: "Invoice original.pdf",
    type: "application/pdf",
    location,
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}
function fixture(document?: DocumentRef) {
  let state = createState(
    {
      people: ["Alex", "Sam"],
      businesses: [
        { name: "Studio", owner: "Alex", balance: "0", cardBalance: "0" },
        { name: "Shop", owner: "Sam", balance: "0", cardBalance: "0" },
      ],

      name: "Recovery household",

      mainBalance: "100",
      mainCardBalance: "0",
    },
    "recovery-household",
    "2026-01-01T00:00:00.000Z",
  );
  state = applyCommand(state, {
    id: "income-1",
    type: "income",
    expectedRevision: state.revision,
    payload: {
      bookId: "business-a",
      date: "2026-01-02",
      payer: "Client",
      gross: "42.17",
      fees: "1.13",
      category: "Services",
      channel: "Other",
      reference: "ref",
      memo: "Unmodified financial history",
      destinationAccountId: "business-a.bank",
    },
  });
  if (document) {
    state = applyCommand(state, {
      id: "intake-1",
      expectedRevision: state.revision,
      type: "workspace-change",
      payload: {
        kind: "intake",
        value: {
          id: "inbox-1",
          title: "Original evidence",
          text: "A note",
          kind: "expense",
          bookId: "business-a",
          personId: "",
          documents: [document],
          status: "new",
          recordedAt: "2026-01-02T00:00:00.000Z",
          transactionIds: [],
        },
      },
    });
    const item = state.workspaceChanges.find((c) => c.type === "intake")!;
    assert.equal(item.type, "intake");
    if (item.type === "intake")
      state = applyCommand(state, {
        id: "intake-2",
        expectedRevision: state.revision,
        type: "workspace-change",
        payload: { kind: "intake", value: { ...item.value, status: "archived" } },
      });
  }
  return state;
}
function withDocumentEntries(state: State): State {
  if (!workspaceData(state).inbox.length)
    state = applyCommand(state, {
      id: "text-source",
      expectedRevision: state.revision,
      type: "workspace-change",
      payload: {
        kind: "intake",
        value: {
          id: "inbox-1",
          title: "Text receipt",
          text: "Original notes",
          kind: "expense",
          bookId: "business-a",
          personId: "",
          documents: [],
          status: "new",
          transactionIds: [],
          recordedAt: "2026-01-02T00:00:00.000Z",
        },
      },
    });
  for (const [draftId, amount] of [
    ["first", "20.00"],
    ["second", "12.00"],
  ] as const) {
    const item = workspaceData(state).inbox[0]!;
    const proposal = {
      ...intakeDraft(item, state),
      draftId,
      kind: "expense" as const,
      bookId: "business-a",
      personId: "",
      date: "2026-01-02",
      payee: "Office shop",
      amount,
      category: "Supplies",
      memo: "Original receipt",
    };
    state = applyCommand(state, {
      id: `save-${draftId}`,
      expectedRevision: state.revision,
      type: "document-entry",
      payload: {
        itemId: item.id,
        source: intakeSource(item),
        draftId,
        recordedAt: "2026-01-02T00:00:00.000Z",
        actor: "user",
        proposal,
        entry: {
          type: "purchase",
          payload: {
            bookId: proposal.bookId,
            date: proposal.date,
            payee: proposal.payee,
            total: proposal.amount,
            category: proposal.category,
            memo: proposal.memo,
            businessPercent: "75",
            fundingAccountId: "household.bank",
          },
        },
      },
    });
  }
  const item = workspaceData(state).inbox[0]!;
  const target = revisionTarget(state, "save-first.record")!;
  return applyCommand(state, {
    id: "correct-first",
    expectedRevision: state.revision,
    type: "document-entry",
    payload: {
      itemId: item.id,
      source: intakeSource(item),
      draftId: "correction",
      recordedAt: "2026-01-03T00:00:00.000Z",
      actor: "user",
      proposal: {
        ...intakeDraft(item, state),
        draftId: "correction",
        kind: "expense",
        bookId: target.bookId,
        personId: "",
        payee: target.payee,
        date: target.date,
        category: target.category,
        amount: "25.00",
        memo: "Corrected total",
        revision: {
          targetId: target.id,
          expectedRecord: target.expectedRecord,
          reason: "Final receipt",
        },
      },
    },
  });
}
async function* iterable(bytes: Uint8Array, width = bytes.length || 1) {
  for (let offset = 0; offset < bytes.length; offset += width)
    yield bytes.subarray(offset, offset + width);
}
async function collect(source: AsyncIterable<Uint8Array>) {
  const parts: Uint8Array[] = [];
  for await (const bytes of source) parts.push(bytes);
  return new Uint8Array(Buffer.concat(parts));
}
function staging() {
  const files = new Map<string, Uint8Array[]>();
  let committed = false,
    aborted = false;
  const sink: RecoverySink = {
    async begin(document) {
      const parts: Uint8Array[] = [];
      files.set(document.id, parts);
      return {
        async write(bytes) {
          assert.ok(bytes.length <= RECOVERY_CHUNK_BYTES);
          parts.push(bytes);
        },
        async finish() {},
      };
    },
    async commit() {
      committed = true;
    },
    async abort() {
      aborted = true;
      files.clear();
    },
  };
  return {
    sink,
    files,
    get committed() {
      return committed;
    },
    get aborted() {
      return aborted;
    },
  };
}
function splitFrames(bytes: Uint8Array) {
  const frames: Uint8Array[] = [];
  for (let offset = 32; offset < bytes.length;) {
    const length = new DataView(bytes.buffer, bytes.byteOffset + offset).getUint32(0) + 9;
    frames.push(bytes.slice(offset, offset + length));
    offset += length;
  }
  return frames;
}
async function exported(state: State, bytes = new Uint8Array()) {
  return collect(exportRecovery(state, password, async () => iterable(bytes, 123457), options));
}
function rebuild(original: Uint8Array, frames: Uint8Array[]) {
  return new Uint8Array(Buffer.concat([original.subarray(0, 32), ...frames]));
}

/** Independently constructs authenticated current-format frames, including malicious plaintext. */
async function wireBundle(
  state: State,
  files: Map<string, Uint8Array>,
  edit?: (frames: { type: number; clear: Uint8Array<ArrayBuffer> }[]) => void,
) {
  const encode = new TextEncoder();
  const header = new Uint8Array(32);
  header.set(encode.encode("FINREC03"));
  crypto.getRandomValues(header.subarray(8));
  const material = await crypto.subtle.importKey("raw", encode.encode(password), "PBKDF2", false, [
    "deriveKey",
  ]);
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: header.slice(8, 24), iterations: 600000, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const frames = [
    { type: 1, clear: encode.encode(JSON.stringify(state)) },
    { type: 4, clear: new Uint8Array() },
  ];
  for (const [id, bytes] of files) {
    frames.push({ type: 5, clear: encode.encode(id) });
    for (let offset = 0; offset < bytes.length; offset += RECOVERY_CHUNK_BYTES)
      frames.push({
        type: 2,
        clear: new Uint8Array(bytes.slice(offset, offset + RECOVERY_CHUNK_BYTES)),
      });
  }
  edit?.(frames);
  frames.push({
    type: 3,
    clear: encode.encode(
      JSON.stringify({
        documents: files.size,
        bytes: [...files.values()].reduce((sum, bytes) => sum + bytes.length, 0),
        frames: frames.length,
      }),
    ),
  });
  const output = [header];
  for (const [index, { type, clear }] of frames.entries()) {
    const prefix = new Uint8Array(9);
    new DataView(prefix.buffer).setUint32(0, clear.length + 16);
    prefix[4] = type;
    new DataView(prefix.buffer).setUint32(5, index);
    const iv = new Uint8Array(12);
    iv.set(header.subarray(24));
    new DataView(iv.buffer).setUint32(8, index);
    const additionalData = new Uint8Array(Buffer.concat([header, prefix]));
    const ciphertext = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData },
      key,
      clear,
    );
    output.push(new Uint8Array(Buffer.concat([prefix, new Uint8Array(ciphertext)])));
  }
  return new Uint8Array(Buffer.concat(output));
}
function mediaFixture(files: Map<string, Uint8Array>) {
  let state = fixture();
  for (const [id, bytes] of files) {
    state = applyCommand(state, {
      id: `add-${id}`,
      type: "workspace-change",
      expectedRevision: state.revision,
      payload: {
        kind: "intake",
        value: {
          id: `item-${id}`,
          title: id,
          text: "",
          kind: "expense",
          bookId: "business-a",
          personId: "",
          status: "archived",
          recordedAt: "2026-01-02T00:00:00.000Z",
          transactionIds: [],
          documents: [{ ...doc(bytes), id, storageKey: id }],
        },
      },
    });
  }
  return applyCommand(state, {
    id: "protect-original",
    type: "workspace-change",
    expectedRevision: state.revision,
    payload: {
      kind: "media",
      value: {
        id: files.keys().next().value!,
        permanent: true,
        reason: "Keep evidence",
        updatedAt: "2026-01-03T00:00:00.000Z",
      },
    },
  });
}
function assertStaged(stage: ReturnType<typeof staging>, files: Map<string, Uint8Array>) {
  assert.equal(stage.files.size, files.size);
  for (const [id, bytes] of files)
    assert.deepEqual(Buffer.concat(stage.files.get(id)!), Buffer.from(bytes));
}

test("FINREC01 and FINREC02 are unsupported before ledger parsing or document staging", async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  for (const state of [fixture(), fixture(doc(bytes)), mediaFixture(new Map([["file", bytes]]))]) {
    const bundle = await exported(state, bytes);
    for (const format of ["FINREC01", "FINREC02"]) {
      const header = bundle.slice(0, 32);
      header.set(new TextEncoder().encode(format));
      const stage = staging();
      let closed = false;
      async function* unsupported() {
        try {
          yield header;
          throw new Error("Unsupported payload must not be read");
        } finally {
          closed = true;
        }
      }
      await assert.rejects(
        prepareRecovery(unsupported(), password, stage.sink, "server", options),
        /Unsupported recovery format.*FINREC03/,
      );
      assert.equal(closed, true);
      assert.equal(stage.aborted, true);
      assert.equal(stage.committed, false);
      assert.equal(stage.files.size, 0);
    }
  }
});

test("FINREC03 exports deterministic code-unit order and authenticates IDs before each file", async () => {
  const files = new Map([
    ["file-a", new Uint8Array(RECOVERY_CHUNK_BYTES + 3).fill(7)],
    ["file-A", new Uint8Array([11, 13])],
  ]);
  const state = mediaFixture(files),
    reads: string[] = [];
  const bundle = await collect(
    exportRecovery(
      state,
      password,
      async (doc) => {
        reads.push(doc.id);
        return iterable(files.get(doc.id)!, 2 * RECOVERY_CHUNK_BYTES);
      },
      options,
    ),
  );
  assert.equal(new TextDecoder().decode(bundle.slice(0, 8)), "FINREC03");
  assert.deepEqual(reads, ["file-A", "file-a"]);
  assert.deepEqual(
    splitFrames(bundle).map((frame) => frame[4]),
    [1, 4, 5, 2, 5, 2, 2, 3],
  );
  for (const hash of [nativeRecoveryHash, browserRecoveryHash, () => createHash("sha256")]) {
    const stage = staging();
    const prepared = await prepareRecovery(iterable(bundle, 19), password, stage.sink, "browser", {
      hash,
    });
    assertStaged(stage, files);
    await prepared.discard();
  }
});

test("FINREC03 authenticated IDs resolve arbitrary file order, shared prefixes and identical bytes", async () => {
  const prefix = new Uint8Array(RECOVERY_CHUNK_BYTES).fill(31);
  const longer = new Uint8Array(RECOVERY_CHUNK_BYTES + 7).fill(47);
  longer.set(prefix);
  const files = new Map([
    ["z-longer", longer],
    ["a-prefix", prefix],
    ["A-identical", prefix],
  ]);
  const state = mediaFixture(files);
  for (const ordered of [files, new Map([...files].reverse())]) {
    const bundle = await wireBundle(state, ordered);
    for (const hash of [nativeRecoveryHash, browserRecoveryHash]) {
      const stage = staging();
      const prepared = await prepareRecovery(
        iterable(bundle, 65537),
        password,
        stage.sink,
        "browser",
        { hash },
      );
      assertStaged(stage, files);
      await prepared.discard();
    }
  }
});

test("FINREC03 preserves replacement and deletion history while excluding purged IDs", async () => {
  const original = new Uint8Array([1, 2, 3]),
    variant = new Uint8Array([5, 7]);
  let state = mediaFixture(new Map([["original", original]]));
  const replacement = { ...doc(variant), id: "variant", storageKey: "variant" };
  const record = {
    id: "original",
    permanent: false,
    reason: "Verified smaller copy",
    replacement,
    updatedAt: "2026-01-04T00:00:00.000Z",
  };
  const change = (value: typeof record & { retiredAt?: string; deletedAt?: string }) => {
    state = applyCommand(state, {
      id: `media-${state.revision}`,
      type: "workspace-change",
      expectedRevision: state.revision,
      payload: { kind: "media", value },
    });
  };
  change(record);
  const retired = {
    ...record,
    retiredAt: "2026-01-05T00:00:00.000Z",
    updatedAt: "2026-01-05T00:00:00.000Z",
  };
  change(retired);
  change({
    ...retired,
    deletedAt: "2026-01-06T00:00:00.000Z",
    updatedAt: "2026-01-06T00:00:00.000Z",
  });
  assert.deepEqual(
    recoveryDocuments(state).map((ref) => ref.id),
    ["variant"],
  );
  const bundle = await collect(
    exportRecovery(
      state,
      password,
      async (ref) => {
        assert.equal(ref.id, "variant");
        return iterable(variant);
      },
      options,
    ),
  );
  const stage = staging();
  const prepared = await prepareRecovery(
    iterable(bundle),
    password,
    stage.sink,
    "browser",
    options,
  );
  assert.deepEqual(prepared.state, remapRecoveryState(state, "browser"));
  assert.deepEqual(prepared.state.entries, state.entries);
  assertStaged(stage, new Map([["variant", variant]]));
  await prepared.discard();
  const badStage = staging();
  const outside = await wireBundle(state, new Map([["original", original]]));
  await assert.rejects(
    prepareRecovery(iterable(outside), password, badStage.sink, "server", options),
    /unknown recovery document ID/,
  );
  assert.equal(badStage.aborted, true);
});

test("FINREC03 rejects authenticated duplicate/outside/malformed/missing IDs and corrupt bytes", async () => {
  const files = new Map([
    ["first", new Uint8Array([1, 2, 3])],
    ["second", new Uint8Array([4, 5, 6])],
  ]);
  const state = mediaFixture(files);
  type Frames = { type: number; clear: Uint8Array<ArrayBuffer> }[];
  const edits: ((frames: Frames) => void)[] = [
    (frames) => {
      frames[4]!.clear = frames[2]!.clear;
    },
    (frames) => {
      frames[2]!.clear = new TextEncoder().encode("outside");
    },
    (frames) => {
      frames[2]!.clear = new Uint8Array([0xff]);
    },
    (frames) => {
      frames[2]!.clear = new Uint8Array();
    },
    (frames) => {
      frames.splice(2, 1);
    },
    (frames) => {
      frames.splice(3, 1);
    },
    (frames) => {
      frames[3]!.clear[0] = frames[3]!.clear[0]! ^ 1;
    },
    (frames) => {
      [frames[2]!.clear, frames[4]!.clear] = [frames[4]!.clear, frames[2]!.clear];
    },
  ];
  for (const edit of edits) {
    const stage = staging();
    await assert.rejects(
      prepareRecovery(
        iterable(await wireBundle(state, files, edit)),
        password,
        stage.sink,
        "browser",
        options,
      ),
    );
    assert.equal(stage.aborted, true);
    assert.equal(stage.files.size, 0);
    assert.equal(stage.committed, false);
  }
  const bundle = await wireBundle(state, files);
  const metadata = splitFrames(bundle).find((frame) => frame[4] === 5)!;
  const tampered = bundle.slice();
  const offset =
    32 +
    splitFrames(bundle)
      .slice(0, 2)
      .reduce((n, f) => n + f.length, 0);
  tampered[offset + metadata.length - 1] = tampered[offset + metadata.length - 1]! ^ 1;
  for (const input of [
    tampered,
    bundle.slice(0, -1),
    new Uint8Array(Buffer.concat([bundle, new Uint8Array([0])])),
  ]) {
    const stage = staging();
    await assert.rejects(prepareRecovery(iterable(input), password, stage.sink, "server", options));
    assert.equal(stage.aborted, true);
  }
});

test("real service and OPFS adapters stage FINREC03 files with bounded writes and cleanup", async (context) => {
  const prefix = new Uint8Array(RECOVERY_CHUNK_BYTES).fill(17);
  const longer = new Uint8Array(RECOVERY_CHUNK_BYTES + 9).fill(23);
  longer.set(prefix);
  const files = new Map([
    ["file-a", longer],
    ["file-A", prefix],
    ["same", prefix],
  ]);
  const state = mediaFixture(files);
  const root = await mkdtemp(join(tmpdir(), "tillpool-recovery-adapters-"));
  const documentRoot = join(root, "documents");
  const documents = new DocumentStore(join(root, "documents.json"), documentRoot, undefined, true);
  const service = new RecoveryService(
    {
      async load() {
        return null;
      },
    },
    documents,
    join(root, "data"),
  );
  const originalStorage = Object.getOwnPropertyDescriptor(navigator, "storage");
  const tempFiles = new Map<string, File>();
  let removed = 0,
    opened = 0,
    bytesWritten = 0;
  const directory = {
    async getFileHandle(name: string) {
      return {
        async getFile() {
          return tempFiles.get(name)!;
        },
        async createWritable() {
          opened++;
          const parts: Uint8Array<ArrayBuffer>[] = [];
          return {
            async write(bytes: Uint8Array) {
              assert.ok(bytes.length <= RECOVERY_CHUNK_BYTES);
              bytesWritten += bytes.length;
              parts.push(new Uint8Array(bytes));
            },
            async close() {
              tempFiles.set(name, new File(parts, name));
            },
            async abort() {},
          };
        },
      };
    },
  };
  Object.defineProperty(navigator, "storage", {
    configurable: true,
    value: {
      async getDirectory() {
        return {
          async getDirectoryHandle() {
            return directory;
          },
          async removeEntry() {
            removed++;
            tempFiles.clear();
          },
        };
      },
    },
  });
  context.after(() => {
    if (originalStorage) Object.defineProperty(navigator, "storage", originalStorage);
    else Reflect.deleteProperty(navigator, "storage");
  });
  try {
    const bundle = await collect(
      exportRecovery(state, password, async (doc) => iterable(files.get(doc.id)!), options),
    );
    const discarded = await service.prepare(iterable(bundle, 65537), password);
    await discarded.discard();
    assert.equal((await readdir(documentRoot)).length, 0);
    assert.equal(
      (await readdir(join(root, "data"))).some((name) => name.startsWith("recovery-stage-")),
      false,
    );
    const pending = await service.prepare(iterable(bundle, 65537), password);
    const stageName = (await readdir(join(root, "data"))).find((name) =>
      name.startsWith("recovery-stage-"),
    )!;
    const staged = await readdir(join(root, "data", stageName));
    assert.equal(staged.length, files.size, "each identified file has its own staging file");
    assert.equal(
      (await Promise.all(staged.map((name) => stat(join(root, "data", stageName, name))))).reduce(
        (sum, entry) => sum + entry.size,
        0,
      ),
      [...files.values()].reduce((sum, bytes) => sum + bytes.length, 0),
    );
    await pending.commitDocuments();
    await pending.discard();
    for (const [id, bytes] of files)
      assert.deepEqual(
        await readFile(join(documentRoot, `${createHash("sha256").update(id).digest("hex")}.blob`)),
        Buffer.from(bytes),
      );
    assert.deepEqual(
      (await documents.inventory()).files.map((file) => file.id).sort(),
      [...files.keys()].sort(),
    );
    // Reopening and relocating retain the on-disk layout and case-sensitive public IDs.
    const reopened = new DocumentStore(join(root, "documents.json"), documentRoot);
    const relocated = join(root, "relocated");
    await reopened.configure(relocated);
    const moved = new DocumentStore(join(root, "documents.json"), documentRoot, undefined, true);
    for (const [id, bytes] of files) {
      const download = await moved.download(id);
      const chunks = [];
      for await (const chunk of download.stream) chunks.push(chunk);
      assert.deepEqual(Buffer.concat(chunks), Buffer.from(bytes));
    }
    assert.equal(
      (await readdir(join(root, "data"))).some((name) => name.startsWith("recovery-stage-")),
      false,
    );

    const abandonedSink = await createBrowserRecoverySink(async () => {
      throw new Error("Discarded preview must not publish");
    });
    const abandoned = await prepareRecovery(iterable(bundle), password, abandonedSink, "browser", {
      hash: browserRecoveryHash,
    });
    await abandoned.discard();
    assert.equal(tempFiles.size, 0);
    const published = new Map<string, Uint8Array>();
    const sink = await createBrowserRecoverySink(async (file, doc) => {
      assert.equal(file.name, doc.name);
      assert.equal(file.type, doc.type);
      published.set(doc.id, new Uint8Array(await file.arrayBuffer()));
      return doc;
    });
    opened = 0;
    bytesWritten = 0;
    const preview = await prepareRecovery(iterable(bundle, 65537), password, sink, "browser", {
      hash: browserRecoveryHash,
    });
    assert.equal(opened, files.size);
    assert.equal(
      bytesWritten,
      [...files.values()].reduce((sum, bytes) => sum + bytes.length, 0),
    );
    assert.equal(published.size, 0);
    await preview.commitDocuments();
    await preview.discard();
    assert.deepEqual(published, files);
    assert.equal(tempFiles.size, 0);
    const failed = await createBrowserRecoverySink(async () => {
      throw new Error("must not publish");
    });
    await assert.rejects(
      prepareRecovery(iterable(bundle.slice(0, -1)), password, failed, "browser", {
        hash: browserRecoveryHash,
      }),
    );
    assert.equal(tempFiles.size, 0);
    await assert.rejects(service.prepare(iterable(bundle.slice(0, -1)), password));
    assert.equal(
      (await readdir(join(root, "data"))).some((name) => name.startsWith("recovery-stage-")),
      false,
    );
    // Document-free workspaces use the same current format and staging lifecycle.
    const empty = await exported(fixture());
    const serverEmpty = await service.prepare(iterable(empty), password);
    await serverEmpty.commitDocuments();
    await serverEmpty.discard();
    const emptySink = await createBrowserRecoverySink(async () => {
      throw new Error("No files expected");
    });
    const browserEmpty = await prepareRecovery(iterable(empty), password, emptySink, "browser", {
      hash: browserRecoveryHash,
    });
    await browserEmpty.commitDocuments();
    await browserEmpty.discard();
    for (const format of ["FINREC01", "FINREC02"]) {
      const header = bundle.slice(0, 32);
      header.set(new TextEncoder().encode(format));
      const unsupportedSink = await createBrowserRecoverySink(async () => {
        throw new Error("Unsupported bundles must not publish");
      });
      const previousOpened = opened;
      await assert.rejects(
        prepareRecovery(iterable(header), password, unsupportedSink, "browser", {
          hash: browserRecoveryHash,
        }),
        /Unsupported recovery format/,
      );
      assert.equal(opened, previousOpened, "unsupported bundles must not open document writers");
      assert.equal(tempFiles.size, 0);
    }
    assert.equal(removed, 3);
  } finally {
    service.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("17 MB+ streaming bundle verifies originals, deduplicates historical references and stages before activation", async () => {
  const bytes = new Uint8Array(17 * 1024 * 1024 + 31).fill(157),
    document = doc(bytes),
    state = fixture(document);
  assert.equal(recoveryDocuments(state).length, 1);
  const stream = exportRecovery(
    state,
    password,
    async () => iterable(bytes, 2 * RECOVERY_CHUNK_BYTES + 17),
    options,
  );
  const parts = [];
  for await (const part of stream) {
    assert.ok(part.length <= RECOVERY_CHUNK_BYTES + 25);
    parts.push(part);
  }
  const bundle = new Uint8Array(Buffer.concat(parts)),
    stage = staging();
  const prepared = await prepareRecovery(
    iterable(bundle, 65531),
    password,
    stage.sink,
    "server",
    options,
  );
  assert.deepEqual(prepared.state, state);
  assert.equal(stage.committed, false);
  assert.deepEqual(Buffer.concat(stage.files.get(document.id)!), Buffer.from(bytes));
  await prepared.commitDocuments();
  assert.equal(stage.committed, true);
  await assert.rejects(prepared.commitDocuments(), /no longer/);
  await prepared.discard();
  assert.equal(stage.aborted, true);
});
test("FINREC03 identifies files without media lifecycle history in code-unit order", async () => {
  const files = new Map([
    ["Z-original", new Uint8Array([9, 8, 7])],
    ["a-original", new Uint8Array([1, 2, 3, 4, 5])],
  ]);
  let state = fixture();
  for (const [id, bytes] of [...files].reverse()) {
    const document = { ...doc(bytes), id, storageKey: id };
    state = applyCommand(state, {
      id: `intake-${id}`,
      expectedRevision: state.revision,
      type: "workspace-change",
      payload: {
        kind: "intake",
        value: {
          id: `item-${id}`,
          title: id,
          text: "",
          kind: "expense",
          bookId: "business-a",
          personId: "",
          status: "archived",
          recordedAt: "2026-01-02T00:00:00.000Z",
          transactionIds: [],
          documents: [document],
        },
      },
    });
  }
  assert.deepEqual(
    recoveryDocuments(state).map((d) => d.id),
    ["Z-original", "a-original"],
  );
  const reads: string[] = [];
  const bundle = await collect(
    exportRecovery(
      state,
      password,
      async (d) => {
        reads.push(d.id);
        return iterable(files.get(d.id)!);
      },
      options,
    ),
  );
  assert.equal(new TextDecoder().decode(bundle.subarray(0, 8)), "FINREC03");
  assert.deepEqual(reads, ["Z-original", "a-original"]);
  const stage = staging();
  const prepared = await prepareRecovery(
    iterable(bundle, 19),
    password,
    stage.sink,
    "browser",
    options,
  );
  for (const [id, bytes] of files)
    assert.deepEqual(Buffer.concat(stage.files.get(id)!), Buffer.from(bytes));
  assert.deepEqual(prepared.state.entries, state.entries);
  await prepared.discard();
});

for (const [from, to] of [
  ["server", "browser"],
  ["browser", "server"],
  ["directory", "server"],
] as const) {
  test(`portable restore ${from} -> ${to} preserves immutable metadata and financial history`, async () => {
    const bytes = new Uint8Array([4, 8, 15, 16, 23, 42]),
      state = withDocumentEntries(fixture(doc(bytes, from)));
    const bundle = await exported(state, bytes),
      stage = staging();
    const prepared = await prepareRecovery(iterable(bundle, 19), password, stage.sink, to, options);
    const expected = remapRecoveryState(state, to);
    assert.deepEqual(prepared.state, expected);
    assert.deepEqual(remapRecoveryState(prepared.state, from), state);
    assert.deepEqual(prepared.state.entries, state.entries);
    assert.deepEqual(prepared.state.incomes, state.incomes);
    assert.deepEqual(prepared.state.purchases, state.purchases);
    assert.deepEqual(prepared.state.voids, state.voids);
    const intakeOperations = new Set(state.workspaceChanges.map((c) => c.id));
    assert.deepEqual(
      prepared.state.operations.filter((op) => !intakeOperations.has(op.id)),
      state.operations.filter((op) => !intakeOperations.has(op.id)),
    );
    assert.deepEqual(
      prepared.state.operations.filter((op) => op.id === "income-1"),
      state.operations.filter((op) => op.id === "income-1"),
    );
    assert.deepEqual(prepared.documents[0], { ...doc(bytes, from), location: to });
    assert.deepEqual(validateState(prepared.state), prepared.state);
    await prepared.discard();
  });
}
test("complete recovery retains text-only document entries and correction commands", async () => {
  const state = withDocumentEntries(fixture());
  for (const location of ["server", "browser", "directory"] as const)
    assert.deepEqual(remapRecoveryState(state, location), state);
  const stage = staging();
  const prepared = await prepareRecovery(
    iterable(await exported(state)),
    password,
    stage.sink,
    "browser",
    options,
  );
  assert.deepEqual(prepared.state, state);
  await prepared.discard();
});

test("missing, short, oversized and corrupt originals cannot produce a finalized bundle", async () => {
  const bytes = new Uint8Array([1, 2, 3]),
    state = fixture(doc(bytes));
  for (const original of [
    new Uint8Array(),
    bytes.slice(0, 2),
    new Uint8Array([1, 2, 3, 4]),
    new Uint8Array([9, 8, 7]),
  ])
    await assert.rejects(exported(state, original), /Original/);
  await assert.rejects(
    collect(
      exportRecovery(
        state,
        password,
        async () => {
          throw new Error("Missing original");
        },
        options,
      ),
    ),
    /Missing original/,
  );
});

test("wrong passphrase, tampered header/data, truncation, missing footer, extra and duplicate frames abort staging", async () => {
  const bytes = new Uint8Array(RECOVERY_CHUNK_BYTES + 7).fill(32),
    state = fixture(doc(bytes));
  const original = await exported(state, bytes),
    frames = splitFrames(original);
  const tampered = original.slice();
  tampered[100] = tampered[100]! ^ 1;
  const header = original.slice();
  header[31] = header[31]! ^ 1;
  const invalidLength = original.slice();
  new DataView(invalidLength.buffer).setUint32(32, 0xffffffff);
  const wrongIndex = original.slice();
  new DataView(wrongIndex.buffer).setUint32(37, 1);
  const cases = [
    original.subarray(0, 10),
    original.subarray(0, original.length - 1),
    original.subarray(0, original.length - frames.at(-1)!.length),
    rebuild(original, frames.slice(0, -2)),
    rebuild(original, [...frames, frames.at(-1)!]),
    rebuild(original, [frames[0]!, frames[0]!, ...frames.slice(1)]),
    rebuild(original, [frames[0]!, frames[1]!, frames[3]!, frames[2]!, ...frames.slice(4)]),
    new Uint8Array(Buffer.concat([original, new Uint8Array([0])])),
    tampered,
    header,
    invalidLength,
    wrongIndex,
  ];
  for (const input of cases) {
    const stage = staging();
    await assert.rejects(
      prepareRecovery(iterable(input, 65537), password, stage.sink, "browser", options),
    );
    assert.equal(stage.committed, false);
    assert.equal(stage.aborted, true);
    assert.equal(stage.files.size, 0);
  }
  const stage = staging();
  await assert.rejects(
    prepareRecovery(iterable(original), "wrong backup passphrase", stage.sink, "server", options),
    /Could not unlock/,
  );
  assert.equal(stage.aborted, true);
});

test("authenticated malicious document plaintext still fails SHA-256 before activation", async () => {
  const bytes = new Uint8Array([10, 20, 30]),
    bundle = await exported(fixture(doc(bytes)), bytes),
    frames = splitFrames(bundle);
  const header = bundle.slice(0, 32),
    target = frames.findIndex((frame) => frame[4] === 2),
    frame = frames[target]!;
  const prefix = frame.slice(0, 9),
    iv = new Uint8Array(12);
  iv.set(header.subarray(24));
  new DataView(iv.buffer).setUint32(8, new DataView(prefix.buffer).getUint32(5));
  const additionalData = new Uint8Array(Buffer.concat([header, prefix]));
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: header.slice(8, 24), iterations: 600000, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const replacement = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData },
      key,
      new Uint8Array([11, 20, 30]),
    ),
  );
  frames[target] = new Uint8Array(Buffer.concat([prefix, replacement]));
  const stage = staging();
  await assert.rejects(
    prepareRecovery(iterable(rebuild(bundle, frames)), password, stage.sink, "server", options),
    /checksum/,
  );
  assert.equal(stage.aborted, true);
});

test("current ledger-only encrypted backups coexist with FINREC03, including document-free workspaces", async () => {
  const state = fixture(),
    ledger = await encryptBackup(state, password);
  assert.equal(JSON.parse(ledger).iterations, 600000);
  assert.deepEqual(await decryptBackup(ledger, password), state);
  const bundle = await exported(state),
    stage = staging();
  assert.equal(new TextDecoder().decode(bundle.subarray(0, 8)), "FINREC03");
  assert.deepEqual(
    splitFrames(bundle).map((frame) => frame[4]),
    [1, 4, 3],
  );
  const prepared = await prepareRecovery(
    iterable(bundle),
    password,
    stage.sink,
    "browser",
    options,
  );
  assert.deepEqual(prepared.state, state);
  assert.equal(prepared.documents.length, 0);
  await prepared.discard();
  const wrong = staging();
  await assert.rejects(
    prepareRecovery(
      iterable(new TextEncoder().encode(ledger)),
      password,
      wrong.sink,
      "server",
      options,
    ),
    /complete Tillpool FINREC03/,
  );
  await assert.rejects(decryptBackup(new TextDecoder().decode(bundle), password));
});

test("ledger-only backups reject the retired 310000-iteration format before decryption", async () => {
  const state = fixture();
  const envelope = JSON.parse(await encryptBackup(state, password));
  const salt = new Uint8Array(Buffer.from(envelope.salt, "base64"));
  const iv = new Uint8Array(Buffer.from(envelope.iv, "base64"));
  const encode = new TextEncoder();
  const material = await crypto.subtle.importKey("raw", encode.encode(password), "PBKDF2", false, [
    "deriveKey",
  ]);
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 310000, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encode.encode("tillpool-backup:1") },
    key,
    encode.encode(JSON.stringify(state)),
  );
  envelope.iterations = 310000;
  envelope.data = Buffer.from(encrypted).toString("base64");
  await assert.rejects(
    decryptBackup(JSON.stringify(envelope), password),
    /Unsupported backup format/,
  );
});

async function upload(store: DocumentStore, document: DocumentRef, bytes: Uint8Array) {
  await store.start(document);
  for (let offset = 0; offset < bytes.length; offset += DOCUMENT_CHUNK_BYTES)
    await store.append(document.id, offset, bytes.slice(offset, offset + DOCUMENT_CHUNK_BYTES));
  await store.finish(document.id);
}

test("service stages and verifies every original before activation; collisions retain existing evidence", async () => {
  const root = await mkdtemp(join(tmpdir(), "tillpool-recovery-stage-"));
  const bytes = new Uint8Array([1, 3, 5]),
    document = doc(bytes),
    state = fixture(document);
  const documents = new DocumentStore(join(root, "documents.json"), join(root, "documents"));
  const service = new RecoveryService(
    {
      async load() {
        return null;
      },
    },
    documents,
    join(root, "data"),
  );
  try {
    const prepared = await service.prepare(iterable(await exported(state, bytes)), password);
    assert.equal((await readdir(join(root, "documents"))).length, 0);
    await prepared.commitDocuments();
    assert.deepEqual(
      await readFile(join(root, "documents", `${document.id}.blob`)),
      Buffer.from(bytes),
    );
    await prepared.discard();
    assert.equal(
      (await readdir(join(root, "data"))).filter((name) => name.startsWith("recovery-stage-"))
        .length,
      0,
    );
    // Metadata collision must never overwrite an original.
    const different = { ...document, name: "Changed filename.pdf" };
    const collision = await service.prepare(
      iterable(await exported(fixture(different), bytes)),
      password,
    );
    await assert.rejects(collision.commitDocuments(), /another file/);
    await collision.discard();
    assert.deepEqual(
      await readFile(join(root, "documents", `${document.id}.blob`)),
      Buffer.from(bytes),
    );
    // Matching metadata is insufficient when a completed original was changed on disk.
    const altered = new Uint8Array([9, 9, 9]);
    await writeFile(join(root, "documents", `${document.id}.blob`), altered);
    const damagedDestination = await service.prepare(
      iterable(await exported(state, bytes)),
      password,
    );
    await assert.rejects(damagedDestination.commitDocuments(), /differs/);
    await damagedDestination.discard();
    assert.deepEqual(
      await readFile(join(root, "documents", `${document.id}.blob`)),
      Buffer.from(altered),
    );
    const bad = await exported(state, bytes);
    await assert.rejects(service.prepare(iterable(bad.subarray(0, bad.length - 1)), password));
    assert.equal(
      (await readdir(join(root, "data"))).filter((name) => name.startsWith("recovery-stage-"))
        .length,
      0,
    );
  } finally {
    service.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("native recovery resumes arbitrary verified prefixes and preserves mismatched partial originals", async () => {
  const root = await mkdtemp(join(tmpdir(), "tillpool-recovery-prefix-"));
  const bytes = Uint8Array.from({ length: 70003 }, (_, i) => i % 251),
    document = doc(bytes),
    bundle = await exported(fixture(document), bytes);
  try {
    for (const prefixLength of [2, 65537]) {
      for (const corrupt of [false, true]) {
        const directory = join(root, `${prefixLength}-${corrupt}`),
          documents = new DocumentStore(
            join(directory, "documents.json"),
            join(directory, "documents"),
          ),
          service = new RecoveryService(
            {
              async load() {
                return null;
              },
            },
            documents,
            join(directory, "data"),
          );
        try {
          const prefix = bytes.slice(0, prefixLength);
          if (corrupt) prefix[0] = 255;
          await documents.start(document);
          await documents.append(document.id, 0, prefix);
          const prepared = await service.prepare(iterable(bundle), password);
          if (corrupt) {
            await assert.rejects(prepared.commitDocuments(), /differs/);
            assert.deepEqual(
              await readFile(join(directory, "documents", `${document.id}.part`)),
              Buffer.from(prefix),
            );
            assert.deepEqual(await documents.start(document), {
              offset: prefixLength,
              complete: false,
            });
            await assert.rejects(stat(join(directory, "documents", `${document.id}.blob`)), {
              code: "ENOENT",
            });
          } else {
            await prepared.commitDocuments();
            assert.deepEqual(
              await readFile(join(directory, "documents", `${document.id}.blob`)),
              Buffer.from(bytes),
            );
            assert.deepEqual(await documents.start(document), {
              offset: bytes.length,
              complete: true,
            });
          }
          await prepared.discard();
        } finally {
          service.close();
        }
      }
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("service schedules are opt-in, secrets stay private, retention is scoped, failures preserve previous backups", async () => {
  const root = await mkdtemp(join(tmpdir(), "tillpool-recovery-schedule-"));
  const bytes = new Uint8Array([2, 4, 6]),
    document = doc(bytes),
    state = fixture(document);
  const documents = new DocumentStore(join(root, "documents.json"), join(root, "documents"));
  const data = join(root, "data"),
    backups = join(root, "backups");
  const storage = {
    async load() {
      return { slotId: "slot-1", state };
    },
  };
  const service = new RecoveryService(storage, documents, data);
  let restarted: RecoveryService | undefined;
  try {
    assert.equal((await service.status()).enabled, false);
    assert.equal((await service.status()).hasPassphrase, false);
    await assert.rejects(service.backupNow(), /Configure/);
    await assert.rejects(service.configure({ enabled: true }), /passphrase/);
    await assert.rejects(service.configure({ intervalHours: 0 }), /interval/);
    await assert.rejects(service.configure({ retention: 0 }), /Keep/);
    await assert.rejects(service.configure({ directory: "relative" }), /absolute/);
    await assert.rejects(service.configure({ passphrase: "short" }), /passphrase/);
    await assert.rejects(
      service.configure({
        enabled: true,
        passphrase: password,
        directory: join(root, "documents", "backups"),
      }),
      /separate/,
    );
    const status = await service.configure({
      directory: backups,
      passphrase: password,
      retention: 1,
      intervalHours: 2,
      enabled: true,
    });
    assert.ok(status.nextBackupAt);
    assert.equal(status.hasPassphrase, true);
    assert.equal(JSON.stringify(status).includes(password), false);
    assert.equal("passphrase" in status, false);
    // Windows protects this with the user profile ACL; POSIX mode bits do not model its ACL.
    if (process.platform !== "win32")
      assert.equal((await stat(join(data, "recovery-config.json"))).mode & 0o777, 0o600);
    await upload(documents, document, bytes);
    await writeFile(join(backups, "unrelated.tillrec"), "Retain unrelated file");
    await writeFile(join(backups, "other-service.tillrec.part"), "Retain unrelated part");
    const first = await service.backupNow();
    assert.ok((await stat(first)).size > 0);
    const privateConfig = JSON.parse(await readFile(join(data, "recovery-config.json"), "utf8"));
    const ignoredLink = join(
      backups,
      `tillpool-recovery-${privateConfig.owner}-1-${randomUUID()}.tillrec`,
    );
    const ignoredDirectory = join(
      backups,
      `tillpool-recovery-${privateConfig.owner}-2-${randomUUID()}.tillrec`,
    );
    const foreignBackup = join(
      backups,
      `tillpool-recovery-${randomUUID()}-3-${randomUUID()}.tillrec`,
    );
    await symlink(join(backups, "unrelated.tillrec"), ignoredLink);
    await mkdir(ignoredDirectory);
    await writeFile(join(ignoredDirectory, "keep.txt"), "Keep nested files");
    await writeFile(foreignBackup, "Keep another service's backup");
    const second = await service.backupNow();
    await assert.rejects(stat(first), { code: "ENOENT" });
    assert.ok((await stat(second)).size > 0);
    assert.equal((await readdir(backups)).filter((name) => name.endsWith(".part")).length, 1);
    // Same-size corruption passes DocumentStore metadata checks but must fail bundle hashing.
    await writeFile(join(root, "documents", `${document.id}.blob`), new Uint8Array([9, 9, 9]));
    await assert.rejects(service.backupNow(), /Original missing or corrupt/);
    assert.ok((await stat(second)).size > 0);
    assert.match((await service.status()).lastError!, /corrupt/);
    assert.equal((await readdir(backups)).length, 6);
    assert.equal(await readFile(ignoredLink, "utf8"), "Retain unrelated file");
    assert.equal(await readFile(join(ignoredDirectory, "keep.txt"), "utf8"), "Keep nested files");
    assert.equal(await readFile(foreignBackup, "utf8"), "Keep another service's backup");
    assert.equal(
      await readFile(join(backups, "unrelated.tillrec"), "utf8"),
      "Retain unrelated file",
    );
    service.close();
    restarted = new RecoveryService(storage, documents, data);
    const after = await restarted.status();
    assert.equal(after.enabled, true);
    assert.equal(after.hasPassphrase, true);
    assert.ok(after.nextBackupAt);
    assert.ok(after.lastSuccessfulAt);
    // Losing a mounted destination must never prevent disabling its schedule.
    await rm(backups, { recursive: true });
    await writeFile(backups, "Destination is no longer a directory");
    await assert.rejects(restarted.backupNow(), { code: "EEXIST" });
    const disabled = await restarted.configure({ enabled: false, passphrase: "" });
    assert.equal(disabled.enabled, false);
    assert.equal(disabled.hasPassphrase, false);
    assert.equal(disabled.nextBackupAt, null);
    const persisted = JSON.parse(await readFile(join(data, "recovery-config.json"), "utf8"));
    assert.equal(persisted.enabled, false);
    await assert.rejects(restarted.backupNow(), /Configure/);
  } finally {
    service.close();
    restarted?.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("recurring timer performs encrypted backup and restart resumes the persisted schedule", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "tillpool-recovery-timer-"));
  context.mock.timers.enable({
    apis: ["Date", "setTimeout"],
    now: Date.parse("2026-10-19T12:00:00.000Z"),
  });
  let loads = 0;
  const state = fixture(),
    documents = new DocumentStore(join(root, "documents.json"), join(root, "documents"));
  const storage = {
    async load() {
      loads++;
      return { slotId: "slot-1", state };
    },
  };
  const data = join(root, "data"),
    backups = join(root, "backups");
  const service = new RecoveryService(storage, documents, data);
  let restarted: RecoveryService | undefined;
  try {
    const configured = await service.configure({
      enabled: true,
      directory: backups,
      passphrase: password,
      intervalHours: 1,
    });
    assert.equal(configured.nextBackupAt, "2026-10-19T13:00:00.000Z");
    context.mock.timers.tick(3600000);
    await Promise.resolve();
    // This serialized no-op settings update waits for the timer's one backup to finish.
    const completed = await service.configure({});
    assert.equal(loads, 1);
    assert.equal(completed.lastSuccessfulAt, "2026-10-19T13:00:00.000Z");
    assert.equal(completed.nextBackupAt, "2026-10-19T14:00:00.000Z");
    service.close();
    context.mock.timers.tick(1800000);
    restarted = new RecoveryService(storage, documents, data);
    assert.equal((await restarted.status()).nextBackupAt, "2026-10-19T14:00:00.000Z");
    context.mock.timers.tick(1800000);
    await Promise.resolve();
    const resumed = await restarted.configure({});
    assert.equal(loads, 2);
    assert.equal(resumed.lastSuccessfulAt, "2026-10-19T14:00:00.000Z");
    assert.equal((await readdir(backups)).filter((name) => name.endsWith(".tillrec")).length, 2);
    restarted.close();
    context.mock.timers.tick(7200000);
    await Promise.resolve();
    assert.equal(loads, 2);
  } finally {
    service.close();
    restarted?.close();
    context.mock.timers.reset();
    await rm(root, { recursive: true, force: true });
  }
});

test("recovery publication rejects concurrent commits and disposal waits for in-flight writes", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let commits = 0,
    aborts = 0;
  const prepared = await prepareRecovery(
    iterable(await exported(fixture())),
    password,
    {
      async begin() {
        throw new Error("No documents expected");
      },
      async commit() {
        commits++;
        await gate;
      },
      async abort() {
        aborts++;
      },
    },
    "browser",
    options,
  );
  const committing = prepared.commitDocuments();
  await Promise.resolve();
  await assert.rejects(prepared.commitDocuments(), /no longer/);
  const discarded = prepared.discard();
  assert.equal(aborts, 0);
  release();
  await committing;
  await discarded;
  await prepared.discard();
  assert.equal(commits, 1);
  assert.equal(aborts, 1);
  await assert.rejects(prepared.commitDocuments(), /no longer/);
});

test("staging write errors abort isolated files without publishing", async () => {
  const bytes = new Uint8Array([17, 19]),
    bundle = await exported(fixture(doc(bytes)), bytes);
  let aborted = false,
    committed = false;
  await assert.rejects(
    prepareRecovery(
      iterable(bundle),
      password,
      {
        async begin() {
          return {
            async write() {
              throw new Error("Disk full");
            },
            async finish() {},
          };
        },
        async commit() {
          committed = true;
        },
        async abort() {
          aborted = true;
        },
      },
      "browser",
      options,
    ),
    /Disk full/,
  );
  assert.equal(aborted, true);
  assert.equal(committed, false);
});

test("document-free FINREC03 previews need no OPFS, while originals still require disk staging", async (context) => {
  const descriptor = Object.getOwnPropertyDescriptor(navigator, "storage");
  Object.defineProperty(navigator, "storage", { configurable: true, value: {} });
  context.after(() => {
    if (descriptor) Object.defineProperty(navigator, "storage", descriptor);
    else Reflect.deleteProperty(navigator, "storage");
  });
  const state = fixture(),
    bytes = await exported(state);
  const publish = async () => {
    throw new Error("Document-free preview must not publish files");
  };
  const sink = await createBrowserRecoverySink(publish);
  const preview = await prepareRecovery(iterable(bytes), password, sink, "browser", options);
  assert.deepEqual(preview.state, state);
  await preview.commitDocuments();
  await preview.discard();
  await preview.discard();
  const files = await createBrowserRecoverySink(publish);
  await assert.rejects(files.begin(doc(new Uint8Array([1]))), /Streaming restore requires/);
  await files.abort();
  const unsupported = bytes.slice();
  unsupported.set(new TextEncoder().encode("FINREC02"));
  await assert.rejects(
    prepareRecovery(
      iterable(unsupported),
      password,
      await createBrowserRecoverySink(publish),
      "browser",
      options,
    ),
    /Unsupported recovery format/,
  );
});

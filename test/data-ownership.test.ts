import assert from "node:assert/strict";
import { test } from "node:test";
import { checksum, makeReceipt } from "../src/shared/backup.js";
import { applyCommand, createState, type State } from "../src/shared/domain.js";
import { compareTransfer, transferSummary } from "../src/shared/data-transfer.js";
import { EXPORT_TYPES, exportCsv } from "../src/shared/exports.js";
import { createOwnershipArchive } from "../src/shared/ownership-archive.js";
import { remapRecoveryState } from "../src/shared/recovery.js";
import { streamTarArchive, tarHeader } from "../src/shared/tar.js";
import { nativeRecoveryHash } from "../src/server/recovery.js";
import { canonical } from "../src/shared/validation.js";
import type { DocumentRef } from "../src/shared/workspace.js";

const at = "2026-11-01T12:00:00.000Z";
const initial = () =>
  createState(
    {
      name: "Synthetic portable household",
      people: ["Alex"],
      businesses: [{ name: "Studio", owner: "Alex", balance: "50", cardBalance: "0" }],
      mainBalance: "100",
      mainCardBalance: "0",
    },
    "portable-household",
    at,
  );
const expense = (state: State, id: string, amount = "12.34") =>
  applyCommand(state, {
    id,
    expectedRevision: state.revision,
    type: "personal-expense",
    payload: {
      date: "2026-11-01",
      amount,
      payee: "Synthetic grocer",
      category: "Groceries",
      fundingAccountId: "household.bank",
      memo: "",
    },
  });
async function* bytes(value: Uint8Array) {
  yield value;
}
async function collect(stream: AsyncIterable<Uint8Array>) {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    assert.ok(chunk.length <= 1024 * 1024, "Export output must stay bounded");
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}
function untar(archive: Buffer) {
  const files = new Map<string, Buffer>();
  let offset = 0;
  while (archive[offset]) {
    const header = archive.subarray(offset, offset + 512);
    const name = header.subarray(0, 100).toString().replace(/\0.*$/, "");
    const size = parseInt(header.subarray(124, 136).toString(), 8);
    const checksumValue = parseInt(header.subarray(148, 156).toString(), 8);
    assert.equal(header.subarray(257, 263).toString(), "ustar\0");
    assert.equal(
      checksumValue,
      header.reduce((sum, byte, i) => sum + (i >= 148 && i < 156 ? 32 : byte), 0),
    );
    assert.equal(files.has(name), false);
    files.set(name, archive.subarray(offset + 512, offset + 512 + size));
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  assert.deepEqual(archive.subarray(offset), Buffer.alloc(1024));
  return files;
}
async function fixture() {
  const original = new TextEncoder().encode("Synthetic original statement\n");
  const doc: DocumentRef = {
    id: "original",
    name: "../../Original résumé.txt",
    type: "text/plain",
    size: original.length,
    sha256: await checksum(original),
    location: "server",
    storageKey: "original",
  };
  let state = initial();
  const receipt = await makeReceipt(
    new File(["Synthetic receipt"], "receipt.txt", { type: "text/plain" }),
    "receipt",
  );
  state = applyCommand(state, {
    id: "purchase",
    expectedRevision: state.revision,
    type: "purchase",
    payload: {
      bookId: "business-a",
      date: "2026-11-01",
      payee: "=formula-like source",
      total: "1.25",
      businessPercent: "100",
      category: "Supplies",
      fundingAccountId: "household.bank",
      memo: "Full source text retained",
      receipt,
    },
  });
  const csv = "Date,Description,Amount,ID\n2026-11-01,Synthetic bank source,-1.25,S1\n";
  state = applyCommand(state, {
    id: "bank-import",
    expectedRevision: state.revision,
    type: "import-file",
    payload: {
      accountId: "household.bank",
      fileName: "statement.csv",
      sourceText: csv,
      sha256: await checksum(new TextEncoder().encode(csv)),
      mapping: {
        delimiter: ",",
        dateColumn: 0,
        descriptionColumn: 1,
        amountColumn: 2,
        increaseColumn: 2,
        decreaseColumn: 3,
        idColumn: 3,
        dateFormat: "iso",
        amountMode: "signed",
        sign: "increase-positive",
      },
      recordedAt: at,
    },
  });
  const item = {
    id: "inbox",
    title: "Archived supporting original",
    text: "Retained notes",
    kind: "expense" as const,
    bookId: "business-a",
    personId: "",
    documents: [doc],
    status: "new" as const,
    recordedAt: at,
    transactionIds: [],
  };
  state = applyCommand(state, {
    id: "intake",
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: { kind: "intake", value: item },
  });
  state = applyCommand(state, {
    id: "archive",
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: { kind: "intake", value: { ...item, status: "archived" } },
  });
  return { state, original, doc, csv, receipt };
}

test("transfer comparison identifies equal-revision forks, missing edits and different households", () => {
  const base = initial(),
    left = expense(base, "left"),
    right = expense(base, "right");
  assert.deepEqual(compareTransfer(null, base), { kind: "empty", localOnly: 0, incomingOnly: 0 });
  assert.deepEqual(compareTransfer(base, base), { kind: "same", localOnly: 0, incomingOnly: 0 });
  assert.deepEqual(compareTransfer(left, base), { kind: "changed", localOnly: 1, incomingOnly: 0 });
  assert.deepEqual(compareTransfer(base, left), { kind: "changed", localOnly: 0, incomingOnly: 1 });
  assert.equal(left.revision, right.revision);
  assert.deepEqual(compareTransfer(left, right), {
    kind: "changed",
    localOnly: 1,
    incomingOnly: 1,
  });
  assert.deepEqual(compareTransfer(left, expense(base, "left", "15")), {
    kind: "changed",
    localOnly: 1,
    incomingOnly: 1,
  });
  assert.equal(compareTransfer(left, { ...right, id: "other-household" }).kind, "different");
});

test("cross-edition remapping preserves comparison and historical file counts", async () => {
  const { state, original } = await fixture();
  const browser = remapRecoveryState(state, "browser");
  assert.deepEqual(compareTransfer(state, browser), {
    kind: "same",
    localOnly: 0,
    incomingOnly: 0,
  });
  assert.deepEqual(compareTransfer(browser, remapRecoveryState(state, "directory")), {
    kind: "same",
    localOnly: 0,
    incomingOnly: 0,
  });
  assert.equal(transferSummary(state).files, 1);
  assert.equal(transferSummary(state).bytes, original.length);
});

test("open archive contains complete JSON, all CSVs, historical originals and extracted source bytes with verified manifest", async () => {
  const { state, original, doc, csv, receipt } = await fixture();
  const before = canonical(state);
  const archive = createOwnershipArchive(
    state,
    async (ref) => {
      assert.equal(ref.id, doc.id);
      return bytes(original);
    },
    { hash: nativeRecoveryHash },
    at,
  );
  const output = await collect(archive.stream),
    files = untar(output);
  assert.equal(output.length, archive.estimatedBytes);
  assert.deepEqual(JSON.parse(files.get("workspace.json")!.toString()), state);
  for (const type of EXPORT_TYPES)
    assert.equal(files.get(`csv/${type}.csv`)!.toString(), exportCsv(state, type));
  const manifest = JSON.parse(files.get("manifest.json")!.toString());
  assert.equal(manifest.format, "tillpool-open-archive");
  assert.equal(manifest.workspace.revision, state.revision);
  assert.equal(manifest.members.length, files.size - 1);
  for (const member of manifest.members) {
    assert.ok(!member.path.split("/").includes(".."));
    const content = files.get(member.path)!;
    assert.equal(content.length, member.size);
    assert.equal(await checksum(new Uint8Array(content)), member.sha256);
    if (member.kind === "document") {
      assert.equal(member.originalName, doc.name);
      assert.deepEqual(content, Buffer.from(original));
    }
    if (member.kind === "import") assert.equal(content.toString(), csv);
    if (member.kind === "receipt") assert.equal(member.sha256, receipt.sha256);
  }
  assert.equal(canonical(state), before);
  assert.match(files.get("README.txt")!.toString(), /UNENCRYPTED/);
  assert.match(files.get("csv/transactions.csv")!.toString(), /'=formula-like source/);
});

test("open archive refuses missing, altered, short and oversized originals without a completed manifest", async () => {
  const { state, original } = await fixture();
  for (const source of [
    async () => {
      throw Error("Original unavailable");
    },
    async () => bytes(new Uint8Array(original.length)),
    async () => bytes(original.subarray(1)),
    async () => bytes(new Uint8Array(original.length + 1)),
  ]) {
    const archive = createOwnershipArchive(state, source, { hash: nativeRecoveryHash }, at);
    await assert.rejects(collect(archive.stream), /unavailable|corrupt|size mismatch/);
  }
});

test("open archive snapshots the source and refuses damaged embedded evidence", async () => {
  const { state } = await fixture();
  const archive = createOwnershipArchive(
    state,
    async () => bytes(new TextEncoder().encode("Synthetic original statement\n")),
    { hash: nativeRecoveryHash },
    at,
  );
  const originalName = state.name;
  state.name = "Later change";
  const files = untar(await collect(archive.stream));
  assert.equal(JSON.parse(files.get("workspace.json")!.toString()).name, originalName);
  state.receipts[0]!.data = btoa("X".repeat(state.receipts[0]!.size));
  await assert.rejects(
    async () =>
      collect(
        createOwnershipArchive(
          state,
          async () => bytes(new Uint8Array()),
          { hash: nativeRecoveryHash },
          at,
        ).stream,
      ),
    /checksum|size/i,
  );
});

test("streaming TAR rejects unsafe names, duplicates and inaccurate lengths", async () => {
  for (const name of ["../escape", "/absolute", "a/./b", "a//b", "a/../../b", "a\\b"])
    assert.throws(() => tarHeader(name, 1), /filename/);
  assert.throws(() => tarHeader("file", -1), /size/);
  for (const sizes of [
    [0, 1],
    [2, 1],
  ]) {
    const members = (async function* () {
      yield { name: "file", size: sizes[0]!, content: bytes(new Uint8Array(sizes[1]!)) };
    })();
    await assert.rejects(collect(streamTarArchive(members)), /size mismatch/);
  }
  const duplicates = (async function* () {
    for (let i = 0; i < 2; i++) yield { name: "file", size: 0, content: bytes(new Uint8Array()) };
  })();
  await assert.rejects(collect(streamTarArchive(duplicates)), /Duplicate/);
  const large = new Uint8Array(3 * 1024 * 1024 + 3);
  const members = (async function* () {
    yield { name: "large.bin", size: large.length, content: bytes(large) };
  })();
  assert.deepEqual(
    untar(await collect(streamTarArchive(members))).get("large.bin"),
    Buffer.from(large),
  );
});

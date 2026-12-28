import { once } from "node:events";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rename, rm, rmdir, readFile, writeFile } from "node:fs/promises";
import { buffer } from "node:stream/consumers";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { DocumentStore, DOCUMENT_CHUNK_BYTES } from "../src/server/documents.js";
import { type DocumentRef } from "../src/shared/workspace.js";
import { createState, applyCommand } from "../src/shared/domain.js";
import { exportCsv } from "../src/shared/exports.js";
function document(bytes: Uint8Array): DocumentRef {
  return {
    id: "test-file",
    storageKey: "test-file",
    name: "invoice.pdf",
    type: "application/pdf",
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    location: "server",
  };
}
test("large document chunks resume, retry exactly, verify, survive restart and relocate without losing originals", async () => {
  const path = await mkdtemp(join(tmpdir(), "tillpool-docs-"));
  try {
    const config = join(path, "config.json"),
      root = join(path, "original"),
      store = new DocumentStore(config, root),
      bytes = new Uint8Array(17 * 1024 * 1024 + 3).fill(123),
      doc = document(bytes);
    await store.settings();
    await writeFile(join(root, "test-file.part"), new Uint8Array(), { mode: 0o600 });
    assert.deepEqual(await store.start(doc), { offset: 0, complete: false });
    await store.append(doc.id, 0, bytes.slice(0, DOCUMENT_CHUNK_BYTES));
    assert.deepEqual(await store.start(doc), { offset: DOCUMENT_CHUNK_BYTES, complete: false });
    await store.append(doc.id, 0, bytes.slice(0, DOCUMENT_CHUNK_BYTES));
    await assert.rejects(store.append(doc.id, 0, new Uint8Array(5)), /differs/);
    await assert.rejects(store.finish(doc.id), /incomplete/);
    for (let i = DOCUMENT_CHUNK_BYTES; i < bytes.length; i += DOCUMENT_CHUNK_BYTES)
      await store.append(doc.id, i, bytes.slice(i, i + DOCUMENT_CHUNK_BYTES));
    assert.deepEqual(await store.finish(doc.id), doc);
    await store.verify(doc);
    const second = new DocumentStore(config, root);
    await second.verify(doc);
    const next = join(path, "moved");
    await mkdir(next);
    await writeFile(join(next, "unrelated.json"), "{}");
    await assert.rejects(second.configure(next), /empty document directory/);
    assert.equal((await second.settings()).directory, root);
    assert.equal(await readFile(join(next, "unrelated.json"), "utf8"), "{}");
    await rm(join(next, "unrelated.json"));
    await second.configure(next);
    assert.equal((await second.settings()).directory, next);
    assert.deepEqual(await readFile(join(root, "test-file.blob")), Buffer.from(bytes));
    const restored = new DocumentStore(config, root);
    const { stream } = await restored.download(doc.id);
    let size = 0;
    for await (const c of stream) size += c.length;
    assert.equal(size, bytes.length);
    await assert.rejects(restored.start({ ...doc, name: "different.pdf" }), /another file/);
    await assert.rejects(restored.cancel(doc.id), /retained/);
  } finally {
    await rm(path, { recursive: true, force: true });
  }
});
test("a failed permanent deletion keeps the original available", async () => {
  const path = await mkdtemp(join(tmpdir(), "tillpool-docs-failed-purge-"));
  try {
    const root = join(path, "docs"),
      store = new DocumentStore(join(path, "config.json"), root),
      bytes = new Uint8Array([4, 5, 6]),
      doc = document(bytes);
    await store.start(doc);
    await store.append(doc.id, 0, bytes);
    await store.finish(doc.id);
    // A directory in place of the original makes removal fail after the checks have passed.
    const original = join(root, `${doc.id}.blob`);
    await assert.rejects(
      store.purge(doc, async (remove) => {
        await rename(original, `${original}.held`);
        await mkdir(original);
        return remove();
      }),
    );
    await rmdir(original);
    await rename(`${original}.held`, original);
    const { stream } = await store.download(doc.id);
    assert.deepEqual(new Uint8Array(await buffer(stream)), bytes);
    assert.equal(await store.purge(doc, async (remove) => remove()), doc.size);
    await assert.rejects(store.download(doc.id), /permanently deleted/);
  } finally {
    await rm(path, { recursive: true, force: true });
  }
});
test("document checksums, invalid IDs, gaps and administrator storage policy are enforced", async () => {
  const path = await mkdtemp(join(tmpdir(), "tillpool-docs-validation-"));
  try {
    const root = join(path, "docs"),
      store = new DocumentStore(join(path, "config.json"), root, root),
      bytes = new Uint8Array([1, 2, 3]),
      doc = document(bytes);
    await store.start({ ...doc, sha256: "0".repeat(64) });
    await assert.rejects(store.append(doc.id, 1, bytes.slice(0, 1)), /earlier/);
    await store.append(doc.id, 0, bytes);
    await assert.rejects(store.finish(doc.id), /checksum/);
    await assert.rejects(store.start({ ...doc, id: "../escape", storageKey: "../escape" }), /ID/);
    await assert.rejects(store.configure(join(path, "new")), /administrator/);
    await store.cancel(doc.id);
  } finally {
    await rm(path, { recursive: true, force: true });
  }
});
test("transaction and document CSVs preserve exact amounts, statuses, notes, and formula-safe text", () => {
  let s = createState(
    {
      people: ["Alex", "Sam"],
      businesses: [
        { name: "Studio", owner: "Alex", balance: "0", cardBalance: "0" },
        { name: "Shop", owner: "Sam", balance: "0", cardBalance: "0" },
      ],

      name: "Home",

      mainBalance: "0",
      mainCardBalance: "0",
    },
    "csv",
    "2026-01-01T00:00:00.000Z",
  );
  s = applyCommand(s, {
    id: "test-income",
    expectedRevision: s.revision,
    type: "income",
    payload: {
      bookId: "business-a",
      date: "2026-01-02",
      payer: '=HYPERLINK("danger")',
      gross: "12.34",
      fees: "0.01",
      category: "Services",
      channel: "Other",
      reference: "",
      memo: "line one\nline two",
      destinationAccountId: "business-a.bank",
    },
  });
  const csv = exportCsv(s, "transactions");
  assert.match(csv, /'=HYPERLINK/);
  assert.match(csv, /"12.34","0.01","12.33"/);
  assert.match(csv, /line one\nline two/);
  assert.equal(exportCsv(s, "transactions", "household").split("\r\n").length, 2);
});

test("document HTTP endpoints authenticate raw uploads, reject cross-origin chunks, and require stored originals for intake", async () => {
  const { appServer } = await import("../src/server/http.js"),
    { SQLiteStore } = await import("../src/server/store.js");
  const dir = await mkdtemp(join(tmpdir(), "tillpool-docs-http-")),
    store = new SQLiteStore(":memory:"),
    documents = new DocumentStore(join(dir, "config.json"), join(dir, "docs")),
    server = appServer(store, "test-documents-key", dir, undefined, "tillpool_session", documents);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  try {
    const bytes = new Uint8Array([11, 22, 33]),
      doc = { ...document(bytes), name: "Alex's receipt (1)*-\ud800-\udc00-😀.pdf" },
      headers = { "Content-Type": "application/json", "X-Tillpool-Request": "1" };
    assert.equal(
      (
        await fetch(`${base}/api/documents/start`, {
          method: "POST",
          headers,
          body: JSON.stringify({ document: doc }),
        })
      ).status,
      401,
    );
    const login = await fetch(`${base}/api/login`, {
      method: "POST",
      headers,
      body: JSON.stringify({ key: "test-documents-key" }),
    });
    const auth = { ...headers, Cookie: login.headers.get("set-cookie")!.split(";")[0]! };
    const post = (path: string, value: unknown) =>
      fetch(`${base}/api/${path}`, { method: "POST", headers: auth, body: JSON.stringify(value) });
    assert.equal((await post("documents/start", { document: doc })).status, 200);
    const oversized = await fetch(`${base}/api/documents/${doc.id}/chunk?offset=0`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/octet-stream" },
      body: new Uint8Array(DOCUMENT_CHUNK_BYTES + 1),
    });
    assert.equal(oversized.status, 413);
    assert.match((await oversized.json()).error, /at most 4 MB/);
    assert.deepEqual(await documents.start(doc), { offset: 0, complete: false });
    assert.equal(
      (
        await fetch(`${base}/api/documents/${doc.id}/chunk?offset=0`, {
          method: "POST",
          headers: {
            ...auth,
            "Content-Type": "application/octet-stream",
            Origin: "https://foreign.example",
          },
          body: bytes,
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await fetch(`${base}/api/documents/${doc.id}/chunk?offset=0`, {
          method: "POST",
          headers: { ...auth, "Content-Type": "application/octet-stream" },
          body: bytes,
        })
      ).status,
      200,
    );
    assert.equal((await post(`documents/${doc.id}/finish`, {})).status, 200);
    const download = await fetch(`${base}/api/documents/${doc.id}`, {
      headers: { Cookie: auth.Cookie },
    });
    assert.equal(download.status, 200);
    assert.equal(
      download.headers.get("content-disposition"),
      "attachment; filename*=UTF-8''Alex%27s%20receipt%20%281%29%2A-%EF%BF%BD-%EF%BF%BD-%F0%9F%98%80.pdf",
    );
    assert.deepEqual(await documents.finish(doc.id), doc, "Retained names stay unchanged");
    assert.deepEqual(new Uint8Array(await download.arrayBuffer()), bytes);
    assert.equal((await fetch(`${base}/api/documents/${doc.id}`)).status, 401);
    const created = await store.create({
      name: "Home",

      mainBalance: "0",
      mainCardBalance: "0",
      people: [],
      businesses: [],
    });
    const command = {
      id: "intake",
      expectedRevision: created.state.revision,
      type: "workspace-change",
      payload: {
        kind: "intake",
        value: {
          id: "item",
          title: "Invoice",
          text: "",
          kind: "expense",
          bookId: "",
          personId: "",
          documents: [doc],
          status: "new",
          recordedAt: "2026-01-01T00:00:00.000Z",
          transactionIds: [],
        },
      },
    };
    assert.equal((await post("command", { slotId: created.slotId, command })).status, 200);
    command.id = "bad-document";
    command.expectedRevision++;
    command.payload.value.documents = [{ ...doc, sha256: "0".repeat(64) }];
    assert.equal((await post("command", { slotId: created.slotId, command })).status, 400);
    assert.equal((await store.load())!.state.revision, 2);

    // Malformed intake payload and non-numeric chunk offsets return HTTP 400 (not 500).
    assert.equal(
      (
        await post("command", {
          slotId: created.slotId,
          command: {
            id: "malformed-intake",
            expectedRevision: 2,
            type: "workspace-change",
            payload: { kind: "intake", value: { documents: [null] } },
          },
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await fetch(`${base}/api/documents/${doc.id}/chunk?offset=`, {
          method: "POST",
          headers: { ...auth, "Content-Type": "application/octet-stream" },
          body: new Uint8Array(1),
        })
      ).status,
      400,
    );

    // Purged document tombstones cannot be re-uploaded, downloaded, or cancelled.
    await documents.purge(doc, async (remove) => remove());
    await assert.rejects(documents.start(doc), /deleted/);
    await assert.rejects(documents.cancel(doc.id), /deleted/);
    await assert.rejects(documents.download(doc.id), /deleted/);
    // Older purges kept only metadata. A retry must never recreate the deleted original.
    await rm(join(dir, "docs", `${doc.id}.deleted`));
    await assert.rejects(documents.cancel(doc.id), /missing or deleted/);
    await assert.rejects(documents.start(doc), /missing or deleted/);
  } finally {
    server.close();
    await once(server, "close");
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

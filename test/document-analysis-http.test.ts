import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { DocumentStore } from "../src/server/documents.js";
import { SQLiteStore } from "../src/server/store.js";
import { appServer } from "../src/server/http.js";
import type { DocumentRef } from "../src/shared/workspace.js";
test("document analysis authenticates and reads only originals referenced by the active inbox", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tillpool-analysis-http-")),
    store = new SQLiteStore(":memory:"),
    documents = new DocumentStore(join(dir, "config.json"), join(dir, "documents")),
    server = appServer(store, "synthetic-test-key", dir, undefined, undefined, documents);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`,
    headers = { "Content-Type": "application/json", "X-Tillpool-Request": "1" };
  try {
    assert.equal((await fetch(`${base}/api/document-analysis/capabilities`)).status, 401);
    const login = await fetch(`${base}/api/login`, {
      method: "POST",
      headers,
      body: JSON.stringify({ key: "synthetic-test-key" }),
    });
    const auth = { ...headers, Cookie: login.headers.get("set-cookie")!.split(";")[0]! };
    const data = new TextEncoder().encode("Merchant: Acme\nDate: 2026-10-15\nTotal: $25.00");
    const ref: DocumentRef = {
      id: "receipt",
      storageKey: "receipt",
      name: "receipt.txt",
      type: "text/plain",
      size: data.length,
      sha256: createHash("sha256").update(data).digest("hex"),
      location: "server",
    };
    await documents.start(ref);
    await documents.append(ref.id, 0, data);
    await documents.finish(ref.id);
    const post = (body: unknown) =>
      fetch(`${base}/api/document-analysis`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify(body),
      });
    assert.equal((await post({ documentId: ref.id })).status, 400);
    let workspace = await store.create({
      name: "Test",

      mainBalance: "0",
      mainCardBalance: "0",
      people: ["Alex"],
      businesses: [],
    });
    workspace = await store.execute(workspace.slotId, {
      id: "source",
      expectedRevision: workspace.state.revision,
      type: "workspace-change",
      payload: {
        kind: "intake",
        value: {
          id: "inbox",
          title: "Receipt",
          text: "",
          kind: "expense",
          bookId: "household",
          personId: "",
          documents: [ref],
          status: "new",
          recordedAt: "2026-10-19T00:00:00.000Z",
          transactionIds: [],
        },
      },
    });
    const response = await post({ documentId: ref.id, path: "/etc/passwd" });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const extracted = await response.json();
    assert.equal(extracted.text, new TextDecoder().decode(data));
    assert.equal(extracted.method, "text");
    assert.equal(extracted.sourceId, ref.id);
    await writeFile(join(dir, "documents", `${ref.id}.blob`), new Uint8Array(ref.size));
    const damaged = await post({ documentId: ref.id });
    assert.equal(damaged.status, 400);
    assert.match((await damaged.json()).error, /checksum failed/);
    assert.equal((await post({ documentId: "../etc/passwd" })).status, 400);
    assert.equal(
      (
        await fetch(`${base}/api/document-analysis`, {
          method: "POST",
          headers: { ...auth, Origin: "https://unrelated.example" },
          body: JSON.stringify({ documentId: ref.id }),
        })
      ).status,
      403,
    );
  } finally {
    server.close();
    await once(server, "close");
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

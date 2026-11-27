import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { SQLiteSessions } from "../src/server/sessions.js";
import { SQLiteStore } from "../src/server/store.js";
import { appServer } from "../src/server/http.js";
test("hashed sessions survive service restart, logout revokes them, and key changes invalidate them", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tillpool-sessions-")),
    path = join(directory, "ledger.sqlite"),
    key = "synthetic service key";
  const store = new SQLiteStore(path);
  let sessions = new SQLiteSessions(path, key),
    server = appServer(store, key, directory, sessions, "tillpool_smoke_session");
  async function start() {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    return `http://127.0.0.1:${address.port}`;
  }
  async function stop() {
    server.close();
    await once(server, "close");
  }
  try {
    let base = await start();
    const headers = { "Content-Type": "application/json", "X-Tillpool-Request": "1" };
    const login = await fetch(`${base}/api/login`, {
      method: "POST",
      headers,
      body: JSON.stringify({ key }),
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!,
      token = cookie.split("=")[1]!;
    assert.match(cookie, /^tillpool_smoke_session=/);
    assert.equal(
      (await fetch(`${base}/api/workspace`, { headers: { Cookie: `tillpool_session=${token}` } }))
        .status,
      401,
    );
    assert.equal(
      (
        await fetch(`${base}/api/workspace`, {
          headers: { Cookie: `tillpool_session=unrelated; ${cookie}` },
        })
      ).status,
      200,
    );
    const raw = new DatabaseSync(path, { readOnly: true });
    const row = raw.prepare("SELECT token_hash FROM sessions").get() as { token_hash: string };
    raw.close();
    assert.notEqual(row.token_hash, token);
    await stop();
    sessions.close();
    sessions = new SQLiteSessions(path, key);
    server = appServer(store, key, directory, sessions, "tillpool_smoke_session");
    base = await start();
    assert.equal(
      (await fetch(`${base}/api/workspace`, { headers: { Cookie: cookie } })).status,
      200,
    );
    await fetch(`${base}/api/logout`, {
      method: "POST",
      headers: { ...headers, Cookie: cookie },
      body: "{}",
    });
    assert.equal(
      (await fetch(`${base}/api/workspace`, { headers: { Cookie: cookie } })).status,
      401,
    );
    sessions.set(token, Date.now() + 60000);
    const rotated = new SQLiteSessions(path, "rotated synthetic key");
    assert.equal(rotated.get(token), undefined);
    rotated.close();
    sessions.set("expired", 0);
    sessions.purge(Date.now());
    assert.equal(sessions.get("expired"), undefined);
  } finally {
    await stop();
    sessions.close();
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, writeFile, rm, mkdir, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { text as streamText } from "node:stream/consumers";
import { gunzipSync } from "node:zlib";
import { appServer } from "../src/server/http.js";
import { MemorySessions } from "../src/server/sessions.js";
import { SQLiteStore } from "../src/server/store.js";
test("HTTP service requires authentication, rejects cross-origin writes, and serves the app", async () => {
  const web = await mkdtemp(join(tmpdir(), "tillpool-http-"));
  await writeFile(join(web, "index.html"), "<!doctype html><title>Tillpool test</title>");
  const store = new SQLiteStore(":memory:"),
    key = "test-only-private-service-key",
    server = appServer(store, key, web);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  try {
    const html = await fetch(base);
    assert.equal(html.status, 200);
    assert.match(html.headers.get("content-security-policy")!, /frame-ancestors 'none'/);
    assert.match(await html.text(), /Tillpool test/);
    assert.equal((await fetch(`${base}/service-key.txt`)).status, 404);
    assert.equal((await fetch(`${base}/health`)).status, 200);
    await mkdir(join(web, "local"));
    await writeFile(join(web, "local", "index.html"), "Local app test");
    assert.equal(await (await fetch(`${base}/local/`)).text(), "Local app test");
    const head = await fetch(`${base}/local/`, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get("content-length"), String(Buffer.byteLength("Local app test")));
    assert.equal(await head.text(), "");
    await writeFile(join(web, ".secret"), "Private test content");
    assert.equal((await fetch(`${base}/.secret`)).status, 403);
    await symlink(join(web, ".secret"), join(web, "alias.txt"));
    assert.equal((await fetch(`${base}/alias.txt`)).status, 403);
    const privateDirectory = await mkdtemp(join(tmpdir(), "tillpool-private-"));
    try {
      await writeFile(join(privateDirectory, "secret.txt"), "Private symlink target");
      await symlink(join(privateDirectory, "secret.txt"), join(web, "linked.txt"));
      assert.equal((await fetch(`${base}/linked.txt`)).status, 403);
    } finally {
      await rm(privateDirectory, { recursive: true, force: true });
    }

    assert.equal((await fetch(`${base}/api/workspace`)).status, 401);
    assert.equal((await fetch(`${base}/api/workspace-history`)).status, 401);
    assert.equal((await fetch(`${base}/api/workspace-history/missing-copy`)).status, 401);
    assert.equal(
      (await fetch(`${base}/api/login`, { method: "POST", body: JSON.stringify({ key }) })).status,
      403,
    );
    const headers = { "Content-Type": "application/json", "X-Tillpool-Request": "1" };
    assert.equal(
      (
        await fetch(`${base}/api/login`, {
          method: "POST",
          headers,
          body: JSON.stringify({ key: "bad" }),
        })
      ).status,
      401,
    );
    const login = await fetch(`${base}/api/login`, {
      method: "POST",
      headers,
      body: JSON.stringify({ key }),
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie")!;
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Strict/);
    const auth = { ...headers, Cookie: cookie.split(";")[0]! };
    assert.equal(await (await fetch(`${base}/api/workspace`, { headers: auth })).json(), null);
    const setup = {
      people: ["A", "B"],
      businesses: [
        { name: "Studio", owner: "A", balance: "0", cardBalance: "0" },
        { name: "Shop", owner: "B", balance: "0", cardBalance: "0" },
      ],

      name: "Test home",

      mainBalance: "0",
      mainCardBalance: "0",
    };
    assert.equal(
      (
        await fetch(`${base}/api/create`, {
          method: "POST",
          headers: { ...auth, Origin: "https://example.com" },
          body: JSON.stringify({ setup }),
        })
      ).status,
      403,
    );
    assert.equal(
      (await fetch(`${base}/api/create`, { method: "POST", headers: auth, body: "broken" })).status,
      400,
    );
    assert.equal(await store.load(), null);
    assert.equal(
      (
        await fetch(`${base}/api/create`, {
          method: "POST",
          headers: auth,
          body: JSON.stringify({ setup }),
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await fetch(`${base}/api/create`, {
          method: "POST",
          headers: auth,
          body: JSON.stringify({ setup }),
        })
      ).status,
      409,
    );
    assert.deepEqual(
      await (await fetch(`${base}/api/workspace-history`, { headers: auth })).json(),
      [],
    );
    const original = (await store.load())!;
    const posted = await store.execute(original.slotId, {
      id: "retained-expense",
      type: "personal-expense",
      expectedRevision: original.state.revision,
      payload: {
        date: original.state.openingDate,
        amount: "12.34",
        payee: "Grocery",
        category: "Other personal expense",
        memo: "",
        fundingAccountId: "household.bank",
      },
    });
    const restore = await fetch(`${base}/api/restore`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        state: original.state,
        expectedSlot: posted.slotId,
        expectedRevision: posted.state.revision,
      }),
    });
    assert.equal(restore.status, 200);
    const current = await restore.json();
    assert.notEqual(current.slotId, original.slotId);
    const history = await (await fetch(`${base}/api/workspace-history`, { headers: auth })).json();
    assert.equal(history.length, 1);
    assert.equal(history[0].slotId, posted.slotId);
    assert.equal(history[0].summary.revision, posted.state.revision);
    assert.equal("state" in history[0], false, "Listing sends metadata, not ledger contents");
    assert.deepEqual(
      await (
        await fetch(`${base}/api/workspace-history/${posted.slotId}`, { headers: auth })
      ).json(),
      posted,
    );
    const encodedSlot = `%${posted.slotId.charCodeAt(0).toString(16)}${posted.slotId.slice(1)}`;
    assert.deepEqual(
      await (await fetch(`${base}/api/workspace-history/${encodedSlot}`, { headers: auth })).json(),
      posted,
    );
    for (const invalid of ["%FF", "invalid%2Fcopy"]) {
      assert.equal(
        (await fetch(`${base}/api/workspace-history/${invalid}`, { headers: auth })).status,
        400,
      );
    }
    assert.equal(
      (await fetch(`${base}/api/workspace-history/${current.slotId}`, { headers: auth })).status,
      400,
    );
    assert.equal(
      (await fetch(`${base}/api/workspace-history/missing-copy`, { headers: auth })).status,
      400,
    );
    assert.deepEqual(await store.load(), current);
    await fetch(`${base}/api/logout`, { method: "POST", headers: auth, body: "{}" });
    assert.equal((await fetch(`${base}/api/workspace`, { headers: auth })).status, 401);
    assert.equal((await fetch(`${base}/api/workspace-history`, { headers: auth })).status, 401);
  } finally {
    server.close();
    await once(server, "close");
    store.close();
    await rm(web, { recursive: true, force: true });
  }
});

test("failed unlock attempts behind a proxy cannot lock out a correct service key", async () => {
  const web = await mkdtemp(join(tmpdir(), "tillpool-login-"));
  const store = new SQLiteStore(":memory:");
  const key = "synthetic-service-key-for-proxy-login-regression";
  const server = appServer(store, key, web);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const headers = {
    "Content-Type": "application/json",
    "X-Tillpool-Request": "1",
    "X-Forwarded-Proto": "https",
    Origin: `https://127.0.0.1:${address.port}`,
  };
  const login = (value: string) =>
    fetch(`${base}/api/login`, {
      method: "POST",
      headers,
      body: JSON.stringify({ key: value }),
    });
  try {
    for (let attempt = 0; attempt < 12; attempt++) {
      const response = await login("synthetic-wrong-key");
      assert.equal(response.status, 401);
      assert.equal(response.headers.get("set-cookie"), null);
      await response.arrayBuffer();
    }
    const throttled = await login("synthetic-wrong-key");
    assert.equal(throttled.status, 429);
    assert.equal(throttled.headers.get("set-cookie"), null);
    await throttled.arrayBuffer();

    const recognized = await login(key);
    assert.equal(recognized.status, 200);
    const cookie = recognized.headers.get("set-cookie")!;
    assert.match(cookie, /HttpOnly; SameSite=Strict; Secure; Max-Age=43200/);
    await recognized.arrayBuffer();

    const stillThrottled = await login("synthetic-wrong-key");
    assert.equal(stillThrottled.status, 429, "Success must not reset the failure budget");
    await stillThrottled.arrayBuffer();
    const workspace = await fetch(`${base}/api/workspace`, {
      headers: { ...headers, Cookie: cookie.split(";")[0]! },
    });
    assert.equal(workspace.status, 200);
    assert.equal(await workspace.json(), null);
  } finally {
    server.close();
    await once(server, "close");
    store.close();
    await rm(web, { recursive: true, force: true });
  }
});

test("unlock bodies have a separate small limit without restricting workspace requests", async () => {
  const web = await mkdtemp(join(tmpdir(), "tillpool-login-limit-"));
  const store = new SQLiteStore(":memory:");
  const key = "synthetic-service-key-for-request-limit-regression";
  const server = appServer(store, key, web);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const headers = { "Content-Type": "application/json", "X-Tillpool-Request": "1" };
  try {
    const oversized = await fetch(`${base}/api/login`, {
      method: "POST",
      headers,
      body: JSON.stringify({ key, padding: "x".repeat(4096) }),
    });
    assert.equal(oversized.status, 413);
    assert.equal(oversized.headers.get("connection"), "close");
    assert.match((await oversized.json()).error, /too large/i);
    assert.equal(oversized.headers.get("set-cookie"), null);

    const streamed = request(`${base}/api/login`, { method: "POST", headers });
    const response = once(streamed, "response");
    streamed.write(" ".repeat(4096));
    streamed.end(" ");
    const [oversizedStream] = await response;
    assert.equal(oversizedStream.statusCode, 413);
    assert.equal(oversizedStream.headers.connection, "close");
    assert.match(await streamText(oversizedStream), /too large/i);

    const login = await fetch(`${base}/api/login`, {
      method: "POST",
      headers,
      body: JSON.stringify({ key }),
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    await login.arrayBuffer();
    const body = JSON.stringify({
      setup: {
        people: ["Alex", "Sam"],
        businesses: Array.from({ length: 60 }, (_, index) => ({
          name: `Synthetic business ${index + 1}`,
          owner: "Alex",
          balance: "0",
          cardBalance: "0",
        })),
        name: "Synthetic request-limit household",
        mainBalance: "0",
        mainCardBalance: "0",
      },
    });
    assert.ok(Buffer.byteLength(body) > 4096);
    const created = await fetch(`${base}/api/create`, {
      method: "POST",
      headers: { ...headers, Cookie: cookie },
      body,
    });
    assert.equal(created.status, 200);
    assert.equal((await created.json()).state.books.length, 61);
  } finally {
    server.close();
    await once(server, "close");
    store.close();
    await rm(web, { recursive: true, force: true });
  }
});

test("session replacement and sign-out revoke writes that are still uploading", async () => {
  const web = await mkdtemp(join(tmpdir(), "tillpool-session-upload-"));
  const store = new SQLiteStore(":memory:");
  const sessions = new MemorySessions();
  const key = "synthetic-key-for-session-upload-tests";
  const oldToken = "a".repeat(64),
    otherToken = "b".repeat(64);
  sessions.set(oldToken, Date.now() + 60000);
  sessions.set(otherToken, Date.now() + 60000);
  const server = appServer(store, key, web, sessions);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const headers = {
    "Content-Type": "application/json",
    "X-Tillpool-Request": "1",
    "X-Forwarded-Proto": "https",
  };
  try {
    const cookie = `tillpool_session=${oldToken}`;
    const rotated = await fetch(`${base}/api/login`, {
      method: "POST",
      headers: { ...headers, Cookie: cookie },
      body: JSON.stringify({ key }),
    });
    assert.equal(rotated.status, 200);
    assert.equal(sessions.get(oldToken), undefined);
    assert.ok(sessions.get(otherToken), "Other devices keep their own session");
    const currentCookie = rotated.headers.get("set-cookie")!.split(";")[0]!;
    await rotated.arrayBuffer();

    const receiving = once(server, "request");
    const pending = request(`${base}/api/create`, {
      method: "POST",
      headers: { ...headers, Cookie: currentCookie },
    });
    const written = once(pending, "response");
    pending.write('{"setup":');
    await receiving;
    const logout = await fetch(`${base}/api/logout`, {
      method: "POST",
      headers: { ...headers, Cookie: currentCookie },
      body: "{}",
    });
    assert.equal(logout.status, 200);
    assert.match(logout.headers.get("set-cookie")!, /HttpOnly; SameSite=Strict; Secure; Max-Age=0/);
    await logout.arrayBuffer();
    pending.end(
      JSON.stringify({
        name: "Synthetic household",
        mainBalance: "0",
        mainCardBalance: "0",
        people: [],
        businesses: [],
      }) + "}",
    );
    const [rejected] = await written;
    assert.equal(rejected.statusCode, 401);
    assert.match(await streamText(rejected), /Service is locked/);
    assert.equal(await store.load(), null);
  } finally {
    server.close();
    server.closeAllConnections();
    await once(server, "close");
    store.close();
    await rm(web, { recursive: true, force: true });
  }
});

test("HTTP server handles multi-hop X-Forwarded-Proto and scopes immutable caching to webRoot", async () => {
  const root = await mkdtemp(join(tmpdir(), "tillpool-http-assets-"));
  const web = join(root, "assets", "web");
  await mkdir(join(web, "assets"), { recursive: true });
  await writeFile(join(web, "index.html"), "<html></html>");
  await writeFile(join(web, "assets", "app.js"), "console.log(1);");
  const store = new SQLiteStore(":memory:"),
    key = "a".repeat(32);
  const server = appServer(store, key, web);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  try {
    const html = await fetch(`${base}/`);
    assert.equal(html.status, 200);
    assert.equal(html.headers.get("cache-control"), "no-cache");
    await html.arrayBuffer();

    const asset = await fetch(`${base}/assets/app.js`);
    assert.equal(asset.status, 200);
    assert.match(asset.headers.get("cache-control") ?? "", /immutable/);
    await asset.arrayBuffer();

    const login = await fetch(`${base}/api/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Tillpool-Request": "1",
        "X-Forwarded-Proto": "HTTPS, http",
      },
      body: JSON.stringify({ key }),
    });
    assert.equal(login.status, 200);
    assert.match(login.headers.get("set-cookie") ?? "", /;\s*Secure\b/);
    await login.arrayBuffer();
  } finally {
    server.close();
    server.closeAllConnections();
    await once(server, "close");
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("a missing web build does not leave the static server stuck after the build completes", async () => {
  const root = await mkdtemp(join(tmpdir(), "tillpool-http-rebuilt-"));
  const web = join(root, "current");
  const store = new SQLiteStore(":memory:");
  const server = appServer(store, "a".repeat(32), web);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const page = async () => {
    const response = await fetch(`http://127.0.0.1:${address.port}/`);
    return { status: response.status, text: await response.text() };
  };
  try {
    assert.equal((await page()).status, 500);
    await mkdir(web);
    await writeFile(join(web, "index.html"), "First build");
    assert.deepEqual(await page(), { status: 200, text: "First build" });
    await writeFile(join(web, "index.html"), "Second build");
    assert.deepEqual(await page(), { status: 200, text: "Second build" });
  } finally {
    server.close();
    server.closeAllConnections();
    await once(server, "close");
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("HTTP server negotiates gzip, supports ETag 304 and SQLiteStore invalidates cache on external edits", async () => {
  const root = await mkdtemp(join(tmpdir(), "tillpool-http-perf-"));
  const web = join(root, "web");
  const dbPath = join(root, "ledger.sqlite");
  await mkdir(join(web, "assets"), { recursive: true });
  const scriptBody = `export const data = ${JSON.stringify("a".repeat(4096))};\n`;
  await writeFile(join(web, "assets", "bundle.js"), scriptBody);
  const store = new SQLiteStore(dbPath);
  const key = "b".repeat(32);
  const server = appServer(store, key, web);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  try {
    // Raw HTTP checks to inspect Content-Encoding and compressed bytes directly.
    const rawGet = (path: string, headers: Record<string, string> = {}) =>
      new Promise<{
        status: number;
        headers: Record<string, string | string[] | undefined>;
        body: Buffer;
      }>((resolve, reject) => {
        const req = request(`${base}${path}`, { headers }, (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () =>
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers,
              body: Buffer.concat(chunks),
            }),
          );
        });
        req.on("error", reject);
        req.end();
      });

    const gzRes = await rawGet("/assets/bundle.js", { "Accept-Encoding": "gzip, deflate" });
    assert.equal(gzRes.status, 200);
    assert.equal(gzRes.headers["content-encoding"], "gzip");
    assert.equal(gzRes.headers["vary"], "Accept-Encoding");
    assert.ok(gzRes.body.length < Buffer.byteLength(scriptBody) / 4);
    assert.equal(gunzipSync(gzRes.body).toString("utf8"), scriptBody);
    const etag = gzRes.headers["etag"] as string;
    assert.ok(etag);

    const notModified = await rawGet("/assets/bundle.js", {
      "Accept-Encoding": "gzip",
      "If-None-Match": etag,
    });
    assert.equal(notModified.status, 304);
    assert.equal(notModified.body.length, 0);

    const rejectedGzip = await rawGet("/assets/bundle.js", { "Accept-Encoding": "gzip;q=0" });
    assert.equal(rejectedGzip.status, 200);
    assert.equal(rejectedGzip.headers["content-encoding"], undefined);
    assert.equal(rejectedGzip.body.toString("utf8"), scriptBody);

    const headRes = await fetch(`${base}/assets/bundle.js`, { method: "HEAD" });
    assert.equal(headRes.status, 200);
    assert.equal(headRes.headers.get("content-length"), String(Buffer.byteLength(scriptBody)));

    // Workspace JSON compression and external SQLite modification cache invalidation.
    const login = await fetch(`${base}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Tillpool-Request": "1" },
      body: JSON.stringify({ key }),
    });
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    await login.arrayBuffer();
    const created = await store.create({
      name: "Cache Test Home",
      mainBalance: "100",
      mainCardBalance: "0",
      people: ["Alex"],
      businesses: [{ name: "Studio", owner: "Alex", balance: "50", cardBalance: "0" }],
    });
    const wsGz = await rawGet("/api/workspace", {
      Cookie: cookie,
      "Accept-Encoding": "gzip",
    });
    assert.equal(wsGz.status, 200);
    assert.equal(wsGz.headers["content-encoding"], "gzip");
    assert.deepEqual(JSON.parse(gunzipSync(wsGz.body).toString("utf8")), created);

    // External modification through a second SQLite connection must invalidate SQLiteStore's cache.
    const external = new DatabaseSync(dbPath);
    try {
      const modified = structuredClone(created.state);
      modified.name = "Externally Updated Home";
      external
        .prepare("UPDATE datasets SET state=? WHERE slot=?")
        .run(JSON.stringify(modified), created.slotId);
    } finally {
      external.close();
    }
    const reloaded = await store.load();
    assert.equal(reloaded?.state.name, "Externally Updated Home");
  } finally {
    server.close();
    server.closeAllConnections();
    await once(server, "close");
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import dns from "node:dns/promises";
import { once } from "node:events";
import { test } from "node:test";
import { link, mkdir, symlink, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveServiceHost, startService } from "../src/server/runtime.js";
import { MemorySessions } from "../src/server/sessions.js";

test("runtime rejects non-loopback hosts before creating storage or starting background services", async () => {
  const root = await mkdtemp(join(tmpdir(), "tillpool-runtime-host-"));
  try {
    for (const host of ["0.0.0.0", "::", "192.0.2.1", "example.test", ""]) {
      const sessions = new MemorySessions();
      await assert.rejects(
        startService({
          data: join(root, "unused"),
          webRoot: root,
          accessKey: "synthetic-key",
          sessions,
          host,
        }),
        /Bind to loopback/,
      );
      assert.deepEqual(await readdir(root), []);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("localhost must resolve to loopback before the runtime opens storage", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "tillpool-runtime-resolver-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const lookup = t.mock.method(dns, "lookup", async () => ({ address: "192.0.2.1", family: 4 }));
  await assert.rejects(
    startService({
      data: join(root, "unused"),
      webRoot: root,
      accessKey: "synthetic-key",
      sessions: new MemorySessions(),
      host: "localhost",
    }),
    /Bind to loopback/,
  );
  assert.deepEqual(await readdir(root), []);
  assert.deepEqual(
    lookup.mock.calls.map((call) => call.arguments),
    [["localhost"]],
  );
  lookup.mock.mockImplementation(async () => ({ address: "::1", family: 6 }));
  assert.equal(await resolveServiceHost("localhost"), "::1");
});

test("runtime binds localhost using the numeric address it checked", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "tillpool-runtime-numeric-"));
  const lookup = t.mock.method(dns, "lookup", async () => ({ address: "127.0.0.1", family: 4 }));
  let runtime: Awaited<ReturnType<typeof startService>> | undefined;
  try {
    runtime = await startService({
      data: join(root, "data"),
      webRoot: join(root, "web"),
      accessKey: "synthetic-key",
      sessions: new MemorySessions(),
      host: "localhost",
    });
    const address = runtime.server.address();
    assert.ok(address && typeof address !== "string");
    assert.equal(address.address, "127.0.0.1");
    assert.deepEqual(
      lookup.mock.calls.map((call) => call.arguments),
      [["localhost"]],
    );
  } finally {
    await runtime?.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("runtime defaults to a private loopback listener with authenticated APIs", async () => {
  const root = await mkdtemp(join(tmpdir(), "tillpool-runtime-loopback-"));
  let runtime: Awaited<ReturnType<typeof startService>> | undefined;
  const sessions = new MemorySessions();
  const token = "a".repeat(64);
  sessions.set(token, Date.now() + 60000);
  try {
    await mkdir(join(root, "web"));
    await writeFile(join(root, "web/index.html"), "Synthetic runtime shell");
    runtime = await startService({
      data: join(root, "data"),
      webRoot: join(root, "web"),
      accessKey: "synthetic-key",
      sessions,
    });
    const address = runtime.server.address();
    assert.ok(address && typeof address !== "string");
    assert.equal(address.address, "127.0.0.1");
    const origin = `http://127.0.0.1:${runtime.port}`;
    const health = await fetch(`${origin}/health`);
    assert.equal(health.status, 200);
    assert.equal((await health.json()).ok, true);
    const locked = await fetch(`${origin}/api/workspace`);
    assert.equal(locked.status, 401);
    await locked.body?.cancel();
    for (const route of ["/api/document-storage", "/api/recovery/settings"]) {
      const response = await fetch(origin + route, {
        method: "POST",
        headers: {
          Cookie: `tillpool_session=${token}`,
          "X-Tillpool-Request": "1",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ directory: join(root, "web", "private") }),
      });
      assert.equal(response.status, 400);
      assert.match((await response.json()).error, /public web root/);
    }
    assert.deepEqual(await readdir(join(root, "web")), ["index.html"]);
    const shell = await fetch(origin);
    assert.equal(shell.status, 200);
    assert.equal(await shell.text(), "Synthetic runtime shell");
  } finally {
    await runtime?.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("private storage stays outside the web root, including new paths through aliases", async () => {
  const root = await mkdtemp(join(tmpdir(), "tillpool-root-boundary-"));
  try {
    const webRoot = join(root, "public");
    await mkdir(webRoot);
    await symlink(webRoot, join(root, "alias"), "junction");
    const options = { webRoot, accessKey: "synthetic-key", sessions: new MemorySessions() };
    for (const data of [webRoot, root, join(root, "alias", "new", "storage")]) {
      await assert.rejects(startService({ ...options, data }), /public web root/);
    }
    await assert.rejects(
      startService({
        ...options,
        data: join(root, "private"),
        documentsDirectory: join(root, "alias", "documents"),
      }),
      /public web root/,
    );
    assert.deepEqual(await readdir(webRoot), []);
    const missing = join(root, "future-private");
    const dangling = join(root, "future-web");
    await symlink(missing, dangling, "junction");
    await assert.rejects(
      startService({ ...options, data: missing, webRoot: dangling }),
      /directory link/,
    );
    await assert.rejects(readdir(missing), { code: "ENOENT" });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("runtime rejects linked private files before opening the ledger", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "tillpool-runtime-file-links-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const data = join(root, "private");
  const webRoot = join(root, "public");
  await Promise.all([mkdir(data), mkdir(webRoot)]);
  const published = join(webRoot, "fixture.txt");
  await writeFile(published, "Synthetic public fixture");
  const options = { data, webRoot, accessKey: "synthetic-key", sessions: new MemorySessions() };
  for (const name of [
    "service-key.txt",
    "ledger.sqlite",
    "ledger.sqlite-wal",
    "media-jobs.json.tmp",
  ]) {
    const path = join(data, name);
    await link(published, path);
    await assert.rejects(
      startService(options),
      /must be a regular file without symbolic or hard links/,
    );
    assert.deepEqual(await readdir(data), [name]);
    await rm(path);
  }
  if (process.platform !== "win32") {
    const path = join(data, "recovery-config.json");
    await symlink(join(webRoot, "missing.json"), path);
    await assert.rejects(startService(options), /recovery-config\.json must be a regular file/);
    assert.deepEqual(await readdir(data), ["recovery-config.json"]);
  }
  assert.equal(await readFile(published, "utf8"), "Synthetic public fixture");
});

test("startup removes working copies left by an interrupted service and nothing else", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "tillpool-runtime-leftovers-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const data = join(root, "private");
  const webRoot = join(root, "public");
  await Promise.all([mkdir(data), mkdir(webRoot)]);
  const owner = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
  const [status] = await once(owner, "exit");
  assert.equal(status, 0);
  const leftovers = ["reading-work", "media-work", "recovery-stage"].map(
    (name) => `${name}-${owner.pid}-aB3dE6`,
  );
  const kept = ["reading-work-aB3dE6", "media-work-notes", `media-work-${process.pid}-aB3dE6`];
  for (const name of [...leftovers, ...kept]) {
    await mkdir(join(data, name));
    await writeFile(join(data, name, "source"), "Synthetic private original");
  }
  const unrelatedFile = `media-work-${owner.pid}-file12`;
  await writeFile(join(data, unrelatedFile), "Synthetic file");
  const options = { data, webRoot, accessKey: "synthetic-key", sessions: new MemorySessions() };
  const runtime = await startService(options);
  try {
    const names = await readdir(data);
    for (const name of leftovers) assert(!names.includes(name), `${name} was kept`);
    for (const name of [...kept, unrelatedFile])
      assert(names.includes(name), `${name} was removed`);
  } finally {
    await runtime.close();
  }
});

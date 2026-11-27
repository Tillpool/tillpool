import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startService } from "../src/server/runtime.js";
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

test("runtime defaults to a private loopback listener with authenticated APIs", async () => {
  const root = await mkdtemp(join(tmpdir(), "tillpool-runtime-loopback-"));
  let runtime: Awaited<ReturnType<typeof startService>> | undefined;
  try {
    await writeFile(join(root, "index.html"), "Synthetic runtime shell");
    runtime = await startService({
      data: join(root, "data"),
      webRoot: root,
      accessKey: "synthetic-key",
      sessions: new MemorySessions(),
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
    const shell = await fetch(origin);
    assert.equal(shell.status, 200);
    assert.equal(await shell.text(), "Synthetic runtime shell");
  } finally {
    await runtime?.close();
    await rm(root, { recursive: true, force: true });
  }
});

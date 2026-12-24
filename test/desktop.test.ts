import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, open, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { FileExport, exportName, safeDownloadName } from "../src/desktop/file-export.js";
import { desktopProxyTarget, externalUrl, isDesktopUrl } from "../src/desktop/security.js";
import { startService } from "../src/server/runtime.js";
import { MemorySessions } from "../src/server/sessions.js";
import { DocumentStore } from "../src/server/documents.js";

test("portable document filenames reject populated or incompatible layouts without modifying originals", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tillpool-desktop-layout-"));
  const config = join(directory, "document-storage.json"),
    root = join(directory, "originals");
  try {
    const existing = new DocumentStore(config, root);
    await existing.settings();
    await writeFile(join(root, "Original.blob"), "synthetic retained original");
    const incompatible = new DocumentStore(config, root, undefined, true);
    await assert.rejects(incompatible.settings(), /empty directory/);
    assert.equal(
      await readFile(join(root, "Original.blob"), "utf8"),
      "synthetic retained original",
    );
    assert.deepEqual(await readdir(directory), ["originals"]);
    await writeFile(config, JSON.stringify({ directory: root }));
    await assert.rejects(
      new DocumentStore(config, root, undefined, true).settings(),
      /complete backup/,
    );
    assert.equal(
      await readFile(join(root, "Original.blob"), "utf8"),
      "synthetic retained original",
    );
    await writeFile(config, JSON.stringify({ directory: root, fileNames: "future" }));
    await assert.rejects(
      new DocumentStore(config, root).settings(),
      /Unsupported document filename layout/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("desktop origin validation and proxy paths cannot change the private upstream", () => {
  for (const value of [
    "https://app/",
    "tillpool://evil/",
    "tillpool://app:123/",
    "tillpool://user@app/",
    "file:///etc/passwd",
    "javascript:alert(1)",
  ]) {
    assert.equal(isDesktopUrl(value), false);
    assert.throws(() => desktopProxyTarget(value, "http://127.0.0.1:1234"));
  }
  for (const value of [
    "tillpool://app/",
    "tillpool://app//evil.test/a?b=1",
    "tillpool://app/%2f%2fevil.test/",
  ]) {
    assert.equal(isDesktopUrl(value), true);
    assert.equal(
      desktopProxyTarget(value, "http://127.0.0.1:1234").origin,
      "http://127.0.0.1:1234",
    );
  }
  assert.equal(externalUrl("https://example.com/help"), "https://example.com/help");
  for (const value of [
    "http://example.com",
    "https://u:p@example.com",
    "file:///tmp/a",
    "mailto:user@example.com",
    "tillpool://app/",
    "bad",
  ])
    assert.equal(externalUrl(value), null);
});

test("native exports publish complete files, reject stale targets and clean only their staging files", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tillpool-desktop-export-"));
  const path = join(directory, "copy.tillrec"),
    files = new FileExport();
  try {
    await writeFile(path, "previous");
    const token = await files.begin(path);
    await assert.rejects(files.begin(path), /already open/);
    await assert.rejects(files.write("forged", new Uint8Array()), /not open/);
    await assert.rejects(files.write(token, new Uint8Array(1024 * 1024 + 1)), /chunk/);
    await Promise.all([
      files.write(token, new TextEncoder().encode("part one")),
      files.write(token, new TextEncoder().encode(" and two")),
    ]);
    assert.equal(await readFile(path, "utf8"), "previous");
    await files.finish(token);
    assert.equal(await readFile(path, "utf8"), "part one and two");
    const stale = await files.begin(path);
    await files.write(stale, new TextEncoder().encode("do not publish"));
    await writeFile(path, "changed by another program");
    await assert.rejects(files.finish(stale), /destination changed/);
    assert.equal(await readFile(path, "utf8"), "changed by another program");
    const aborted = await files.begin(path);
    await files.write(aborted, new Uint8Array(100));
    await files.abort(aborted);
    assert.deepEqual(await readdir(directory), ["copy.tillrec"]);
    assert.equal(await readFile(path, "utf8"), "changed by another program");
  } finally {
    await files.abort();
    await rm(directory, { recursive: true, force: true });
  }
  assert.equal(exportName("C:\\private\\copy.tillrec"), "copy.tillrec");
  assert.equal(exportName("../../copy?.tar"), "copy_.tar");
  assert.throws(() => exportName({}), /filename/);
  for (const invalid of ["..", ".", "dir/..", "CON", "NUL.txt", "lpt1.csv", "   ", "..."]) {
    assert.throws(() => exportName(invalid), /filename/);
    assert.equal(safeDownloadName(invalid), "tillpool-download");
  }
  assert.equal(safeDownloadName("a".repeat(300)), "a".repeat(240));
  assert.equal(safeDownloadName("report\x7f.csv"), "report_.csv");
});

test("a failed native export flush preserves the destination, cleans staging and permits another save", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "tillpool-desktop-export-failure-"));
  const path = join(directory, "copy.tillrec"),
    files = new FileExport();
  try {
    await writeFile(path, "retained complete backup");
    const token = await files.begin(path);
    await files.write(token, new TextEncoder().encode("incomplete replacement"));
    const probe = await open(path),
      prototype = Object.getPrototypeOf(probe);
    await probe.close();
    const flush = t.mock.method(prototype, "sync", async () => {
      throw new Error("Synthetic disk flush failure");
    });
    await assert.rejects(files.finish(token), /Synthetic disk flush failure/);
    flush.mock.restore();
    assert.equal(await readFile(path, "utf8"), "retained complete backup");
    assert.deepEqual(await readdir(directory), ["copy.tillrec"]);
    const retry = await files.begin(path);
    await files.write(retry, new TextEncoder().encode("complete retry"));
    await files.finish(retry);
    assert.equal(await readFile(path, "utf8"), "complete retry");
  } finally {
    t.mock.restoreAll();
    await files.abort();
    await rm(directory, { recursive: true, force: true });
  }
});

test("owned local runtime starts on a private port, authenticates requests and closes before reopening", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tillpool-desktop-runtime-"));
  const sessions = new MemorySessions(),
    token = "a".repeat(64);
  sessions.set(token, Number.MAX_SAFE_INTEGER);
  let runtime: Awaited<ReturnType<typeof startService>> | undefined;
  try {
    runtime = await startService({
      data: directory,
      webRoot: resolve("dist/desktop"),
      accessKey: "synthetic-key",
      sessions,
      cookieName: "tillpool_desktop",
    });
    const url = `http://127.0.0.1:${runtime.port}`;
    assert.equal((await fetch(`${url}/api/workspace`)).status, 401);
    assert.equal(
      (await fetch(`${url}/api/workspace`, { headers: { cookie: `tillpool_desktop=${token}` } }))
        .status,
      200,
    );
    await runtime.close();
    await runtime.close();
    runtime = await startService({
      data: directory,
      webRoot: resolve("dist/desktop"),
      accessKey: "synthetic-key",
      sessions,
    });
    assert.equal((await fetch(`http://127.0.0.1:${runtime.port}/health`)).status, 200);
  } finally {
    await runtime?.close();
    await rm(directory, { recursive: true, force: true });
  }
});

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { SCHEMA_VERSION } from "../src/shared/schema.js";

const { checkHosting } = await import(pathToFileURL(resolve("scripts/check-hosting.mjs")).href);

test("hosting checks require explicit origins and reject credentials or paths before connecting", async () => {
  await assert.rejects(checkHosting([]), /at least one/);
  for (const value of [
    "http://example.invalid",
    "https://user:pass@example.invalid",
    "https://example.invalid/local/",
    "http://localhost/?key=private",
    "file:///",
    "not a URL",
  ]) {
    await assert.rejects(checkHosting([value]), /bare HTTPS/);
  }
});

async function hostingFixture(t: TestContext) {
  const dist = await mkdtemp(join(tmpdir(), "tillpool-offline-hosting-"));
  t.after(() => rm(dist, { recursive: true, force: true }));
  const files = new Map<string, string>();
  for (const [dir, prefix] of [
    ["web", "/"],
    ["static", "/local/"],
  ] as const) {
    const root = join(dist, dir);
    await mkdir(join(root, "assets/screens"), { recursive: true });
    await mkdir(join(root, "ocr/cmaps"), { recursive: true });
    for (const [name, body] of Object.entries({
      "index.html": `<title>${dir}</title><script type="module" src="./assets/entry.js"></script>
        <link rel="modulepreload" href="./assets/react.js"><link rel="stylesheet" href="./assets/main.css">`,
      "icon.svg": "<svg/>",
      "assets/entry.js": dir,
      "assets/react.js": "shared runtime",
      "assets/main.css": "body {}",
      "assets/screens/late.js": `load ${dir}`,
      "ocr/cmaps/test.bcmap": "map",
    })) {
      await writeFile(join(root, name), body);
      files.set(prefix + name, body);
      if (name === "index.html") files.set(prefix, body);
    }
    execFileSync(process.execPath, ["scripts/precache.mjs", root]);
    for (const name of ["build.json", "sw.js"])
      files.set(prefix + name, await readFile(join(root, name), "utf8"));
  }
  await cp(join(dist, "static"), join(dist, "web", "local"), { recursive: true });
  const requests: string[] = [];
  const state = { status: 401, schemaVersion: SCHEMA_VERSION };
  const server = createServer((req, res) => {
    assert.equal(req.method, "GET");
    assert.equal(req.headers.cookie, undefined);
    const path = req.url!;
    requests.push(path);
    if (path === "/health")
      res.end(JSON.stringify({ ok: true, schemaVersion: state.schemaVersion }));
    else if (path === "/api/workspace") res.writeHead(state.status).end("private sentinel");
    else if (files.has(path)) res.end(files.get(path));
    else res.writeHead(302, { Location: "/" }).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
  });
  const address = server.address();
  assert(address && typeof address === "object");
  const check = (offlineAssets = false) =>
    checkHosting([`http://127.0.0.1:${address.port}`], dist, { offlineAssets });
  return { check, dist, state, requests, files };
}

test("release check verifies both editions and rejects stale assets, access, redirects and mismatched copies", async (t) => {
  const { check, dist, state, requests, files } = await hostingFixture(t);
  await check();
  const startup = [
    "",
    "assets/entry.js",
    "assets/react.js",
    "assets/main.css",
    "build.json",
    "sw.js",
  ];
  assert.deepEqual(
    requests.sort(),
    [
      "/health",
      "/api/workspace",
      ...["/", "/local/"].flatMap((prefix) => startup.map((file) => prefix + file)),
    ].sort(),
  );
  state.status = 200;
  await assert.rejects(check(), /expected HTTP 401, got 200\.$/);
  state.status = 401;
  state.schemaVersion++;
  await assert.rejects(check(), /health or schema/);
  state.schemaVersion--;
  files.set("/local/assets/react.js", "stale");
  await assert.rejects(check(), /bytes differ.*react.js/);
  files.delete("/local/assets/react.js");
  await assert.rejects(check(), /got 302/);
  await writeFile(join(dist, "web", "local", "sw.js"), "stale");
  await assert.rejects(check(), /differs from service copy at sw.js/);
});

test("offline hosting checks cover nested chunks and OCR against the local worker manifest", async (t) => {
  const { check, dist, requests, files } = await hostingFixture(t);
  await check(true);
  assert.deepEqual(requests.sort(), ["/health", "/api/workspace", ...files.keys()].sort());
  files.set("/local/ocr/cmaps/test.bcmap", "stale");
  await assert.rejects(check(true), /bytes differ.*local\/ocr\/cmaps\/test.bcmap/);
  files.set("/local/ocr/cmaps/test.bcmap", "map");
  files.delete("/assets/screens/late.js");
  await assert.rejects(check(true), /late.js expected HTTP 200, got 302/);
  // A damaged asset can agree with a service serving the same directory.
  files.set("/assets/screens/late.js", "damaged");
  await writeFile(join(dist, "web/assets/screens/late.js"), "damaged");
  await assert.rejects(check(true), /integrity.*late.js/);
});

test("offline checks reject mismatched or unsafe local manifests before fetching assets", async (t) => {
  const { check, dist, requests, files } = await hostingFixture(t);
  const worker = files.get("/sw.js")!;
  const replaceWorker = async (content: string) => {
    await writeFile(join(dist, "web/sw.js"), content);
    files.set("/sw.js", content);
  };
  await replaceWorker("no header");
  await assert.rejects(check(true), /Missing offline manifest/);
  await replaceWorker(worker.replace('"version":"', '"version":"different-'));
  await assert.rejects(check(true), /does not match the local build marker/);
  await replaceWorker(worker.replace("assets/react.js", "assets/missing.js"));
  await assert.rejects(check(true), /Missing offline entry.*react.js/);
  await replaceWorker(worker.replace("assets/screens/late.js", "assets/../api/private"));
  await assert.rejects(check(true), /Unexpected offline asset/);
  assert.deepEqual(new Set(requests), new Set(["/health", "/api/workspace"]));
});

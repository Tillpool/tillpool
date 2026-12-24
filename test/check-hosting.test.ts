import assert from "node:assert/strict";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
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

test("release check verifies both editions and rejects stale assets, access, redirects and mismatched copies", async (t) => {
  const dist = await mkdtemp(join(tmpdir(), "tillpool-hosting-"));
  t.after(() => rm(dist, { recursive: true, force: true }));
  const files = new Map<string, string>();
  for (const [dir, prefix] of [
    ["web", "/"],
    ["static", "/local/"],
  ] as const) {
    await mkdir(join(dist, dir, "assets"), { recursive: true });
    for (const [name, body] of Object.entries({
      "index.html": `<title>${dir}</title><script type="module" src="./assets/entry.js"></script>
      <link rel="modulepreload" href="./assets/react.js"><link rel="stylesheet" href="./assets/main.css">`,
      "assets/entry.js": dir,
      "assets/react.js": "shared runtime",
      "assets/main.css": "body {}",
      "sw.js": "worker",
      "build.json": "{}",
    })) {
      files.set(prefix + (name === "index.html" ? "" : name), body);
      await writeFile(join(dist, dir, name), body);
    }
  }
  await cp(join(dist, "static"), join(dist, "web", "local"), { recursive: true });
  let status = 401,
    schemaVersion = SCHEMA_VERSION;
  const requests = new Set<string>();
  const server = createServer((req, res) => {
    assert.equal(req.method, "GET");
    assert.equal(req.headers.cookie, undefined);
    const path = req.url!;
    requests.add(path);
    if (path === "/health") res.end(JSON.stringify({ ok: true, schemaVersion }));
    else if (path === "/api/workspace") {
      res.writeHead(status);
      res.end("private sentinel");
    } else if (files.has(path)) res.end(files.get(path));
    else res.writeHead(302, { Location: "/" }).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
  });
  const address = server.address();
  assert(address && typeof address === "object");
  const check = () => checkHosting([`http://127.0.0.1:${address.port}`], dist);
  await check();
  assert.deepEqual(requests, new Set(["/health", "/api/workspace", ...files.keys()]));
  status = 200;
  await assert.rejects(check(), /expected HTTP 401, got 200\.$/);
  status = 401;
  schemaVersion++;
  await assert.rejects(check(), /health or schema/);
  schemaVersion--;
  files.set("/local/assets/react.js", "stale");
  await assert.rejects(check(), /bytes differ.*react.js/);
  files.delete("/local/assets/react.js");
  await assert.rejects(check(), /got 302/);
  await writeFile(join(dist, "web", "local", "sw.js"), "stale");
  await assert.rejects(check(), /differs from service copy at sw.js/);
});

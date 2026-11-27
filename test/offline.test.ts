import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { createHash } from "node:crypto";

test("generated worker serves cached shell/assets offline, excludes API requests, and scopes cleanup", async () => {
  const root = await mkdtemp(join(tmpdir(), "tillpool-offline-"));
  try {
    await mkdir(join(root, "assets"));
    await mkdir(join(root, "ocr/cmaps"), { recursive: true });
    await writeFile(join(root, "ocr/cmaps/test.bcmap"), "map");
    await writeFile(join(root, "ocr/eng.traineddata.gz"), "language");
    await writeFile(join(root, "index.html"), "Tillpool offline shell");
    await writeFile(join(root, "icon.svg"), "<svg/>");
    await writeFile(join(root, "assets/app.js"), "/* app */");
    await mkdir(join(root, "assets/pages"));
    await writeFile(join(root, "assets/pages/later.js"), "/* deferred page */");
    await writeFile(join(root, "assets/pages/later.css"), "/* deferred styles */");
    execFileSync(process.execPath, ["scripts/precache.mjs", root]);
    const scope = "https://example.test/apps/tillpool/",
      records = new Map<string, string>();
    const handlers = new Map<string, (event: Record<string, unknown>) => void>();
    const removed: string[] = [];
    let online = false,
      networkRequests = 0;

    const cache = {
      put: async (key: string, response: Response) => {
        records.set(key, await response.text());
      },
    };
    const self = {
      registration: { scope },
      location: { origin: "https://example.test" },
      clients: { claim: async () => {} },
      skipWaiting: () => {},
      addEventListener: (type: string, fn: (event: Record<string, unknown>) => void) =>
        handlers.set(type, fn),
    };
    runInNewContext(await readFile(join(root, "sw.js"), "utf8"), {
      self,
      URL,
      caches: {
        open: async () => cache,
        keys: async () => [`tillpool-old-${scope}`, "tillpool-other-https://example.test/other/"],
        match: async (key: string, { cacheName }: { cacheName: string }) => {
          if (cacheName === `tillpool-old-${scope}`) return undefined;
          const value = records.get(key);
          return value === undefined ? undefined : new Response(value);
        },
        delete: async (key: string) => {
          removed.push(key);
        },
      },
      fetch: async (url: string, options: RequestInit) => {
        networkRequests++;
        if (online) return new Response("New build or proxy error");
        assert.equal(options.cache, "reload");
        assert.equal(options.credentials, "same-origin");
        assert.equal(options.referrerPolicy, "no-referrer");
        const bytes = await readFile(join(root, url.slice(scope.length)));
        assert.equal(
          options.integrity,
          "sha256-" + createHash("sha256").update(bytes).digest("base64"),
        );
        return new Response(bytes);
      },
    });
    let task: Promise<unknown> | undefined;
    handlers.get("install")!({
      waitUntil: (value: Promise<unknown>) => {
        task = value;
      },
    });
    await task;
    assert.equal(records.size, 7);
    assert.equal(networkRequests, 7);
    networkRequests = 0;
    handlers.get("activate")!({
      waitUntil: (value: Promise<unknown>) => {
        task = value;
      },
    });
    await task;
    assert.deepEqual(removed, [`tillpool-old-${scope}`]);
    async function request(url: string, mode: string) {
      let result: Promise<Response | undefined> | undefined;
      handlers.get("fetch")!({
        request: { url, method: "GET", mode },
        respondWith: (value: Promise<Response | undefined>) => {
          result = value;
        },
      });
      return result === undefined ? undefined : await (await result)?.text();
    }
    assert.equal(await request(scope, "navigate"), "Tillpool offline shell");
    assert.equal(await request(`${scope}assets/app.js`, "cors"), "/* app */");
    assert.equal(await request(`${scope}assets/pages/later.js`, "cors"), "/* deferred page */");
    assert.equal(await request(`${scope}assets/pages/later.css`, "cors"), "/* deferred styles */");
    assert.equal(await request(`${scope}ocr/eng.traineddata.gz`, "cors"), "language");
    assert.equal(await request(`${scope}ocr/cmaps/test.bcmap`, "cors"), "map");
    assert.equal(await request("https://example.test/api/workspace", "cors"), undefined);
    assert.equal(await request("https://example.test/api/workspace", "navigate"), undefined);
    assert.equal(await request("https://example.test/other/", "navigate"), undefined);
    assert.equal(await request("https://other.test/apps/tillpool/", "navigate"), undefined);
    online = true;
    assert.equal(await request(scope, "navigate"), "Tillpool offline shell");
    assert.equal(
      await request(`${scope}index.html?review=1`, "navigate"),
      "Tillpool offline shell",
    );
    assert.equal(
      networkRequests,
      0,
      "The active cached shell stays paired with its cached assets until explicit activation",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

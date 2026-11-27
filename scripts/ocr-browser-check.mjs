// Exercise the shipped local reader, including cold offline workers, on synthetic bytes only.
import assert from "node:assert/strict";
import { once } from "node:events";
import { readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium, firefox } from "playwright";
import { appServer } from "../build/src/server/http.js";
import { SQLiteStore } from "../build/src/server/store.js";
import { mixedPdf } from "../build/test/support/ocr-fixtures.js";

const entries = (await readdir("dist/static/assets")).filter(
  (name) => /^extraction-[\w-]+\.js$/.test(name) && !name.startsWith("extraction-worker-"),
);
assert.equal(entries.length, 1, "Build the browser app before checking its reader");
const bytes = Array.from(new Uint8Array(await mixedPdf().arrayBuffer()));
const store = new SQLiteStore(":memory:");
const server = appServer(store, "synthetic-ocr-check-key", resolve("dist/web"));
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
try {
  for (const [engine, type] of Object.entries({ chromium, firefox })) {
    const browser = await type.launch({ headless: true });
    try {
      for (const offline of [false, true]) {
        const context = await browser.newContext();
        try {
          const page = await context.newPage();
          const external = [],
            errors = [];
          context.on("request", (request) => {
            if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== base)
              external.push(request.url());
          });
          page.on("pageerror", (error) => errors.push(error.message));
          await page.goto(`${base}/local/`);
          if (offline) {
            await page.evaluate(() => navigator.serviceWorker.register("./sw.js"));
            await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, {
              timeout: 60000,
            });
            await context.setOffline(true);
            await page.reload();
          }
          const result = await page.evaluate(
            async ({ entry, bytes }) => {
              const { analyzeLocalDocument } = await import(`./assets/${entry}`);
              const blob = new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
              const ref = {
                id: "synthetic-mixed",
                storageKey: "synthetic-mixed",
                name: "synthetic.pdf",
                type: blob.type,
                size: blob.size,
                sha256: "",
                location: "browser",
              };
              const controller = new AbortController();
              let cancelled = false;
              try {
                await analyzeLocalDocument(ref, blob, {
                  signal: controller.signal,
                  progress: () => controller.abort(),
                });
              } catch (error) {
                cancelled = error.name === "AbortError";
              }
              return { cancelled, source: await analyzeLocalDocument(ref, blob) };
            },
            { entry: entries[0], bytes },
          );
          assert.equal(result.cancelled, true, JSON.stringify(result));
          assert.equal(result.source.method, "ocr", JSON.stringify(result.source));
          assert.deepEqual(
            result.source.pages.map((p) => p.method),
            ["pdf", "ocr"],
          );
          assert.match(result.source.text.split("\f")[0], /Text Store/);
          assert.match(result.source.text.split("\f")[0], /Total: \$12\.00/);
          assert.match(result.source.text.split("\f")[1], /Total: \$42\.00/);
          assert.deepEqual(external, [], "The bundled reader must not fetch external resources");
          assert.deepEqual(errors, []);
          console.log(
            `${engine} ${browser.version()} browser ${offline ? "cold offline" : "online"}: real mixed PDF/text/OCR, cancellation/retry, page provenance and local-only assets passed`,
          );
        } finally {
          await context.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  server.close();
  await once(server, "close");
  store.close();
}

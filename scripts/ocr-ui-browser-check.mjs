// Owns disposable browser records and loopback service only; no live targets accepted.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, firefox } from "playwright";
import { appServer } from "../build/src/server/http.js";
import { SQLiteStore } from "../build/src/server/store.js";
import { mixedPdf } from "../build/test/support/ocr-fixtures.js";
import { localWorkspace, seedBrowser } from "./browser-test-utils.mjs";

const evidence = await mkdtemp(join(tmpdir(), "tillpool-ocr-ui-evidence-"));
console.log(`Evidence ${evidence}`);
const bytes = Buffer.from(await mixedPdf().arrayBuffer());
const store = new SQLiteStore(":memory:");
const original = await store.create({
  name: "Synthetic OCR UI",
  people: [],
  businesses: [],
  mainBalance: "0",
  mainCardBalance: "0",
});
const server = appServer(store, "synthetic-ocr-ui-key", resolve("dist/web"));
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}/local/`;
try {
  for (const [engine, type] of Object.entries({ chromium, firefox })) {
    const browser = await type.launch({ headless: true });
    try {
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      try {
        const page = await context.newPage(),
          errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(base);
        await seedBrowser(page, original.state);
        await page.goto(base + "?page=inbox");
        await page.getByLabel("Notes or pasted text", { exact: true }).fill("Synthetic PDF review");
        await page.getByLabel("Choose inbox attachments", { exact: true }).setInputFiles([
          { name: "synthetic.pdf", mimeType: "application/pdf", buffer: bytes },
          { name: "broken.pdf", mimeType: "application/pdf", buffer: Buffer.from("not a PDF") },
        ]);
        await page.getByRole("button", { name: "Save to inbox", exact: true }).click();
        await page.getByText(/Saved .+ to the inbox\./).waitFor();
        for (const label of ["Dismiss inbox message", "Dismiss notice"]) {
          const dismiss = page.getByRole("button", { name: label, exact: true });
          if (await dismiss.count()) await dismiss.click();
        }
        const retained = await page.evaluate(localWorkspace);
        await page.locator(".inbox-row").first().click();
        await page.getByRole("button", { name: "Review suggestions", exact: true }).last().click();
        const panel = page.locator(".document-review");
        const read = panel.getByRole("button", { name: "Read documents", exact: true });
        await read.click();
        await panel.getByRole("button", { name: "Cancel reading", exact: true }).click();
        const stopped = panel.getByText(
          "Reading stopped. Retry or review the originals manually.",
          {
            exact: true,
          },
        );
        await panel.getByRole("status").filter({ hasText: "Reading stopped" }).waitFor();
        assert.equal(await stopped.count(), 1);
        assert.equal(
          await panel.getByRole("alert").filter({ hasText: "Reading stopped" }).count(),
          0,
        );
        await read.click();
        await stopped.waitFor({ state: "hidden" });
        await panel.getByText("synthetic.pdf · ocr", { exact: true }).waitFor({ timeout: 120000 });
        await panel.getByText("synthetic.pdf · ocr", { exact: true }).click();
        const source = panel.locator("details").filter({ hasText: "synthetic.pdf · ocr" });
        assert.match(await source.innerText(), /Merchant: Text Store/);
        assert.match(await source.innerText(), /Total: \$42\.00/);
        assert.match(await source.innerText(), /\[Page break\]/);
        await panel.getByText("broken.pdf · unavailable", { exact: true }).waitFor();
        assert.match(
          await panel.locator(".document-review-warnings").innerText(),
          /Could not read/,
        );
        assert.deepEqual(
          await page.evaluate(localWorkspace),
          retained,
          "Reading must not post or alter records",
        );
        for (const width of [1280, 320]) {
          await page.setViewportSize({ width, height: 900 });
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          await page.screenshot({ path: join(evidence, `${engine}-${width}.png`), fullPage: true });
        }
        await panel.getByRole("button", { name: "Close review", exact: true }).click();
        await page.getByRole("button", { name: "Review suggestions", exact: true }).last().click();
        await panel.getByText("synthetic.pdf · ocr", { exact: true }).waitFor();
        await panel.getByText("broken.pdf · unavailable", { exact: true }).waitFor();
        assert.deepEqual(await page.evaluate(localWorkspace), retained);
        await panel.getByRole("button", { name: "Close review", exact: true }).click();
        await page.reload();
        await page.getByRole("button", { name: "Review suggestions", exact: true }).last().click();
        await page
          .locator(".document-review")
          .getByRole("button", { name: "Read documents", exact: true })
          .click();
        await page
          .locator(".document-review")
          .getByText("synthetic.pdf · ocr", { exact: true })
          .waitFor({ timeout: 120000 });
        assert.deepEqual(await page.evaluate(localWorkspace), retained);
        await page.goBack();
        await page.goForward();
        await page
          .locator(".document-review")
          .getByRole("button", { name: "Read documents", exact: true })
          .waitFor();
        assert.equal(
          await page
            .locator(".document-review")
            .getByRole("button", { name: "Read documents", exact: true })
            .isEnabled(),
          true,
        );
        assert.deepEqual(await page.evaluate(localWorkspace), retained);
        assert.deepEqual(errors, []);
        console.log(
          `${engine} ${browser.version()}: inbox upload, OCR controls, cancel/retry, source text, history/reload and 1280/320px unchanged records passed`,
        );
      } finally {
        await context.close();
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

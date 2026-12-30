// Disposable synthetic text reviews only; no cleanup, provider jobs or financial postings.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, firefox } from "playwright";
import { createState, applyCommand } from "../build/src/shared/domain.js";
import { mediaRecord } from "../build/src/shared/media.js";
import { SQLiteStore } from "../build/src/server/store.js";
import { startService } from "../build/src/server/runtime.js";
import { MemorySessions } from "../build/src/server/sessions.js";
import { seedBrowser, localWorkspace } from "./browser-test-utils.mjs";

const evidence = await mkdtemp(join(tmpdir(), "tillpool-media-review-evidence-"));
console.log(`Evidence ${evidence}`);
let fixture = createState(
  {
    name: "Synthetic text reviews",
    people: ["Alex"],
    businesses: [],
    mainBalance: "1000",
    mainCardBalance: "0",
  },
  "media-review",
  "2026-11-17T12:00:00.000Z",
);
const originals = ["alpha", "beta"].map((id) => {
  const text = `Merchant: Synthetic ${id}\nTotal: $12.40`;
  return {
    text,
    ref: {
      id,
      storageKey: id,
      name: `${id}.txt`,
      type: "text/plain",
      size: Buffer.byteLength(text),
      sha256: createHash("sha256").update(text).digest("hex"),
      location: "server",
    },
  };
});
for (const { text, ref } of originals) {
  fixture = applyCommand(fixture, {
    id: `attach-${ref.id}`,
    expectedRevision: fixture.revision,
    type: "workspace-change",
    payload: {
      kind: "intake",
      value: {
        id: `item-${ref.id}`,
        title: ref.name,
        text: "Synthetic reading fixture",
        kind: "expense",
        bookId: "household",
        personId: "",
        documents: [ref],
        status: "new",
        transactionIds: [],
        recordedAt: "2026-11-17T12:00:00.000Z",
      },
    },
  });
  fixture = applyCommand(fixture, {
    id: `read-${ref.id}`,
    expectedRevision: fixture.revision,
    type: "workspace-change",
    payload: {
      kind: "media",
      value: {
        id: ref.id,
        permanent: false,
        updatedAt: "2026-11-17T12:00:00.000Z",
        reason: "Synthetic reading",
        correctedText: text,
        ocr: { sourceId: ref.id, sourceName: ref.name, text, method: "text", warnings: [] },
      },
    },
  });
}
for (const [engine, type] of Object.entries({ chromium, firefox })) {
  const browser = await type.launch({ headless: true });
  try {
    for (const local of [false, true]) {
      const mode = local ? "browser" : "service";
      const directory = await mkdtemp(join(tmpdir(), "tillpool-media-review-store-"));
      const store = new SQLiteStore(join(directory, "ledger.sqlite"));
      await store.restore(fixture, null, null);
      const runtime = await startService({
        data: directory,
        webRoot: resolve("dist/web"),
        accessKey: "synthetic-media-key",
        cookieName: "tillpool_media_review",
        sessions: new MemorySessions(),
      });
      const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        serviceWorkers: "block",
      });
      const page = await context.newPage();
      const base = `http://127.0.0.1:${runtime.port}`,
        root = `${base}${local ? "/local/" : "/"}`;
      const headers = { Origin: base, "X-Tillpool-Request": "1" };
      try {
        page.setDefaultTimeout(15000);
        const errors = [];
        page.on("pageerror", (e) => errors.push(e.message));
        if (!local) {
          assert.equal(
            (
              await context.request.post(`${base}/api/login`, {
                headers,
                data: { key: "synthetic-media-key" },
              })
            ).status(),
            200,
          );
          for (const { text, ref } of originals) {
            assert.equal(
              (
                await context.request.post(`${base}/api/documents/start`, {
                  headers,
                  data: { document: ref },
                })
              ).status(),
              200,
            );
            assert.equal(
              (
                await context.request.post(`${base}/api/documents/${ref.id}/chunk?offset=0`, {
                  headers: { ...headers, "Content-Type": "application/octet-stream" },
                  data: Buffer.from(text),
                })
              ).status(),
              200,
            );
            assert.equal(
              (
                await context.request.post(`${base}/api/documents/${ref.id}/finish`, {
                  headers,
                  data: {},
                })
              ).status(),
              200,
            );
          }
        }
        await page.goto(root);
        if (local) {
          await seedBrowser(page, fixture);
          await page.reload();
        }
        await page.goto(`${root}?page=media`);
        if (!local) {
          // Status polling stops in a hidden tab and resumes as soon as it is visible.
          let polls = 0;
          page.on("request", (request) => {
            if (new URL(request.url()).pathname === "/api/media/status") polls++;
          });
          const visibility = (value) =>
            page.evaluate((state) => {
              Object.defineProperty(document, "visibilityState", {
                configurable: true,
                get: () => state,
              });
              document.dispatchEvent(new Event("visibilitychange"));
            }, value);
          await page.waitForResponse((r) => r.url().includes("/api/media/status"));
          await visibility("hidden");
          await page.waitForTimeout(300);
          polls = 0;
          await page.waitForTimeout(3500);
          assert.equal(polls, 0);
          const resumed = page.waitForResponse((r) => r.url().includes("/api/media/status"), {
            timeout: 2000,
          });
          await visibility("visible");
          await resumed;
        }
        const panel = page.locator(".media-review");
        const text = panel.getByLabel("Corrected text", { exact: true });
        const ack = panel.getByRole("checkbox", {
          name: "I compared this text with the original and corrected it.",
          exact: true,
        });
        const open = async (id) => {
          const row = page
            .locator(".media-row")
            .filter({ has: page.locator("summary strong", { hasText: `${id}.txt` }) });
          if (await row.evaluate((element) => !element.open))
            await row.locator(":scope > summary").click();
          await row.getByRole("button", { name: "Review & correct text", exact: true }).click();
          await text.waitFor();
        };
        const nav = (name) =>
          page.locator(".sidebar").getByRole("link", { name, exact: true }).click();
        const snapshot = async () =>
          local ? (await page.evaluate(localWorkspace)).state : (await store.load()).state;
        const replaceLocal = async (state, slotId) =>
          page.evaluate(
            async ({ state, slotId }) => {
              const db = await new Promise((resolve, reject) => {
                const request = indexedDB.open("tillpool-v1", 1);
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
              });
              await new Promise((resolve, reject) => {
                const tx = db.transaction(["datasets", "meta"], "readwrite");
                tx.objectStore("datasets").put({ slotId, state });
                tx.objectStore("meta").put(slotId, "active");
                tx.oncomplete = resolve;
                tx.onabort = () => reject(tx.error);
              });
              db.close();
            },
            { state, slotId },
          );
        await open("alpha");
        await text.fill("Unfinished alpha correction");
        await ack.check();
        await panel.getByRole("button", { name: "Close review", exact: true }).click();
        await open("beta");
        await text.fill("Separate beta correction");
        await open("alpha");
        assert.equal(await text.inputValue(), "Unfinished alpha correction");
        assert.equal(await ack.isChecked(), false);
        await ack.check();
        await nav("Accounts");
        await page.goBack();
        await text.waitFor();
        assert.equal(await text.inputValue(), "Unfinished alpha correction");
        assert.equal(await ack.isChecked(), false);
        await open("beta");
        assert.equal(await text.inputValue(), "Separate beta correction");
        await open("alpha");
        await ack.check();
        await panel.getByRole("button", { name: "Reset corrections", exact: true }).click();
        assert.equal(await text.inputValue(), originals[0].text);
        assert.equal(await ack.isChecked(), false);
        assert.deepEqual(
          await snapshot(),
          fixture,
          "Opening, editing, resetting and navigating cannot save corrections",
        );
        await text.fill("Saved alpha correction");
        await ack.check();
        if (!local) {
          await page.route("**/api/media/jobs", (route) =>
            route.fulfill({
              status: 503,
              contentType: "application/json",
              body: JSON.stringify({ error: "Synthetic review save unavailable" }),
            }),
          );
          await panel.getByRole("button", { name: "Save reviewed text", exact: true }).click();
          await panel
            .getByRole("alert")
            .filter({ hasText: "Synthetic review save unavailable" })
            .waitFor();
          await page.unroute("**/api/media/jobs");
          await nav("Accounts");
          await page.goBack();
          assert.equal(await text.inputValue(), "Saved alpha correction");
          assert.equal(await ack.isChecked(), false);
          await context.clearCookies();
          await page.getByRole("button", { name: "Refresh records", exact: true }).click();
          await page.getByLabel("Service access key", { exact: true }).fill("synthetic-media-key");
          await page.getByRole("button", { name: "Unlock workspace", exact: true }).click();
          await text.waitFor();
          assert.equal(await text.inputValue(), "Saved alpha correction");
          await ack.check();
        }
        if (local) {
          await panel.getByRole("button", { name: "Save reviewed text", exact: true }).click();
          await panel.waitFor({ state: "hidden" });
          await open("alpha");
        } else {
          // Hold the old save's refresh while history remounts the editor for a newer correction.
          // Both history entries must be in-app navigations, preserving the open workspace.
          await nav("Accounts");
          const mediaLink = page
            .locator(".sidebar")
            .getByRole("link", { name: "Storage & media", exact: true });
          if (!(await mediaLink.isVisible()))
            await page
              .locator(".sidebar")
              .getByRole("button", { name: "Workspace", exact: true })
              .click();
          await mediaLink.click();
          await text.waitFor();
          await ack.check();
          let announce,
            release,
            hold = true;
          const held = new Promise((resolve) => {
            announce = resolve;
          });
          const released = new Promise((resolve) => {
            release = resolve;
          });
          const handler = async (route) => {
            if (!hold) return route.continue();
            hold = false;
            const response = await route.fetch();
            announce();
            await released;
            await route.fulfill({ response });
          };
          await page.route("**/api/workspace", handler);
          await panel.getByRole("button", { name: "Save reviewed text", exact: true }).click();
          await held;
          await page.goBack();
          await page.goForward();
          await text.fill("Newer correction while previous save completes");
          const responseFinished = page.waitForResponse(
            (response) => response.url() === `${base}/api/workspace`,
          );
          release();
          await responseFinished;
          await page.evaluate(
            () =>
              new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
          );
          assert.equal(await text.inputValue(), "Newer correction while previous save completes");
          await page.unroute("**/api/workspace", handler);
          await panel
            .getByRole("button", {
              name: "Reload current reading (replace this draft)",
              exact: true,
            })
            .click();
        }
        assert.equal(await text.inputValue(), "Saved alpha correction");
        assert.equal(
          await panel.getByRole("alert").filter({ hasText: "This document changed" }).count(),
          0,
        );
        let current = await snapshot();
        assert.equal(mediaRecord(current, "alpha").correctedText, "Saved alpha correction");
        assert.equal(await ack.isChecked(), false);
        await text.fill("Unsaved after save");
        await page.reload();
        await open("alpha");
        assert.equal(
          await text.inputValue(),
          "Saved alpha correction",
          "Reload drops only temporary correction text",
        );
        await text.fill("Keep stale correction until explicitly replaced");
        await ack.check();
        const changed = applyCommand(current, {
          id: "new-alpha-reading",
          expectedRevision: current.revision,
          type: "workspace-change",
          payload: {
            kind: "media",
            value: {
              ...mediaRecord(current, "alpha"),
              correctedText: "New source reading",
              reviewedAt: undefined,
              updatedAt: "2026-11-17T13:00:00.000Z",
            },
          },
        });
        if (local) await replaceLocal(changed, "synthetic-monthly-slot");
        else {
          const ws = await store.load();
          await store.execute(ws.slotId, {
            id: "new-alpha-reading",
            expectedRevision: ws.state.revision,
            type: "workspace-change",
            payload: { kind: "media", value: mediaRecord(changed, "alpha") },
          });
        }
        await page.getByRole("button", { name: "Refresh records", exact: true }).click();
        await panel.getByRole("alert").filter({ hasText: "This document changed" }).waitFor();
        assert.equal(await text.inputValue(), "Keep stale correction until explicitly replaced");
        assert.equal(
          await panel.getByRole("button", { name: "Save reviewed text", exact: true }).isDisabled(),
          true,
        );
        await panel.getByRole("button", { name: "Close review", exact: true }).click();
        await open("alpha");
        await panel.getByRole("alert").filter({ hasText: "This document changed" }).waitFor();
        assert.equal(await text.inputValue(), "Keep stale correction until explicitly replaced");
        await panel
          .getByRole("button", { name: "Reload current reading (replace this draft)", exact: true })
          .click();
        assert.equal(await text.inputValue(), "New source reading");
        assert.equal(await ack.isChecked(), false);
        for (const width of [1280, 320]) {
          await page.setViewportSize({ width, height: 800 });
          await text.scrollIntoViewIfNeeded();
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          await page.screenshot({ path: join(evidence, `${engine}-${mode}-${width}.png`) });
        }
        await page.setViewportSize({ width: 1280, height: 800 });
        await text.fill("Must not enter replacement workspace");
        current = await snapshot();
        if (local) await replaceLocal(current, "synthetic-media-replacement");
        else {
          const ws = await store.load();
          await store.restore(current, ws.slotId, ws.state.revision);
        }
        await page.getByRole("button", { name: "Refresh records", exact: true }).click();
        await page
          .getByRole("status")
          .filter({ hasText: "The active workspace changed" })
          .waitFor();
        await panel.waitFor({ state: "hidden" });
        await open("alpha");
        assert.equal(await text.inputValue(), "New source reading");
        assert.deepEqual(await snapshot(), current);
        assert.deepEqual(current.entries, fixture.entries);
        assert.deepEqual(current.householdTransactions, fixture.householdTransactions);
        assert.deepEqual(errors, []);
        console.log(
          `${engine} ${mode}: correction retention, separate documents, reset, history, fresh acknowledgement, save/reload, stale-source and workspace guards passed`,
        );
      } catch (error) {
        await page.screenshot({
          path: join(evidence, `${engine}-${mode}-failure.png`),
          fullPage: true,
        });
        throw error;
      } finally {
        await context.close();
        await runtime.close();
        store.close();
        await rm(directory, { recursive: true, force: true });
      }
    }
  } finally {
    await browser.close();
  }
}

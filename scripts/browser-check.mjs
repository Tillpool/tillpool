// Disposable app checks only. No target URL or live data path is accepted.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, firefox } from "playwright";
import { appServer } from "../build/src/server/http.js";
import { SQLiteStore } from "../build/src/server/store.js";
import { applyCommand, createState } from "../build/src/shared/domain.js";

import { readTar, downloadBytes } from "./browser-test-utils.mjs";

const directory = await mkdtemp(join(tmpdir(), "tillpool-browser-check-"));
const evidence = await mkdtemp(join(tmpdir(), "tillpool-browser-evidence-"));
const store = new SQLiteStore(join(directory, "ledger.sqlite"));
let state = createState(
  {
    name: "Synthetic browser household",
    people: ["Alex", "Sam"],
    businesses: Array.from({ length: 4 }, (_, i) => ({
      name: `Studio ${i + 1}`,
      owner: "Alex",
      balance: "0",
      cardBalance: "0",
    })),
    mainBalance: "0",
    mainCardBalance: "0",
    openingDate: "2026-01-01",
  },
  "browser-fixture",
  "2026-01-01T00:00:00Z",
);
state = applyCommand(state, {
  id: "year-operation",
  expectedRevision: state.revision,
  type: "finance-change",
  payload: {
    kind: "tax-year",
    value: {
      id: "year",
      beforeVersion: null,
      notes: "Synthetic annual evidence",
      sourceItemId: "",
      year: 2026,
      filingStatus: "joint",
      residency: "full-year-mo",
      personIds: ["person-1", "person-2"],
    },
  },
});
await store.restore(state, null, null);
const server = appServer(
  store,
  "synthetic-browser-key",
  resolve("dist/web"),
  undefined,
  "tillpool_browser_check",
);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
try {
  for (const [engine, browserType] of Object.entries({ chromium, firefox })) {
    const browser = await browserType.launch({ headless: true });
    try {
      for (const mode of ["service", "browser"]) {
        const context = await browser.newContext({
          viewport: { width: 1100, height: 850 },
          acceptDownloads: true,
        });
        const page = await context.newPage();
        page.setDefaultTimeout(15000);
        try {
          const errors = [];
          page.on("pageerror", (error) => errors.push(error.message));
          const prefix = mode === "browser" ? "/local/" : "/";
          if (mode === "service") {
            const current = await store.load();
            await store.restore(state, current.slotId, current.state.revision);
            const response = await context.request.post(`${base}/api/login`, {
              headers: { Origin: base, "X-Tillpool-Request": "1" },
              data: { key: "synthetic-browser-key" },
            });
            assert.equal(response.status(), 200);
          }
          await page.goto(base + prefix);
          if (mode === "browser") {
            await page.evaluate(async (fixture) => {
              const db = await new Promise((resolve, reject) => {
                const request = indexedDB.open("tillpool-v1", 1);
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
              });
              await new Promise((resolve, reject) => {
                const tx = db.transaction(["datasets", "meta"], "readwrite");
                tx.objectStore("datasets").put({
                  slotId: "synthetic-browser-slot",
                  state: fixture,
                });
                tx.objectStore("meta").put("synthetic-browser-slot", "active");
                tx.oncomplete = resolve;
                tx.onabort = () => reject(tx.error);
              });
              db.close();
            }, state);
          }
          await page.goto(`${base}${prefix}?page=taxes&year=2026`);
          await page
            .getByRole("button", { name: "Download preparer handoff", exact: true })
            .waitFor();
          await page
            .getByRole("button", { name: "Add annual wage statement", exact: true })
            .click();
          await page.getByLabel("Employer", { exact: true }).fill("Synthetic wage employer");
          await page.getByLabel("Statement reference", { exact: true }).fill("W2-A");
          await page.getByLabel("Box 1 · Federal wages (USD)", { exact: true }).fill("50000.01");
          await page
            .getByLabel("Annual wage notes", { exact: true })
            .fill("Synthetic annual form reviewed");
          await page.getByLabel("Review status", { exact: true }).selectOption("reviewed");
          await page
            .getByRole("button", { name: "Save annual wage statement", exact: true })
            .click();
          await page
            .getByRole("alert")
            .filter({ hasText: "Confirm each supported wage box; unknown is not zero." })
            .waitFor();
          assert.equal(
            await page.getByLabel("Box 1 · Federal wages (USD)", { exact: true }).inputValue(),
            "50000.01",
          );
          for (const label of [
            "Box 2 · Federal income tax withheld",
            "Box 3 · Social Security wages",
            "Box 4 · Social Security tax withheld",
            "Box 5 · Medicare wages and tips",
            "Box 6 · Medicare tax withheld",
            "Box 16 · Missouri wages",
            "Box 17 · Missouri income tax withheld",
          ]) {
            await page
              .getByLabel(`${label} (USD)`, { exact: true })
              .fill(label.startsWith("Box 2 ") ? "1234.56" : "0");
          }
          await page.getByLabel("Review status", { exact: true }).selectOption("reviewed");
          await page.setViewportSize({ width: 320, height: 800 });
          assert.equal(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            true,
          );
          await page.screenshot({
            path: join(evidence, `${engine}-${mode}-wage-editor.png`),
            fullPage: true,
          });
          await page
            .getByRole("button", { name: "Save annual wage statement", exact: true })
            .click();
          await page
            .getByRole("button", { name: "Save annual wage statement", exact: true })
            .waitFor({ state: "hidden" });
          await page
            .getByRole("button", { name: "Edit wage statement · W2-A", exact: true })
            .waitFor();
          await page
            .getByRole("button", { name: "Edit wage statement · W2-A", exact: true })
            .click();
          await page.getByLabel("Statement type", { exact: true }).selectOption("corrected");
          await page.getByLabel("Box 1 · Federal wages (USD)", { exact: true }).fill("49999.99");
          await page.getByLabel("Review status", { exact: true }).selectOption("reviewed");
          await page
            .getByRole("button", { name: "Save annual wage statement", exact: true })
            .click();
          await page
            .getByRole("button", { name: "Save annual wage statement", exact: true })
            .waitFor({ state: "hidden" });
          await page
            .getByRole("button", { name: "Edit wage statement · W2-A", exact: true })
            .waitFor();
          await page.reload();
          await page
            .getByRole("button", { name: "Save annual wage statement", exact: true })
            .waitFor({ state: "hidden" });
          await page
            .getByRole("button", { name: "Edit wage statement · W2-A", exact: true })
            .waitFor();
          await page
            .getByRole("button", { name: "Edit wage statement · W2-A", exact: true })
            .click();
          let current;
          if (mode === "service") current = await store.load();
          else
            current = await page.evaluate(async () => {
              const db = await new Promise((resolve, reject) => {
                const r = indexedDB.open("tillpool-v1", 1);
                r.onsuccess = () => resolve(r.result);
                r.onerror = () => reject(r.error);
              });
              const result = await new Promise((resolve, reject) => {
                const t = db.transaction(["datasets"], "readonly");
                const r = t.objectStore("datasets").get("synthetic-browser-slot");
                r.onsuccess = () => resolve(r.result);
                r.onerror = () => reject(r.error);
              });
              db.close();
              return result;
            });
          const profile = current.state.financeEvents.filter((e) => e.type === "tax-year").at(-1);
          const profileCommand = {
            id: `profile-refresh-${current.state.revision}`,
            expectedRevision: current.state.revision,
            type: "finance-change",
            payload: {
              kind: "tax-year",
              value: {
                ...profile.value,
                beforeVersion: profile.id,
                notes: "Synthetic annual evidence updated",
              },
            },
          };
          if (mode === "service") await store.execute(current.slotId, profileCommand);
          else {
            const changed = { ...current, state: applyCommand(current.state, profileCommand) };
            await page.evaluate(async (value) => {
              const db = await new Promise((resolve, reject) => {
                const r = indexedDB.open("tillpool-v1", 1);
                r.onsuccess = () => resolve(r.result);
                r.onerror = () => reject(r.error);
              });
              await new Promise((resolve, reject) => {
                const t = db.transaction(["datasets"], "readwrite");
                t.objectStore("datasets").put(value);
                t.oncomplete = resolve;
                t.onabort = () => reject(t.error);
              });
              db.close();
            }, changed);
          }
          await page.getByRole("button", { name: "Refresh records", exact: true }).click();
          await page
            .getByRole("button", { name: "Use current wage evidence", exact: true })
            .waitFor();
          assert.equal(
            await page
              .getByRole("button", { name: "Save annual wage statement", exact: true })
              .isDisabled(),
            true,
          );
          assert.equal(
            await page.getByLabel("Box 1 · Federal wages (USD)", { exact: true }).inputValue(),
            "49999.99",
          );
          await page
            .getByRole("button", { name: "Use current wage evidence", exact: true })
            .click();
          assert.equal(
            await page.getByLabel("Review status", { exact: true }).inputValue(),
            "draft",
          );
          await page.getByLabel("Review status", { exact: true }).selectOption("reviewed");
          await page
            .getByRole("button", { name: "Save annual wage statement", exact: true })
            .click();
          await page
            .getByRole("button", { name: "Save annual wage statement", exact: true })
            .waitFor({ state: "hidden" });
          await page
            .getByRole("button", { name: "Edit wage statement · W2-A", exact: true })
            .waitFor();
          const downloaded = page.waitForEvent("download");
          await page
            .getByRole("button", { name: "Download preparer handoff", exact: true })
            .click();
          const file = await downloaded;
          assert.match(file.suggestedFilename(), /tax-handoff-2026-r/);
          const handoff = (await downloadBytes(file)).toString();
          assert.match(handoff, /Synthetic annual evidence/);
          assert.match(handoff, /Box 1 · Federal wages: 49999.99/);
          assert.match(handoff, /Box 2 · Federal income tax withheld: 1234.56/);
          assert.match(handoff, /corrected/);
          await page.setViewportSize({ width: 1100, height: 850 });
          const archiveDownload = page.waitForEvent("download");
          await page
            .getByRole("button", { name: "Download annual tax archive", exact: true })
            .click();
          const archive = await archiveDownload;
          assert.match(archive.suggestedFilename(), /tillpool-tax-2026-r/);
          const members = readTar(await downloadBytes(archive));
          const manifest = JSON.parse(members.get("manifest.json"));
          assert.equal(manifest.format, "FINTAXPK01");
          assert.equal(manifest.preparationOnly, true);
          assert.equal(manifest.files.length, members.size - 1);
          for (const member of manifest.files) {
            const content = members.get(member.name);
            assert.equal(content.length, member.bytes);
            assert.equal(createHash("sha256").update(content).digest("hex"), member.sha256);
          }
          assert.match(members.get("preparation.txt").toString(), /Federal wages: 49999.99/);
          assert.match(members.get("annual-wages.csv").toString(), /1234.56/);
          assert.equal(members.has("cash-ledger/manifest.json"), true);
          assert.match(
            members.get("guides/freetaxusa.txt").toString(),
            /not an original form upload/,
          );
          await page.getByText(/Downloaded .* files from revision/).waitFor();
          await page
            .getByRole("button", { name: "Edit wage statement · W2-A", exact: true })
            .click();
          await page.waitForFunction(() =>
            [...document.querySelectorAll("button")].some(
              (b) => b.textContent === "Download annual tax archive" && b.disabled,
            ),
          );
          assert.equal(
            await page
              .getByRole("button", { name: "Download annual tax archive", exact: true })
              .isDisabled(),
            true,
          );
          await page
            .getByLabel("Annual wage notes", { exact: true })
            .fill("Reviewed after handoff checkpoint");
          await page
            .getByRole("button", { name: "Save annual wage statement", exact: true })
            .click();
          await page.getByText(/Records changed after that download/).waitFor();
          await page.screenshot({
            path: join(evidence, `${engine}-${mode}-tax-desktop.png`),
            fullPage: true,
          });
          await page.setViewportSize({ width: 320, height: 800 });
          assert.equal(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            true,
          );
          await page.screenshot({
            path: join(evidence, `${engine}-${mode}-tax.png`),
            fullPage: true,
          });
          await page.goto(`${base}${prefix}?page=backup`);
          await page.getByRole("heading", { name: "Backup & restore", exact: true }).waitFor();
          await page.goBack();
          await page
            .getByRole("button", { name: "Download preparer handoff", exact: true })
            .waitFor();
          await page.reload();
          await page
            .getByRole("button", { name: "Download preparer handoff", exact: true })
            .waitFor();
          assert.deepEqual(errors, []);
          console.log(
            `${engine} ${browser.version()} ${mode}: wage validation/draft retention, correction/reload, stale-context recovery, handoff/archive downloads and checksums, checkpoint staleness, 320px layout, backup navigation and Back passed`,
          );
        } catch (error) {
          console.error(`${engine} ${mode}: ${await page.locator("body").innerText()}`);
          await page.screenshot({
            path: join(evidence, `${engine}-${mode}-failure.png`),
            fullPage: true,
          });
          console.error(`Failure screenshot: ${evidence}`);
          throw error;
        } finally {
          await context.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
  console.log(`Screenshots: ${evidence}`);
} finally {
  server.close();
  await once(server, "close");
  store.close();
  await rm(directory, { recursive: true, force: true });
}

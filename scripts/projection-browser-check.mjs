// Isolated synthetic installations only; no live URL/data-directory argument.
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
import { taxContextVersion } from "../build/src/shared/tax-finance.js";
import { PROJECTION_CHECKS } from "../build/src/shared/tax-projection.js";
import { downloadBytes, localWorkspace, readTar, seedBrowser } from "./browser-test-utils.mjs";
const directory = await mkdtemp(join(tmpdir(), "tillpool-projection-check-"));
const evidence = await mkdtemp(join(tmpdir(), "tillpool-projection-evidence-"));
const store = new SQLiteStore(join(directory, "ledger.sqlite"));
const at = "2026-10-30T12:00:00.000Z";
let state = createState(
  {
    name: "Synthetic projection household",
    people: ["Alex", "Sam"],
    businesses: Array.from({ length: 4 }, (_, i) => ({
      name: `Studio ${i}`,
      owner: "Alex",
      balance: "0",
      cardBalance: "0",
    })),
    mainBalance: "0",
    mainCardBalance: "0",
    openingDate: "2026-01-01",
  },
  "projection-browser",
  at,
);
function post(kind, value) {
  state = applyCommand(state, {
    id: `fixture-${state.revision}`,
    expectedRevision: state.revision,
    type: "finance-change",
    payload: { kind, value },
  });
}
post("tax-year", {
  id: "year",
  beforeVersion: null,
  year: 2026,
  personIds: ["person-1"],
  filingStatus: "single",
  residency: "full-year-mo",
  notes: "Synthetic profile",
  sourceItemId: "",
});
for (const kind of ["business", "rental"]) {
  post("tax-activity", {
    id: kind,
    beforeVersion: null,
    yearId: "year",
    kind,
    name: kind === "business" ? "Studio projection" : "Oak rental",
    personId: "person-1",
    bookId: kind === "business" ? "business-a" : "",
    classification: kind === "business" ? "sole-proprietor" : "direct-property",
    location: "Missouri",
    ownership: "Individual 100%",
    availableDate: "2026-01-01",
    rentalDays: 365,
    personalDays: 0,
    priorDepreciationCents: "0",
    suspendedLossCents: "0",
    archived: false,
    notes: "Reviewed activity",
    sourceItemId: "",
  });
  const value = {
    id: `line-${kind}`,
    beforeVersion: null,
    activityId: kind,
    contextVersion: "",
    line: kind === "business" ? "receipts" : "rent",
    amountCents: kind === "business" ? "10000000" : "1200000",
    transactionId: "",
    sourceBookId: "",
    sourceFingerprint: "",
    status: "reviewed",
    sourceItemId: "",
    notes: "Synthetic annual summary",
  };
  post("tax-workpaper", { ...value, contextVersion: taxContextVersion(state, value) });
}
await store.restore(state, null, null);
const server = appServer(
  store,
  "synthetic-projection-key",
  resolve("dist/web"),
  undefined,
  "tillpool_projection_check",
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
        try {
          const page = await context.newPage();
          page.setDefaultTimeout(15000);
          const errors = [];
          page.on("pageerror", (e) => errors.push(e.message));
          const prefix = mode === "browser" ? "/local/" : "/";
          if (mode === "service") {
            const current = await store.load();
            await store.restore(state, current.slotId, current.state.revision);
            const login = await context.request.post(`${base}/api/login`, {
              headers: { Origin: base, "X-Tillpool-Request": "1" },
              data: { key: "synthetic-projection-key" },
            });
            assert.equal(login.status(), 200);
          }
          await page.goto(base + prefix);
          if (mode === "browser") await seedBrowser(page, state);
          await page.goto(`${base}${prefix}?page=taxes&year=2026`);
          const panel = page.getByRole("region", { name: "Annual tax projection", exact: true });
          await panel
            .getByRole("heading", { name: "Projection needs review", exact: true })
            .waitFor();
          await panel
            .getByRole("button", { name: "Set up projection review", exact: true })
            .click();
          assert.equal(
            await page
              .getByRole("button", { name: "Download annual tax archive", exact: true })
              .isDisabled(),
            true,
          );
          assert.equal(
            await page
              .getByRole("button", { name: "Add annual wage statement", exact: true })
              .isDisabled(),
            true,
          );
          for (const check of PROJECTION_CHECKS)
            assert.equal(await panel.getByLabel(check.label, { exact: true }).isChecked(), false);
          await panel
            .getByLabel("Projection review and source notes", { exact: true })
            .fill("Synthetic full-year sources and external rental worksheet reviewed");
          await panel
            .getByLabel("Treatment and source worksheet · Studio projection", { exact: true })
            .fill("Reviewed Schedule C and material participation");
          await panel
            .getByLabel("Treatment and source worksheet · Oak rental", { exact: true })
            .fill("Reviewed allowed rental 0 after documented deductions, no services, not QBI");
          await panel.getByRole("button", { name: "Save projection review", exact: true }).click();
          await panel.getByRole("alert").filter({ hasText: "unknown is not zero" }).waitFor();
          await panel
            .getByLabel("Allowed rental income or loss · Oak rental (USD)", { exact: true })
            .fill("0");
          await panel
            .getByLabel("Eligible rental QBI · Oak rental (USD)", { exact: true })
            .fill("0");
          await panel.getByRole("button", { name: "Save projection review", exact: true }).click();
          await panel
            .getByRole("button", { name: "Save projection review", exact: true })
            .waitFor({ state: "hidden" });
          await panel
            .getByRole("heading", { name: "Projection needs review", exact: true })
            .waitFor();
          assert.equal(await panel.locator(".tax-totals").count(), 0);
          await panel
            .getByRole("button", { name: "Review projection inputs", exact: true })
            .click();
          for (const check of PROJECTION_CHECKS)
            await panel.getByLabel(check.label, { exact: true }).check();
          await panel
            .getByLabel(
              "Material participation under section 469(h) confirmed · Studio projection",
              { exact: true },
            )
            .check();
          await page.setViewportSize({ width: 320, height: 800 });
          assert.equal(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            true,
          );
          await panel.screenshot({ path: join(evidence, `${engine}-${mode}-review.png`) });
          await panel.getByRole("button", { name: "Save projection review", exact: true }).click();
          await panel
            .getByRole("button", { name: "Save projection review", exact: true })
            .waitFor({ state: "hidden" });
          await panel.getByRole("status").filter({ hasText: "Annual planning estimate" }).waitFor();
          assert.match(await panel.innerText(), /\$22,364\.55/);
          assert.match(await panel.innerText(), /\$2,433\.00/);
          await panel.screenshot({ path: join(evidence, `${engine}-${mode}-estimate.png`) });
          await panel
            .getByRole("heading", { name: "2026 federal & Missouri projection", exact: true })
            .scrollIntoViewIfNeeded();
          await page.screenshot({ path: join(evidence, `${engine}-${mode}-phone-viewport.png`) });
          await page.setViewportSize({ width: 1100, height: 850 });
          await panel
            .getByRole("heading", { name: "2026 federal & Missouri projection", exact: true })
            .scrollIntoViewIfNeeded();
          await page.screenshot({ path: join(evidence, `${engine}-${mode}-desktop-viewport.png`) });
          let pending = page.waitForEvent("download");
          await panel
            .getByRole("button", { name: "Download projection checkpoint", exact: true })
            .click();
          const checkpoint = JSON.parse(await downloadBytes(await pending));
          assert.equal(checkpoint.format, "FINTAXPROJ01");
          assert.equal(checkpoint.status, "estimate");
          assert.equal(checkpoint.totals.federalTaxCents, "2236455");
          assert.equal(checkpoint.totals.missouriTaxCents, "243300");
          assert.equal(checkpoint.inputs.lines.length, 2);
          assert.equal(checkpoint.review.checks.length, PROJECTION_CHECKS.length);
          await page.reload();
          await panel.getByRole("status").filter({ hasText: "Annual planning estimate" }).waitFor();
          pending = page.waitForEvent("download");
          await page
            .getByRole("button", { name: "Download annual tax archive", exact: true })
            .click();
          const files = readTar(await downloadBytes(await pending));
          const manifest = JSON.parse(files.get("manifest.json"));
          assert.equal(JSON.parse(files.get("projection.json")).totals.federalTaxCents, "2236455");
          for (const file of manifest.files)
            assert.equal(
              createHash("sha256").update(files.get(file.name)).digest("hex"),
              file.sha256,
            );
          await panel
            .getByRole("button", { name: "Review projection inputs", exact: true })
            .click();
          await panel
            .getByLabel("Projection review and source notes", { exact: true })
            .fill("Retained draft after independently changed source");
          const current =
            mode === "service" ? await store.load() : await page.evaluate(localWorkspace);
          const profile = current.state.financeEvents.find((e) => e.type === "tax-year");
          const command = {
            id: `independent-${current.state.revision}`,
            expectedRevision: current.state.revision,
            type: "finance-change",
            payload: {
              kind: "tax-year",
              value: {
                ...profile.value,
                beforeVersion: profile.id,
                notes: "Independently updated annual source scope",
              },
            },
          };
          if (mode === "service") await store.execute(current.slotId, command);
          else {
            const changed = { ...current, state: applyCommand(current.state, command) };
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
          await panel
            .getByRole("alert")
            .filter({ hasText: "Sources changed while this review was open" })
            .waitFor();
          assert.equal(
            await panel
              .getByRole("button", { name: "Save projection review", exact: true })
              .isDisabled(),
            true,
          );
          assert.equal(
            await panel
              .getByLabel("Projection review and source notes", { exact: true })
              .inputValue(),
            "Retained draft after independently changed source",
          );
          await panel
            .getByRole("button", { name: "Cancel projection review", exact: true })
            .click();
          await panel
            .getByRole("heading", { name: "Projection needs review", exact: true })
            .waitFor();
          assert.equal(await panel.locator(".tax-totals").count(), 0);
          assert.equal(
            await panel
              .getByRole("button", { name: "Review projection inputs", exact: true })
              .evaluate((el) => el === document.activeElement),
            true,
          );
          pending = page.waitForEvent("download");
          await panel
            .getByRole("button", { name: "Download projection checkpoint", exact: true })
            .click();
          const blocked = JSON.parse(await downloadBytes(await pending));
          assert.equal(blocked.totals, null);
          assert.ok(blocked.issues.some((i) => i.includes("sources changed")));
          assert.equal(checkpoint.totals.federalTaxCents, "2236455"); // prior download immutable
          await page.setViewportSize({ width: 1100, height: 850 });
          await panel.screenshot({ path: join(evidence, `${engine}-${mode}-blocked.png`) });
          // Browser history can leave an editor even when in-app tabs are disabled.
          for (const editorName of ["Review projection inputs", "Add annual wage statement"]) {
            await page.getByRole("button", { name: "Guides & references", exact: true }).click();
            await page.getByRole("button", { name: "Businesses & rentals", exact: true }).click();
            await page.getByRole("button", { name: editorName, exact: true }).click();
            if (editorName === "Add annual wage statement") {
              await page.getByRole("button", { name: "Cancel wage entry", exact: true }).click();
              assert.equal(
                await page
                  .getByRole("button", { name: editorName, exact: true })
                  .evaluate((el) => el === document.activeElement),
                true,
              );
              await page.getByRole("button", { name: editorName, exact: true }).click();
            }
            await page.goBack();
            await page.getByRole("button", { name: "Businesses & rentals", exact: true }).waitFor();
            assert.equal(
              await page
                .getByRole("button", { name: "Businesses & rentals", exact: true })
                .isDisabled(),
              false,
            );
            await page.goForward();
            await panel
              .getByRole("button", { name: "Review projection inputs", exact: true })
              .waitFor();
            assert.equal(
              await page
                .getByRole("button", { name: "Guides & references", exact: true })
                .isDisabled(),
              false,
            );
          }
          assert.deepEqual(errors, []);
          console.log(
            `${engine} ${browser.version()} ${mode}: projection scope, exact estimate, exports, reload, narrow layout and stale draft passed`,
          );
        } finally {
          await context.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
  console.log(`Projection browser evidence: ${evidence}`);
} finally {
  await new Promise((resolve) => server.close(resolve));
  store.close();
  await rm(directory, { recursive: true, force: true });
}

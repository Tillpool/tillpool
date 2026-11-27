// Disposable synthetic state only; this harness accepts no live URL or data path.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { chromium, firefox } from "playwright";
import { appServer } from "../build/src/server/http.js";
import { SQLiteStore } from "../build/src/server/store.js";
import { createState, applyCommand } from "../build/src/shared/domain.js";
import { checksum } from "../build/src/shared/backup.js";
import { inferMapping } from "../build/src/shared/csv.js";
import { localWorkspace, seedBrowser } from "./browser-test-utils.mjs";
const directory = await mkdtemp(join(tmpdir(), "tillpool-import-settings-"));
const evidence = await mkdtemp(join(tmpdir(), "tillpool-import-settings-evidence-"));
const store = new SQLiteStore(join(directory, "ledger.sqlite"));
let fixture = createState(
  {
    name: "Synthetic imports",
    people: ["Alex"],
    businesses: [{ name: "Studio", owner: "Alex", balance: "100", cardBalance: "0" }],
    mainBalance: "100",
    mainCardBalance: "0",
    openingDate: "2026-01-01",
  },
  "settings-fixture",
  "2026-11-01T00:00:00Z",
);
const headers = ["Date", "Description", "Amount", "ID"];
const csv = "Date,Description,Amount,ID\n2026-11-02,ACME TOOLS,-12.34,NEW";
const oldCsv = csv.replace("NEW", "OLD");
fixture = applyCommand(fixture, {
  id: "old-file",
  expectedRevision: fixture.revision,
  type: "import-file",
  payload: {
    accountId: "business-a.bank",
    fileName: "old.csv",
    sourceText: oldCsv,
    sha256: await checksum(new TextEncoder().encode(oldCsv)),
    mapping: inferMapping(headers, ","),
    recordedAt: "2026-11-02T00:00:00.000Z",
  },
});
for (const [id, accountId, description] of [
  ["household-deposit", "household.bank", "PAYROLL PAY"],
  ["card-charge", "household.card", "ACME TOOLS"],
]) {
  const sourceText = `Date,Description,Amount,ID\n2026-11-03,${description},12.34,${id}`;
  fixture = applyCommand(fixture, {
    id,
    expectedRevision: fixture.revision,
    type: "import-file",
    payload: {
      accountId,
      fileName: `${id}.csv`,
      sourceText,
      sha256: await checksum(new TextEncoder().encode(sourceText)),
      mapping: inferMapping(headers, ","),
      recordedAt: "2026-11-03T00:00:00.000Z",
    },
  });
}
for (const [id, match, category] of [
  ["interest-rule", "payroll", "Interest"],
  ["pay-rule", "pay", "Take-home pay"],
])
  fixture = applyCommand(fixture, {
    id: `rule-${id}`,
    expectedRevision: fixture.revision,
    type: "workspace-change",
    payload: {
      kind: "review-rule",
      value: { id, enabled: true, match, kind: "income", payee: "", category },
    },
  });
await store.restore(fixture, null, null);
const server = appServer(
  store,
  "synthetic-import-key",
  resolve("dist/web"),
  undefined,
  "tillpool_import_settings",
);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
try {
  for (const [engine, type] of Object.entries({ chromium, firefox })) {
    const browser = await type.launch({ headless: true });
    try {
      for (const mode of ["service", "browser"]) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (e) => errors.push(e.message));
        page.setDefaultTimeout(10000);
        try {
          if (mode === "service") {
            const current = await store.load();
            await store.restore(fixture, current.slotId, current.state.revision);
            const login = await context.request.post(`${base}/api/login`, {
              headers: { Origin: base, "X-Tillpool-Request": "1" },
              data: { key: "synthetic-import-key" },
            });
            assert.equal(login.status(), 200);
          }
          const prefix = mode === "browser" ? "/local/" : "/";
          await page.goto(base + prefix);
          if (mode === "browser") await seedBrowser(page, fixture);
          const url = `${base}${prefix}?page=imports&view=bank&account=business-a.bank`;
          const snapshot = async () =>
            mode === "service"
              ? (await store.load()).state
              : (await page.evaluate(localWorkspace)).state;
          await page.goto(url);
          await page.getByText(/Payee & category review rules/).click();
          await page.getByRole("button", { name: "Add review rule", exact: true }).click();
          await page.getByLabel("Payee contains", { exact: true }).fill("acme");
          await page.getByLabel("Suggested payee (optional)", { exact: true }).fill("Acme Tools");
          await page
            .getByLabel("Suggested category (optional)", { exact: true })
            .fill("Software subscriptions");
          await page.getByRole("button", { name: "Save rule", exact: true }).click();
          await page.getByText("Review rule saved.", { exact: true }).waitFor();
          await page.reload();
          await page.getByRole("button", { name: "Import CSV / TSV", exact: true }).click();
          const upload = async (contents) =>
            page.getByLabel("Statement file (CSV / TSV)", { exact: true }).setInputFiles({
              name: "new.csv",
              mimeType: "text/csv",
              buffer: Buffer.from(contents),
            });
          await upload(csv.replace("Description", "Merchant"));
          await page
            .getByText("No matching saved mappings", { exact: true })
            .waitFor({ state: "attached" });
          await upload(csv);
          await page.getByLabel("Reuse a saved mapping", { exact: true }).selectOption("old-file");
          assert.equal(await page.getByLabel("Amount column", { exact: true }).inputValue(), "2");
          await page.getByRole("button", { name: "Save file for review", exact: true }).click();
          await page.getByRole("heading", { name: "new.csv", exact: true }).waitFor();
          await page.getByRole("button", { name: "Review row", exact: true }).click();
          assert.equal(await page.getByRole("button", { name: /Apply suggestion/ }).count(), 0);
          await page.getByLabel("Row action", { exact: true }).selectOption("purchase");
          await page.getByRole("button", { name: /Apply suggestion/ }).click();
          assert.equal(
            await page.getByLabel("Payee / payer", { exact: true }).inputValue(),
            "Acme Tools",
          );
          assert.equal(
            await page.getByLabel("Expense category", { exact: true }).inputValue(),
            "Software subscriptions",
          );
          await page.getByLabel("Payee / payer", { exact: true }).fill("My manual payee");
          const category = page.getByLabel("Expense category", { exact: true });
          const alternate =
            (await category.locator("option").first().getAttribute("value")) ??
            (await category.locator("option").first().innerText());
          await category.selectOption({ label: alternate });
          await page.getByRole("button", { name: /Apply suggestion/ }).click();
          assert.equal(
            await page.getByLabel("Payee / payer", { exact: true }).inputValue(),
            "My manual payee",
          );
          assert.equal(await category.inputValue(), alternate);
          assert.equal((await snapshot()).entries.length, fixture.entries.length);
          for (const width of [1280, 320]) {
            await page.setViewportSize({ width, height: 900 });
            assert.equal(
              await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
              true,
            );
            await page.screenshot({
              path: join(evidence, `${engine}-${mode}-${width}.png`),
              fullPage: true,
            });
          }
          await page.getByRole("button", { name: "Add to review", exact: true }).click();
          await page.getByRole("button", { name: /Save .*review/ }).click();
          await page
            .getByRole("button", { name: "Save reviewed rows", exact: true })
            .waitFor({ state: "hidden" });
          const saved = await snapshot();
          assert.equal(saved.purchases.at(-1).payee, "My manual payee");
          assert.equal(saved.purchases.at(-1).totalCents, "1234");
          await page.reload();
          assert.equal((await snapshot()).purchases.at(-1).payee, "My manual payee");

          const beforeRules = (await snapshot()).entries.length;
          await page.goto(
            `${base}${prefix}?page=imports&view=bank&account=household.bank&record=household-deposit`,
          );
          await page.getByRole("heading", { name: "household-deposit.csv", exact: true }).waitFor();
          await page.getByRole("button", { name: "Review row", exact: true }).click();
          await page.getByLabel("Row action", { exact: true }).selectOption("household-income");
          await page
            .getByRole("button", { name: "Apply suggestion for payroll", exact: true })
            .click();
          assert.equal(
            await page.getByLabel("Household income category", { exact: true }).inputValue(),
            "Interest",
          );
          await page.getByLabel("Received by", { exact: true }).selectOption("household");
          await page.getByRole("button", { name: "Apply suggestion for pay", exact: true }).click();
          assert.equal(
            await page.getByLabel("Household income category", { exact: true }).inputValue(),
            "Take-home pay",
          );
          assert.equal(await page.getByLabel("Received by", { exact: true }).inputValue(), "");
          await page.getByLabel("Received by", { exact: true }).selectOption({ label: "Alex" });
          await page.getByRole("button", { name: "Add to review", exact: true }).click();
          assert.equal((await snapshot()).entries.length, beforeRules);
          await page.goto(
            `${base}${prefix}?page=imports&view=bank&account=household.card&record=card-charge`,
          );
          await page.getByRole("heading", { name: "card-charge.csv", exact: true }).waitFor();
          await page.getByRole("button", { name: "Review row", exact: true }).click();
          await page.getByLabel("Row action", { exact: true }).selectOption("purchase");
          await page
            .getByRole("button", { name: "Apply suggestion for acme", exact: true })
            .click();
          assert.equal(
            await page.getByLabel("Expense category", { exact: true }).inputValue(),
            "Software subscriptions",
          );
          assert.equal((await snapshot()).entries.length, beforeRules);
          assert.deepEqual(errors, []);
          console.log(
            `${engine} ${mode}: persisted rule management, header mismatch, mapping reuse, explicit suggestions, manual edits, reviewed exact posting, reload, income recipient resets, positive card expenses and 1280/320px passed`,
          );
        } catch (error) {
          console.error(await page.locator("body").innerText());
          throw error;
        } finally {
          await context.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
  console.log(`Import screenshots: ${evidence}`);
} finally {
  server.close();
  await once(server, "close");
  store.close();
  await rm(directory, { recursive: true, force: true });
}

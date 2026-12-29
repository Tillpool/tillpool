// Transaction browsing and repayment against disposable synthetic records in both editions.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, firefox } from "playwright";
import { SQLiteStore } from "../build/src/server/store.js";
import { startService } from "../build/src/server/runtime.js";
import { MemorySessions } from "../build/src/server/sessions.js";
import { applyCommand, createState } from "../build/src/shared/domain.js";
import { parseCsv } from "../build/src/shared/csv.js";
import { downloadBytes, localWorkspace, seedBrowser } from "./browser-test-utils.mjs";

let fixture = createState(
  {
    name: "Synthetic transaction household",
    mainBalance: "1000",
    mainCardBalance: "0",
    people: ["Alex"],
    businesses: [{ name: "Synthetic studio", owner: "Alex", balance: "1000", cardBalance: "0" }],
  },
  "synthetic-transactions",
  "2026-01-01T00:00:00.000Z",
);
const apply = (command) => {
  fixture = applyCommand(fixture, { ...command, expectedRevision: fixture.revision });
};
apply({
  id: "purchase",
  type: "purchase",
  payload: {
    bookId: "business-a",
    date: "2026-10-02",
    payee: "Synthetic hosting",
    memo: "Synthetic record",
    total: "10.01",
    businessPercent: "100",
    category: "Software subscriptions",
    fundingAccountId: "household.bank",
  },
});
apply({
  id: "repayment",
  type: "repayment",
  payload: {
    purchaseId: "purchase",
    date: "2026-10-03",
    amount: "3.01",
    destinationAccountId: "household.bank",
  },
});
apply({
  id: "void-repayment",
  type: "void",
  payload: {
    targetId: "repayment",
    reason: "Synthetic correction",
    recordedAt: "2026-10-04T12:00:00.000Z",
  },
});
apply({
  id: "rename-checking",
  type: "account-rename",
  payload: {
    accountId: "household.bank",
    name: '=Reserve, "cash"',
    recordedAt: "2026-10-04T12:00:00.000Z",
  },
});
for (let i = 0; i < 60; i++)
  apply({
    id: `cent-${i}`,
    type: "personal-expense",
    payload: {
      date: "2026-10-08",
      amount: "0.01",
      payee: `Synthetic cent ${i}`,
      category: "Other personal expense",
      memo: "",
      fundingAccountId: "household.bank",
    },
  });

const directory = await mkdtemp(join(tmpdir(), "tillpool-transactions-check-"));
const evidence = await mkdtemp(join(tmpdir(), "tillpool-transactions-evidence-"));
const store = new SQLiteStore(join(directory, "ledger.sqlite"));
await store.restore(fixture, null, null);
const runtime = await startService({
  data: directory,
  webRoot: resolve("dist/web"),
  accessKey: "synthetic-transactions-key",
  sessions: new MemorySessions(),
  cookieName: "tillpool_transactions_check",
});
const base = `http://127.0.0.1:${runtime.port}`;
console.log(`Evidence ${evidence}`);
async function count(page, value) {
  await page.getByRole("heading", { name: `${value} transactions`, exact: true }).waitFor();
}
async function exported(page) {
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export results", exact: true }).click();
  const csv = parseCsv((await downloadBytes(await pending)).toString(), ",");
  assert.ok(csv.every((row) => row.length === 18));
  return csv.slice(1).map((row) => Object.fromEntries(row.map((v, i) => [csv[0][i], v])));
}
try {
  for (const [engine, type] of Object.entries({ chromium, firefox })) {
    const browser = await type.launch({ headless: true });
    try {
      for (const mode of ["service", "browser"]) {
        const context = await browser.newContext({
          serviceWorkers: "block",
          viewport: { width: 1280, height: 900 },
        });
        try {
          const page = await context.newPage(),
            errors = [];
          page.on("pageerror", (error) => errors.push(error.message));
          if (mode === "service") {
            const login = await context.request.post(`${base}/api/login`, {
              headers: { Origin: base, "X-Tillpool-Request": "1" },
              data: { key: "synthetic-transactions-key" },
            });
            assert.equal(login.status(), 200);
          }
          const url = `${base}${mode === "browser" ? "/local/" : "/"}?page=transactions`;
          await page.goto(url);
          if (mode === "browser") {
            await seedBrowser(page, fixture);
            await page.reload();
          }
          await count(page, 61);
          const search = page.getByLabel("Search descriptions, owners, notes or references", {
            exact: true,
          });
          await search.fill("RESERVE");
          assert.equal(await page.locator(".transaction-row").count(), 50);
          const initial = await exported(page);
          assert.equal(initial.length, 61);
          assert.equal(initial[0].ID, "cent-59");
          assert.equal(initial.at(-1).ID, "purchase");
          assert.equal(initial.at(-1).Accounts, '\'=Reserve, "cash"');
          assert.equal(initial.at(-1)["Expense effect USD"], "10.01");
          await page.getByText("More filters", { exact: false }).first().click();
          await page.getByLabel("Status", { exact: true }).selectOption("all");
          await count(page, 62);
          await page.getByLabel("Sort by", { exact: true }).selectOption("amount-asc");
          const all = await exported(page);
          assert.equal(all.length, 62);
          assert.equal(all[0].ID, "cent-59");
          assert.equal(all.at(-2).ID, "repayment");
          assert.equal(all.at(-2).Description, "Synthetic hosting");
          assert.equal(all.at(-2).Status, "Voided");
          assert.equal(all.at(-2)["Net bank change USD"], "0.00");
          await search.fill("Synthetic hosting");
          await count(page, 2);
          await page.getByLabel("Book", { exact: true }).selectOption("business-a");
          await page.getByLabel("Account", { exact: true }).selectOption("household.bank");
          const scoped = await exported(page),
            purchase = scoped.find((row) => row.ID === "purchase");
          assert.equal(scoped.length, 2);
          assert.equal(purchase["Effect book scope"], "Synthetic studio");
          assert.equal(purchase["Expense effect USD"], "10.01");
          assert.equal(purchase["Net bank change USD"], "0.00");
          assert.equal(purchase["Selected account change USD"], "-10.01");
          for (const width of [1280, 320]) {
            await page.setViewportSize({ width, height: 900 });
            assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
            await page.screenshot({
              path: join(evidence, `${engine}-${mode}-${width}.png`),
              fullPage: true,
            });
          }
          await page.goBack();
          assert.equal(await page.getByLabel("Account", { exact: true }).inputValue(), "");
          await page.goForward();
          assert.equal(
            await page.getByLabel("Account", { exact: true }).inputValue(),
            "household.bank",
          );
          await page.reload();
          await count(page, 2);
          await search.fill("No matching synthetic payee");
          await count(page, 0);
          assert(await page.getByRole("button", { name: "Export results" }).isDisabled());
          await page.getByRole("button", { name: "Reset filters", exact: true }).first().click();
          await count(page, 61);
          await page.getByRole("button", { name: "Show 11 more", exact: true }).click();
          assert.equal(await page.locator(".transaction-row").count(), 61);
          const actual =
            mode === "browser" ? await page.evaluate(localWorkspace) : await store.load();
          assert.deepEqual(actual.state, fixture);
          await page.goto(`${url}&record=purchase`);
          const openRepayment = page.getByRole("button", {
            name: "Record repayment",
            exact: true,
          });
          const dialog = page.getByRole("dialog", { name: "Record repayment", exact: true });
          const amount = dialog.getByLabel("Repayment amount (USD)", { exact: true });
          await openRepayment.click();
          assert.equal(await amount.inputValue(), "10.01");
          await amount.fill("1.23");
          await page.keyboard.press("Escape");
          await dialog.waitFor({ state: "hidden" });
          await openRepayment.click();
          assert.equal(await amount.inputValue(), "10.01");
          await amount.fill("4.29");
          await dialog.getByLabel("Repayment date", { exact: true }).fill("2026-10-09");
          await dialog.getByRole("button", { name: "Save repayment", exact: true }).click();
          await dialog.waitFor({ state: "hidden" });
          await page.getByText("Still owed to household: $5.72", { exact: true }).waitFor();
          await page.reload();
          await page.getByText("Still owed to household: $5.72", { exact: true }).waitFor();
          const repaid =
            mode === "browser" ? await page.evaluate(localWorkspace) : await store.load();
          assert.equal(repaid.state.repayments.length, 2);
          const { id, ...repayment } = repaid.state.repayments.at(-1);
          assert.ok(id);
          assert.deepEqual(repayment, {
            purchaseId: "purchase",
            date: "2026-10-09",
            cents: "429",
            destinationAccountId: "household.bank",
            sourceAccountId: "business-a.bank",
          });
          await page.goto(`${url}&record=${id}`);
          await page.getByRole("link", { name: "View original expense", exact: true }).click();
          await page.getByText("Still owed to household: $5.72", { exact: true }).waitFor();
          assert.equal(new URL(page.url()).searchParams.get("record"), "purchase");
          if (mode === "service")
            await store.restore(fixture, repaid.slotId, repaid.state.revision);
          assert.deepEqual(errors, []);
          console.log(
            `${engine} ${browser.version()} ${mode}: search, sorting, voids, exact scoped/full CSV, pagination, history/reload, and repayment cancel/save passed at 1280/320px`,
          );
        } catch (error) {
          for (const page of context.pages()) {
            console.log(await page.locator("body").innerText());
            await page.screenshot({
              path: join(evidence, `${engine}-${mode}-failure.png`),
              fullPage: true,
            });
          }
          throw error;
        } finally {
          await context.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await runtime.close();
  store.close();
  await rm(directory, { recursive: true, force: true });
}

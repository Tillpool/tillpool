// Disposable synthetic state only; this harness accepts no live URL or data path.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { chromium, firefox } from "playwright";
import { startService } from "../build/src/server/runtime.js";
import { SQLiteSessions } from "../build/src/server/sessions.js";
import { SQLiteStore } from "../build/src/server/store.js";
import { createState, applyCommand } from "../build/src/shared/domain.js";
import { checksum } from "../build/src/shared/backup.js";
import { inferMapping } from "../build/src/shared/csv.js";
import { localWorkspace, seedBrowser } from "./browser-test-utils.mjs";
const directory = await mkdtemp(join(tmpdir(), "tillpool-import-settings-"));
const evidence = await mkdtemp(join(tmpdir(), "tillpool-import-settings-evidence-"));
const store = new SQLiteStore(join(directory, "ledger.sqlite"));
const accessKey = "synthetic-import-service-key-000000000000000000";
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
const alternateLayout = "Date,Description,Amount,ID\n2026-11-04,Synthetic payroll,-12.50,SAMPLE";
fixture = applyCommand(fixture, {
  id: "household-layout",
  expectedRevision: fixture.revision,
  type: "import-file",
  payload: {
    accountId: "household.bank",
    fileName: "household-layout.csv",
    sourceText: alternateLayout,
    sha256: await checksum(new TextEncoder().encode(alternateLayout)),
    mapping: { ...inferMapping(headers, ","), sign: "decrease-positive" },
    recordedAt: "2026-11-04T00:00:00.000Z",
  },
});
for (const [id, gross] of [
  ["existing-link", "15.00"],
  ["already-reviewed", "35.00"],
])
  fixture = applyCommand(fixture, {
    id,
    expectedRevision: fixture.revision,
    type: "income",
    payload: {
      bookId: "business-a",
      date: "2026-11-05",
      payer: id,
      gross,
      fees: "0.00",
      category: "Services",
      channel: "Other",
      reference: id,
      memo: "",
      destinationAccountId: "business-a.bank",
    },
  });
for (const [id, rows] of [
  ["prior-link", ["2026-11-05,Original,35.00,DUP"]],
  [
    "review-fixture",
    [
      "2026-11-05,Exact link,15.00,LINK",
      "2026-11-05,Duplicate ID,35.00,DUP",
      "2026-11-07,Etsy bank candidate A,70.10,ETA",
      "2026-11-08,Etsy bank candidate B,70.10,ETB",
      "2026-11-07,Processor deposit,60.83,ETC",
    ],
  ],
]) {
  const sourceText = [headers.join(","), ...rows].join("\n");
  fixture = applyCommand(fixture, {
    id,
    expectedRevision: fixture.revision,
    type: "import-file",
    payload: {
      accountId: "business-a.bank",
      fileName: `${id}.csv`,
      sourceText,
      sha256: await checksum(new TextEncoder().encode(sourceText)),
      mapping: inferMapping(headers, ","),
      recordedAt: "2026-11-09T00:00:00.000Z",
    },
  });
}
fixture = applyCommand(fixture, {
  id: "link-prior",
  expectedRevision: fixture.revision,
  type: "import-review",
  payload: {
    batchId: "prior-link",
    actions: [
      {
        rowIndex: 1,
        action: "match",
        entryId: fixture.entries.find((e) => e.linkId === "already-reviewed").id,
      },
    ],
    recordedAt: "2026-11-09T00:00:00.000Z",
  },
});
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
const sessions = new SQLiteSessions(join(directory, "ledger.sqlite"), accessKey);
const service = await startService({
  data: directory,
  webRoot: resolve("dist/web"),
  sessions,
  accessKey,
  cookieName: "tillpool_import_settings",
});
const base = `http://127.0.0.1:${service.port}`;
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
              data: { key: accessKey },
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
          const preset = page.getByLabel("Reuse a saved mapping", { exact: true });
          assert.equal(await preset.inputValue(), "review-fixture");
          await preset.selectOption("household-layout");
          assert.equal(
            await page.getByLabel("Positive amounts mean").inputValue(),
            "decrease-positive",
          );
          await preset.selectOption("review-fixture");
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
          const bankUrl = `${url}&record=review-fixture`;
          await page.goto(bankUrl);
          const beforeBulk = await snapshot();
          await page.getByRole("button", { name: "Review suggested rows", exact: true }).click();
          const bulk = page.getByRole("region", { name: "Suggested import decisions" });
          assert.equal(await bulk.getByRole("checkbox").count(), 2);
          await bulk.getByRole("button", { name: "Select all shown", exact: true }).click();
          await bulk.getByRole("button", { name: "Stage selected rows", exact: true }).click();
          await page.getByText("2 reviewed rows", { exact: true }).waitFor();
          assert.equal((await snapshot()).revision, beforeBulk.revision);
          if (mode === "service") {
            const interrupt = async (route) => {
              await route.fetch();
              await route.abort("failed");
            };
            await page.route("**/api/command", interrupt);
            await page.getByRole("button", { name: "Save reviewed rows", exact: true }).click();
            await page
              .getByRole("alert")
              .filter({ hasText: /Could not reach the service/ })
              .waitFor();
            assert.equal((await snapshot()).revision, beforeBulk.revision + 1);
            await page.unroute("**/api/command", interrupt);
          }
          await page.getByRole("button", { name: "Save reviewed rows", exact: true }).click();
          await page.getByText("2 of 5 rows resolved", { exact: true }).waitFor();
          const afterBulk = await snapshot();
          assert.equal(afterBulk.revision, beforeBulk.revision + 1);
          assert.deepEqual(afterBulk.entries, beforeBulk.entries);
          assert.deepEqual(
            afterBulk.importResolutions.at(-1).actions.map((a) => a.action),
            ["match", "skip"],
          );
          await page.reload();
          await page.getByText("2 of 5 rows resolved", { exact: true }).waitFor();

          await page.getByRole("button", { name: "Etsy deposits", exact: true }).click();
          await page
            .getByLabel("Receiving bank account", { exact: true })
            .selectOption("business-a.bank");
          await page.getByLabel("Etsy Payments Deposits CSV", { exact: true }).setInputFiles({
            name: "EtsyDeposits-synthetic.csv",
            mimeType: "text/csv",
            buffer: Buffer.from(
              [
                "Date,Amount,Currency,Status,Bank Account Ending Digits",
                "2026-11-05,60.83,USD,Sent,1234",
                "2026-11-05,70.10,USD,Sent,1234",
                "2026-11-05,99.00,USD,Sent,1234",
                "2026-11-05,12.34,USD,Pending,1234",
              ].join("\n"),
            ),
          });
          await page.getByText("One possible bank row", { exact: true }).waitFor();
          await page.getByText("Ambiguous", { exact: true }).waitFor();
          await page.getByText("No bank row found", { exact: true }).waitFor();
          await page
            .getByText("Only deposits marked Sent are compared.", { exact: true })
            .waitFor();
          assert.equal(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            true,
          );
          assert.equal(
            await page
              .getByRole("list", { name: "Etsy deposit results" })
              .evaluate((list) => list.scrollWidth <= list.clientWidth),
            true,
          );
          await page.screenshot({
            path: join(evidence, `${engine}-${mode}-etsy.png`),
            fullPage: true,
          });
          await page.getByRole("link", { name: "review-fixture.csv row 6", exact: true }).click();
          await page.getByRole("heading", { name: "review-fixture.csv", exact: true }).waitFor();
          await page.goBack();
          await page.getByText("One possible bank row", { exact: true }).waitFor();
          assert.equal((await snapshot()).revision, afterBulk.revision);
          assert.deepEqual(errors, []);
          console.log(
            `${engine} ${mode}: mapping reuse, manual edits, exact posting, bulk link/skip, Etsy deposit comparison and 1280/320px passed`,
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
  await service.close();
  sessions.close();
  store.close();
  await rm(directory, { recursive: true, force: true });
}

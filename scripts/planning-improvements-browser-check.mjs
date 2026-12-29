// Loopback-only harness. All writes use a disposable synthetic household.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, firefox } from "playwright";
import { appServer } from "../build/src/server/http.js";
import { SQLiteStore } from "../build/src/server/store.js";
import { DocumentStore } from "../build/src/server/documents.js";
import { RecoveryService } from "../build/src/server/recovery.js";
import { createState, applyCommand } from "../build/src/shared/domain.js";
import { checksum } from "../build/src/shared/backup.js";
import { inferMapping } from "../build/src/shared/csv.js";
import { seedBrowser, downloadBytes, localWorkspace } from "./browser-test-utils.mjs";

async function checkHouseholdPayments(page, prefix, snapshot, mode, engine) {
  const field = (name) => page.getByLabel(name, { exact: true });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const fits = async () =>
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto(prefix + "?page=wealth&wealthSection=debts&through=2026-02-01");
  await button("Record payment").click();
  const form = page.locator(".wealth-editor");
  const submit = form.getByRole("button", { name: "Record payment", exact: true });
  await field("Transaction date").fill("2026-01-29");
  await field("Principal (USD)").fill("20");
  assert(await submit.isDisabled());
  await field("Interest (USD)").fill("5");
  await field("Fees (USD)").fill("0.05");
  await field("Total bank payment (USD)").fill("25.04");
  await form.getByText(/\$0.01 below the split total/).waitFor();
  assert(await submit.isDisabled());
  await field("Total bank payment (USD)").fill("25.06");
  await form.getByText(/\$0.01 above the split total/).waitFor();
  await field("Total bank payment (USD)").fill("25.05");
  await form.getByText("Bank payment matches the split.").waitFor();
  assert.match(await form.locator(".wealth-payment-review").innerText(), /\$80.00/);
  await fits();
  if (mode === "service") {
    await page.route("**/api/command", (route) => route.abort(), { times: 1 });
    await submit.click();
    await form.getByText(/Could not save/).waitFor();
    assert.equal(await field("Total bank payment (USD)").inputValue(), "25.05");
  }
  await submit.click();
  await page.getByText("$80.00 principal owed", { exact: true }).waitFor();
  await button("Record payment").click();
  assert.doesNotMatch(await form.innerText(), /Saved\.|Could not save/);
  await field("Transaction date").fill("2025-12-31");
  await form.getByText(/debt opening on 2026-01-01/).waitFor();
  assert(await submit.isDisabled());
  await field("Transaction date").fill("2026-01-23");
  await field("Principal (USD)").fill("80.01");
  await field("Total bank payment (USD)").fill("80.01");
  await form.getByText(/overpay the debt on 2026-01-29/).waitFor();
  assert(await submit.isDisabled());
  await form.screenshot({ path: join(evidence, `${engine}-${mode}-later-payment.png`) });
  await button("Use available principal · $80.00").click();
  assert.equal(await field("Principal (USD)").inputValue(), "80.00");
  assert(await submit.isDisabled());
  await field("Total bank payment (USD)").fill("80");
  assert(await submit.isEnabled());
  await fits();
  await button("Cancel editing").click();
  const saved = await snapshot();
  assert.equal(saved.financeEvents.filter((e) => e.type === "debt-payment").length, 1);
  await page.goto(prefix + "?page=recurring&book=household");
  await button("Add recurring item").click();
  await field("Recurring item type").selectOption("other");
  await field("Name").fill("Installment");
  await field("Payee").fill("Synthetic lender");
  await field("Amount").fill("25");
  await field("Category").selectOption("Housing");
  await field("Next date").fill("2026-02-01");
  await button("Save recurring item").click();
  await button("Match payment for Installment due 2026-02-01").click();
  assert.equal(await field("Due month").inputValue(), "2026-02");
  const selection = field("Saved transaction for Installment due 2026-02-01");
  await selection.selectOption({ index: 1 });
  await page
    .locator(".payment-split")
    .getByText(/\$20.00 principal/)
    .waitFor();
  const row = page.locator(".payment-occurrence").filter({ hasText: "Synthetic loan" });
  assert(
    await row.evaluate((el) => {
      const panel = el.closest(".table-scroll");
      return panel.scrollWidth <= panel.clientWidth;
    }),
  );
  await fits();
  await button("Confirm match").click();
  await button("Unlink transaction").waitFor();
  assert.equal(await row.locator('[data-label="Difference"]').innerText(), "$0.05");
  await page.reload();
  await button("View source transaction").click();
  await page.getByRole("heading", { name: "Synthetic loan", exact: true }).waitFor();
  await page.getByText("$20.00 principal · $5.00 interest · $0.05 fees", { exact: true }).waitFor();
  assert.equal(await page.getByRole("link", { name: "View original expense" }).count(), 0);
  const debtLink = page.getByRole("link", { name: "View debt · Synthetic loan as of 2026-01-29" });
  await debtLink.click();
  const linked = page.getByRole("article", { name: "Synthetic loan", exact: true });
  await linked.getByText("$80.00 principal owed", { exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("record"), "loan");
  assert.equal(await field("As of").inputValue(), "2026-01-29");
  await page.reload();
  await linked.getByText("$80.00 principal owed", { exact: true }).waitFor();
  await page.waitForFunction(() => document.activeElement?.matches("article[tabindex='-1']"));
  await linked.getByText("Details & activity", { exact: true }).click();
  const history = linked.locator(".table-wrap");
  assert(await history.evaluate((el) => el.scrollWidth <= el.clientWidth));
  const paid = history.locator("tbody tr").filter({ hasText: "2026-01-29" });
  assert.equal(await paid.locator('[data-label="Principal"]').innerText(), "$20.00");
  assert.equal(await paid.locator('[data-label="Interest / fees"]').innerText(), "$5.00 / $0.05");
  assert.match(await paid.locator('[data-label="Bank movement"]').innerText(), /Out \$25\.05/);
  await paid.getByRole("link", { name: "Inspect postings" }).waitFor();
  await fits();
  await page.goBack();
  await debtLink.waitFor();
  await page.goBack();
  await button("Unlink transaction").click();
  await selection.selectOption({ index: 1 });
  await button("Confirm match").click();
  await button("Unlink transaction").waitFor();
  await button("Manage recurring templates").click();
  await button("Review match for Installment due 2026-02-01").waitFor();
  assert.equal(await button("Prepare expense for Installment").count(), 0);
  assert.deepEqual((await snapshot()).entries, saved.entries);
  await page.goto(prefix + "?page=wealth&wealthSection=debts&record=missing");
  await page.getByRole("alert").filter({ hasText: "linked debt is unavailable" }).waitFor();
  assert.equal(await page.locator("article[tabindex='-1']").count(), 0);
  await page.goto(prefix + "?page=transfer&book=business-a&movement=owner-withdrawal");
  await field("Transfer date").fill("2026-02-28");
  await field("Amount (USD)").fill("11.20");
  const after = page.locator(".transfer-after");
  await after.getByText("$88.80", { exact: true }).waitFor();
  await after.getByText("$964.10", { exact: true }).waitFor();
  await fits();
  await field("Transfer type").selectOption("card-payment");
  await after.getByText("Card credit", { exact: true }).waitFor();
  await after.getByText("$11.20", { exact: true }).waitFor();
  await field("Transfer date").fill("");
  assert(await button("Save transfer").isDisabled());
  assert.equal(await after.count(), 0);
  assert.deepEqual((await snapshot()).entries, saved.entries);

  await page.clock.setFixedTime(new Date("2026-02-03T12:00:00Z"));
  await page.goto(prefix + "?page=overview&book=household");
  await page.getByRole("link", { name: /1 matched schedule to review/ }).click();
  assert.equal(await field("Show recurring items").inputValue(), "advance");
  await button("Review match for Installment due 2026-02-01").waitFor();
  await field("Show recurring items").selectOption("due");
  await page.getByText("No matching recurring items").waitFor();
  await page.goto(prefix + "?page=attention&book=household&from=2026-02-03");
  const installment = page.locator(".attention-list li").filter({ hasText: "Installment" });
  await installment.getByText(/Payment matched/).waitFor();
  await installment.getByRole("link", { name: "Review" }).click();
  await page.waitForFunction(() => document.activeElement?.matches("li.recurring-item"));
  await page.reload();
  await button("Review match for Installment due 2026-02-01").waitFor();
  await page.goBack();
  await installment.getByText(/Payment matched/).waitFor();
  await page.clock.setFixedTime(new Date("2026-03-02T12:00:00Z"));
  await page.goto(prefix + "?page=attention&book=household&from=2026-03-02");
  await installment.getByText(/2026-03-01/).waitFor();
  await installment.getByRole("link", { name: "Review" }).click();
  assert.equal(await field("Due month").inputValue(), "2026-03");
  await page.goto(prefix + "?page=recurring&book=household&filter=due");
  const card = page.locator(".recurring-item").filter({ hasText: "Installment" });
  await card.getByRole("button", { name: /Match payment for 2026-03-01/ }).waitFor();
  await card.screenshot({ path: join(evidence, `${engine}-${mode}-due.png`) });
  await fits();
  await card.locator("summary").click();
  await button("Advance to 2026-03-01 for Installment").click();
  await button("Match payment for Installment due 2026-03-01").waitFor();
  await page.goto(
    prefix + "?page=recurring-tracking&book=household&record=utility&from=2026-02-01",
  );
  const utility = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Synthetic utility", exact: true }) });
  await utility.getByRole("button", { name: "Edit renewal details" }).click();
  await page.getByLabel("Expected amount override (USD)").fill("16.23");
  await button("Save renewal and expected amount").click();
  await button("Save renewal and expected amount").waitFor({ state: "hidden" });
  await button("Manage recurring templates").click();
  const utilityCard = page.locator(".recurring-item").filter({ hasText: "Synthetic utility" });
  assert.equal(await utilityCard.locator(".recurring-amount").innerText(), "$16.23");
  await button("Prepare expense for Synthetic utility").click();
  assert.equal(await field("Total amount (USD)").inputValue(), "16.23");
  assert.deepEqual((await snapshot()).entries, saved.entries);

  await page.goto(prefix + "?page=wealth&wealthSection=debts&record=loan&through=2026-03-02");
  await linked.getByText("Details & activity", { exact: true }).click();
  await paid.getByRole("button", { name: "Void mistaken record" }).click();
  await field("Correction reason").fill("Synthetic payment correction");
  await button("Void record").click();
  await linked.getByText("$100.00 principal owed", { exact: true }).waitFor();
  const reversed = await snapshot();
  const queue = prefix + "?page=attention&book=household&from=2026-03-02";
  await page.goto(queue);
  const correction = installment.filter({ hasText: "was voided" });
  await correction.getByText(/2026-02-01/).waitFor();
  assert.equal(await installment.count(), 2);
  await correction.getByRole("link", { name: "Review" }).click();
  assert.equal(await field("Due month").inputValue(), "2026-02");
  await page.getByText("Source voided · unmatched", { exact: true }).waitFor();
  await button("Clear old link").click();
  await button("Clear old link").waitFor({ state: "hidden" });
  await page.goto(queue);
  await installment.getByText(/2026-03-01/).waitFor();
  assert.equal(await installment.count(), 1);
  assert.deepEqual((await snapshot()).entries, reversed.entries);
}

let fixture = createState(
  {
    name: "Synthetic planning checks",
    openingDate: "1899-01-01",
    mainBalance: "1000",
    mainCardBalance: "0",
    people: ["Alex"],
    businesses: [{ name: "Studio", owner: "Alex", balance: "100", cardBalance: "0" }],
  },
  "planning-ui-fixture",
  "2026-01-01T00:00:00.000Z",
);
for (const [id, type, payload] of [
  [
    "recurring",
    "workspace-change",
    {
      kind: "recurring",
      value: {
        id: "utility",
        bookId: "household",
        personId: "",
        name: "Synthetic utility",
        payee: "Utility",
        amount: "10.01",
        frequency: "monthly",
        nextDate: "2026-02-10",
        category: "Utilities",
        accountId: "household.bank",
        kind: "utilities",
        status: "active",
        notes: "",
      },
    },
  ],
  [
    "jan",
    "personal-expense",
    {
      date: "2026-01-05",
      amount: "10.01",
      payee: "Shop",
      category: "Groceries",
      memo: "",
      fundingAccountId: "household.bank",
    },
  ],
  [
    "feb",
    "personal-expense",
    {
      date: "2026-02-05",
      amount: "12.03",
      payee: "Shop",
      category: "Groceries",
      memo: "",
      fundingAccountId: "household.bank",
    },
  ],
])
  fixture = applyCommand(fixture, { id, type, payload, expectedRevision: fixture.revision });
fixture = applyCommand(fixture, {
  id: "loan-definition",
  expectedRevision: fixture.revision,
  type: "finance-change",
  payload: {
    kind: "wealth-debt",
    value: {
      id: "loan",
      beforeVersion: null,
      name: "Synthetic loan",
      kind: "other",
      lender: "Synthetic lender",
      openingDate: "2026-01-01",
      openingPrincipal: "100",
      ratePercent: "0",
      termMonths: "4",
      plannedPayment: "25",
      notes: "",
      archived: false,
    },
  },
});
fixture = applyCommand(fixture, {
  id: "loan-opening",
  expectedRevision: fixture.revision,
  type: "finance-change",
  payload: {
    kind: "debt-opening",
    value: {
      id: "loan-opening",
      debtId: "loan",
      date: "2026-01-01",
      principal: "100",
      memo: "Synthetic opening",
    },
  },
});
for (const reserved of ["20", "30"])
  fixture = applyCommand(fixture, {
    id: `goal-${reserved}`,
    expectedRevision: fixture.revision,
    type: "portfolio-change",
    payload: {
      kind: "goal",
      value: {
        id: "goal",
        bookId: "household",
        name: "Synthetic goal",
        target: "120",
        reserved,
        dueDate: "2026-04-30",
        kind: "goal",
        archived: false,
        notes: "Synthetic goal notes",
      },
    },
  });
fixture = applyCommand(fixture, {
  id: "invoice-create",
  expectedRevision: fixture.revision,
  type: "portfolio-change",
  payload: {
    kind: "invoice",
    value: {
      id: "invoice",
      bookId: "business-a",
      payer: "Synthetic client",
      reference: "INV-SYNTH",
      issuedDate: "2026-01-01",
      dueDate: "2026-01-10",
      amount: "50.01",
      status: "open",
      notes: "Synthetic invoice",
    },
  },
});
fixture = applyCommand(fixture, {
  id: "historical-boundary",
  expectedRevision: fixture.revision,
  type: "personal-expense",
  payload: {
    date: "1900-01-10",
    amount: "0.01",
    payee: "Synthetic historical utility",
    category: "Utilities",
    memo: "",
    fundingAccountId: "household.bank",
  },
});
for (const id of ["older", "newer"]) {
  const sourceText = `Date,Description,Amount,ID\n2026-01-10,Synthetic ${id},-1.01,${id}`;
  fixture = applyCommand(fixture, {
    id,
    expectedRevision: fixture.revision,
    type: "import-file",
    payload: {
      accountId: "household.bank",
      fileName: `${id}.csv`,
      sourceText,
      sha256: await checksum(new TextEncoder().encode(sourceText)),
      mapping: inferMapping(["Date", "Description", "Amount", "ID"], ","),
      recordedAt: "2026-01-10T00:00:00.000Z",
    },
  });
}
fixture = applyCommand(fixture, {
  id: "other-invoice-create",
  expectedRevision: fixture.revision,
  type: "portfolio-change",
  payload: {
    kind: "invoice",
    value: {
      id: "other-invoice",
      bookId: "business-a",
      payer: "Other synthetic client",
      reference: "INV-OTHER",
      issuedDate: "2026-01-01",
      dueDate: "2026-01-15",
      amount: "1.01",
      status: "open",
      notes: "Synthetic second invoice",
    },
  },
});
const directory = await mkdtemp(join(tmpdir(), "tillpool-planning-check-"));
const evidence = await mkdtemp(join(tmpdir(), "tillpool-planning-evidence-"));
const store = new SQLiteStore(join(directory, "ledger.sqlite"));
const documents = new DocumentStore(
  join(directory, "documents.json"),
  join(directory, "documents"),
);
const recovery = new RecoveryService(store, documents, directory);
await store.restore(fixture, null, null);
const server = appServer(
  store,
  "synthetic-planning-key",
  resolve("dist/web"),
  undefined,
  "tillpool_planning_check",
  documents,
  recovery,
);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
try {
  for (const [engine, type] of Object.entries({ chromium, firefox })) {
    const browser = await type.launch({ headless: true });
    try {
      for (const mode of ["service", "browser"]) {
        const context = await browser.newContext({
          viewport: { width: 1200, height: 900 },
          acceptDownloads: true,
        });
        const page = await context.newPage();
        page.setDefaultTimeout(15000);
        const errors = [];
        page.on("pageerror", (e) => errors.push(e.message));
        const prefix = base + (mode === "browser" ? "/local/" : "/");
        try {
          if (mode === "service") {
            const current = await store.load();
            await store.restore(fixture, current.slotId, current.state.revision);
            const login = await context.request.post(base + "/api/login", {
              headers: { Origin: base, "X-Tillpool-Request": "1" },
              data: { key: "synthetic-planning-key" },
            });
            assert.equal(login.status(), 200);
          }
          await page.goto(prefix);
          if (mode === "browser") await seedBrowser(page, fixture);
          await page.goto(prefix + "?page=attention&book=household&from=2026-02-01");
          await page
            .getByRole("heading", { name: "Needs attention & calendar", exact: true })
            .waitFor();
          await page.getByRole("heading", { name: "Upcoming calendar", exact: true }).waitFor();
          assert.equal(await page.getByLabel("Book", { exact: true }).inputValue(), "household");
          await page.getByLabel("Show tasks").selectOption("reconcile");
          assert.equal(await page.locator(".attention-list li").count(), 2);
          await page.getByLabel("Include a reminder", { exact: false }).check();
          const [file] = await Promise.all([
            page.waitForEvent("download"),
            page.getByRole("button", { name: "Export calendar (.ics)", exact: true }).click(),
          ]);
          const ics = (await downloadBytes(file)).toString();
          assert(ics.includes("BEGIN:VALARM"));
          assert(ics.includes("Synthetic utility"));
          await page.getByLabel("Book", { exact: true }).selectOption("business-a");
          await page.getByText("No upcoming events in this window.", { exact: true }).waitFor();
          await page.goBack();
          assert.equal(await page.getByLabel("Book", { exact: true }).inputValue(), "household");
          await page.reload();
          assert.equal(await page.getByLabel("Review date").inputValue(), "2026-02-01");
          await page.getByLabel("Show tasks").selectOption("import");
          const imports = page.locator(".attention-list li");
          assert.equal(await imports.count(), 2);
          for (const id of ["older", "newer"]) {
            const task = imports.filter({
              has: page.getByRole("heading", { name: `${id}.csv`, exact: false }),
            });
            const link = task.getByRole("link", { name: "Review", exact: true });
            const target = new URL(await link.getAttribute("href"), page.url());
            assert.equal(target.searchParams.get("account"), "household.bank");
            assert.equal(target.searchParams.get("record"), id);
            await link.click();
            await page.getByRole("heading", { name: `${id}.csv`, exact: true }).waitFor();
            await page.reload();
            await page.getByRole("heading", { name: `${id}.csv`, exact: true }).waitFor();
            await page.goBack();
            await page.getByLabel("Show tasks").selectOption("import");
          }
          await page.goto(prefix + "?page=attention&book=business-a&from=2026-02-01");
          const invoiceTask = page.locator(".attention-list li").filter({ hasText: "INV-SYNTH" });
          await invoiceTask.getByRole("link", { name: "Review", exact: true }).click();
          assert.equal(new URL(page.url()).searchParams.get("record"), "invoice");
          await page.getByText("Showing selected invoice #invoice.", { exact: true }).waitFor();
          assert.equal(
            await page.getByRole("rowheader").filter({ hasText: "INV-OTHER" }).count(),
            0,
          );
          await page.reload();
          await page.getByText("Showing selected invoice #invoice.", { exact: true }).waitFor();
          await page.goBack();
          const calendarInvoice = page.getByRole("row").filter({
            has: page.getByRole("rowheader", {
              name: "INV-SYNTH · Synthetic client",
              exact: true,
            }),
          });
          // A review date before the due date makes this outstanding invoice a calendar item.
          await page.getByLabel("Review date").fill("2026-01-01");
          const calendarLink = calendarInvoice.getByRole("link", {
            name: "Review source",
            exact: true,
          });
          assert.equal(
            new URL(await calendarLink.getAttribute("href"), page.url()).searchParams.get("record"),
            "invoice",
          );
          await calendarLink.click();
          await page.getByText("Showing selected invoice #invoice.", { exact: true }).waitFor();
          await page.goto(prefix + "?page=attention&book=household&from=2026-02-01");
          await page.screenshot({
            path: join(evidence, `${engine}-${mode}-attention-desktop.png`),
            fullPage: true,
          });
          await page.setViewportSize({ width: 320, height: 800 });
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          await page.screenshot({
            path: join(evidence, `${engine}-${mode}-attention-phone.png`),
            fullPage: true,
          });
          await page.goto(prefix + "?page=attention&book=missing&from=2026-02-01");
          await page.getByRole("alert").filter({ hasText: "Choose an available book" }).waitFor();
          await page.goto(prefix + "?page=attention&book=household&from=9999-12-25");
          await page.getByRole("alert").filter({ hasText: "window extends past" }).waitFor();
          await page.goto(prefix + "?page=monthly-review&book=household&from=2026-02-01");
          await page
            .getByRole("heading", { name: "What changed this month?", exact: true })
            .waitFor();
          await page.getByText("Expense changes by category", { exact: false }).click();
          const row = page
            .getByRole("row")
            .filter({ has: page.getByRole("rowheader", { name: "Groceries", exact: true }) });
          assert((await row.innerText()).includes("$2.02"));
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          await row.getByRole("link", { name: "This month", exact: true }).click();
          await page.getByRole("heading", { name: "Transactions", exact: true }).waitFor();
          assert(new URL(page.url()).searchParams.get("category") === "Groceries");

          await page.goBack();
          await page.getByText("Expense changes by category", { exact: false }).click();
          await page
            .getByRole("row")
            .filter({ has: page.getByRole("rowheader", { name: "Groceries", exact: true }) })
            .getByRole("link", { name: "Previous month", exact: true })
            .click();
          const previousUrl = new URL(page.url());
          assert.equal(previousUrl.searchParams.get("book"), "household");
          assert.equal(previousUrl.searchParams.get("from"), "2026-01-01");
          assert.equal(previousUrl.searchParams.get("through"), "2026-01-31");
          assert.equal(previousUrl.searchParams.get("type"), "expense");
          await page.goto(prefix + "?page=monthly-review&book=household&from=1900-01-01");
          await page
            .getByRole("heading", { name: "What changed this month?", exact: true })
            .waitFor();
          await page.getByText("Expense changes by category", { exact: false }).click();
          assert(
            (
              await page
                .getByRole("row")
                .filter({ has: page.getByRole("rowheader", { name: "Utilities", exact: true }) })
                .innerText()
            ).includes("$0.01"),
          );
          await page.goto(prefix + "?page=forecast");
          await page.getByRole("heading", { name: "Can I afford this?", exact: true }).waitFor();
          await page.getByLabel("As of", { exact: true }).fill("2026-02-01");
          const purchaseDate = page.getByLabel("Purchase date", { exact: true });
          assert.equal(await purchaseDate.inputValue(), "2026-02-01");
          await page
            .getByLabel("Funding bank account", { exact: true })
            .selectOption("household.bank");
          await page.getByLabel("Purchase amount (USD)", { exact: true }).fill("100.01");
          await page.getByRole("button", { name: "Preview purchase", exact: true }).click();
          await page
            .getByRole("heading", { name: "Projected cash covers this purchase", exact: true })
            .waitFor();
          await page.getByLabel("Purchase amount (USD)", { exact: true }).fill("2000");
          await page
            .getByRole("heading", { name: "Projected cash shortfall", exact: true })
            .waitFor();
          await page.getByLabel("Funding bank account", { exact: true }).selectOption("");
          await page.getByRole("heading", { name: "Book-only preview", exact: false }).waitFor();
          await page.getByLabel("Purchase amount (USD)", { exact: true }).fill("invalid");
          assert((await page.getByRole("alert").count()) > 0);
          await page.getByLabel("Purchase amount (USD)", { exact: true }).fill("1.01");
          await page
            .getByLabel("Funding bank account", { exact: true })
            .selectOption("household.bank");
          await page
            .getByRole("heading", { name: "Projected cash covers this purchase", exact: true })
            .waitFor();
          await page.getByLabel("As of", { exact: true }).fill("2026-03-01");
          const dateError = page.getByRole("alert").filter({ hasText: "purchase date" });
          await dateError.waitFor();
          assert.equal(await purchaseDate.inputValue(), "2026-02-01");
          assert.equal(
            await page
              .getByRole("heading", { name: "Projected cash covers this purchase" })
              .count(),
            0,
          );
          await page.getByRole("button", { name: "Use forecast start" }).click();
          assert.equal(await purchaseDate.inputValue(), "2026-03-01");
          await purchaseDate.fill("2026-04-15");
          const horizon = page.getByLabel("Horizon", { exact: true });
          await horizon.selectOption("30");
          await dateError.waitFor();
          assert.equal(await purchaseDate.inputValue(), "2026-04-15");
          await page.getByRole("button", { name: "Use forecast end" }).click();
          assert.equal(await purchaseDate.inputValue(), "2026-03-31");
          await purchaseDate.fill("");
          await dateError.waitFor();
          assert.equal(await purchaseDate.inputValue(), "");
          await purchaseDate.fill("2026-03-01");
          await page
            .getByRole("heading", { name: "Projected cash covers this purchase", exact: true })
            .waitFor();
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          await page.screenshot({
            path: join(evidence, `${engine}-${mode}-affordability-phone.png`),
            fullPage: true,
          });
          await page.goto(prefix + "?page=wealth&wealthSection=debts&through=2026-02-01");
          await page.getByRole("heading", { name: "Debt payoff scenarios", exact: true }).waitFor();
          const payoff = page.locator("section").filter({
            has: page.getByRole("heading", { name: "Debt payoff scenarios", exact: true }),
          });
          assert((await payoff.innerText()).includes("2026-06-01"));
          await page.getByLabel("Extra monthly payment", { exact: true }).fill("75");
          assert((await payoff.innerText()).includes("2026-03-01"));
          await page.getByLabel("Extra monthly payment", { exact: true }).fill("invalid");
          assert.equal(await payoff.getByRole("alert").count(), 1);
          await page.getByLabel("Extra monthly payment", { exact: true }).fill("25");
          assert((await payoff.innerText()).includes("2026-04-01"));
          assert.equal(await payoff.getByRole("alert").count(), 0);
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          await page.screenshot({
            path: join(evidence, `${engine}-${mode}-payoff-phone.png`),
            fullPage: true,
          });

          await page.goto(prefix + "?page=forecast");
          await page.getByLabel("As of", { exact: true }).fill("2026-02-01");
          const goal = page
            .locator(".planning-list > li")
            .filter({ has: page.getByText("Synthetic goal", { exact: true }) });
          await goal.getByText("Reserved-cash history", { exact: false }).click();
          assert((await goal.innerText()).includes("Version 2"));
          assert((await goal.innerText()).includes("Monthly contribution needed: $30.00"));
          await goal.getByRole("button", { name: "Edit earmark / rollover", exact: true }).click();
          await page.getByLabel("Currently earmarked (USD)", { exact: true }).fill("45");
          await page.getByRole("button", { name: "Save reserve or goal", exact: true }).click();
          await goal.getByText("Version 3", { exact: false }).waitFor();
          assert((await goal.innerText()).includes("Monthly contribution needed: $25.00"));
          await goal.getByRole("button", { name: "Archive", exact: true }).click();
          const archived = page
            .locator(".planning-list > li")
            .filter({ has: page.getByText("Synthetic goal · Archived", { exact: true }) });
          await archived.getByText("Archived: excluded", { exact: false }).waitFor();
          await archived.getByRole("button", { name: "Restore", exact: true }).click();
          await goal.getByRole("button", { name: "Archive", exact: true }).waitFor();
          await page.reload();
          await page.getByText("Reserved-cash history", { exact: false }).click();
          assert(
            (
              await page
                .locator(".planning-list > li")
                .filter({ has: page.getByText("Synthetic goal", { exact: true }) })
                .innerText()
            ).includes("Version 5"),
          );
          const snapshot = async () =>
            mode === "service"
              ? (await store.load()).state
              : (await page.evaluate(localWorkspace)).state;
          const entriesBefore = JSON.stringify((await snapshot()).entries);
          await page.goto(prefix + "?page=receivables&book=business-a");
          await page
            .getByRole("button", { name: "Print / reminder INV-SYNTH", exact: true })
            .click();
          const tools = page.getByRole("region", { name: "Documents for INV-SYNTH", exact: true });
          await tools
            .getByRole("heading", { name: "Invoice documents · INV-SYNTH", exact: true })
            .waitFor();
          await tools.getByRole("button", { name: "Print / Save PDF", exact: true }).waitFor();
          const documentFrame = page.frames().find((f) => f.parentFrame() === page.mainFrame());
          assert(documentFrame);
          await documentFrame.getByRole("heading", { name: "Studio", exact: true }).waitFor();
          await documentFrame.waitForFunction(
            () => getComputedStyle(document.body).paddingTop === "16px",
          );
          await page.emulateMedia({ media: "print" });
          await documentFrame.waitForFunction(
            () => getComputedStyle(document.body).paddingTop === "0px",
          );
          await page.emulateMedia({ media: "screen" });
          await documentFrame.evaluate(() => {
            window.__printCalls = 0;
            window.print = () => {
              window.__printCalls++;
            };
          });
          await tools.getByRole("button", { name: "Print / Save PDF", exact: true }).click();
          assert.equal(await documentFrame.evaluate(() => window.__printCalls), 1);
          await tools.getByRole("button", { name: "Prepare reminder draft", exact: true }).click();
          const reminder = tools.getByLabel("Reminder text", { exact: true });
          assert((await reminder.inputValue()).includes("$50.01"));
          const review = tools.getByLabel("I reviewed the customer", { exact: false });
          await review.check();
          await page.evaluate(() =>
            Object.defineProperty(navigator, "clipboard", {
              configurable: true,
              value: {
                writeText: async () => {
                  throw Error("Synthetic clipboard failure");
                },
              },
            }),
          );
          await tools.getByRole("button", { name: "Copy reviewed reminder", exact: true }).click();
          await tools
            .getByRole("status")
            .filter({ hasText: "Could not export the reminder" })
            .waitFor();
          assert((await reminder.inputValue()).includes("$50.01"));
          const [reminderFile] = await Promise.all([
            page.waitForEvent("download"),
            tools.getByRole("button", { name: "Download reviewed reminder", exact: true }).click(),
          ]);
          assert((await downloadBytes(reminderFile)).toString().includes("INV-SYNTH"));
          await reminder.fill("Custom retained reminder");
          assert(
            await tools
              .getByRole("button", { name: "Download reviewed reminder", exact: true })
              .isDisabled(),
          );
          await page.getByRole("button", { name: "Add invoice", exact: true }).click();
          const invoiceForm = page
            .locator("form")
            .filter({ has: page.getByLabel("Customer", { exact: true }) });
          await invoiceForm.getByLabel("Business", { exact: true }).selectOption("business-a");
          await page.getByLabel("Customer", { exact: true }).fill("Another synthetic client");
          await page.getByLabel("Invoice reference", { exact: true }).fill("ITEMIZED");
          await page.getByText("Compose line items (optional)", { exact: true }).click();
          await page.getByLabel("Description", { exact: true }).fill("Synthetic service");
          await page.getByLabel("Quantity (1–999999)", { exact: true }).fill("3");
          await page.getByLabel("Unit price (USD)", { exact: true }).fill("1.01");
          await page
            .getByRole("button", { name: "Apply items to amount and notes", exact: true })
            .click();
          assert.equal(
            await page.getByLabel("Invoice amount (USD)", { exact: true }).inputValue(),
            "3.03",
          );
          await page.getByLabel("Quantity (1–999999)", { exact: true }).fill("0");
          await page
            .getByRole("button", { name: "Apply items to amount and notes", exact: true })
            .click();
          assert.equal(
            await page.getByLabel("Invoice amount (USD)", { exact: true }).inputValue(),
            "3.03",
          );
          await page.getByRole("button", { name: "Save invoice", exact: true }).click();
          await page.getByRole("rowheader").filter({ hasText: "ITEMIZED" }).waitFor();
          await tools
            .getByRole("alert")
            .filter({ hasText: "Records changed after this draft" })
            .waitFor();
          assert.equal(await reminder.inputValue(), "Custom retained reminder");
          await tools
            .getByRole("button", { name: "Replace draft with current reminder", exact: true })
            .click();
          await review.check();
          assert(
            !(await tools
              .getByRole("button", { name: "Download reviewed reminder", exact: true })
              .isDisabled()),
          );

          assert.equal(JSON.stringify((await snapshot()).entries), entriesBefore);
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          await page.screenshot({
            path: join(evidence, `${engine}-${mode}-invoice-phone.png`),
            fullPage: true,
          });
          await checkHouseholdPayments(page, prefix, snapshot, mode, engine);
          assert.deepEqual(errors, []);
          console.log(
            `${engine} ${browser.version()} ${mode}: queue filters, exact import/invoice source links with back/reload, calendar/reminders, unavailable/invalid states, monthly evidence calculators, goal edits/archive/restore, invoice CSS/print invocation/reminder failures/download/composer, debt splits, payment matching, transfer previews and 320px layout passed`,
          );
        } catch (error) {
          await page.screenshot({
            path: join(evidence, `${engine}-${mode}-failure.png`),
            fullPage: true,
          });
          console.error((await page.locator("body").innerText()).slice(-12000));
          throw error;
        } finally {
          await context.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
  console.log(`Planning evidence: ${evidence}`);
} finally {
  recovery.close();
  server.close();
  await once(server, "close");
  store.close();
  await rm(directory, { recursive: true, force: true });
}

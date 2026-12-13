import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, firefox } from "playwright";
import { SQLiteStore } from "../build/src/server/store.js";
import { SecretaryService } from "../build/src/server/secretary.js";
import { appServer } from "../build/src/server/http.js";
import { accountBalance, applyCommand, validateState } from "../build/src/shared/domain.js";
import { portfolioData, invoiceOutstanding } from "../build/src/shared/portfolio.js";
import { secretaryPreparationId } from "../build/src/shared/secretary-preparations.js";
import { defaultSecretarySettings } from "../build/src/shared/secretary.js";
import { defaultAgentSettings } from "../build/src/shared/analysis.js";
import { secretarySettlementFixture } from "../build/test/support/secretary-settlement-fixture.js";
import { seedBrowser, localWorkspace } from "./browser-test-utils.mjs";
const dir = await mkdtemp(join(tmpdir(), "tillpool-secretary-settlements-"));
console.log(`Evidence ${dir}`);
const receiptId = `receipt-${"r".repeat(70)}`,
  invoiceId = `invoice-${"i".repeat(70)}`;
const store = new SQLiteStore(join(dir, "ledger.sqlite"));
await store.create({
  name: "Synthetic bootstrap",
  mainBalance: "0",
  mainCardBalance: "0",
  people: [],
  businesses: [],
});
const analysis = {
  isBusy: () => false,
  status: () => ({
    settings: { ...defaultAgentSettings(), runner: "codex" },
    executable: "synthetic",
  }),
  processInstruction: async (_request, context) => {
    const c = context.preparation;
    const primary = ["purchase", "shared", "refund-share"].map((type) => {
      const r = c.reimbursements.find(
        (r) => r.type === type && r.bookId === (type === "shared" ? "business-b" : "business-a"),
      );
      assert(r);
      return {
        kind: "reimbursement",
        title: `Review ${type} repayment`,
        expectedVersion: r.version,
        payload: {
          type: r.type,
          bookId: r.bookId,
          targetId: r.targetId,
          originalId: r.originalId,
          date: "2026-11-03",
          amount: r.remaining,
          fromAccountId: `${r.fromBookId}.bank`,
          toAccountId: `${r.toBookId}.bank`,
          memo: type === "purchase" ? "" : "Synthetic repayment",
        },
      };
    });
    primary.push({
      kind: "invoice-payment",
      title: "Link customer receipt to SYN-01",
      expectedVersion: c.invoices[0].version,
      expectedReceiptVersion: c.receipts[0].version,
      payload: {
        bookId: "business-a",
        invoiceId,
        transactionId: receiptId,
        amount: "75.01",
      },
    });
    return {
      runner: "synthetic",
      decision: {
        summary: "Prepared human-reviewed repayments and invoice allocation",
        actions: [],
        message: {
          title: "Repayments and invoice allocation",
          body: "Review and save each form. No repayment or allocation has been recorded.",
          needsReply: false,
          links: [],
          preparations: [
            ...primary,
            ...primary.map((p) => ({ ...p, title: `Alternative ${p.title}` })),
          ],
        },
      },
    };
  },
};
const secretary = new SecretaryService(store, analysis, dir, undefined, false);
const server = appServer(
  store,
  "synthetic-settlement-key",
  resolve("dist/web"),
  undefined,
  "tillpool_settlement_browser",
  undefined,
  undefined,
  undefined,
  secretary,
);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
async function waitTask() {
  for (let n = 0; n < 500; n++) {
    const s = await secretary.status();
    if (!s.activeTaskId) return s.instructionReports[0];
    await new Promise((r) => setTimeout(r, 10));
  }
  throw Error("Synthetic task timeout");
}
async function shot(page, name) {
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 900 });
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      `${name} overflow at ${width}`,
    );
    await page.screenshot({ path: join(dir, `${name}-${width}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}
try {
  for (const [engine, type] of Object.entries({ chromium, firefox })) {
    const w = await store.load();
    await store.restore(
      secretarySettlementFixture({ receiptId, invoiceId }),
      w.slotId,
      w.state.revision,
    );
    await secretary.configure({
      revision: (await secretary.status()).revision,
      settings: { ...defaultSecretarySettings(), enabled: true, mode: "off" },
    });
    const finances = (await store.load()).state;
    await secretary.instruct({
      instructions:
        "Prepare the synthetic purchase, shared and returned-share repayments and allocate the selected recorded receipt to SYN-01.",
      bookId: "",
      matchText: "",
      allowTrash: false,
      allowVoid: false,
    });
    const report = await waitTask();
    assert.equal(report.outcome, "completed", JSON.stringify(report));
    const baseline = (await store.load()).state;
    assert.equal(baseline.repayments.length, finances.repayments.length);
    assert.equal(portfolioData(baseline).payments.length, 0);
    assert.equal(portfolioData(baseline).invoicePayments.length, 0);
    const browser = await type.launch({ headless: true });
    console.log(`${engine} ${browser.version()}`);
    try {
      await checkService(browser, engine, report, baseline);
      await checkManualLink(browser, engine, report, baseline);
    } finally {
      await browser.close();
    }
  }
} finally {
  await new Promise((r) => server.close(r));
  secretary.close();
  store.close();
}

async function checkService(browser, engine, report, baseline) {
  const context = await browser.newContext(),
    page = await context.newPage(),
    errors = [];
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  await context.request.post(base + "/api/login", {
    headers: { Origin: base, "X-Tillpool-Request": "1" },
    data: { key: "synthetic-settlement-key" },
  });
  const messageUrl = `${base}/?page=inbox&secretaryMessage=${report.messageId}`;
  const preparedUrl = (i) =>
    `${base}/?page=${i % 4 === 3 ? "receivables" : "shared"}&secretaryMessage=${report.messageId}&secretaryDraft=${i}`;
  await page.goto(messageUrl);
  await page
    .getByRole("heading", { name: "Repayments and invoice allocation", exact: true })
    .waitFor();
  assert.equal(await page.locator(".secretary-prepared-form").count(), 8);
  await shot(page, `${engine}-service-message`);
  await page.getByRole("link", { name: "Review prepared form", exact: true }).nth(0).click();
  assert.equal(
    await page.getByLabel("Repayment amount (USD)", { exact: true }).inputValue(),
    "60.01",
  );
  await page.getByLabel("Repayment amount (USD)", { exact: true }).fill("59.00");
  await shot(page, `${engine}-service-purchase`);
  const posted = [];
  await page.route(
    "**/api/command",
    async (route) => {
      posted.push(route.request().postDataJSON());
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "Synthetic rejected repayment" }),
      });
    },
    { times: 1 },
  );
  await page.getByRole("button", { name: "Save repayment", exact: true }).click();
  await page.getByRole("alert").filter({ hasText: "Synthetic rejected repayment" }).waitFor();
  assert.equal(
    await page.getByLabel("Repayment amount (USD)", { exact: true }).inputValue(),
    "59.00",
  );
  await page.route(
    "**/api/command",
    async (route) => {
      posted.push(route.request().postDataJSON());
      await route.fetch();
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "Synthetic lost repayment response" }),
      });
    },
    { times: 1 },
  );
  await page.getByRole("button", { name: "Save repayment", exact: true }).click();
  await page.getByRole("alert").filter({ hasText: "Synthetic lost repayment response" }).waitFor();
  await page.route(
    "**/api/command",
    async (route) => {
      posted.push(route.request().postDataJSON());
      await route.continue();
    },
    { times: 1 },
  );
  await page.getByRole("button", { name: "Save repayment", exact: true }).click();
  await page
    .getByRole("heading", { name: "Repayments and invoice allocation", exact: true })
    .waitFor();
  assert.equal(new Set(posted.map((c) => (c.command ?? c).id)).size, 1);
  await page.goto(preparedUrl(0));
  await page.getByText("This repayment is already recorded.", { exact: false }).waitFor();
  await page.reload();
  assert.equal(await page.getByRole("button", { name: "Save repayment", exact: true }).count(), 0);
  for (const [i, amount] of [
    [1, "49.00"],
    [2, "19.00"],
  ]) {
    await page.goto(preparedUrl(i));
    await page.getByLabel("Repayment amount (USD)", { exact: true }).fill(amount);
    await shot(page, `${engine}-service-repayment-${i}`);
    await page.getByRole("button", { name: "Save repayment", exact: true }).click();
    await page
      .getByRole("heading", { name: "Repayments and invoice allocation", exact: true })
      .waitFor();
  }
  await page.goto(preparedUrl(3));
  await page.getByRole("heading", { name: "Link payment to SYN-01", exact: true }).waitFor();
  assert.equal(await page.getByLabel("Recorded payment", { exact: true }).inputValue(), receiptId);
  await page.getByLabel("Amount to link (USD)", { exact: true }).fill("74.00");
  const concurrentPage = await context.newPage();
  concurrentPage.setDefaultTimeout(15000);
  concurrentPage.on("pageerror", (e) => errors.push(e.message));
  await concurrentPage.goto(preparedUrl(7));
  await concurrentPage.getByLabel("Amount to link (USD)", { exact: true }).fill("1.00");
  await shot(page, `${engine}-service-invoice`);
  await page.route(
    "**/api/command",
    async (route) => {
      const c = route.request().postDataJSON();
      assert.equal((c.command ?? c).id, (c.command ?? c).payload.value.id);
      await route.fetch();
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "Synthetic lost allocation response" }),
      });
    },
    { times: 1 },
  );
  await page.getByRole("button", { name: "Link payment", exact: true }).click();
  await page.getByRole("alert").filter({ hasText: "Synthetic lost allocation response" }).waitFor();
  await page.getByRole("button", { name: "Link payment", exact: true }).click();
  await page
    .getByRole("heading", { name: "Repayments and invoice allocation", exact: true })
    .waitFor();
  if (await concurrentPage.getByRole("button", { name: "Link payment", exact: true }).count()) {
    await concurrentPage.getByRole("button", { name: "Link payment", exact: true }).click();
    await concurrentPage
      .getByText(/changed|conflict|refresh|Could not save/i)
      .first()
      .waitFor();
  }
  await concurrentPage.reload();
  await concurrentPage.getByRole("alert").filter({ hasText: "refreshed form" }).waitFor();
  await concurrentPage.close();
  await page.goto(preparedUrl(3));
  await page.getByText("This payment link is already saved.", { exact: false }).waitFor();
  await shot(page, `${engine}-service-saved-invoice`);
  await page.getByRole("link", { name: "View saved invoice payment", exact: true }).click();
  await page.getByText(`Showing selected invoice #${invoiceId}.`, { exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("record"), invoiceId);
  await shot(page, `${engine}-service-selected-invoice`);
  await page.getByRole("button", { name: "Show all invoices", exact: true }).click();
  assert.equal(new URL(page.url()).searchParams.has("record"), false);
  await page.goBack();
  await page.getByText(`Showing selected invoice #${invoiceId}.`, { exact: true }).waitFor();
  await page.goBack();
  await page.getByText("This payment link is already saved.", { exact: false }).waitFor();
  for (const i of [4, 5, 6, 7]) {
    await page.goto(preparedUrl(i));
    await page.getByRole("alert").filter({ hasText: "refreshed form" }).waitFor();
    assert.equal(
      await page
        .getByRole("button", {
          name: i === 7 ? "Link payment" : "Save repayment",
          exact: true,
        })
        .count(),
      0,
    );
  }
  let result = (await store.load()).state;
  validateState(result);
  assert.equal(result.purchases.length, 2);
  assert.equal(result.incomes.length, 1);
  assert.equal(portfolioData(result).expenses.length, 1);
  assert.equal(result.repayments.length, 2);
  assert.equal(portfolioData(result).payments.length, 1);
  assert.equal(portfolioData(result).invoicePayments.length, 1);
  assert.equal(invoiceOutstanding(result, invoiceId), 4602n);
  assert.equal(
    accountBalance(result, "business-a.bank"),
    accountBalance(baseline, "business-a.bank") + 900n,
  );
  assert.equal(
    accountBalance(result, "household.bank"),
    accountBalance(baseline, "household.bank") + 4000n,
  );
  for (const i of [0, 3]) {
    const command = {
      id: crypto.randomUUID(),
      expectedRevision: result.revision,
      type: "void",
      payload: {
        targetId: secretaryPreparationId(report.messageId, i),
        reason: "Synthetic correction",
        recordedAt: "2026-11-04T00:00:00.000Z",
      },
    };
    const w = await store.load();
    await store.execute(w.slotId, command);
    result = (await store.load()).state;
  }

  await page.goto(messageUrl);
  await page.getByText("Repayment voided", { exact: true }).waitFor();
  await page.getByText("Payment link voided", { exact: true }).waitFor();
  await shot(page, `${engine}-service-current-results`);
  await page.goto(preparedUrl(3));
  await page.getByText("This payment link is already saved.", { exact: false }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Link payment", exact: true }).count(), 0);
  await page.goto(preparedUrl(4));
  await page.getByRole("alert").filter({ hasText: "refreshed form" }).waitFor();
  await page.goto(`${base}/?page=receivables&record=missing-invoice`);
  await page.getByText("This invoice is unavailable in this workspace.", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Show all invoices", exact: true }).click();
  assert.equal(new URL(page.url()).searchParams.has("record"), false);
  assert.deepEqual(errors, []);
  await context.close();
  console.log(
    `${engine} service: three repayment routes, invoice allocation/deep links, edited saves, failures/retries, concurrent/stale guards, void/reload results and 1280/320 layouts passed`,
  );
}

// Browser-only mode retains the records, but ignores old Secretary draft links.
async function checkManualLink(browser, engine, report, baseline) {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base + "/local/");
  await page.getByLabel("Household name", { exact: true }).waitFor();
  await seedBrowser(page, baseline);
  await page.goto(
    `${base}/local/?page=receivables&record=${invoiceId}&secretaryMessage=${report.messageId}&secretaryDraft=3`,
  );
  await page.getByText(`Showing selected invoice #${invoiceId}.`, { exact: true }).waitFor();
  assert.equal(await page.locator(".receipt-link-panel").count(), 0);
  await page.getByRole("button", { name: /Link recorded payment/ }).click();
  await page.getByLabel("Recorded payment", { exact: true }).selectOption(receiptId);
  const amount = page.getByLabel("Amount to link (USD)", { exact: true });
  assert.equal(await amount.inputValue(), "120.02");
  await amount.fill("74.00");
  await page.getByRole("button", { name: "Link payment", exact: true }).click();
  await page.getByText("$74.00 linked", { exact: true }).waitFor();
  await page.reload();
  const history = page.locator(".invoice-payment-history");
  await history.locator("summary").click();
  assert.match(await history.innerText(), /Linked actual receipt/);
  const { state } = await page.evaluate(localWorkspace);
  validateState(state);
  assert.equal(invoiceOutstanding(state, invoiceId), 4602n);
  assert.deepEqual(state.entries, baseline.entries);
  await shot(page, `${engine}-browser-linked`);
  await history.getByRole("link", { name: /View recorded receipt/ }).click();
  await page.getByText("Viewing one linked transaction.", { exact: false }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("record"), receiptId);
  await page.goBack();
  await page.getByText("$74.00 linked", { exact: true }).waitFor();
  const corrected = applyCommand(state, {
    id: crypto.randomUUID(),
    expectedRevision: state.revision,
    type: "void",
    payload: {
      targetId: portfolioData(state).invoicePayments[0].id,
      reason: "Synthetic correction",
      recordedAt: "2026-11-04T00:00:00.000Z",
    },
  });
  await seedBrowser(page, corrected);
  await page.reload();
  await history.locator("summary").click();
  assert.match(await history.innerText(), /Link removed · Synthetic correction/);
  assert.equal(invoiceOutstanding((await page.evaluate(localWorkspace)).state, invoiceId), 12002n);
  await shot(page, `${engine}-browser-unlinked`);
  assert.deepEqual(errors, []);
  await context.close();
  console.log(
    `${engine} browser: manual payment allocation, receipt link, Back, reload and removed link history passed`,
  );
}

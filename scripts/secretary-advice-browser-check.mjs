// Synthetic end-to-end advice workflow; the agent is a stub, not a model-quality evaluation.
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { once } from "node:events";
import { chromium, firefox } from "playwright";
import { SQLiteStore } from "../build/src/server/store.js";
import { SecretaryService } from "../build/src/server/secretary.js";
import { appServer } from "../build/src/server/http.js";
import { workspaceData } from "../build/src/shared/workspace.js";
import { defaultSecretarySettings } from "../build/src/shared/secretary.js";
import { defaultAgentSettings } from "../build/src/shared/analysis.js";
import { secretaryAdviceFixture } from "../build/test/support/secretary-advice-fixture.js";
import { withoutSecretaryFeedback } from "../build/test/support/secretary-feedback.js";
import { seedBrowser, localWorkspace } from "./browser-test-utils.mjs";

const dir = await mkdtemp(join(tmpdir(), "tillpool-secretary-advice-"));
console.log(`Evidence ${dir}`);
const initial = secretaryAdviceFixture();
const longInstructions = "Review the selected records for cleanup. Propose only; make no changes.";
const questions = [
  {
    id: "amount",
    label: "Proposed amount",
    type: "amount",
    hint: "USD purchase price.",
    options: [],
  },
  { id: "date", label: "Purchase date", type: "date", hint: "Expected payment date.", options: [] },
  {
    id: "obligations",
    label: "Upcoming obligations and goals",
    type: "text",
    hint: "What must this money cover?",
    options: [],
  },
];
let calls = 0;
const analysis = {
  isBusy: () => false,
  status: () => ({
    settings: { ...defaultAgentSettings(), runner: "codex" },
    executable: "synthetic",
  }),
  processInstruction: async (request, context) => {
    calls++;
    for (const [key, value] of Object.entries(request))
      if (key.startsWith("allow")) assert.equal(value, false, key);
    assert.notEqual(request.permissionMode, "auto");
    assert.equal(context.financialReview.scope.from, "2026-10-01");
    assert.equal(context.financialReview.scope.to, "2026-10-31");
    assert.deepEqual(context.financialReview.totals, {
      incomeCents: "30001",
      expenseCents: "10202",
      incomeLessExpensesCents: "19799",
      bankChangeCents: "18799",
    });
    assert.deepEqual(context.financialReview.expenseCategories, [
      {
        bookId: "business-a",
        category: "Software subscriptions",
        netExpenseCents: "6001",
        contributions: [{ transactionId: "purchase", date: "2026-10-02", netExpenseCents: "6001" }],
        months: [{ month: "2026-10", netExpenseCents: "6001" }],
      },
      {
        bookId: "household",
        category: "Other personal expense",
        netExpenseCents: "4000",
        contributions: [
          { transactionId: "personal", date: "2026-10-04", netExpenseCents: "3000" },
          { transactionId: "purchase", date: "2026-10-02", netExpenseCents: "2000" },
          { transactionId: "refund", date: "2026-10-06", netExpenseCents: "-1000" },
        ],
        months: [{ month: "2026-10", netExpenseCents: "4000" }],
      },
    ]);
    assert.equal(context.financialReview.expenseOutsideCategoriesCents, "201");
    assert.deepEqual(context.financialReview.expenseOutsideCategories, [
      {
        accountId: "business-a.expense",
        bookId: "business-a",
        name: "Operating expenses",
        netExpenseCents: "201",
        contributions: [{ transactionId: "income", date: "2026-10-01", netExpenseCents: "201" }],
      },
    ]);
    let message;
    const actions = [];
    if (request.instructions === longInstructions) {
      actions.push({ action: "void", targetId: "purchase", reason: "Synthetic proposal only" });
      message = {
        title: "Cleanup proposal retained",
        body: "Synthetic cleanup review detail. ".repeat(150).slice(0, 3999) + ".",
        needsReply: false,
        links: [],
        preparations: [{ kind: "invalid" }],
      };
    } else if (request.replyTo) {
      assert.equal(context.correspondence.messages.length, 1);
      assert.deepEqual(context.correspondence.messages[0].questions, questions);
      assert.match(context.correspondence.messages[0].userInstructions, /spending decision/);
      assert.match(request.instructions, /Proposed amount: 50\.00/);
      assert.match(request.instructions, /Purchase date: 2026-11-20/);
      assert.match(
        request.instructions,
        /Upcoming obligations and goals: Rent and emergency savings/,
      );
      message = {
        title: "Check the funding balance before deciding",
        body: "Your proposed purchase is $50.00 on 2026-11-20. Preserve money for rent and emergency savings. October's recorded $187.99 bank movement is not a current available balance. Check the funding account's available balance and payment timing before deciding; delaying the purchase is one option. What balance is available after those obligations?",
        needsReply: true,
        questions: [
          {
            id: "balance",
            label: "Available funding balance",
            type: "amount",
            hint: "After obligations.",
            options: [],
          },
        ],
        links: [{ kind: "tool", targetId: "accounts" }],
      };
    } else if (request.instructions.startsWith("Help me think through a spending decision")) {
      message = {
        title: "A purchase needs more context",
        body: "Across both books, the selected October records show $300.01 income and $102.02 expenses. Their $187.99 bank movement is not your available balance. This partial record set cannot establish affordability. Confirm the price, timing, funding balance, upcoming obligations and goals before choosing whether to spend or wait.",
        needsReply: true,
        questions,
        links: [{ kind: "transaction", targetId: "purchase" }],
      };
    } else {
      assert.match(request.instructions, /^Explain my recorded income/);
      assert.match(request.instructions, /Which expense categories/);
      assert.equal(context.correspondence, undefined);
      message = {
        title: "October recorded spending explained",
        body: "Across both books in the selected October 2026 records, income is $300.01, net expenses are $102.02 and bank movement is $187.99. Software subscriptions in the studio account for $60.01; Other personal expense in Household is $40.00 after the refund. The remaining $2.01 is receipt processing fees, outside those expense categories. Transfers and repayments are not new expenses. These records cover October 1–8, not necessarily the complete month or a full budget comparison. Bank movement is not the current available balance. Inspect the split purchase, then confirm missing records before choosing a spending target.",
        needsReply: false,
        links: [
          { kind: "transaction", targetId: "purchase" },
          { kind: "tool", targetId: "accounts" },
        ],
      };
    }
    return { runner: "synthetic", decision: { summary: message.title, actions, message } };
  },
};
const store = new SQLiteStore(join(dir, "ledger.sqlite"));
await store.restore(initial, null, null);
const secretary = new SecretaryService(store, analysis, dir, undefined, false);
const server = appServer(
  store,
  "synthetic-advice-key",
  resolve("dist/web"),
  undefined,
  "tillpool_advice_browser",
  undefined,
  undefined,
  undefined,
  secretary,
);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
const messageUrl = (id, local = false) =>
  `${base}${local ? "/local/" : "/"}?page=inbox&inboxTab=messages&secretaryMessage=${id}`;
async function waitTask(instructions) {
  for (let n = 0; n < 500; n++) {
    const status = await secretary.status();
    const report = status.instructionReports.find((r) => r.request.instructions === instructions);
    if (!status.activeTaskId && report) {
      assert(report.messageId, JSON.stringify(report));
      return report;
    }
    await new Promise((r) => setTimeout(r, 10));
  }
  throw Error("Synthetic advice task timed out");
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
async function composer(page) {
  await page.goto(base + "/?page=inbox&inboxTab=secretary");
  await page
    .getByRole("group", { name: "Secretary views" })
    .getByRole("button", { name: "Give a task", exact: true })
    .click();
}
async function recordedOutcome(page) {
  await page.getByRole("heading", { name: "Cleanup proposal retained", exact: true }).waitFor();
  const body = await page.locator(".secretary-message-body").first().innerText();
  assert.match(body, /^Recorded result: 0 applied; 1 proposed, blocked or declined\./);
  assert.match(body, /prepared forms were omitted/);
  assert.match(body, /Secretary note shortened/);
  assert(body.length <= 4000);
  assert.equal(await page.getByRole("region", { name: "Prepared forms", exact: true }).count(), 0);
}
async function run(page) {
  const instructions = await page.getByLabel("Task instructions", { exact: true }).inputValue();
  await page.getByRole("button", { name: "Review without changes", exact: true }).click();
  await page
    .getByText("Task submitted. Follow its progress in Task reports.", { exact: true })
    .waitFor();
  return waitTask(instructions);
}
async function history(page, first, latest) {
  await page.getByText("Conversation history · 2 messages", { exact: true }).click();
  await page.getByRole("link", { name: "A purchase needs more context", exact: true }).click();
  assert.equal(new URL(page.url()).searchParams.get("secretaryMessage"), first.messageId);
  await page.getByRole("link", { name: "Open latest reply", exact: true }).click();
  await page
    .getByRole("heading", { name: "Check the funding balance before deciding", exact: true })
    .waitFor();
  assert.equal(new URL(page.url()).searchParams.get("secretaryMessage"), latest.messageId);
  await page.goBack();
  await page.getByRole("heading", { name: "A purchase needs more context", exact: true }).waitFor();
  await page.goForward();
  await page
    .getByRole("heading", { name: "Check the funding balance before deciding", exact: true })
    .waitFor();
  await page.reload();
  await page
    .getByRole("heading", { name: "Check the funding balance before deciding", exact: true })
    .waitFor();
}
try {
  for (const [engine, type] of Object.entries({ chromium, firefox })) {
    const current = await store.load();
    await store.restore(initial, current.slotId, current.state.revision);
    await secretary.configure({
      revision: (await secretary.status()).revision,
      settings: { ...defaultSecretarySettings(), enabled: true, mode: "off" },
    });
    calls = 0;
    const browser = await type.launch({ headless: true });
    console.log(`${engine} ${browser.version()}`);
    try {
      const context = await browser.newContext();
      const login = await context.request.post(base + "/api/login", {
        headers: { Origin: base, "X-Tillpool-Request": "1" },
        data: { key: "synthetic-advice-key" },
      });
      assert(login.ok());
      const page = await context.newPage(),
        errors = [];
      page.setDefaultTimeout(15000);
      page.on("pageerror", (e) => errors.push(e.message));
      await composer(page);
      await page.getByLabel("Book scope", { exact: true }).selectOption("");
      await page
        .locator("summary")
        .filter({ hasText: "Dates, selected records & scope preview" })
        .click();
      await page.getByLabel("Scope from date", { exact: true }).fill("2026-10-01");
      await page.getByLabel("Scope through date", { exact: true }).fill("2026-10-31");
      await page.getByText("Task examples", { exact: true }).click();
      // Every advice preset clears a prior change mode and keeps the chosen date scope.
      for (const example of [
        "Use priorities advice example",
        "Use decision feedback example",
        "Use spending question example",
      ]) {
        for (const mode of ["manual", "auto"]) {
          await page
            .getByRole("radio", {
              name: mode === "manual" ? /^Choose permissions/ : /^Auto-approve/,
            })
            .check();
          if (mode === "manual") {
            await page.getByRole("button", { name: "Financial cleanup", exact: true }).click();
            assert.equal(
              await page.locator(".secretary-task-permissions input:checked").count(),
              2,
            );
          } else {
            await page.getByRole("checkbox", { name: /Include permanent file deletion/ }).check();
          }
          await page.getByRole("button", { name: example, exact: true }).click();
          assert(await page.getByRole("radio", { name: /^Review only/ }).isChecked());
          assert.equal(await page.locator(".secretary-task-permissions input:checked").count(), 0);
          assert.equal(
            await page.getByLabel("Scope from date", { exact: true }).inputValue(),
            "2026-10-01",
          );
          assert.equal(
            await page.getByLabel("Scope through date", { exact: true }).inputValue(),
            "2026-10-31",
          );
        }
      }
      await shot(page, `${engine}-service-question`);
      const instructions = await page.getByLabel("Task instructions", { exact: true }).inputValue();
      await page.route(
        "**/api/secretary/instructions",
        (route) =>
          route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ error: "Synthetic failed advice submission" }),
          }),
        { times: 1 },
      );
      await page.getByRole("button", { name: "Review without changes", exact: true }).click();
      await page
        .getByRole("alert")
        .filter({ hasText: "Synthetic failed advice submission" })
        .waitFor();
      assert.equal(
        await page.getByLabel("Task instructions", { exact: true }).inputValue(),
        instructions,
      );
      assert.equal(calls, 0);
      const spending = await run(page);
      await page.goto(messageUrl(spending.messageId));
      const body = page.locator(".secretary-message-body").first();
      assert.match(await body.innerText(), /300\.01.*102\.02.*187\.99/);
      assert.match(
        await body.innerText(),
        /Software subscriptions.*60\.01.*Other personal expense.*40\.00/,
      );
      assert.match(await body.innerText(), /2\.01.*processing fees/);
      await page
        .getByRole("link", { name: "View transaction: Synthetic hosting", exact: true })
        .click();
      assert.equal(new URL(page.url()).searchParams.get("record"), "purchase");
      await page.goBack();
      await page
        .getByRole("heading", { name: "October recorded spending explained", exact: true })
        .waitFor();
      await shot(page, `${engine}-service-answer`);

      await composer(page);
      await page.getByText("Task examples", { exact: true }).click();
      await page
        .getByRole("button", { name: "Use decision feedback example", exact: true })
        .click();
      const decision = await run(page);
      await page.goto(messageUrl(decision.messageId));
      await page.getByLabel("Proposed amount", { exact: true }).fill("50.00");
      await page.getByLabel("Purchase date", { exact: true }).fill("2026-11-20");
      await page
        .getByLabel("Upcoming obligations and goals", { exact: true })
        .fill("Rent and emergency savings");
      const savedAnswers = page
        .locator(".secretary-answer-fields .secretary-draft-feedback")
        .getByText("Draft saved on this device.", { exact: true });
      await savedAnswers.waitFor();
      await page.reload();
      await savedAnswers.waitFor();
      assert.equal(await page.getByLabel("Proposed amount", { exact: true }).inputValue(), "50.00");
      assert.equal(
        await page.getByLabel("Purchase date", { exact: true }).inputValue(),
        "2026-11-20",
      );
      assert.equal(
        await page.getByLabel("Upcoming obligations and goals", { exact: true }).inputValue(),
        "Rent and emergency savings",
      );
      await shot(page, `${engine}-service-questions`);
      await page.getByRole("button", { name: "Prepare follow-up task", exact: true }).click();
      assert(await page.getByRole("radio", { name: /^Review only/ }).isChecked());
      const latest = await run(page);
      await page.goto(messageUrl(latest.messageId));
      await page.getByLabel("Available funding balance", { exact: true }).waitFor();
      assert.equal(
        await page.getByRole("region", { name: "Prepared forms", exact: true }).count(),
        0,
      );
      await history(page, decision, latest);
      await shot(page, `${engine}-service-follow-up`);
      await secretary.instruct({
        instructions: longInstructions,
        bookId: "",
        matchText: "",
        allowTrash: false,
        allowVoid: false,
        recordScope: { from: "2026-10-01", to: "2026-10-31" },
      });
      const long = await waitTask(longInstructions);
      await page.goto(messageUrl(long.messageId));
      await recordedOutcome(page);
      await page.reload();
      await recordedOutcome(page);
      await shot(page, `${engine}-service-recorded-outcome`);
      assert.equal(calls, 4);
      const saved = (await store.load()).state;
      assert.equal(workspaceData(saved).secretaryMessages.length, 4);
      assert.deepEqual(withoutSecretaryFeedback(saved), initial);
      assert.deepEqual(errors, []);
      await context.close();

      const local = await browser.newContext(),
        lp = await local.newPage(),
        localErrors = [];
      lp.setDefaultTimeout(15000);
      lp.on("pageerror", (e) => localErrors.push(e.message));
      await lp.goto(base + "/local/");
      await lp.getByLabel("Household name", { exact: true }).waitFor();
      await seedBrowser(lp, saved);
      await lp.goto(messageUrl(spending.messageId, true));
      assert.match(
        await lp.locator(".secretary-message-body").first().innerText(),
        /300\.01.*102\.02.*187\.99/,
      );
      assert.match(
        await lp.locator(".secretary-message-body").first().innerText(),
        /Software subscriptions.*60\.01.*Other personal expense.*40\.00.*2\.01/,
      );
      await shot(lp, `${engine}-browser-category-advice`);
      await lp.goto(messageUrl(long.messageId, true));
      await recordedOutcome(lp);
      await lp.reload();
      await recordedOutcome(lp);
      await shot(lp, `${engine}-browser-recorded-outcome`);
      await lp.goto(messageUrl(latest.messageId, true));
      await lp
        .getByRole("heading", { name: "Check the funding balance before deciding", exact: true })
        .waitFor();
      await history(lp, decision, latest);
      await shot(lp, `${engine}-browser-saved-advice`);
      assert.equal(
        await lp.getByRole("button", { name: "Prepare follow-up task", exact: true }).count(),
        0,
      );
      assert.deepEqual(
        withoutSecretaryFeedback((await lp.evaluate(localWorkspace)).state),
        initial,
      );
      assert.deepEqual(localErrors, []);
      await local.close();
      console.log(
        `${engine}: safe examples, scoped ledger/category context and exact fee remainder, failed submission/retry, answer links, clarification drafts, recorded outcomes/warnings in long messages, history/reload and 1280/320 layouts passed; browser-only saved advice inspected`,
      );
    } finally {
      await browser.close();
    }
  }
} finally {
  await new Promise((r) => server.close(r));
  secretary.close();
  store.close();
}

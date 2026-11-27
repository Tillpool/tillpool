import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { once } from "node:events";
import { chromium, firefox } from "playwright";
import { SQLiteStore } from "../build/src/server/store.js";
import { SecretaryService } from "../build/src/server/secretary.js";
import { appServer } from "../build/src/server/http.js";
import { createState, applyCommand, accountBalance } from "../build/src/shared/domain.js";
import { workspaceData } from "../build/src/shared/workspace.js";
import { defaultSecretarySettings, intakeDraft } from "../build/src/shared/secretary.js";
import { defaultAgentSettings } from "../build/src/shared/analysis.js";
import { seedBrowser, localWorkspace } from "./browser-test-utils.mjs";

const dir = await mkdtemp(join(tmpdir(), "tillpool-payout-browser-"));
console.log(`Evidence ${dir}`);
const setup = {
  name: "Synthetic payouts",
  mainBalance: "1000",
  mainCardBalance: "0",
  people: ["Alex"],
  businesses: [{ name: "Studio", owner: "Alex", balance: "0", cardBalance: "0" }],
};
const store = new SQLiteStore(join(dir, "ledger.sqlite"));
await store.create(setup);
const note =
  "2026-11-01 | Platform Alpha | Gross 150.25 | Fees 3.25 | Net 147.00\n2026-11-02 | Platform Beta | Gross 25.75 | Fees 0.75 | Net 25.00";
function candidates(item) {
  return item.text.split("\n").flatMap((line, n) => {
    const values = line.split(" | ");
    return ["payee", "date", "amount", "fees", "net"].map((field, index) => ({
      id: `${n}-${field}`,
      field,
      value: index === 0 ? values[1] : index === 1 ? values[0] : values[index].split(" ")[1],
      uncertainty: "",
      source: {
        sourceId: `notes:${item.id}`,
        sourceName: "Original inbox notes",
        page: 1,
        line: n + 1,
        snippet: line,
      },
    }));
  });
}
const question = "Confirm the net deposit for Platform Beta.";
const analysis = {
  isBusy: () => false,
  status: () => ({
    settings: { ...defaultAgentSettings(), runner: "codex" },
    executable: "synthetic",
  }),
  processSecretary: async (id, _mode, _extraction, context) => {
    const item = workspaceData((await store.load()).state).inbox.find((i) => i.id === id);
    assert.equal(context.incomeFeesAllowed, true);
    let transactions = [0, 1].map((n) => ({
      kind: "income",
      bookId: item.bookId,
      personId: "",
      category: "Services",
      memo: "",
      targetId: "",
      payeeCandidate: n * 5,
      dateCandidate: n * 5 + 1,
      amountCandidate: n * 5 + 2,
      feesCandidate: n * 5 + 3,
      netCandidate: n * 5 + 4,
      ...(n === 1 && !context.replies?.length ? { questions: [question] } : {}),
    }));
    if (context.completedDrafts?.length) {
      assert.equal(context.completedDrafts[0].fees, "3.25");
      transactions = [{ ...transactions[1], draftId: context.pendingDrafts[0].draftId }];
    }
    return {
      id: crypto.randomUUID(),
      itemId: id,
      mode: "agent",
      status: "completed",
      stage: "Ready",
      runner: "synthetic worker",
      createdAt: new Date().toISOString(),
      result: {
        documents: [],
        agent: {
          summary: "Business payouts",
          questions: [],
          candidates: candidates(item),
          secretary: {
            action: "prepare",
            reason: "Keep each payout's gross, fees and net separately.",
            kind: "income",
            bookId: item.bookId,
            personId: "",
            category: "Services",
            transactions,
            template: undefined,
          },
        },
      },
    };
  },
  approveInbox: async (input) => {
    assert.equal(input.incomeFeesAllowed, true);
    assert(input.incomeAccount.id.endsWith(".bank"));
    assert(input.drafts.every((d) => Number(d.amount) - Number(d.fees) === Number(d.net)));
    return {
      runner: "synthetic independent reviewer",
      modelSelection: {
        useCase: "approval",
        mode: "custom",
        model: "synthetic",
        reasoning: "high",
        sourceCharacters: 100,
        explanation: "Synthetic payout scenario",
      },
      decision: {
        summary: "Payout sources and exact cents checked",
        decisions: input.drafts.map((d) => ({
          draftId: d.draftId,
          approved: true,
          reason: "Gross receipts, withheld fees and net deposit reconcile",
        })),
      },
    };
  },
};
const secretary = new SecretaryService(store, analysis, dir, () => new Date(), false);
const server = appServer(
  store,
  "synthetic-payout-key",
  resolve("dist/web"),
  undefined,
  "tillpool_payout_browser",
  undefined,
  undefined,
  undefined,
  secretary,
);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
async function shot(page, name) {
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 900 });
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      `${name} overflows`,
    );
    await page.screenshot({ path: join(dir, `${name}-${width}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}
try {
  for (const [engine, type] of Object.entries({ chromium, firefox })) {
    const previous = await store.load();
    await store.restore(
      createState(setup, crypto.randomUUID(), new Date().toISOString()),
      previous.slotId,
      previous.state.revision,
    );
    await secretary.configure({
      settings: { ...defaultSecretarySettings(), enabled: true, mode: "continuous" },
      revision: (await secretary.status()).revision,
    });
    const browser = await type.launch({ headless: true });
    let manualState;
    try {
      for (const local of [false, true]) {
        const context = await browser.newContext(),
          page = await context.newPage(),
          errors = [];
        page.setDefaultTimeout(12000);
        page.on("pageerror", (e) => errors.push(e.message));
        try {
          if (local) {
            await page.goto(base + "/local/");
            await page.getByLabel("Household name", { exact: true }).waitFor();
            await seedBrowser(page, manualState);
            await page.goto(base + "/local/?page=inbox");
          } else {
            assert.equal(
              (
                await context.request.post(base + "/api/login", {
                  headers: { Origin: base, "X-Tillpool-Request": "1" },
                  data: { key: "synthetic-payout-key" },
                })
              ).status(),
              200,
            );
            await page.goto(base + "/?page=inbox");
            await page.getByRole("heading", { name: "Document inbox", exact: true }).waitFor();
            const add = page.getByRole("button", { name: "Add notes or documents", exact: true });
            if (await add.count()) await add.first().click();
            const form = page.getByRole("form", { name: "Add to inbox", exact: true });
            await form.getByLabel("Notes or pasted text", { exact: true }).fill(note);
            await form.getByText("Optional title & context", { exact: false }).click();
            await form.getByLabel("Title", { exact: true }).fill("November platform payouts");
            await form.getByLabel("Information type", { exact: true }).selectOption("income");
            const state = (await store.load()).state,
              bookId = state.books.find((b) => b.kind === "business").id;
            await form.getByLabel("Book (optional)", { exact: true }).selectOption(bookId);
            await form.getByText("Secretary instructions & permissions", { exact: false }).click();
            await form
              .getByLabel("Instructions for this item", { exact: true })
              .fill(
                "Record each business payout with its stated gross receipts, processing fees and net deposit. Ask about unclear facts.",
              );
            await form.getByLabel("New income", { exact: true }).selectOption(`${bookId}.bank`);
            const fee = form.getByRole("checkbox", { name: /Allow source-backed processing fees/ });
            assert.equal(await fee.isChecked(), false);
            await fee.check();
            await form.getByLabel("New income", { exact: true }).selectOption("");
            await form.getByLabel("New income", { exact: true }).selectOption(`${bookId}.bank`);
            assert.equal(await fee.isChecked(), false);
            await fee.check();
            await form.getByLabel("Book (optional)", { exact: true }).selectOption("household");
            assert.equal(await fee.count(), 0);
            await form.getByLabel("Book (optional)", { exact: true }).selectOption(bookId);
            await form.getByLabel("New income", { exact: true }).selectOption(`${bookId}.bank`);
            assert.equal(await fee.isChecked(), false);
            await fee.check();
            await form.getByLabel("Income approval", { exact: true }).selectOption("auto");
            await shot(page, `${engine}-payout-permission`);
            await page.route(
              "**/api/command",
              (route) =>
                route.fulfill({
                  status: 503,
                  contentType: "application/json",
                  body: JSON.stringify({ error: "Synthetic payout save failure" }),
                }),
              { times: 1 },
            );
            await form.getByRole("button", { name: "Save to inbox", exact: true }).click();
            await page
              .getByText("Synthetic payout save failure", { exact: false })
              .first()
              .waitFor();
            assert.equal(await fee.isChecked(), true);
            assert.equal(
              await form.getByLabel("Income approval", { exact: true }).inputValue(),
              "auto",
            );
            await form.getByRole("button", { name: "Save to inbox", exact: true }).click();
            await page
              .locator(".inbox-row")
              .filter({ hasText: "November platform payouts" })
              .waitFor();
            const before = (await store.load()).state,
              item = workspaceData(before).inbox[0],
              findings = candidates(item);
            assert.equal(item.instructions.incomeFeesAllowed, true);
            assert.equal(before.incomes.length, 0);
            manualState = applyCommand(before, {
              id: crypto.randomUUID(),
              expectedRevision: before.revision,
              type: "workspace-change",
              payload: {
                kind: "intake",
                value: {
                  ...item,
                  drafts: [0, 1].map((n) => ({
                    id: `transaction-${n + 1}`,
                    transactionId: "",
                    proposal: {
                      ...intakeDraft(item, before),
                      draftId: `transaction-${n + 1}`,
                      payee: findings[n * 5].value,
                      date: findings[n * 5 + 1].value,
                      amount: findings[n * 5 + 2].value,
                      fees: findings[n * 5 + 3].value,
                      net: findings[n * 5 + 4].value,
                      category: "Services",
                      reviewedCandidates: findings.slice(n * 5, n * 5 + 5),
                      ...(n === 1 ? { questions: [question] } : {}),
                    },
                  })),
                },
              },
            });
            await secretary.tick();
            const partial = (await store.load()).state;
            assert.equal(partial.incomes.length, 1);
            assert.equal(partial.incomes[0].feesCents, "325");
            assert.equal(partial.incomes[0].netCents, "14700");
            await page.reload();
          }
          await page.locator(".inbox-row").filter({ hasText: "November platform payouts" }).click();
          const item = page.getByRole("article", {
              name: "Inbox item: November platform payouts",
              exact: true,
            }),
            sections = item.getByRole("navigation", { name: "Item sections", exact: true });
          await item.getByText(question, { exact: true }).first().waitFor();
          await item.getByText("Fees: $0.75 · Net deposit: $25.00", { exact: true }).waitFor();
          await shot(page, `${engine}-${local ? "browser" : "service"}-payout-questions`);
          if (local) {
            await item
              .getByRole("button", { name: "Review & prepare", exact: true })
              .last()
              .click();
            const review = page.locator(".document-review");
            await review
              .locator(".document-review-findings")
              .getByText("fees: 0.75", { exact: true })
              .waitFor();
            assert.equal(
              await review.getByLabel("Gross receipts (USD)", { exact: true }).inputValue(),
              "25.75",
            );
            assert.equal(
              await review.getByLabel("Processing fees (USD)", { exact: true }).inputValue(),
              "0.75",
            );
            assert.equal(
              await review.getByLabel("Net deposit (USD)", { exact: true }).inputValue(),
              "25.00",
            );
            await review.getByLabel("Net deposit (USD)", { exact: true }).fill("24.99");
            await review.getByRole("button", { name: "Save draft for later", exact: true }).click();
            await page.getByRole("button", { name: "Close review", exact: true }).click();
            await page.reload();
            await item
              .getByRole("button", { name: "Review & prepare", exact: true })
              .last()
              .click();
            assert.equal(
              await review.getByLabel("Net deposit (USD)", { exact: true }).inputValue(),
              "24.99",
            );
            await review
              .locator(".document-review-findings")
              .getByText("fees: 0.75", { exact: true })
              .waitFor();
            await review.getByRole("checkbox", { name: /I checked the fields/ }).check();
            await review
              .getByRole("button", { name: "Prepare reviewed entry", exact: true })
              .click();
            await review
              .getByRole("alert")
              .filter({ hasText: "must equal the net deposit exactly" })
              .waitFor();
            await review.getByLabel("Net deposit (USD)", { exact: true }).fill("25.00");
            await review.getByRole("checkbox", { name: /I checked the fields/ }).check();
            await shot(page, `${engine}-browser-payout-review`);
            await review
              .getByRole("button", { name: "Prepare reviewed entry", exact: true })
              .click();
            await page.getByRole("heading", { name: "Record income", exact: true }).waitFor();
            assert.equal(
              await page.getByLabel("Gross income (USD)", { exact: true }).inputValue(),
              "25.75",
            );
            assert.equal(
              await page.getByLabel("Fees withheld (USD)", { exact: true }).inputValue(),
              "0.75",
            );
            assert.equal(await page.getByLabel("Channel", { exact: true }).inputValue(), "Other");
            await shot(page, `${engine}-browser-payout-handoff`);
            await page.getByRole("button", { name: "Save income", exact: true }).click();
            await page
              .getByRole("heading", { name: "Record income", exact: true })
              .waitFor({ state: "hidden" });
            const final = (await page.evaluate(localWorkspace)).state;
            assert.equal(final.incomes.length, 1);
            assert.deepEqual(
              [final.incomes[0].grossCents, final.incomes[0].feesCents, final.incomes[0].netCents],
              ["2575", "75", "2500"],
            );
            assert.equal(
              workspaceData(final).inbox[0].drafts[1].transactionId,
              final.incomes[0].id,
            );
          } else {
            await item.getByText("Reply to the Secretary", { exact: true }).click();
            await item
              .getByLabel("Reply applies to", { exact: true })
              .selectOption("transaction-2");
            await item
              .getByLabel("Your reply", { exact: true })
              .fill(
                "Platform Beta's confirmed net deposit is 25.00; gross 25.75 less processing fees 0.75.",
              );
            await item.getByRole("button", { name: "Save reply & queue", exact: true }).click();
            await item
              .getByText(
                "Reply saved. The item is queued for the next enabled Secretary session.",
                { exact: true },
              )
              .waitFor();
            const first = (await store.load()).state.incomes[0];
            await secretary.tick();
            const final = (await store.load()).state;
            assert.equal(final.incomes.length, 2);
            assert.deepEqual(final.incomes[0], first);
            assert.equal(accountBalance(final, `${final.incomes[0].bookId}.bank`), 17200n);
            assert.deepEqual(
              final.incomes.map((i) => [i.grossCents, i.feesCents, i.netCents]),
              [
                ["15025", "325", "14700"],
                ["2575", "75", "2500"],
              ],
            );
            await page.reload();
            await sections.getByRole("button", { name: /^History/ }).click();
            await item.getByRole("link").filter({ hasText: "Platform Beta" }).waitFor();
            await shot(page, `${engine}-service-payout-history`);
            await sections.getByRole("button", { name: "Instructions", exact: true }).click();
            await item.getByText("File income with processing fees", { exact: false }).waitFor();
            await item
              .getByRole("button", { name: "Edit instructions & permissions", exact: true })
              .click();
            await item.locator("details.secretary-instructions > summary").click();
            assert.equal(
              await item
                .getByRole("checkbox", { name: /Allow source-backed processing fees/ })
                .isChecked(),
              true,
            );
            await item.getByRole("button", { name: "Cancel editing", exact: true }).click();
            await secretary.tick();
            assert.equal((await store.load()).state.incomes.length, 2);
          }
          assert.deepEqual(errors, []);
          console.log(
            `${engine} ${browser.version()} ${local ? "browser-only payout edit, reconciliation, save/reload, income handoff and linked posting" : "payout capture, explicit grant, failed-save retention, independent approval, clarification, continuation and history"} at 1280/320px passed`,
          );
        } catch (error) {
          await page.screenshot({
            path: join(dir, `${engine}-${local ? "browser" : "service"}-failure.png`),
            fullPage: true,
          });
          throw error;
        } finally {
          await context.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
  console.log(`Evidence ${dir}`);
} finally {
  secretary.close();
  await new Promise((resolve) => server.close(resolve));
  store.close();
}

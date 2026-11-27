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

const dir = await mkdtemp(join(tmpdir(), "tillpool-income-browser-"));
console.log(`Evidence ${dir}`);
const store = new SQLiteStore(join(dir, "ledger.sqlite"));
const setup = {
  name: "Synthetic income lists",
  mainBalance: "1000",
  mainCardBalance: "0",
  people: ["Alex"],
  businesses: [{ name: "Studio", owner: "Alex", balance: "0", cardBalance: "0" }],
};
await store.create(setup);
const note = "2026-11-01 | Client Alpha | 150.25\n2026-11-02 | Client Beta | 25.75";
const candidates = (item) =>
  item.text.split("\n").flatMap((line, n) => {
    const [date, payer, amount] = line.split(" | ");
    return ["payee", "date", "amount"].map((field) => ({
      id: `${n}-${field}`,
      field,
      value: field === "payee" ? payer : field === "date" ? date : amount,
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
const analysis = {
  isBusy: () => false,
  status: () => ({
    settings: { ...defaultAgentSettings(), runner: "codex" },
    executable: "synthetic",
  }),
  processSecretary: async (id, _mode, _extraction, context) => {
    const item = workspaceData((await store.load()).state).inbox.find((i) => i.id === id);
    let transactions = [0, 1].map((n) => ({
      kind: "income",
      bookId: item.bookId,
      personId: item.personId,
      category: "Other household income",
      memo: "",
      targetId: "",
      payeeCandidate: n * 3,
      dateCandidate: n * 3 + 1,
      amountCandidate: n * 3 + 2,
      ...(n === 1 && !context.replies?.length
        ? { questions: ["Were processing fees withheld from Client Beta?"] }
        : {}),
    }));
    if (context.completedDrafts?.length)
      transactions = [{ ...transactions[1], draftId: context.pendingDrafts[0].draftId }];
    return {
      id: crypto.randomUUID(),
      itemId: id,
      mode: "agent",
      status: "completed",
      runner: "synthetic worker",
      createdAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      result: {
        documents: [],
        agent: {
          summary: "Two income receipts",
          questions: [],
          candidates: candidates(item),
          secretary: {
            action: "prepare",
            reason: "Record confirmed receipts; ask about uncertain fees.",
            kind: "income",
            bookId: item.bookId,
            personId: item.personId,
            category: "Other household income",
            transactions,
            template: undefined,
          },
        },
      },
    };
  },
  approveInbox: async (input) => {
    assert.equal(input.account, undefined);
    assert.equal(input.incomeAccount.id, "household.bank");
    assert(
      input.drafts.every((d) => d.kind === "income" && d.personId === input.incomeRecipientId),
    );
    return {
      runner: "synthetic independent reviewer",
      modelSelection: {
        useCase: "approval",
        mode: "custom",
        model: "synthetic",
        reasoning: "high",
        sourceCharacters: 100,
        explanation: "Synthetic browser scenario",
      },
      decision: {
        summary: "Sources support the receipts without fees",
        decisions: input.drafts.map((d) => ({
          draftId: d.draftId,
          approved: true,
          reason: "Confirmed receipt and correct destination/recipient",
        })),
      },
    };
  },
};
const secretary = new SecretaryService(store, analysis, dir, () => new Date(), false);
const server = appServer(
  store,
  "synthetic-income-key",
  resolve("dist/web"),
  undefined,
  "tillpool_income_browser",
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
        const context = await browser.newContext();
        const page = await context.newPage();
        page.setDefaultTimeout(12000);
        const errors = [];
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
                  data: { key: "synthetic-income-key" },
                })
              ).status(),
              200,
            );
            await page.goto(base + "/?page=inbox");
            const add = page.getByRole("button", { name: "Add notes or documents", exact: true });
            await page.getByRole("heading", { name: "Document inbox", exact: true }).waitFor();
            if (await add.count()) await add.first().click();
            const form = page.getByRole("form", { name: "Add to inbox", exact: true });
            await form.getByLabel("Notes or pasted text", { exact: true }).fill(note);
            await form.getByText("Optional title & context", { exact: false }).click();
            await form.getByLabel("Title", { exact: true }).fill("November income receipts");
            await form.getByLabel("Information type", { exact: true }).selectOption("income");
            await form.getByLabel("Book (optional)", { exact: true }).selectOption("household");
            const state = (await store.load()).state;
            const personId = workspaceData(state).people[0].id;
            await form.getByLabel("Person (optional)", { exact: true }).selectOption(personId);
            await form.getByText("Secretary instructions & permissions", { exact: false }).click();
            assert.equal(await form.getByLabel("New income", { exact: true }).inputValue(), "");
            await form
              .getByLabel("Instructions for this item", { exact: true })
              .fill(
                "Record these received payments without fees for Alex in the selected bank account. Ask about unclear fees.",
              );
            await form.getByLabel("New income", { exact: true }).selectOption("household.bank");
            await form.getByLabel("Income approval", { exact: true }).selectOption("auto");
            // Changing scope clears both the old account and its reviewer requirement.
            await form
              .getByLabel("Book (optional)", { exact: true })
              .selectOption(state.books.find((b) => b.kind === "business").id);
            assert.equal(await form.getByLabel("New income", { exact: true }).inputValue(), "");
            await form.getByLabel("Book (optional)", { exact: true }).selectOption("household");
            await form.getByLabel("New income", { exact: true }).selectOption("household.bank");
            assert.equal(
              await form.getByLabel("Income approval", { exact: true }).inputValue(),
              "manual",
            );
            await form.getByLabel("Income approval", { exact: true }).selectOption("auto");
            assert.equal(await form.getByLabel("New expenses", { exact: true }).inputValue(), "");
            await shot(page, `${engine}-income-permissions`);
            await page.route(
              "**/api/command",
              (route) =>
                route.fulfill({
                  status: 503,
                  contentType: "application/json",
                  body: JSON.stringify({ error: "Synthetic income save failure" }),
                }),
              { times: 1 },
            );
            await form.getByRole("button", { name: "Save to inbox", exact: true }).click();
            await page
              .getByText("Synthetic income save failure", { exact: false })
              .first()
              .waitFor();
            assert.equal(
              await form.getByLabel("New income", { exact: true }).inputValue(),
              "household.bank",
            );
            assert.equal(
              await form.getByLabel("Income approval", { exact: true }).inputValue(),
              "auto",
            );
            assert.equal(
              await form.getByLabel("Notes or pasted text", { exact: true }).inputValue(),
              note,
            );
            await form.getByRole("button", { name: "Save to inbox", exact: true }).click();
            await page
              .locator(".inbox-row")
              .filter({ hasText: "November income receipts" })
              .waitFor();
            const before = (await store.load()).state;
            assert.equal(before.householdTransactions.length, 0);
            const item = workspaceData(before).inbox[0];
            assert.equal(item.instructions.incomeAccountId, "household.bank");
            assert.equal(item.personId, personId);
            const findings = candidates(item);
            const prepared = {
              ...item,
              drafts: [0, 1].map((n) => ({
                id: `transaction-${n + 1}`,
                transactionId: "",
                proposal: {
                  ...intakeDraft(item, before),
                  draftId: `transaction-${n + 1}`,
                  payee: findings[n * 3].value,
                  date: findings[n * 3 + 1].value,
                  amount: findings[n * 3 + 2].value,
                  category: "Other household income",
                  reviewedCandidates: findings.slice(n * 3, n * 3 + 3),
                  ...(n === 1
                    ? { questions: ["Were processing fees withheld from Client Beta?"] }
                    : {}),
                },
              })),
            };
            manualState = applyCommand(before, {
              id: crypto.randomUUID(),
              expectedRevision: before.revision,
              type: "workspace-change",
              payload: { kind: "intake", value: prepared },
            });
            await secretary.tick();
            assert.equal((await store.load()).state.householdTransactions.length, 1);
            await page.reload();
          }
          await page.locator(".inbox-row").filter({ hasText: "November income receipts" }).click();
          const item = page.getByRole("article", {
            name: "Inbox item: November income receipts",
            exact: true,
          });
          const sections = item.getByRole("navigation", { name: "Item sections", exact: true });
          await item
            .getByText("Were processing fees withheld from Client Beta?", { exact: true })
            .first()
            .waitFor();
          await shot(page, `${engine}-${local ? "browser" : "service"}-income-questions`);
          if (local) {
            assert.equal(
              await item.getByRole("button", { name: "Save reply & queue", exact: true }).count(),
              0,
            );
            await item
              .getByRole("button", { name: "Review & prepare", exact: true })
              .last()
              .click();
            const review = page.locator(".document-review");
            assert.equal(
              await review.getByLabel("Entry type", { exact: true }).inputValue(),
              "income",
            );
            assert.equal(
              await review.getByLabel("Payer", { exact: true }).inputValue(),
              "Client Beta",
            );
            await review.getByRole("button", { name: "Save draft for later", exact: true }).click();
            await page.getByRole("button", { name: "Close review", exact: true }).click();
            await page.reload();
            await item
              .getByText("Were processing fees withheld from Client Beta?", { exact: true })
              .first()
              .waitFor();
            const local = (await page.evaluate(localWorkspace)).state;
            assert.equal(local.householdTransactions.length, 0);
            assert.equal(workspaceData(local).inbox[0].drafts[1].proposal.kind, "income");
          } else {
            await item.getByText("Reply to the Secretary", { exact: true }).click();
            await item
              .getByLabel("Reply applies to", { exact: true })
              .selectOption("transaction-2");
            await item
              .getByLabel("Your reply", { exact: true })
              .fill("Client Beta paid 25.75 in full, with no processing fees.");
            await item.getByRole("button", { name: "Save reply & queue", exact: true }).click();
            await item
              .getByText(
                "Reply saved. The item is queued for the next enabled Secretary session.",
                { exact: true },
              )
              .waitFor();
            const savedFirst = (await store.load()).state.householdTransactions[0];
            await secretary.tick();
            const final = (await store.load()).state;
            assert.equal(final.householdTransactions.length, 2);
            assert.deepEqual(final.householdTransactions[0], savedFirst);
            assert.equal(accountBalance(final, "household.bank"), 117600n);
            assert(
              final.householdTransactions.every(
                (t) => t.type === "income" && t.recipient === workspaceData(final).people[0].id,
              ),
            );
            await page.reload();
            await sections.getByRole("button", { name: /^History/ }).click();
            await item.getByRole("link").filter({ hasText: "Client Alpha" }).waitFor();
            await item.getByRole("link").filter({ hasText: "Client Beta" }).waitFor();
            await shot(page, `${engine}-service-income-history`);
            await sections.getByRole("button", { name: "Instructions", exact: true }).click();
            await item
              .getByRole("button", { name: "Edit instructions & permissions", exact: true })
              .click();
            await item.locator("details.secretary-instructions > summary").click();
            assert.equal(
              await item.getByLabel("New income", { exact: true }).inputValue(),
              "household.bank",
            );
            assert.equal(
              await item.getByLabel("Income approval", { exact: true }).inputValue(),
              "auto",
            );
            await item.getByRole("button", { name: "Cancel editing", exact: true }).click();
            await secretary.tick();
            assert.equal((await store.load()).state.householdTransactions.length, 2);
          }
          assert.deepEqual(errors, []);
          console.log(
            `${engine} ${browser.version()} ${local ? "browser-only manual income/save/reload" : "income capture, independent approval, failed-save retention, scoped clarification, continuation and history"} at 1280/320px passed`,
          );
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

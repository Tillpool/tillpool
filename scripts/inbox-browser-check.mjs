import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { localWorkspace } from "./browser-test-utils.mjs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { once } from "node:events";
import { chromium, firefox } from "playwright";
import { SQLiteStore } from "../build/src/server/store.js";
import { SecretaryService } from "../build/src/server/secretary.js";
import { appServer } from "../build/src/server/http.js";
import { createState } from "../build/src/shared/domain.js";
import { workspaceData } from "../build/src/shared/workspace.js";
import { defaultSecretarySettings } from "../build/src/shared/secretary.js";
import { defaultAgentSettings } from "../build/src/shared/analysis.js";
const dir = await mkdtemp(join(tmpdir(), "tillpool-inbox-ui-"));
const store = new SQLiteStore(join(dir, "ledger.sqlite"));
await store.create({
  name: "Synthetic expense list",
  mainBalance: "1000",
  mainCardBalance: "0",
  people: ["Alex"],
  businesses: [],
});
const analysis = {
  approveInbox: async (input) => ({
    runner: "Synthetic independent reviewer",
    modelSelection: {
      useCase: "approval",
      mode: "custom",
      model: "synthetic",
      reasoning: "high",
      sourceCharacters: 500,
      explanation: "Synthetic browser check",
    },
    decision: {
      summary: "Reviewed eligible expenses against the complete plan.",
      decisions: input.drafts.map((d) => ({
        draftId: d.draftId,
        approved: true,
        reason: "The source and instructions support this expense.",
      })),
    },
  }),
  isBusy: () => false,
  status: () => ({
    settings: { ...defaultAgentSettings(), runner: "codex" },
    executable: "synthetic",
  }),
  processSecretary: async (id, _mode, _extraction, context) => {
    const item = workspaceData((await store.load()).state).inbox.find((i) => i.id === id);
    const candidates = item.text
      .split("\n")
      .slice(0, 2)
      .flatMap((line, n) => {
        const [date, payee, amount] = line.split(" | ");
        return ["payee", "date", "amount"].map((field) => ({
          id: `${n}-${field}`,
          field,
          value: field === "payee" ? payee : field === "date" ? date : amount.slice(1),
          source: {
            sourceId: "notes:" + item.id,
            sourceName: "Inbox notes",
            page: 1,
            line: n + 1,
            snippet: line,
          },
          uncertainty: "",
        }));
      });
    candidates[2].value = "43.30";
    candidates[2].calculation = {
      operation: "allocate-tax",
      explanation:
        "Selected subtotal 40.00, whole order subtotal 100.00 and actual order tax 8.25 give a 43.30 expense.",
      inputs: [
        { value: "40.00", source: candidates[2].source },
        {
          value: "100.00",
          source: {
            sourceId: "notes:" + item.id,
            sourceName: "Inbox notes",
            page: 1,
            line: 3,
            snippet: "Order subtotal: $100.00",
          },
        },
        {
          value: "8.25",
          source: {
            sourceId: "notes:" + item.id,
            sourceName: "Inbox notes",
            page: 1,
            line: 4,
            snippet: "Order tax: $8.25",
          },
        },
      ],
    };
    let transactions = [0, 3].map((n) => ({
      kind: "expense",
      bookId: "household",
      personId: "",
      category: "Other personal expense",
      memo: "",
      targetId: "",
      payeeCandidate: n,
      dateCandidate: n + 1,
      amountCandidate: n + 2,
    }));
    if (context?.pendingDrafts?.length && context.completedDrafts?.length) {
      assert.equal(context.completedDrafts.length, 1);
      transactions = [{ ...transactions[1], draftId: context.pendingDrafts[0].draftId }];
    }
    if (context?.replies?.length) {
      const reply = context.replies.at(-1);
      candidates[4] = {
        ...candidates[4],
        value: "2026-10-20",
        source: {
          sourceId: "reply:" + reply.id,
          sourceName: "Household reply 1",
          page: 1,
          line: 1,
          snippet: reply.text,
        },
      };
    } else {
      transactions.at(-1).dateCandidate = null;
      transactions.at(-1).questions = ["What is the confirmed purchase date for Cafe?"];
    }
    return {
      id: "stub",
      itemId: id,
      mode: "agent",
      status: "completed",
      createdAt: new Date().toISOString(),
      stage: "Ready",
      result: {
        documents: [],
        agent: {
          summary: "Two expenses",
          questions: [],
          candidates,
          secretary: {
            action: "prepare",
            reason: "File two supplied expenses",
            kind: "expense",
            bookId: "household",
            personId: "",
            category: "Other personal expense",
            transactions,
          },
        },
      },
    };
  },
};
const secretary = new SecretaryService(store, analysis, dir, () => new Date(), false);
const server = appServer(
  store,
  "synthetic-expense-key",
  resolve("dist/web"),
  undefined,
  "tillpool_expense_browser",
  undefined,
  undefined,
  undefined,
  secretary,
);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;

async function seed() {
  const current = await store.load();
  await store.restore(
    createState(
      {
        name: "Synthetic inbox navigation",
        mainBalance: "1000",
        mainCardBalance: "0",
        people: ["Alex"],
        businesses: [],
      },
      crypto.randomUUID(),
      new Date().toISOString(),
    ),
    current.slotId,
    current.state.revision,
  );
  let w = await store.load();
  const note = {
    id: "synthetic-order",
    title: "Amazon office purchases",
    text: "2026-10-19 | Amazon | $40.00\ndate unknown | Cafe | $12.00\nOrder subtotal: $100.00\nOrder tax: $8.25",
    kind: "expense",
    bookId: "household",
    personId: "",
    documents: [],
    status: "new",
    recordedAt: new Date().toISOString(),
    transactionIds: [],
    instructions: {
      text: "File each listed purchase. Leave uncertain dates for me to confirm.",
      revisionMode: "suggest",
      targetIds: [],
      expenseAccountId: "household.bank",
      expenseApproval: "auto",
    },
  };
  await store.execute(w.slotId, {
    id: "synthetic-order-add",
    expectedRevision: w.state.revision,
    type: "workspace-change",
    payload: { kind: "intake", value: note },
  });
  await secretary.configure({
    settings: { ...defaultSecretarySettings(), enabled: true, mode: "continuous" },
    revision: (await secretary.status()).revision,
  });
  await secretary.tick();
  for (const [id, title, text, status] of [
    [
      "insurance",
      "Insurance renewal",
      "Policy renewal on 2026-12-01. Check coverage before paying.",
      "new",
    ],
    ["salary", "October payroll", "October statement retained for tax review.", "new"],
    ["reviewed", "October utilities", "Reviewed electricity bill.", "reviewed"],
    ["trash", "Duplicate note", "Accidentally pasted this twice.", "trashed"],
  ]) {
    w = await store.load();
    await store.execute(w.slotId, {
      id: "add-" + id,
      expectedRevision: w.state.revision,
      type: "workspace-change",
      payload: {
        kind: "intake",
        value: { ...note, id, title, text, status, instructions: undefined },
      },
    });
  }

  return (await store.load()).state;
}
const screenshot = async (page, name) => {
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 900 });
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      name + " overflows",
    );
    assert(
      await page
        .locator(".inbox-detail-nav:visible button")
        .evaluateAll((buttons) => buttons.every((b) => b.getBoundingClientRect().height <= 50)),
      name + " section labels wrap",
    );
    await page.screenshot({ path: join(dir, name + "-" + width + ".png"), fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
};
try {
  for (const [engine, type] of Object.entries({ chromium, firefox })) {
    const initial = await seed();
    const browser = await type.launch({ headless: true });
    try {
      for (const local of [false, true]) {
        const context = await browser.newContext();
        const page = await context.newPage();
        page.setDefaultTimeout(12000);
        const errors = [];
        page.on("pageerror", (e) => errors.push(e.message));
        try {
          const prefix = local ? "/local/" : "/";
          if (local) {
            await page.goto(base + prefix);
            await page.getByLabel("Household name", { exact: true }).waitFor();
            await page.evaluate(async (state) => {
              const db = await new Promise((resolve, reject) => {
                const r = indexedDB.open("tillpool-v1", 1);
                r.onsuccess = () => resolve(r.result);
                r.onerror = () => reject(r.error);
              });
              await new Promise((resolve, reject) => {
                const tx = db.transaction(["datasets", "meta"], "readwrite");
                tx.objectStore("datasets").put({ slotId: "synthetic-inbox", state });
                tx.objectStore("meta").put("synthetic-inbox", "active");
                tx.oncomplete = resolve;
                tx.onabort = () => reject(tx.error);
              });
              db.close();
            }, initial);
          } else {
            assert.equal(
              (
                await context.request.post(base + "/api/login", {
                  headers: { Origin: base, "X-Tillpool-Request": "1" },
                  data: { key: "synthetic-expense-key" },
                })
              ).status(),
              200,
            );
          }
          await page.goto(base + prefix + "?page=inbox");
          await page.getByRole("heading", { name: "Document inbox", exact: true }).waitFor();
          const rows = page.locator(".inbox-row");
          assert.equal(await rows.count(), 3);
          assert.equal(await page.locator("article.inbox-item:visible").count(), 0);
          await screenshot(page, engine + (local ? "-browser" : "-service") + "-list");
          await page.getByLabel("Search inbox", { exact: true }).fill("Cafe");
          assert.equal(await rows.count(), 1);
          assert((await rows.first().innerText()).includes("Needs your answer"));
          await rows.first().focus();
          await page.keyboard.press("Enter");
          const item = page.getByRole("article", {
            name: "Inbox item: Amazon office purchases",
            exact: true,
          });
          await item.waitFor();
          const sections = item.getByRole("navigation", { name: "Item sections", exact: true });
          await page.getByRole("button", { name: "Back to inbox", exact: true }).click();
          assert.equal(await page.getByLabel("Search inbox", { exact: true }).inputValue(), "Cafe");
          await rows.first().click();
          await item.waitFor();
          assert.equal(await page.locator(".inbox-library:visible").count(), 0);
          assert.equal(await page.locator(".document-review:visible").count(), 0);
          assert.equal(await item.getByText("Amazon", { exact: true }).count(), 0);
          await item
            .getByText("What is the confirmed purchase date for Cafe?", { exact: true })
            .first()
            .waitFor();
          if (!local) {
            await item.getByText("Reply to the Secretary", { exact: true }).waitFor();
            assert.equal(await item.getByLabel("Your reply", { exact: true }).isVisible(), false);
          }
          await screenshot(page, engine + (local ? "-browser" : "-service") + "-todo");
          await sections.getByRole("button", { name: "Source", exact: true }).click();
          await item.getByText("Original notes & files", { exact: true }).waitFor();
          await page.reload();
          await item.getByText("Original notes & files", { exact: true }).waitFor();
          assert(new URL(page.url()).searchParams.get("inboxDetail") === "source");
          await page.goBack();
          await item
            .getByText("What is the confirmed purchase date for Cafe?", { exact: true })
            .first()
            .waitFor();
          assert.equal(new URL(page.url()).searchParams.get("inboxDetail"), null);
          await page.goForward();
          await item.getByText("Original notes & files", { exact: true }).waitFor();
          const instructions = sections.getByRole("button", { name: "Instructions", exact: true });
          if (local) {
            assert.equal(await instructions.count(), 0);
            assert.equal(await item.getByText(/secretary/i).count(), 0);
            await item.getByRole("button", { name: "Edit / link record", exact: true }).click();
          } else {
            await instructions.click();
            await item.getByText("Secretary instructions & permissions", { exact: true }).waitFor();
            await item
              .getByRole("button", { name: "Edit instructions & permissions", exact: true })
              .click();
          }
          const note = item.getByLabel("Inbox notes", { exact: true });
          await note.fill("Retained synthetic edit");
          await sections.getByRole("button", { name: /^To do/ }).click();
          await sections.getByRole("button", { name: "Source", exact: true }).click();
          assert.equal(await note.inputValue(), "Retained synthetic edit");
          await sections.getByRole("button", { name: /^To do/ }).click();
          assert(
            await item.getByRole("button", { name: "Review & prepare", exact: true }).isDisabled(),
          );
          await item.getByText("Organize item", { exact: true }).click();
          assert(await item.getByRole("button", { name: "Archive", exact: true }).isDisabled());
          await item.getByText("Organize item", { exact: true }).click();
          if (local) await sections.getByRole("button", { name: "Source", exact: true }).click();
          else {
            await instructions.click();
            await item
              .getByRole("button", { name: "Continue editing in Source", exact: true })
              .click();
          }
          assert.equal(await note.inputValue(), "Retained synthetic edit");
          if (!local) {
            await page.route(
              "**/api/command",
              (route) =>
                route.fulfill({
                  status: 503,
                  contentType: "application/json",
                  body: JSON.stringify({ error: "Synthetic save failure" }),
                }),
              { times: 1 },
            );
            await item.getByRole("button", { name: "Save changes", exact: true }).click();
            await page.getByText("Synthetic save failure", { exact: false }).first().waitFor();
            assert.equal(await note.inputValue(), "Retained synthetic edit");
          }
          await item.getByRole("button", { name: "Cancel editing", exact: true }).click();
          await sections.getByRole("button", { name: /^To do/ }).click();
          if (!local) {
            await item.getByText("Reply to the Secretary", { exact: true }).click();
            await item
              .getByLabel("Reply applies to", { exact: true })
              .selectOption("transaction-2");
            await item
              .getByLabel("Your reply", { exact: true })
              .fill("Cafe purchase date: 2026-10-20. The $12.00 total includes tax.");
            await sections.getByRole("button", { name: "Instructions", exact: true }).click();
            await sections.getByRole("button", { name: /^To do/ }).click();
            assert(
              (await item.getByLabel("Your reply", { exact: true }).inputValue()).includes(
                "2026-10-20",
              ),
            );
            await page.route(
              "**/api/secretary/reply",
              (route) =>
                route.fulfill({
                  status: 503,
                  contentType: "application/json",
                  body: JSON.stringify({ error: "Synthetic reply failure" }),
                }),
              { times: 1 },
            );
            await item.getByRole("button", { name: "Save reply & queue", exact: true }).click();
            await item.getByText("Synthetic reply failure", { exact: true }).waitFor();
            await item.getByRole("button", { name: "Save reply & queue", exact: true }).click();
            await item
              .getByText(
                "Reply saved. The item is queued for the next enabled Secretary session.",
                { exact: true },
              )
              .waitFor();
          } else
            assert.equal(
              await item.getByText("Reply to the Secretary", { exact: true }).count(),
              0,
            );
          await item.getByRole("button", { name: "Review & prepare", exact: true }).click();
          await page
            .getByRole("heading", { name: "Review document suggestions", exact: true })
            .waitFor();
          assert.equal(await item.isVisible(), false);
          assert.equal(await page.locator(".inbox-library:visible").count(), 0);
          await page.getByRole("button", { name: "Close review", exact: true }).click();
          await item.waitFor();
          await sections.getByRole("button", { name: /^History/ }).click();
          await item.getByText("Saved records & reply history", { exact: true }).waitFor();
          await item.getByRole("link").filter({ hasText: "Amazon" }).waitFor();
          if (!local) {
            await item.getByText("Household replies (1)", { exact: true }).click();
            await item
              .getByText("Cafe purchase date: 2026-10-20. The $12.00 total includes tax.", {
                exact: true,
              })
              .waitFor();
          }
          await screenshot(page, engine + (local ? "-browser" : "-service") + "-history");
          await page.getByRole("button", { name: "Back to inbox", exact: true }).click();
          assert.equal(await page.getByLabel("Search inbox", { exact: true }).inputValue(), "Cafe");
          assert.equal(await rows.count(), 1);
          await page.getByLabel("Search inbox", { exact: true }).fill("");
          assert.equal(await rows.count(), 3);
          await rows.filter({ hasText: "Insurance renewal" }).click();
          await page.getByRole("button", { name: "Previous", exact: true }).click();
          await page.getByRole("heading", { name: "October payroll", exact: true }).waitFor();
          await page.getByRole("button", { name: "Next", exact: true }).click();
          await page.getByRole("heading", { name: "Insurance renewal", exact: true }).waitFor();
          const insurance = page.getByRole("article", {
            name: "Inbox item: Insurance renewal",
            exact: true,
          });
          const itemNavigation = page.getByRole("navigation", {
            name: "Item navigation",
            exact: true,
          });
          assert.equal(
            await itemNavigation.getByRole("button", { name: "Previous", exact: true }).isEnabled(),
            true,
          );
          await insurance
            .getByRole("navigation", { name: "Item sections", exact: true })
            .getByRole("button", { name: "Source", exact: true })
            .click();
          await insurance.getByRole("button", { name: "Edit / link record", exact: true }).click();
          const unsavedNote = insurance.getByLabel("Inbox notes", { exact: true });
          await unsavedNote.fill("Synthetic unsaved source edit");
          for (const name of ["Back to inbox", "Previous", "Next"]) {
            assert.equal(
              await itemNavigation.getByRole("button", { name, exact: true }).isDisabled(),
              true,
            );
          }
          await insurance
            .getByRole("navigation", { name: "Item sections", exact: true })
            .getByRole("button", { name: /^History/ })
            .click();
          await insurance
            .getByRole("navigation", { name: "Item sections", exact: true })
            .getByRole("button", { name: "Source", exact: true })
            .click();
          assert.equal(await unsavedNote.inputValue(), "Synthetic unsaved source edit");
          await screenshot(page, engine + (local ? "-browser" : "-service") + "-unsaved-source");
          await insurance.getByRole("button", { name: "Cancel editing", exact: true }).click();
          await itemNavigation.getByRole("button", { name: "Previous", exact: true }).click();
          await page.getByRole("heading", { name: "October payroll", exact: true }).waitFor();
          await itemNavigation.getByRole("button", { name: "Next", exact: true }).click();
          await page.getByRole("heading", { name: "Insurance renewal", exact: true }).waitFor();
          await insurance.getByText("Organize item", { exact: true }).click();
          await insurance.getByRole("button", { name: "Archive", exact: true }).click();
          await page.getByText("“Insurance renewal” moved to Archived.", { exact: true }).waitFor();
          await page.getByRole("button", { name: "Undo", exact: true }).click();
          await page
            .getByText("Restored “Insurance renewal” to Needs review.", { exact: true })
            .waitFor();
          await page.getByRole("button", { name: "Back to inbox", exact: true }).click();
          await page.getByRole("button", { name: "Trash 1", exact: true }).click();
          await rows.filter({ hasText: "Duplicate note" }).click();
          const trash = page.getByRole("article", {
            name: "Inbox item: Duplicate note",
            exact: true,
          });
          await trash.getByText("Organize item", { exact: true }).click();
          await trash.getByRole("button", { name: "Restore from trash", exact: true }).click();
          await page
            .getByText("“Duplicate note” moved to Needs review.", { exact: true })
            .waitFor();
          await page.getByRole("button", { name: "Back to inbox", exact: true }).click();
          await page.getByRole("heading", { name: "Trash is empty", exact: true }).waitFor();
          await page.getByRole("button", { name: "Needs review 4", exact: true }).click();
          await page.getByLabel("Search inbox", { exact: true }).fill("no synthetic match");
          await page.getByRole("heading", { name: "No matching items", exact: true }).waitFor();
          await screenshot(page, engine + (local ? "-browser" : "-service") + "-empty");
          await page.getByLabel("Search inbox", { exact: true }).fill("");
          if (!local) {
            await page
              .getByRole("navigation", { name: "Inbox workspace", exact: true })
              .getByRole("button", { name: "Secretary", exact: true })
              .click();
            await page.getByRole("button", { name: "Inspect report", exact: true }).first().click();
            await page
              .getByRole("region", { name: "Secretary report details", exact: true })
              .waitFor();
            assert.equal(
              await page.getByRole("button", { name: "Start Secretary", exact: true }).isVisible(),
              false,
            );
            await screenshot(page, engine + "-report");
            await page.getByRole("button", { name: "Close report", exact: true }).click();
            await page
              .getByRole("button", { name: "Inspect report", exact: true })
              .first()
              .waitFor();
            await page
              .getByRole("navigation", { name: "Inbox workspace", exact: true })
              .getByRole("button", { name: /^Inbox/ })
              .click();
            assert.equal(await rows.count(), 4);
          }
          const finalState = local
            ? (await page.evaluate(localWorkspace)).state
            : (await store.load()).state;
          assert.deepEqual(finalState.householdTransactions, initial.householdTransactions);
          assert.deepEqual(errors, []);
          console.log(
            engine,
            browser.version(),
            local ? "browser-only" : "service",
            "list, sections, keyboard open, scoped questions, draft retention, URL/reload/Back/Forward, preparation return, history, previous/next, archive/undo, Trash restore, empty and 1280/320px passed",
          );
        } finally {
          await context.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  secretary.close();
  server.close();
  await once(server, "close");
  store.close();
  console.log("Evidence", dir);
}

import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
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
import { seedBrowser, localWorkspace } from "./browser-test-utils.mjs";

const dir = await mkdtemp(join(tmpdir(), "tillpool-secretary-work-"));
console.log(`Evidence ${dir}`);
const setup = {
  name: "Synthetic conversations and questions",
  mainBalance: "1000",
  mainCardBalance: "100",
  openingDate: "2026-01-01",
  people: ["Alex"],
  businesses: [],
};
const questions = [
  {
    id: "date",
    label: "Payment date",
    type: "date",
    hint: "Use the actual payment date.",
    options: [],
  },
  { id: "amount", label: "Payment amount", type: "amount", hint: "Exact USD amount.", options: [] },
  {
    id: "account",
    label: "Payment account",
    type: "choice",
    hint: "Confirmed source account.",
    options: ["Household bank", "Household card"],
  },
  { id: "memo", label: "Payment memo", type: "text", hint: "Optional description.", options: [] },
];
const transfer = {
  kind: "transfer",
  title: "Card payment",
  payload: {
    bookId: "household",
    type: "card-payment",
    date: "2026-11-03",
    amount: "25.01",
    memo: "Synthetic payment",
    fromAccountId: "household.bank",
    toAccountId: "household.card",
  },
};
const recurring = {
  kind: "recurring",
  title: "Internet plan",
  payload: {
    bookId: "household",
    personId: "",
    name: "Internet",
    payee: "Synthetic internet",
    amount: "40.25",
    frequency: "monthly",
    nextDate: "2026-11-05",
    category: "Other personal expense",
    accountId: "household.bank",
    kind: "utilities",
    notes: "",
  },
};
const store = new SQLiteStore(join(dir, "ledger.sqlite"));
await store.create(setup);
let calls = 0;
const analysis = {
  isBusy: () => false,
  status: () => ({
    settings: { ...defaultAgentSettings(), runner: "codex" },
    executable: "synthetic",
  }),
  processInstruction: async (request, context) => {
    calls++;
    if (request.replyTo) {
      assert.equal(request.allowVoid, false);
      assert.equal(request.allowTrash, false);
      assert.deepEqual(context.correspondence.messages[0].questions, questions);
      assert.equal(
        request.instructions,
        "My answers to your questions:\nPayment date: 2026-11-03\nPayment amount: 25.01\nPayment account: Household bank\nPayment memo: Synthetic payment",
      );
    }
    return {
      runner: "synthetic",
      modelSelection: {
        useCase: "secretary",
        mode: "default",
        model: "synthetic",
        reasoning: "high",
        sourceCharacters: 100,
        explanation: "Synthetic browser test",
      },
      decision: {
        summary: "Review the details before saving.",
        actions: [],
        message: request.replyTo
          ? {
              title: "Payment guidance ready",
              body: "Review the payment form. It has not been saved.",
              needsReply: false,
              links: [],
              questions: [],
              preparations: [transfer],
            }
          : {
              title: "Payment details needed",
              body: "Confirm the date, amount, account and memo.",
              needsReply: true,
              links: [],
              questions,
              preparations: [],
            },
      },
    };
  },
};
const secretary = new SecretaryService(store, analysis, dir, undefined, false);
const server = appServer(
  store,
  "synthetic-work-key",
  resolve("dist/web"),
  undefined,
  "tillpool_work_browser",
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
  throw Error("Synthetic task timed out");
}
async function saveMessage(id, title, origin = {}, preparations = [], needsReply = false) {
  const w = await store.load();
  const value = {
    id,
    title,
    body: `Synthetic feedback for ${title}.`,
    createdAt: "2026-11-03T00:00:00.000Z",
    status: "unread",
    needsReply,
    links: [],
    preparations,
    origin: {
      kind: "task",
      id: `task-${id}`,
      instructions: `Instructions for ${title}`,
      bookId: "household",
      matchText: "",
      ...origin,
    },
  };
  await store.execute(w.slotId, {
    id: `save-${id}`,
    expectedRevision: w.state.revision,
    type: "workspace-change",
    payload: { kind: "secretary-message", value },
  });
}
async function shot(page, name) {
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 900 });
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      `${name}: overflow at ${width}`,
    );
    await page.screenshot({ path: join(dir, `${name}-${width}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}
function list(page) {
  return page.locator(".secretary-message-list");
}
async function markDoneSelection(page) {
  await page.getByRole("button", { name: "Mark selected done", exact: true }).click();
  await page
    .getByRole("status")
    .filter({ hasText: /message statuses saved/ })
    .waitFor();
}
function finances(state) {
  return JSON.stringify([
    state.householdTransactions,
    state.transfers,
    state.financeEvents,
    state.books,
    state.accounts,
  ]);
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
      revision: (await secretary.status()).revision,
      settings: { ...defaultSecretarySettings(), enabled: true, mode: "off" },
    });
    calls = 0;
    await secretary.instruct({
      instructions: "Help prepare my card payment.",
      bookId: "household",
      matchText: "",
      allowTrash: false,
      allowVoid: false,
    });
    const root = await waitTask();
    await saveMessage("utility-root", "Utility form prepared", {}, [recurring]);
    await saveMessage(
      "utility-question",
      "Utility confirmation",
      { replyTo: "utility-root" },
      [],
      true,
    );
    await saveMessage("utility-update", "Utility update", { replyTo: "utility-root" });
    await saveMessage(
      "source-root",
      "Original source feedback",
      { kind: "inbox", itemId: "source-one" },
      [],
      true,
    );
    await saveMessage(
      "source-update",
      "Source follow-up",
      { kind: "inbox", itemId: "source-one" },
      [],
      true,
    );
    await saveMessage("finished", "Finished review");
    let w = await store.load();
    const finished = workspaceData(w.state).secretaryMessages.find((m) => m.id === "finished");
    await store.execute(w.slotId, {
      id: "finish-review",
      expectedRevision: w.state.revision,
      type: "workspace-change",
      payload: { kind: "secretary-message", value: { ...finished, status: "done" } },
    });
    await saveMessage("monthly", "Monthly review ready");
    const initial = (await store.load()).state,
      financial = finances(initial);
    const browser = await type.launch({ headless: true });
    console.log(`${engine} ${browser.version()}`);
    try {
      const context = await browser.newContext();
      await context.request.post(base + "/api/login", {
        headers: { Origin: base, "X-Tillpool-Request": "1" },
        data: { key: "synthetic-work-key" },
      });
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(`${base}/?page=inbox&inboxTab=messages&secretaryMessage=${root.messageId}`);
      await page.getByRole("heading", { name: "Payment details needed", exact: true }).waitFor();
      assert.equal(
        await page.getByLabel("Message layout", { exact: true }).inputValue(),
        "conversations",
      );
      assert.equal(await list(page).getByRole("button").count(), 5);
      assert.match(
        await page.locator(".secretary-work-summary").innerText(),
        /5 conversations.*3 need your input.*1 form to review/,
      );
      await page.getByLabel("Show messages", { exact: true }).selectOption("forms");
      assert.equal(await list(page).getByRole("button").count(), 1);
      await page.getByRole("heading", { name: "Utility update", exact: true }).waitFor();
      await page.getByRole("button", { name: "Utility confirmation", exact: true }).click();
      await page.getByRole("heading", { name: "Utility confirmation", exact: true }).waitFor();
      await page.goBack();
      await page.getByRole("heading", { name: "Utility update", exact: true }).waitFor();
      await page.getByRole("button", { name: "Internet plan", exact: true }).click();
      await page.getByRole("heading", { name: "Utility form prepared", exact: true }).waitFor();
      assert(new URL(page.url()).searchParams.get("secretaryMessage") === "utility-root");
      await page.goBack();
      await page.getByRole("heading", { name: "Utility update", exact: true }).waitFor();
      await page.goForward();
      await page.getByRole("heading", { name: "Utility form prepared", exact: true }).waitFor();
      await page.getByLabel("Show messages", { exact: true }).selectOption("questions");
      assert.equal(await list(page).getByRole("button").count(), 3);
      await page.getByLabel("Find a message", { exact: true }).fill("Original source feedback");
      assert.equal(
        await list(page).getByRole("button").count(),
        1,
        "Search finds historical text in a grouped conversation.",
      );
      await page.getByLabel("Find a message", { exact: true }).fill("");
      await page.getByLabel("Show messages", { exact: true }).selectOption("open");
      await page.getByRole("button", { name: "Select visible", exact: true }).click();
      let writes = 0;
      await page.route("**/api/command", async (route) => {
        writes++;
        if (writes === 2)
          await route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ error: "Synthetic batch status failure" }),
          });
        else await route.continue();
      });
      await page.getByRole("button", { name: "Mark selected read", exact: true }).click();
      await page
        .getByRole("alert")
        .filter({ hasText: /1 message status saved before the batch stopped/ })
        .waitFor();
      assert.equal(writes, 2);
      assert.equal(await list(page).locator("input:checked").count(), 4);
      await page.unroute("**/api/command");
      await page.getByRole("button", { name: "Mark selected read", exact: true }).click();
      await page
        .getByRole("status")
        .filter({ hasText: /6 message statuses saved/ })
        .waitFor();
      assert.equal(
        workspaceData((await store.load()).state).secretaryMessages.filter(
          (m) => m.status === "unread",
        ).length,
        0,
      );
      assert.equal(finances((await store.load()).state), financial);
      await page.getByLabel("Show messages", { exact: true }).selectOption("questions");
      await list(page)
        .getByRole("button", { name: /Payment details needed/ })
        .click();
      assert.equal(await page.getByLabel("Payment account", { exact: true }).inputValue(), "");
      await page.getByLabel("Payment date", { exact: true }).fill("2026-11-03");
      await page.getByLabel("Payment amount", { exact: true }).fill("25.01");
      await page.getByLabel("Payment account", { exact: true }).selectOption("Household bank");
      await page.getByLabel("Payment memo", { exact: true }).fill("Synthetic payment");
      await page
        .locator(".secretary-answer-fields")
        .getByText("Draft saved on this device.", { exact: true })
        .waitFor();
      await shot(page, `${engine}-service-questions`);
      await page.reload();
      await page.getByLabel("Payment memo", { exact: true }).waitFor();
      await page.locator('.secretary-answer-fields [data-draft-ready="true"]').waitFor();
      assert.equal(await page.getByLabel("Payment amount", { exact: true }).inputValue(), "25.01");
      assert.equal(
        await page.getByLabel("Payment memo", { exact: true }).inputValue(),
        "Synthetic payment",
      );
      await page.getByRole("button", { name: "Prepare follow-up task", exact: true }).click();
      await page.getByLabel("Task instructions", { exact: true }).waitFor();
      assert.equal(await page.locator(".secretary-task-permissions input:checked").count(), 0);
      assert.match(
        await page.getByLabel("Task instructions", { exact: true }).inputValue(),
        /Payment amount: 25.01/,
      );
      await page.getByRole("button", { name: "Review without changes", exact: true }).click();
      await page
        .getByText("Task submitted. Follow its progress in Task reports.", { exact: true })
        .waitFor();
      const followUp = await waitTask();
      assert.equal(followUp.outcome, "completed", followUp.summary);
      assert.equal(calls, 2);
      assert.equal(finances((await store.load()).state), financial);
      await page
        .getByRole("navigation", { name: "Inbox workspace", exact: true })
        .getByRole("button", { name: /Messages/ })
        .click();
      await page.getByLabel("Show messages", { exact: true }).selectOption("forms");
      await list(page)
        .getByRole("button", { name: /Payment guidance ready/ })
        .waitFor();
      assert.equal(await list(page).getByRole("button").count(), 2);
      await shot(page, `${engine}-service-pending-work`);
      await page.getByRole("button", { name: "Select visible", exact: true }).click();
      await markDoneSelection(page);
      assert.equal(await list(page).getByRole("button").count(), 0);
      await page.getByLabel("Show messages", { exact: true }).selectOption("done");
      assert.equal(await list(page).getByRole("button").count(), 3);
      await list(page)
        .getByRole("button", { name: /Payment guidance ready/ })
        .click();
      await page.getByRole("button", { name: "Reopen", exact: true }).click();
      await page.getByRole("button", { name: "Mark done", exact: true }).waitFor();
      await page.reload();
      await page.getByRole("heading", { name: "Payment guidance ready", exact: true }).waitFor();
      assert.match(await page.locator(".secretary-work-summary").innerText(), /1 form to review/);
      assert.equal(finances((await store.load()).state), financial);
      assert.deepEqual(errors, []);
      await context.close();

      const local = await browser.newContext(),
        lp = await local.newPage();
      const localErrors = [];
      lp.on("pageerror", (e) => localErrors.push(e.message));
      await lp.goto(base + "/local/");
      await seedBrowser(lp, initial);
      await lp.goto(base + "/local/?page=inbox&inboxTab=messages");
      await lp.getByRole("heading", { name: "Secretary messages", exact: true }).waitFor();
      assert.equal(await list(lp).getByRole("button").count(), 4);
      await lp.getByLabel("Show messages", { exact: true }).selectOption("forms");
      await lp.getByRole("heading", { name: "Utility update", exact: true }).waitFor();
      await lp.getByRole("button", { name: "Internet plan", exact: true }).click();
      await lp.getByRole("heading", { name: "Utility form prepared", exact: true }).waitFor();
      await lp.getByLabel("Message layout", { exact: true }).selectOption("messages");
      await lp.getByLabel("Show messages", { exact: true }).selectOption("all");
      assert.equal(await list(lp).getByRole("button").count(), 8);
      await lp.getByLabel("Message layout", { exact: true }).selectOption("conversations");
      await lp.getByLabel("Show messages", { exact: true }).selectOption("questions");
      await lp.getByRole("button", { name: "Select visible", exact: true }).click();
      await shot(lp, `${engine}-browser-batch`);
      await markDoneSelection(lp);
      assert.equal(await list(lp).getByRole("button").count(), 0);
      await lp.reload();
      await lp.getByLabel("Show messages", { exact: true }).selectOption("done");
      assert.equal(await list(lp).getByRole("button").count(), 4);
      assert.equal(finances((await lp.evaluate(localWorkspace)).state), financial);
      assert.deepEqual(localErrors, []);
      await local.close();
      console.log(
        `${engine}: grouped current work, historical forms, filters/search/navigation, partial batch retry, structured answers/reload/follow-up and service/browser 1280/320 layouts passed`,
      );
    } finally {
      await browser.close();
    }
  }
} finally {
  secretary.close();
  await new Promise((resolve) => server.close(resolve));
  store.close();
}

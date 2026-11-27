import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { once } from "node:events";
import { chromium, firefox } from "playwright";
import { SQLiteStore } from "../build/src/server/store.js";
import { SecretaryService } from "../build/src/server/secretary.js";
import { appServer } from "../build/src/server/http.js";
import { applyCommand, createState } from "../build/src/shared/domain.js";
import { workspaceData } from "../build/src/shared/workspace.js";
import { defaultSecretarySettings } from "../build/src/shared/secretary.js";
import { defaultAgentSettings } from "../build/src/shared/analysis.js";
import { secretaryPreparationId } from "../build/src/shared/secretary-preparations.js";
import { seedBrowser, localWorkspace } from "./browser-test-utils.mjs";

const dir = await mkdtemp(join(tmpdir(), "tillpool-secretary-conversations-"));
console.log(`Evidence ${dir}`);
const setup = {
  name: "Synthetic conversations",
  mainBalance: "1000",
  mainCardBalance: "100",
  openingDate: "2026-01-01",
  people: ["Alex"],
  businesses: [],
};
const transfer = {
  kind: "transfer",
  title: "Pay the card",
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
  title: "Plan internet",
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
    notes: "Synthetic bill",
  },
};
const rootInstructions =
  "Prepare a card payment of 25.01 and a monthly internet plan of 40.25 starting 2026-11-05 for Synthetic internet. Ask for missing date and accounts.";
const request = {
  instructions: rootInstructions,
  bookId: "household",
  matchText: "",
  allowTrash: false,
  allowVoid: false,
};
let calls = 0;
const analysis = {
  isBusy: () => false,
  status: () => ({
    settings: { ...defaultAgentSettings(), runner: "codex" },
    executable: "synthetic",
  }),
  processInstruction: async (r, context) => {
    calls++;
    assert.equal(r.allowVoid, false);
    assert.equal(r.allowTrash, false);
    const history = context.correspondence?.messages;
    let title,
      body,
      needsReply = true,
      preparations = [];
    if (r.instructions === rootInstructions) {
      assert.equal(history, undefined);
      title = "Which payment date?";
      body = "What date should the card payment use?";
    } else {
      assert.equal(history[0].userInstructions, rootInstructions);
      if (r.instructions === "Use 2026-11-03.") {
        assert.equal(history.length, 1);
        title = "Which payment accounts?";
        body = "Which bank and credit card accounts should I use?";
      } else if (r.instructions === "Use Household bank and Household card.") {
        assert.equal(history.length, 2);
        assert.equal(history[1].userInstructions, "Use 2026-11-03.");
        title = "Your complete prepared forms";
        body = "Review and explicitly save these forms.";
        preparations = [transfer, recurring];
        needsReply = false;
      } else {
        assert.equal(history[2].userInstructions, "Use Household bank and Household card.");
        const results = history[2].preparations;
        assert.equal(results[0].proposal.payload.amount, "25.01");
        assert.equal(results[1].proposal.payload.amount, "40.25");
        if (r.instructions === "What has already been saved?") {
          assert.equal(history.length, 3);
          assert.equal(results[0].result.status, "recorded");
          assert.equal(results[0].result.transfer.cents, "2602");
          assert.equal(results[1].result.recurring.amount, "41.26");
          title = "Saved results confirmed";
          body = "A 26.02 card payment was recorded and a 41.26 monthly internet plan was saved.";
        } else {
          assert.equal(r.instructions, "Check current results again.");
          assert.equal(history.length, 4);
          assert.match(history[3].body, /payment was recorded/);
          assert.equal(results[0].result.status, "voided");
          assert.equal(results[1].result.recurring.status, "paused");
          assert.equal(results[1].result.recurring.amount, "99.00");
          title = "Current results changed";
          body =
            "The payment is now voided. The internet plan is paused at 99.00. No new records were created.";
        }
        needsReply = false;
      }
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
        summary: title,
        actions: [],
        message: { title, body, needsReply, links: [], preparations },
      },
    };
  },
};
const store = new SQLiteStore(join(dir, "ledger.sqlite"));
await store.create(setup);
const secretary = new SecretaryService(store, analysis, dir, undefined, false);
const server = appServer(
  store,
  "synthetic-conversation-key",
  resolve("dist/web"),
  undefined,
  "tillpool_conversation_browser",
  undefined,
  undefined,
  undefined,
  secretary,
);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
async function waitTask(instructions = rootInstructions) {
  for (let n = 0; n < 500; n++) {
    const status = await secretary.status();
    const report = status.instructionReports.find((r) => r.request.instructions === instructions);
    if (!status.activeTaskId && report) return report;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw Error("Synthetic task timed out");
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
function resultChanges(state, messageId) {
  const voidCommand = {
    id: crypto.randomUUID(),
    expectedRevision: state.revision,
    type: "void",
    payload: {
      targetId: secretaryPreparationId(messageId, 0),
      reason: "Synthetic correction",
      recordedAt: "2026-11-04T00:00:00.000Z",
    },
  };
  const item = workspaceData(state).recurring[0];
  const scheduleCommand = {
    id: crypto.randomUUID(),
    expectedRevision: state.revision + 1,
    type: "workspace-change",
    payload: { kind: "recurring", value: { ...item, status: "paused", amount: "99.00" } },
  };
  return [voidCommand, scheduleCommand];
}
async function checkResults(page, changed) {
  const forms = page.getByRole("region", { name: "Prepared forms", exact: true });
  await forms.getByText(changed ? "Voided" : "Recorded", { exact: true }).waitFor();
  await forms.getByText(changed ? "Schedule paused" : "Schedule active", { exact: true }).waitFor();
  assert.match(await forms.innerText(), /26\.02/);
  assert.match(await forms.innerText(), changed ? /99\.00/ : /41\.26/);
  await forms.getByText("Original prepared details", { exact: true }).nth(0).click();
  await forms.getByText("Original prepared details", { exact: true }).nth(1).click();
  assert.match(await forms.innerText(), /25\.01/);
  assert.match(await forms.innerText(), /40\.25/);
}
try {
  for (const [engine, type] of Object.entries({ chromium, firefox })) {
    const current = await store.load();
    await store.restore(
      createState(setup, crypto.randomUUID(), new Date().toISOString()),
      current.slotId,
      current.state.revision,
    );
    calls = 0;
    await secretary.configure({
      revision: (await secretary.status()).revision,
      settings: { ...defaultSecretarySettings(), enabled: true, mode: "off" },
    });
    await secretary.instruct(request);
    const first = await waitTask();
    const browser = await type.launch({ headless: true });
    console.log(`${engine} ${browser.version()}`);
    try {
      const context = await browser.newContext();
      await context.request.post(base + "/api/login", {
        headers: { Origin: base, "X-Tillpool-Request": "1" },
        data: { key: "synthetic-conversation-key" },
      });
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      const errors = [],
        dialogs = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("dialog", async (dialog) => {
        dialogs.push(dialog.message());
        await dialog.accept();
      });
      const messageUrl = (id, local = false) =>
        `${base}${local ? "/local/" : "/"}?page=inbox&inboxTab=messages&secretaryMessage=${id}`;
      await page.goto(messageUrl(first.messageId));
      async function followUp(instructions, title, fail = false) {
        await page.getByLabel("Follow-up instructions", { exact: true }).fill(instructions);
        await page.getByRole("button", { name: "Prepare follow-up task", exact: true }).click();
        assert.equal(await page.getByLabel("Task type", { exact: true }).inputValue(), "review");
        assert.equal(await page.locator(".secretary-task-permissions input:checked").count(), 0);
        await page.getByText(/The original request/).waitFor();
        const run = page.getByRole("button", { name: "Review without changes", exact: true });
        const requests = [];
        if (fail) {
          await page.route(
            "**/api/secretary/instructions",
            async (route) => {
              requests.push(route.request().postDataJSON());
              await route.fulfill({
                status: 503,
                contentType: "application/json",
                body: JSON.stringify({ error: "Synthetic failed submission" }),
              });
            },
            { times: 1 },
          );
          await run.click();
          await page
            .getByRole("alert")
            .filter({ hasText: "Synthetic failed submission" })
            .waitFor();
          assert.equal(
            await page.getByLabel("Task instructions", { exact: true }).inputValue(),
            instructions,
          );
          await page.route(
            "**/api/secretary/instructions",
            async (route) => {
              requests.push(route.request().postDataJSON());
              await route.fetch();
              await route.fulfill({
                status: 503,
                contentType: "application/json",
                body: JSON.stringify({ error: "Synthetic lost response" }),
              });
            },
            { times: 1 },
          );
          await run.click();
          await page.getByRole("alert").filter({ hasText: "Synthetic lost response" }).waitFor();
          await page.route(
            "**/api/secretary/instructions",
            async (route) => {
              requests.push(route.request().postDataJSON());
              await route.continue();
            },
            { times: 1 },
          );
        }
        await run.click();
        await page
          .getByText("Task submitted. Follow its progress in Task reports.", { exact: true })
          .waitFor();
        const report = await waitTask(instructions);
        if (fail) assert.equal(new Set(requests.map((r) => r.requestId)).size, 1);
        await page
          .getByRole("navigation", { name: "Inbox workspace", exact: true })
          .getByRole("button", { name: /Messages/ })
          .click();
        await page
          .locator(".secretary-message-list")
          .getByRole("button", { name: new RegExp(title.replace(/[?]/g, "\\?")) })
          .click();
        await page.getByRole("heading", { name: title, exact: true }).waitFor();
        return report;
      }
      await followUp("Use 2026-11-03.", "Which payment accounts?");
      const prepared = await followUp(
        "Use Household bank and Household card.",
        "Your complete prepared forms",
      );
      assert.equal((await store.load()).state.transfers.length, 0);
      await shot(page, `${engine}-service-pending`);
      await page.getByRole("link", { name: "Review prepared form", exact: true }).nth(0).click();
      await page.getByLabel("Amount (USD)", { exact: true }).fill("26.02");
      await page.getByRole("button", { name: "Save transfer", exact: true }).click();
      await page
        .getByRole("heading", { name: "Your complete prepared forms", exact: true })
        .waitFor();
      await page.getByRole("link", { name: "Review prepared form", exact: true }).click();
      await page.getByLabel("Amount", { exact: true }).fill("41.26");
      await page.getByRole("button", { name: "Save recurring item", exact: true }).click();
      await page
        .getByRole("heading", { name: "Your complete prepared forms", exact: true })
        .waitFor();
      await checkResults(page, false);
      const confirmed = await followUp(
        "What has already been saved?",
        "Saved results confirmed",
        true,
      );
      assert.equal(calls, 4);
      assert.equal(workspaceData((await store.load()).state).secretaryMessages.length, 4);
      await page.getByText("Conversation history · 4 messages", { exact: true }).click();
      await shot(page, `${engine}-service-history`);
      await page.getByRole("link", { name: "Which payment date?", exact: true }).click();
      await page.getByRole("heading", { name: "Which payment date?", exact: true }).waitFor();
      await page.getByRole("link", { name: "Open latest reply", exact: true }).click();
      await page.getByRole("heading", { name: "Saved results confirmed", exact: true }).waitFor();
      await page.goBack();
      await page.getByRole("heading", { name: "Which payment date?", exact: true }).waitFor();
      await page.goForward();
      await page.getByRole("heading", { name: "Saved results confirmed", exact: true }).waitFor();
      const saved = (await store.load()).state;
      const changes = resultChanges(saved, prepared.messageId);
      const changed = changes.reduce((state, command) => applyCommand(state, command), saved);
      const w = await store.load();
      for (const command of changes) await store.execute(w.slotId, command);
      await page.goto(messageUrl(prepared.messageId));
      await checkResults(page, true);
      await shot(page, `${engine}-service-current-results`);
      await page.getByRole("link", { name: "Open latest reply", exact: true }).click();
      await followUp("Check current results again.", "Current results changed");
      await page.reload();
      await page.getByRole("heading", { name: "Current results changed", exact: true }).waitFor();
      await shot(page, `${engine}-service-conversation`);
      assert.equal(calls, 5);
      const final = (await store.load()).state;
      assert.equal(final.transfers.length, 1);
      assert.equal(workspaceData(final).recurring.length, 1);
      assert.equal(final.householdTransactions.length, 0);
      assert.deepEqual(
        dialogs,
        [],
        "Previously submitted tasks should not trigger replacement prompts.",
      );
      assert.deepEqual(errors, []);
      await context.close();
      console.log(
        `${engine} service: multi-turn context, edited/voided results, failed/lost-response retry, history/reload and 1280/320 layouts passed`,
      );

      const local = await browser.newContext();
      const lp = await local.newPage();
      lp.setDefaultTimeout(15000);
      const localErrors = [];
      lp.on("pageerror", (e) => localErrors.push(e.message));
      await lp.goto(base + "/local/");
      await lp.getByLabel("Household name", { exact: true }).waitFor();
      await seedBrowser(lp, saved);
      await lp.goto(messageUrl(prepared.messageId, true));
      await checkResults(lp, false);
      await shot(lp, `${engine}-browser-saved`);
      await lp.getByText("Conversation history · 3 messages", { exact: true }).click();
      await lp.getByRole("link", { name: "Which payment date?", exact: true }).click();
      await lp.getByRole("link", { name: "Open latest reply", exact: true }).click();
      assert(new URL(lp.url()).searchParams.get("secretaryMessage") === confirmed.messageId);
      await lp.goBack();
      await lp.getByRole("heading", { name: "Which payment date?", exact: true }).waitFor();
      await lp.goForward();
      await lp.getByRole("heading", { name: "Saved results confirmed", exact: true }).waitFor();
      await seedBrowser(lp, changed);
      await lp.goto(messageUrl(prepared.messageId, true));
      await checkResults(lp, true);
      await lp.getByRole("button", { name: "Mark done", exact: true }).click();
      await lp.getByRole("button", { name: "Reopen", exact: true }).waitFor();
      await lp.reload();
      await lp.getByRole("button", { name: "Reopen", exact: true }).waitFor();
      await shot(lp, `${engine}-browser-current-results`);
      assert.equal(
        await lp.getByRole("button", { name: "Prepare follow-up task", exact: true }).count(),
        0,
      );
      const localState = (await lp.evaluate(localWorkspace)).state;
      assert.equal(localState.transfers.length, 1);
      assert.equal(localState.householdTransactions.length, 0);
      assert.deepEqual(localErrors, []);
      await local.close();
      console.log(
        `${engine} browser-only: current saved/voided/paused results, history/Back/Forward, done/reload and 1280/320 layouts passed`,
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

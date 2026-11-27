import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { once } from "node:events";
import { chromium, firefox } from "playwright";
import { SQLiteStore } from "../build/src/server/store.js";
import { SecretaryService } from "../build/src/server/secretary.js";
import { appServer } from "../build/src/server/http.js";
import { createState, accountBalance } from "../build/src/shared/domain.js";
import { workspaceData } from "../build/src/shared/workspace.js";
import { defaultSecretarySettings } from "../build/src/shared/secretary.js";
import { defaultAgentSettings } from "../build/src/shared/analysis.js";
import { seedBrowser, localWorkspace } from "./browser-test-utils.mjs";

const dir = await mkdtemp(join(tmpdir(), "tillpool-secretary-tasks-browser-"));
console.log(`Evidence ${dir}`);
const setup = {
  name: "Synthetic task messages",
  mainBalance: "1000",
  mainCardBalance: "0",
  people: ["Alex"],
  businesses: [],
};
const store = new SQLiteStore(join(dir, "ledger.sqlite"));
await store.create(setup);
let calls = 0;
const metadata = {
  runner: "synthetic",
  modelSelection: {
    useCase: "secretary",
    mode: "default",
    model: "synthetic",
    reasoning: "high",
    sourceCharacters: 100,
    explanation: "Synthetic browser test",
  },
};
const analysis = {
  isBusy: () => false,
  status: () => ({
    settings: { ...defaultAgentSettings(), runner: "codex" },
    executable: "synthetic",
  }),
  processInstruction: async (request, context) => {
    calls++;
    assert(context.correspondence);
    assert.equal(request.allowTrash, false);
    assert.equal(request.allowVoid, false);
    return {
      ...metadata,
      decision: {
        summary: "Use Recurring bills to enter the confirmed schedule.",
        actions: [],
        message: {
          title: "Set up your recurring bill",
          body: "What is the bill amount, first due date, frequency and payment account? Open Recurring bills once you have them. No bill has been created.",
          needsReply: true,
          links: [{ kind: "tool", targetId: "recurring" }],
        },
      },
    };
  },
  processSecretary: async (id) => {
    calls++;
    const item = workspaceData((await store.load()).state).inbox.find((i) => i.id === id);
    const lines = item.text.split("\n");
    const candidates = lines.flatMap((line, n) => {
      const [date, payee, amount] = line.split(" | ");
      return ["payee", "date", "amount"].map((field) => ({
        id: `${n}-${field}`,
        field,
        value: field === "payee" ? payee : field === "date" ? date : amount,
        uncertainty: "",
        source: {
          sourceId: `notes:${id}`,
          sourceName: "Original inbox notes",
          page: 1,
          line: n + 1,
          snippet: line,
        },
      }));
    });
    return {
      id: crypto.randomUUID(),
      itemId: id,
      mode: "agent",
      status: "completed",
      stage: "Ready",
      createdAt: new Date().toISOString(),
      runner: "synthetic",
      result: {
        documents: [],
        agent: {
          summary: "Two entries",
          questions: [],
          candidates,
          secretary: {
            action: "prepare",
            reason: "Prepared the expense and income separately.",
            kind: "expense",
            bookId: item.bookId,
            personId: "",
            category: "Other personal expense",
            transactions: [
              {
                kind: "expense",
                bookId: "household",
                personId: "",
                category: "Other personal expense",
                memo: "",
                targetId: "",
                payeeCandidate: 0,
                dateCandidate: 1,
                amountCandidate: 2,
              },
              {
                kind: "income",
                bookId: "household",
                personId: item.personId,
                category: "Other household income",
                memo: "",
                targetId: "",
                payeeCandidate: 3,
                dateCandidate: 4,
                amountCandidate: 5,
              },
            ],
          },
        },
      },
    };
  },
};
const secretary = new SecretaryService(store, analysis, dir, undefined, false);
const server = appServer(
  store,
  "synthetic-task-key",
  resolve("dist/web"),
  undefined,
  "tillpool_tasks_browser",
  undefined,
  undefined,
  undefined,
  secretary,
);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
const note = "2026-11-01 | Synthetic supplies | 12.34\n2026-11-02 | Synthetic client | 100.25";
async function shot(page, name) {
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.screenshot({ path: join(dir, `${name}-${width}.png`), fullPage: true });
    const overflow = await page.evaluate(() =>
      [...document.querySelectorAll("body *")]
        .filter(
          (e) =>
            e.getBoundingClientRect().right > innerWidth + 1 && e.getBoundingClientRect().width > 0,
        )
        .slice(-12)
        .map((e) => ({
          tag: e.tagName,
          class: e.className,
          width: e.getBoundingClientRect().width,
          right: e.getBoundingClientRect().right,
        })),
    );
    if (overflow.length) console.log(overflow);
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      `${name} overflows ${width}`,
    );
    await page.screenshot({ path: join(dir, `${name}-${width}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}
async function waitTask() {
  for (let i = 0; i < 500; i++) {
    if (!(await secretary.status()).activeTaskId) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw Error("Task timeout");
}
try {
  for (const [engine, type] of Object.entries({ chromium, firefox })) {
    const current = await store.load();
    await store.restore(
      createState(setup, crypto.randomUUID(), new Date().toISOString()),
      current.slotId,
      current.state.revision,
    );
    await secretary.configure({
      revision: (await secretary.status()).revision,
      settings: { ...defaultSecretarySettings(), enabled: true, mode: "off" },
    });
    calls = 0;
    const browser = await type.launch({ headless: true });
    try {
      const context = await browser.newContext();
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await context.request.post(base + "/api/login", {
        headers: { Origin: base, "X-Tillpool-Request": "1" },
        data: { key: "synthetic-task-key" },
      });
      await page.goto(base + "/?page=inbox&inboxTab=secretary");
      await page.getByRole("button", { name: "Give a task", exact: true }).click();
      const composer = page.getByRole("region", { name: "Give the Secretary a task", exact: true });
      await composer.getByLabel("Task type", { exact: true }).selectOption("entries");
      await page.getByLabel("Task instructions", { exact: true }).fill(note);
      await composer.getByLabel("New expenses", { exact: true }).selectOption("household.bank");
      await composer.getByLabel("New income", { exact: true }).selectOption("household.bank");
      await page.getByLabel("Income recipient", { exact: true }).selectOption("person-1");
      assert.equal(
        await composer.getByLabel("New income", { exact: true }).inputValue(),
        "",
        "recipient changes clear income grants",
      );
      await composer.getByLabel("New income", { exact: true }).selectOption("household.bank");
      await shot(page, engine + "-service-entry-composer");
      const requests = [];
      const submit = page.getByRole("button", {
        name: "Prepare and file permitted entries",
        exact: true,
      });
      await page.route(
        "**/api/secretary/instructions",
        async (route) => {
          requests.push(route.request().postDataJSON());
          await route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ error: "Synthetic temporary task failure" }),
          });
        },
        { times: 1 },
      );
      await submit.click();
      await page.getByText("Synthetic temporary task failure", { exact: true }).waitFor();
      assert.equal(await page.getByLabel("Task instructions", { exact: true }).inputValue(), note);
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
      await submit.click();
      await page.getByText("Synthetic lost response", { exact: true }).waitFor();
      await waitTask();
      await page.route(
        "**/api/secretary/instructions",
        async (route) => {
          requests.push(route.request().postDataJSON());
          await route.continue();
        },
        { times: 1 },
      );
      await submit.click();
      await page
        .getByText("Task submitted. Follow its progress in Task reports.", { exact: true })
        .waitFor();
      assert.equal(new Set(requests.map((r) => r.requestId)).size, 1);
      assert.equal(calls, 1);
      const filed = (await store.load()).state;
      assert.equal(filed.householdTransactions.length, 2);
      assert.equal(accountBalance(filed, "household.bank"), 108791n);
      assert.equal(workspaceData(filed).inbox.length, 1);
      await page.getByRole("button", { name: /Task reports \(/ }).click();
      const taskReport = page.locator("details[data-task-report]").first();
      if ((await taskReport.getAttribute("open")) === null)
        await taskReport.locator(":scope > summary").click();
      await page.getByRole("button", { name: "Open transaction list", exact: true }).waitFor();
      await shot(page, engine + "-service-entry-report");
      const nav = page.getByRole("navigation", { name: "Inbox workspace", exact: true });
      await nav.getByRole("button", { name: /Messages/ }).click();
      await page.getByRole("heading", { name: "Transactions filed", exact: true }).waitFor();
      await page
        .getByLabel("Follow-up instructions", { exact: true })
        .fill("Help me set up a recurring bill.");
      page.once("dialog", (dialog) => dialog.accept());
      await page.getByRole("button", { name: "Prepare follow-up task", exact: true }).click();
      assert.equal(await page.getByLabel("Task type", { exact: true }).inputValue(), "review");
      assert.equal(await page.locator(".secretary-task-permissions input:checked").count(), 0);
      await page.getByRole("button", { name: "Review without changes", exact: true }).click();
      await waitTask();
      await nav.getByRole("button", { name: /Messages/ }).click();
      await page
        .getByRole("heading", { name: "Set up your recurring bill", exact: true })
        .waitFor();
      await shot(page, engine + "-service-messages");
      await page.getByLabel("Message layout", { exact: true }).selectOption("messages");
      const followUp = page.getByLabel("Follow-up instructions", { exact: true });
      await followUp.fill("Retain this recurring-bill question.");
      await page
        .locator(".secretary-message-list")
        .getByRole("button", { name: /Transactions filed/ })
        .click();
      await followUp.fill("Different transaction-list question.");
      await page.getByLabel("Find a message", { exact: true }).fill("recurring");
      await page.locator('.secretary-draft-feedback:visible[data-draft-ready="true"]').waitFor();
      assert.equal(await followUp.inputValue(), "Retain this recurring-bill question.");
      await page.getByLabel("Find a message", { exact: true }).fill("");
      await page
        .locator(".secretary-message-list")
        .getByRole("button", { name: /Set up your recurring bill/ })
        .click();
      await page.locator('.secretary-draft-feedback:visible[data-draft-ready="true"]').waitFor();
      assert.equal(await followUp.inputValue(), "Retain this recurring-bill question.");

      await page.locator('.secretary-message-detail a[href*="page=recurring"]').click();
      assert(new URL(page.url()).searchParams.get("page") === "recurring");
      await page.goBack();
      await page.getByRole("heading", { name: "Secretary messages", exact: true }).waitFor();
      await page.goForward();
      await page.goBack();
      await page.route(
        "**/api/command",
        (route) =>
          route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ error: "Synthetic status failure" }),
          }),
        { times: 1 },
      );
      await page.getByRole("button", { name: "Mark read", exact: true }).click();
      await page.getByText("The message status could not be saved.", { exact: false }).waitFor();
      await page.getByRole("button", { name: "Mark read", exact: true }).click();
      await page
        .getByRole("button", { name: "Mark read", exact: true })
        .waitFor({ state: "hidden" });
      await page.getByRole("button", { name: "Mark done", exact: true }).click();
      await page.getByLabel("Show messages", { exact: true }).selectOption("done");
      await page
        .getByRole("heading", { name: "Set up your recurring bill", exact: true })
        .waitFor();
      await page.reload();
      await page.getByLabel("Show messages", { exact: true }).selectOption("done");
      await page.getByRole("button", { name: "Reopen", exact: true }).click();
      await page.getByLabel("Show messages", { exact: true }).selectOption("open");
      await page
        .getByRole("heading", { name: "Set up your recurring bill", exact: true })
        .waitFor();
      assert.equal(calls, 2);
      assert.deepEqual(errors, []);
      const retained = (await store.load()).state;
      await context.close();
      const local = await browser.newContext();
      const lp = await local.newPage();
      lp.setDefaultTimeout(15000);
      const localErrors = [];
      lp.on("pageerror", (e) => localErrors.push(e.message));
      await lp.goto(base + "/local/");
      await lp.getByLabel("Household name", { exact: true }).waitFor();
      await seedBrowser(lp, retained);
      await lp.goto(base + "/local/?page=inbox&inboxTab=messages");
      await lp.getByRole("heading", { name: "Set up your recurring bill", exact: true }).waitFor();
      assert.equal(
        await lp.getByRole("button", { name: "Prepare follow-up task", exact: true }).count(),
        0,
      );
      await shot(lp, engine + "-browser-messages");
      await lp.getByRole("button", { name: "Mark done", exact: true }).click();
      await lp.getByLabel("Show messages", { exact: true }).selectOption("done");
      await lp.reload();
      await lp.getByLabel("Show messages", { exact: true }).selectOption("done");
      await lp.getByRole("heading", { name: "Set up your recurring bill", exact: true }).waitFor();
      const saved = await lp.evaluate(localWorkspace);
      assert.equal(saved.state.householdTransactions.length, 2);
      assert.equal(
        workspaceData(saved.state).secretaryMessages.find(
          (m) => m.title === "Set up your recurring bill",
        ).status,
        "done",
      );
      assert.deepEqual(localErrors, []);
      assert.equal(calls, 2);
      await local.close();
      console.log(
        `${engine}: service task entry, retry, feedback/follow-up and browser-only messages passed at 1280/320`,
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

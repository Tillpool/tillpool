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

const dir = await mkdtemp(join(tmpdir(), "tillpool-secretary-drafts-"));
console.log(`Evidence ${dir}`);
const setup = {
  name: "Synthetic durable drafts",
  mainBalance: "1000",
  mainCardBalance: "0",
  openingDate: "2026-01-01",
  people: ["Alex"],
  businesses: [],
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
  processInstruction: async (r, context) => {
    calls++;
    const root = r.instructions === "Ask me for the missing date.";
    if (r.replyTo) {
      assert.equal(r.instructions, "Use 2026-11-03.");
      assert.equal(r.allowVoid, false);
      assert.equal(r.allowTrash, false);
      assert.equal(
        context.correspondence.messages[0].userInstructions,
        "Ask me for the missing date.",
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
        summary: root ? "Please supply a date." : "Review completed without financial changes.",
        actions: [],
        message: {
          title: root ? "Which date?" : r.replyTo ? "Date received" : "Review complete",
          body: root
            ? "Which date should I use?"
            : "The requested review is complete. No financial records changed.",
          needsReply: root,
          links: [],
          preparations: [],
        },
      },
    };
  },
};
const secretary = new SecretaryService(store, analysis, dir, undefined, false);
const server = appServer(
  store,
  "synthetic-draft-key",
  resolve("dist/web"),
  undefined,
  "tillpool_drafts_browser",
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
async function saved(page) {
  await page
    .locator(".secretary-draft-feedback:visible")
    .getByText("Draft saved on this device.", { exact: true })
    .waitFor();
}
async function loaded(page) {
  await page.locator('.secretary-draft-feedback:visible[data-draft-ready="true"]').waitFor();
}
async function taskView(page) {
  await page
    .getByRole("navigation", { name: "Inbox workspace", exact: true })
    .getByRole("button", { name: "Secretary", exact: true })
    .click();
  await page.getByRole("button", { name: "Give a task", exact: true }).click();
  await page.getByLabel("Task instructions", { exact: true }).waitFor();
  await loaded(page);
}
try {
  for (const [engine, type] of Object.entries({ chromium, firefox })) {
    const w = await store.load();
    await store.restore(
      createState(setup, crypto.randomUUID(), new Date().toISOString()),
      w.slotId,
      w.state.revision,
    );
    calls = 0;
    await secretary.configure({
      revision: (await secretary.status()).revision,
      settings: { ...defaultSecretarySettings(), enabled: true, mode: "off" },
    });
    await secretary.instruct({
      instructions: "Ask me for the missing date.",
      bookId: "household",
      matchText: "",
      allowVoid: false,
      allowTrash: false,
    });
    const first = await waitTask();
    const browser = await type.launch({ headless: true });
    console.log(`${engine} ${browser.version()}`);
    try {
      const context = await browser.newContext();
      await context.request.post(base + "/api/login", {
        headers: { Origin: base, "X-Tillpool-Request": "1" },
        data: { key: "synthetic-draft-key" },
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
      const url = `${base}/?page=inbox&inboxTab=messages&secretaryMessage=${first.messageId}`;
      await page.goto(url);
      await loaded(page);
      const reply = page.getByLabel("Follow-up instructions", { exact: true });
      await reply.fill("Keep my first reply draft.");
      await saved(page);
      await page.reload();
      await loaded(page);
      assert.equal(await reply.inputValue(), "Keep my first reply draft.");
      const other = await context.newPage();
      other.setDefaultTimeout(15000);
      await other.goto(url);
      await other.getByLabel("Follow-up instructions", { exact: true }).waitFor();
      await loaded(other);
      await page.getByRole("link", { name: "Overview", exact: true }).click();
      await page.goBack();
      await loaded(page);
      assert.equal(await reply.inputValue(), "Keep my first reply draft.");
      await reply.fill("First tab changed this draft.");
      await saved(page);
      const otherReply = other.getByLabel("Follow-up instructions", { exact: true });
      await otherReply.fill("Second tab keeps its own input.");
      await other.getByRole("alert").filter({ hasText: "changed in another tab" }).waitFor();
      assert.equal(await reply.inputValue(), "First tab changed this draft.");
      assert.equal(await otherReply.inputValue(), "Second tab keeps its own input.");
      await shot(other, `${engine}-draft-conflict`);
      await other.getByRole("button", { name: "Keep my draft", exact: true }).click();
      await saved(other);
      await reply.fill("This input has a stale saved version.");
      await page.getByRole("alert").filter({ hasText: "changed in another tab" }).waitFor();
      await page.getByRole("button", { name: "Use other saved draft", exact: true }).click();
      await saved(page);
      assert.equal(await reply.inputValue(), "Second tab keeps its own input.");
      await other.close();
      for (const failure of ["quota", "abort"]) {
        await page.evaluate((failure) => {
          const original = IDBObjectStore.prototype.put;
          IDBObjectStore.prototype.put = function (...args) {
            if (this.transaction.db.name !== "tillpool-secretary-drafts-v1")
              return original.apply(this, args);
            IDBObjectStore.prototype.put = original;
            if (failure === "quota")
              throw new DOMException("Synthetic draft quota", "QuotaExceededError");
            const result = original.apply(this, args);
            this.transaction.abort();
            return result;
          };
        }, failure);
        await reply.fill(`Retain this reply after ${failure}.`);
        await page
          .getByRole("alert")
          .filter({ hasText: "could not be saved on this device" })
          .waitFor();
        assert.equal(await reply.inputValue(), `Retain this reply after ${failure}.`);
        await page.getByRole("button", { name: "Retry saving draft", exact: true }).click();
        await saved(page);
        await page.reload();
        await loaded(page);
        assert.equal(await reply.inputValue(), `Retain this reply after ${failure}.`);
      }
      await reply.fill("Use 2026-11-03.");
      await saved(page);
      await taskView(page);
      const instructions = page.getByLabel("Task instructions", { exact: true });
      await instructions.fill("Review my synthetic records.");
      await page.getByLabel("Book scope", { exact: true }).selectOption("household");
      await page.getByRole("radio", { name: /Choose permissions/ }).check();
      await page.getByRole("button", { name: "Financial cleanup", exact: true }).click();
      await saved(page);
      await page.reload();
      await taskView(page);
      assert.equal(await instructions.inputValue(), "Review my synthetic records.");
      assert.equal(await page.getByLabel("Book scope", { exact: true }).inputValue(), "household");
      assert.equal(await page.locator(".secretary-task-permissions input:checked").count(), 2);
      await shot(page, `${engine}-restored-task`);
      const posted = [],
        run = page.getByRole("button", { name: "Run with chosen permissions", exact: true });
      await page.evaluate(() => {
        const original = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (...args) {
          if (this.transaction.db.name !== "tillpool-secretary-drafts-v1")
            return original.apply(this, args);
          IDBObjectStore.prototype.put = original;
          throw new DOMException("Synthetic submission-ID quota", "QuotaExceededError");
        };
      });
      await run.click();
      await page
        .getByRole("alert")
        .filter({ hasText: "could not be saved on this device" })
        .waitFor();
      assert.equal(calls, 1, "A task waits for its retry identity to save before dispatch.");
      assert.equal(workspaceData((await store.load()).state).secretaryMessages.length, 1);
      await page.getByRole("button", { name: "Retry saving draft", exact: true }).click();
      await saved(page);
      await page.route(
        "**/api/secretary/instructions",
        async (route) => {
          posted.push(route.request().postDataJSON());
          await route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ error: "Synthetic rejected submission" }),
          });
        },
        { times: 1 },
      );
      await run.click();
      await page.getByRole("alert").filter({ hasText: "Synthetic rejected submission" }).waitFor();
      await page.route(
        "**/api/secretary/instructions",
        async (route) => {
          posted.push(route.request().postDataJSON());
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
      await waitTask();
      await page.reload();
      await taskView(page);
      await page.route(
        "**/api/secretary/instructions",
        async (route) => {
          posted.push(route.request().postDataJSON());
          await route.continue();
        },
        { times: 1 },
      );
      await run.click();
      await page
        .getByText("Task submitted. Follow its progress in Task reports.", { exact: true })
        .waitFor();
      assert.equal(new Set(posted.map((r) => r.requestId)).size, 1);
      assert.equal(calls, 2);
      assert.equal(workspaceData((await store.load()).state).secretaryMessages.length, 2);
      await page.goto(url);
      await loaded(page);
      assert.equal(await reply.inputValue(), "Use 2026-11-03.");
      await page.getByRole("button", { name: "Mark done", exact: true }).click();
      await page.getByRole("button", { name: "Reopen", exact: true }).waitFor();
      await taskView(page);
      await page.getByRole("button", { name: /Task reports \(/ }).click();
      await page.getByLabel("Show task reports", { exact: true }).selectOption("attention");
      assert.equal(
        await page.locator("details[data-task-report]").count(),
        0,
        "Marking a message done clears its question's report attention.",
      );
      await page.goto(url);
      await loaded(page);
      await page.getByRole("button", { name: "Reopen", exact: true }).click();
      await page.getByRole("button", { name: "Mark done", exact: true }).waitFor();
      await reply.fill("Use 2026-11-03.");
      await saved(page);
      await page.getByRole("button", { name: "Prepare follow-up task", exact: true }).click();
      assert.equal(await page.locator(".secretary-task-permissions input:checked").count(), 0);
      await page.getByRole("button", { name: "Review without changes", exact: true }).click();
      await waitTask();
      await page.goto(url);
      await loaded(page);
      await page
        .locator(".secretary-message-detail .eyebrow")
        .filter({ hasText: "Followed up" })
        .waitFor();
      await taskView(page);
      await page.getByRole("button", { name: /Task reports \(/ }).click();
      await page.getByLabel("Show task reports", { exact: true }).selectOption("attention");
      assert.equal(await page.locator("details[data-task-report]").count(), 0);
      assert.deepEqual(dialogs, [], "Submitted restored tasks do not count as unfinished drafts.");
      const baseline = (await store.load()).state;
      assert.equal(
        baseline.transfers.length +
          baseline.incomes.length +
          baseline.purchases.length +
          baseline.householdTransactions.length,
        0,
      );
      assert.equal(calls, 3);
      await page.goto(url);
      await loaded(page);
      await page.getByRole("button", { name: "Discard reply draft", exact: true }).click();
      await page
        .locator(".secretary-draft-feedback:visible")
        .getByText("Drafts save on this device.", { exact: true })
        .waitFor();
      await page.reload();
      await loaded(page);
      assert.equal(await reply.inputValue(), "");
      await taskView(page);
      await page.getByRole("button", { name: "Discard task draft", exact: true }).click();
      await page
        .locator(".secretary-draft-feedback:visible")
        .getByText("Drafts save on this device.", { exact: true })
        .waitFor();
      await page.reload();
      await taskView(page);
      assert.equal(await instructions.inputValue(), "");
      await instructions.fill("Keep this only in the original workspace.");
      await saved(page);
      const beforeRestore = await store.load();
      await store.restore(
        createState(
          { ...setup, name: "Synthetic replacement workspace" },
          crypto.randomUUID(),
          new Date().toISOString(),
        ),
        beforeRestore.slotId,
        beforeRestore.state.revision,
      );
      await secretary.configure({
        revision: (await secretary.status()).revision,
        settings: { ...defaultSecretarySettings(), enabled: true, mode: "off" },
      });
      await page.reload();
      await taskView(page);
      assert.equal(await instructions.inputValue(), "");
      assert.deepEqual(errors, []);
      await context.close();
      console.log(
        `${engine} service: durable drafts, multi-tab conflicts, quota/abort retry, reload-safe submission identity, current attention and workspace isolation passed`,
      );

      const local = await browser.newContext(),
        lp = await local.newPage();
      lp.setDefaultTimeout(15000);
      const localErrors = [];
      lp.on("pageerror", (e) => localErrors.push(e.message));
      await lp.goto(base + "/local/");
      await lp.getByLabel("Household name", { exact: true }).waitFor();
      await seedBrowser(lp, baseline);
      await lp.goto(
        `${base}/local/?page=inbox&inboxTab=messages&secretaryMessage=${first.messageId}`,
      );
      await lp
        .locator(".secretary-message-detail .eyebrow")
        .filter({ hasText: "Followed up" })
        .waitFor();
      await lp.getByRole("button", { name: "Mark done", exact: true }).click();
      await lp.getByRole("button", { name: "Reopen", exact: true }).waitFor();
      await lp.reload();
      await lp.getByRole("button", { name: "Reopen", exact: true }).waitFor();
      await shot(lp, `${engine}-browser-current-attention`);
      assert.equal((await lp.evaluate(localWorkspace)).state.householdTransactions.length, 0);
      assert.deepEqual(localErrors, []);
      await local.close();
      console.log(
        `${engine} browser-only: followed-up/done state and reload with unchanged finances passed at 1280/320`,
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

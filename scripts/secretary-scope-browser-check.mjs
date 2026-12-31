import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, firefox } from "playwright";
import { SQLiteStore } from "../build/src/server/store.js";
import { SecretaryService } from "../build/src/server/secretary.js";
import { DocumentStore } from "../build/src/server/documents.js";
import { appServer } from "../build/src/server/http.js";
import { createState } from "../build/src/shared/domain.js";
import { workspaceData } from "../build/src/shared/workspace.js";
import { defaultSecretarySettings } from "../build/src/shared/secretary.js";
import { defaultAgentSettings } from "../build/src/shared/analysis.js";
import { checkBrowserFallback } from "./secretary-browser-utils.mjs";

const dir = await mkdtemp(join(tmpdir(), "tillpool-secretary-scope-"));
console.log(`Evidence ${dir}`);
const setup = {
  name: "Synthetic bounded review",
  mainBalance: "1000",
  mainCardBalance: "0",
  openingDate: "2026-01-01",
  people: ["Alex"],
  businesses: [],
};
const store = new SQLiteStore(join(dir, "ledger.sqlite"));
await store.create(setup);
const documents = new DocumentStore(join(dir, "documents.json"), join(dir, "originals"));
let calls = 0;
const analysis = {
  isBusy: () => false,
  status: () => ({
    settings: { ...defaultAgentSettings(), runner: "codex" },
    executable: "synthetic",
  }),
  processInstruction: async (request, context) => {
    calls++;
    assert.equal(context.transactions.length, 1);
    assert.equal(context.inbox.length, 1);
    assert.equal(context.media.length, 1);
    assert.equal(context.transactions[0].id, "november-a");
    assert.deepEqual(request.recordScope.selection.transactions, ["november-a"]);
    return {
      runner: "synthetic",
      decision: {
        summary: "Reviewed exactly the selected November purchase.",
        actions: [],
        permissionRequest: {
          permissions: ["process-media", "delete-media"],
          reason: "Synthetic request for additional media access.",
        },
        message: {
          title: "Selected November purchase reviewed",
          body: "One selected payment and its source were reviewed. No changes were made.",
          needsReply: false,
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
  "synthetic-scope-key",
  resolve("dist/web"),
  undefined,
  "tillpool_scope_browser",
  documents,
  undefined,
  undefined,
  secretary,
);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
async function save(command) {
  const w = await store.load();
  return store.execute(w.slotId, { ...command, expectedRevision: w.state.revision });
}
async function seed(engine) {
  const old = await store.load();
  await store.restore(
    createState(setup, crypto.randomUUID(), new Date().toISOString()),
    old.slotId,
    old.state.revision,
  );
  for (const [id, date, amount] of [
    ["october", "2026-10-31", "5.00"],
    ["november-a", "2026-11-01", "10.00"],
    ["november-b", "2026-11-02", "25.00"],
    ["december", "2026-12-01", "15.00"],
  ]) {
    const bytes = Buffer.from(`Synthetic purchase ${id}: ${amount}`);
    const doc = {
      id: `${engine}-${id}`,
      name: `${id}.txt`,
      type: "text/plain",
      size: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      location: "server",
      storageKey: `${engine}-${id}`,
    };
    await documents.start(doc);
    await documents.append(doc.id, 0, bytes);
    await documents.finish(doc.id);
    await save({
      id,
      type: "personal-expense",
      payload: {
        date,
        amount,
        payee: `Synthetic ${id}`,
        category: "Other personal expense",
        fundingAccountId: "household.bank",
        memo: "",
      },
    });
    await save({
      id: `save-source-${id}`,
      type: "workspace-change",
      payload: {
        kind: "intake",
        value: {
          id: `source-${id}`,
          title: `Receipt ${id}`,
          text: `Synthetic ${id} receipt`,
          kind: "expense",
          bookId: "household",
          personId: "",
          documents: [doc],
          status: "reviewed",
          recordedAt: `${date}T12:00:00.000Z`,
          transactionIds: [id],
        },
      },
    });
  }
  await secretary.configure({
    revision: (await secretary.status()).revision,
    settings: { ...defaultSecretarySettings(), enabled: true, mode: "off" },
  });
  calls = 0;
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
async function draftReady(page) {
  await page
    .locator('.secretary-task-composer .secretary-draft-feedback[data-draft-ready="true"]')
    .waitFor();
}
async function openComposer(page) {
  await page.getByRole("button", { name: "Give a task", exact: true }).click();
  await page.getByLabel("Task instructions", { exact: true }).waitFor();
  await draftReady(page);
}
async function expandScope(page) {
  const details = page.locator(".secretary-scope-editor > details");
  if ((await details.getAttribute("open")) === null)
    await details.locator(":scope > summary").click();
}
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
      `${name}: overflow at ${width}`,
    );
    await page.screenshot({ path: join(dir, `${name}-${width}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}
try {
  for (const [engine, type] of Object.entries({ chromium, firefox })) {
    await seed(engine);
    const financial = finances((await store.load()).state);
    const browser = await type.launch({ headless: true });
    console.log(`${engine} ${browser.version()}`);
    try {
      const context = await browser.newContext();
      await context.request.post(base + "/api/login", {
        headers: { Origin: base, "X-Tillpool-Request": "1" },
        data: { key: "synthetic-scope-key" },
      });
      const page = await context.newPage(),
        errors = [];
      page.setDefaultTimeout(15000);
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(base + "/?page=inbox&inboxTab=secretary");
      await openComposer(page);
      await page
        .getByLabel("Task instructions", { exact: true })
        .fill("Review this selected November purchase and leave me a message.");
      await page.getByLabel("Book scope", { exact: true }).selectOption("household");
      await expandScope(page);
      await page.getByLabel("Scope from date", { exact: true }).fill("2026-11-01");
      await page.getByLabel("Scope through date", { exact: true }).fill("2026-11-30");
      await page.getByRole("button", { name: "Preview task scope", exact: true }).click();
      const preview = page.getByRole("region", { name: "Task scope preview", exact: true });
      await preview.getByText(/2 transactions · 2 inbox items · 2 media files/).waitFor();
      await page.getByLabel("Limit to selected records", { exact: true }).check();
      await page.getByRole("button", { name: "Preview task scope", exact: true }).click();
      await preview.getByText(/0 transactions · 0 inbox items · 0 media files/).waitFor();
      for (const kind of ["Inbox items", "Transactions", "Media"]) {
        const group = page
          .locator(".secretary-scope-records")
          .filter({ has: page.locator("summary", { hasText: `${kind} · 2 available` }) });
        await group.locator(":scope > summary").click();
        await group.getByRole("checkbox").filter({ visible: true }).first().check();
      }
      await page.getByRole("button", { name: "Preview task scope", exact: true }).click();
      await preview.getByText(/1 transactions · 1 inbox items · 1 media files/).waitFor();
      await preview.getByText("Inspect eligible records", { exact: true }).click();
      assert.match(await preview.innerText(), /november-a.*\$10\.00/s);
      assert.doesNotMatch(await preview.innerText(), /october|november-b|december/);
      await shot(page, `${engine}-service-scope`);
      let staleRequest;
      await page.route("**/api/secretary/instructions", async (route) => {
        staleRequest = route.request().postDataJSON();
        await save({
          id: "stale-synthetic",
          type: "workspace-change",
          payload: {
            kind: "intake",
            value: {
              id: "stale-synthetic",
              title: "Unrelated synthetic source",
              text: "Synthetic concurrency check",
              kind: "expense",
              bookId: "household",
              personId: "",
              documents: [],
              status: "reviewed",
              recordedAt: "2026-11-03T12:00:00.000Z",
              transactionIds: [],
            },
          },
        });
        await route.continue();
      });
      await page.getByRole("button", { name: "Review without changes", exact: true }).click();
      await page
        .getByRole("alert")
        .filter({ hasText: /Records changed since the task scope was previewed/ })
        .waitFor();
      assert.equal(calls, 0);
      await page.unroute("**/api/secretary/instructions");
      await page.reload();
      await openComposer(page);
      await expandScope(page);
      assert.equal(
        await page.getByLabel("Scope from date", { exact: true }).inputValue(),
        "2026-11-01",
      );
      assert.equal(await page.locator(".secretary-scope-records input:checked").count(), 3);
      await page
        .getByRole("alert")
        .filter({ hasText: /Records changed since this preview/ })
        .waitFor();
      await page.getByRole("button", { name: "Preview task scope", exact: true }).click();
      let lostRequest;
      await page.route("**/api/secretary/instructions", async (route) => {
        lostRequest = route.request().postDataJSON();
        const response = await route.fetch();
        assert(response.ok(), await response.text());
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: "Synthetic lost scope response" }),
        });
      });
      await page.getByRole("button", { name: "Review without changes", exact: true }).click();
      await page.getByRole("alert").filter({ hasText: "Synthetic lost scope response" }).waitFor();
      assert.notEqual(lostRequest.requestId, staleRequest.requestId);
      const report = await waitTask();
      assert.equal(report.outcome, "completed", report.summary);
      assert.equal(calls, 1);
      assert.equal(report.coverage.transactions, 1);
      assert.equal(report.coverage.inbox, 1);
      assert.equal(report.coverage.media, 1);
      await page.unroute("**/api/secretary/instructions");
      await page.reload();
      await openComposer(page);
      await page
        .getByRole("alert")
        .filter({ hasText: /Records changed since this preview/ })
        .waitFor();
      assert(
        await page.getByRole("button", { name: "Review without changes", exact: true }).isEnabled(),
      );
      const submitted = page.waitForRequest("**/api/secretary/instructions");
      await page.getByRole("button", { name: "Review without changes", exact: true }).click();
      assert.deepEqual((await submitted).postDataJSON(), lostRequest);
      await page
        .getByText("Task submitted. Follow its progress in Task reports.", { exact: true })
        .waitFor();
      await page
        .locator(`details[data-task-report="${report.id}"][open] > summary:focus`)
        .waitFor();
      await openComposer(page);
      await page
        .getByText("This task was submitted. Edit the instructions to start different work.", {
          exact: true,
        })
        .waitFor();
      await page
        .locator(".secretary-task-composer")
        .getByText("Draft saved on this device.", { exact: true })
        .waitFor();
      assert.equal(calls, 1);
      assert.equal(workspaceData((await store.load()).state).secretaryMessages.length, 1);
      await page.goto(`${base}/?page=inbox&inboxTab=messages&secretaryMessage=${report.messageId}`);
      await page
        .getByRole("heading", { name: "Selected November purchase reviewed", exact: true })
        .waitFor();
      await page.getByText("Original request & source", { exact: true }).click();
      assert.match(
        await page.locator(".secretary-original-scope").innerText(),
        /2026-11-01 through 2026-11-30.*Selected 1 transactions, 1 inbox items and 1 media files/s,
      );
      await shot(page, `${engine}-service-original-scope`);
      await page
        .getByLabel("Follow-up instructions", { exact: true })
        .fill("Explain your findings.");
      await page.getByRole("button", { name: "Prepare follow-up task", exact: true }).click();
      await draftReady(page);
      await page.waitForFunction(
        () =>
          document.querySelector(".secretary-task-composer textarea")?.value ===
          "Explain your findings.",
      );
      await expandScope(page);
      await page
        .locator(".secretary-scope-records input:checked")
        .nth(2)
        .waitFor({ state: "attached" });
      assert.equal(await page.locator(".secretary-scope-records input:checked").count(), 3);
      assert.equal(await page.locator(".secretary-task-permissions input:checked").count(), 0);
      await page.goBack();
      await page
        .getByRole("heading", { name: "Selected November purchase reviewed", exact: true })
        .waitFor();
      await page.goForward();
      await page.getByLabel("Task instructions", { exact: true }).waitFor();
      await page.getByRole("button", { name: /Task reports \(/ }).click();
      const details = page.locator("details[data-task-report]").first();
      if ((await details.getAttribute("open")) === null)
        await details.locator(":scope > summary").click();
      await details.getByRole("button", { name: "Review follow-up permissions" }).click();
      await draftReady(page);
      assert(await page.getByRole("checkbox", { name: "Optimize files and run OCR" }).isChecked());
      assert.equal(
        await page
          .getByRole("checkbox", { name: "Permanently delete eligible originals" })
          .isChecked(),
        false,
      );
      await shot(page, `${engine}-service-follow-up-permissions`);
      assert.equal(calls, 1);
      assert.equal(finances((await store.load()).state), financial);
      assert.deepEqual(errors, []);
      const state = (await store.load()).state;
      await context.close();
      await checkBrowserFallback({
        browser,
        engine,
        base,
        state: state,
        shot,
        messageId: report.messageId,
      });
      console.log(
        `${engine}: bounded previews, empty/selected scopes, concurrency rejection, restored/lost-response retry, retained conversation limits and service 1280/320 layouts passed`,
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

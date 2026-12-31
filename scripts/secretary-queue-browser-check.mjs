import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, firefox } from "playwright";
import { SQLiteStore } from "../build/src/server/store.js";
import { SecretaryService } from "../build/src/server/secretary.js";
import { appServer } from "../build/src/server/http.js";
import { createState } from "../build/src/shared/domain.js";
import { workspaceData } from "../build/src/shared/workspace.js";
import { defaultSecretarySettings } from "../build/src/shared/secretary.js";
import { defaultAgentSettings } from "../build/src/shared/analysis.js";
import { checkBrowserFallback } from "./secretary-browser-utils.mjs";

const dir = await mkdtemp(join(tmpdir(), "tillpool-secretary-queue-"));
console.log(`Evidence ${dir}`);
const setup = {
  name: "Synthetic queued reviews",
  mainBalance: "1000",
  mainCardBalance: "0",
  openingDate: "2026-01-01",
  people: ["Alex"],
  businesses: [],
};
const store = new SQLiteStore(join(dir, "ledger.sqlite"));
await store.create(setup);
let now = new Date("2026-11-03T15:00:00Z"),
  calls = 0,
  lastReview,
  gate,
  release;
const analysis = {
  isBusy: () => false,
  status: () => ({
    settings: { ...defaultAgentSettings(), runner: "codex" },
    executable: "synthetic",
  }),
  processInstruction: async (request, context) => {
    calls++;
    lastReview = context.scheduledReview;
    assert.equal(request.allowVoid, false);
    assert.equal(request.allowTrash, false);
    assert.equal(context.transactions.length, 1);
    await gate;
    return {
      runner: "synthetic",
      decision: {
        summary: "Review complete without financial changes.",
        actions: [],
        message: {
          title: `Review ready: ${request.instructions}`.slice(0, 140),
          body: "The selected synthetic payment was reviewed. No records changed.",
          needsReply: false,
          links: [],
          preparations: [],
        },
      },
    };
  },
};
const secretary = new SecretaryService(store, analysis, dir, () => now, false);
const server = appServer(
  store,
  "synthetic-queue-key",
  resolve("dist/web"),
  undefined,
  "tillpool_queue_browser",
  undefined,
  undefined,
  undefined,
  secretary,
);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
function finances(state) {
  return JSON.stringify([
    state.householdTransactions,
    state.transfers,
    state.financeEvents,
    state.books,
    state.accounts,
  ]);
}
async function ready(page) {
  await page.locator('.secretary-task-composer [data-draft-ready="true"]').waitFor();
}
async function composer(page) {
  await page.getByRole("button", { name: "Give a task", exact: true }).click();
  await page.getByLabel("Task instructions", { exact: true }).waitFor();
  await ready(page);
}
async function delivery(page) {
  const panel = page.locator(".secretary-delivery");
  if ((await panel.getAttribute("open")) === null) await panel.locator(":scope > summary").click();
}
function queued(page, instructions) {
  return page
    .locator(".secretary-queue-item")
    .filter({ has: page.locator("summary", { hasText: instructions }) });
}
async function openJob(item) {
  if ((await item.getAttribute("open")) === null) await item.locator(":scope > summary").click();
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
async function waitManual() {
  for (let n = 0; n < 500; n++) {
    if (!(await secretary.status()).activeTaskId) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw Error("Synthetic manual task timed out");
}
try {
  assert.equal(
    (
      await fetch(base + "/api/secretary/queue", {
        method: "POST",
        headers: { "X-Tillpool-Request": "1", "Content-Type": "application/json" },
        body: "{}",
      })
    ).status,
    401,
  );
  for (const [engine, type] of Object.entries({ chromium, firefox })) {
    now = new Date("2026-11-03T15:00:00Z");
    calls = 0;
    gate = new Promise((resolve) => {
      release = resolve;
    });
    const previous = await store.load();
    await store.restore(
      createState(setup, crypto.randomUUID(), now.toISOString()),
      previous.slotId,
      previous.state.revision,
    );
    let w = await store.load();
    await store.execute(w.slotId, {
      id: "synthetic-expense",
      expectedRevision: w.state.revision,
      type: "personal-expense",
      payload: {
        date: "2026-11-03",
        amount: "10",
        payee: "Synthetic supplier",
        category: "Other personal expense",
        fundingAccountId: "household.bank",
        memo: "",
      },
    });
    await secretary.configure({
      revision: (await secretary.status()).revision,
      settings: { ...defaultSecretarySettings(), enabled: true, mode: "off" },
    });
    const financial = finances((await store.load()).state);
    const browser = await type.launch({ headless: true });
    console.log(`${engine} ${browser.version()}`);
    try {
      const context = await browser.newContext({ timezoneId: "America/Chicago" });
      await context.request.post(base + "/api/login", {
        headers: { Origin: base, "X-Tillpool-Request": "1" },
        data: { key: "synthetic-queue-key" },
      });
      assert.equal(
        (
          await context.request.post(base + "/api/secretary/queue", {
            headers: { Origin: "https://invalid.example", "X-Tillpool-Request": "1" },
            data: {},
          })
        ).status(),
        403,
      );
      const page = await context.newPage(),
        errors = [];
      page.setDefaultTimeout(15000);
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(base + "/?page=inbox&inboxTab=secretary");
      await composer(page);
      await page.getByLabel("Task instructions", { exact: true }).fill("Initial synthetic review");
      await page.getByLabel("Book scope", { exact: true }).selectOption("household");
      await page.getByRole("button", { name: "Review without changes", exact: true }).click();
      await page
        .getByText("Task submitted. Follow its progress in Task reports.", { exact: true })
        .waitFor();
      assert.equal(calls, 1);
      await composer(page);
      await page.getByLabel("Task instructions", { exact: true }).fill("Queued synthetic review");
      await delivery(page);
      await page.getByLabel("Run this task", { exact: true }).selectOption("available");
      assert(await page.getByRole("button", { name: "Queue review", exact: true }).isEnabled());
      let lost;
      await page.route("**/api/secretary/queue", async (route) => {
        lost = route.request().postDataJSON();
        const accepted = await route.fetch();
        assert(accepted.ok(), await accepted.text());
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: "Synthetic lost queue response" }),
        });
      });
      await page.getByRole("button", { name: "Queue review", exact: true }).click();
      await page.getByRole("alert").filter({ hasText: "Synthetic lost queue response" }).waitFor();
      assert.equal((await secretary.status()).queuedTasks.length, 1);
      assert.deepEqual(lost.timing, { kind: "available", timeZone: "America/Chicago" });
      await page.unroute("**/api/secretary/queue");
      await page.reload();
      await composer(page);
      await delivery(page);
      assert.equal(
        await page.getByLabel("Run this task", { exact: true }).inputValue(),
        "available",
      );
      const retry = page.waitForRequest("**/api/secretary/queue");
      await page.getByRole("button", { name: "Queue review", exact: true }).click();
      assert.deepEqual((await retry).postDataJSON(), lost);
      await page
        .getByText("Review saved. Manage it in Queue & scheduled reviews under Task reports.", {
          exact: true,
        })
        .waitFor();
      const item = queued(page, "Queued synthetic review");
      await openJob(item);
      await page.route("**/api/secretary/queue-action", (route) =>
        route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: "Synthetic pause failure" }),
        }),
      );
      await item.getByRole("button", { name: "Pause review", exact: true }).click();
      await page.getByRole("alert").filter({ hasText: "Synthetic pause failure" }).waitFor();
      assert.equal((await secretary.status()).queuedTasks[0].state, "active");
      await page.unroute("**/api/secretary/queue-action");
      await item.getByRole("button", { name: "Pause review", exact: true }).click();
      await item.getByRole("button", { name: "Resume review", exact: true }).waitFor();
      await secretary.tick();
      assert.equal(calls, 1);
      await shot(page, `${engine}-service-paused-queue`);
      await item.getByRole("button", { name: "Resume review", exact: true }).click();
      await item.getByRole("button", { name: "Pause review", exact: true }).waitFor();
      release();
      gate = undefined;
      await waitManual();
      await secretary.tick();
      assert.equal(calls, 2);
      assert.equal(lastReview.timeZone, "America/Chicago");
      await item.locator(":scope > summary").filter({ hasText: "Finished" }).waitFor();
      await openJob(item);
      await item.getByRole("link", { name: "Open review message", exact: true }).click();
      await page
        .getByRole("heading", { name: "Review ready: Queued synthetic review", exact: true })
        .waitFor();
      await page.goBack();
      await page.getByRole("heading", { name: "AI Secretary", exact: true }).waitFor();
      await composer(page);
      await page
        .getByLabel("Task instructions", { exact: true })
        .fill("Month-end synthetic review");
      await delivery(page);
      await page.getByLabel("Run this task", { exact: true }).selectOption("repeat");
      await page.getByLabel("Review frequency", { exact: true }).selectOption("monthly");
      await page.getByLabel("Start reviews on", { exact: true }).fill("2026-11-03");
      await page.getByLabel("Review time", { exact: true }).fill("09:00");
      await page.getByLabel("Review time zone", { exact: true }).fill("UTC");
      await page.getByLabel("Review day of month", { exact: true }).fill("31");
      await page
        .locator(".secretary-task-composer")
        .getByText("Draft saved on this device.", { exact: true })
        .waitFor();
      await page.reload();
      await composer(page);
      await delivery(page);
      assert.equal(
        await page.getByLabel("Review day of month", { exact: true }).inputValue(),
        "31",
      );
      await shot(page, `${engine}-service-monthly-delivery`);
      await page.getByRole("button", { name: "Schedule repeating review", exact: true }).click();
      await page
        .getByText("Review saved. Manage it in Queue & scheduled reviews under Task reports.", {
          exact: true,
        })
        .waitFor();
      await secretary.tick();
      assert.equal(calls, 2);
      now = new Date("2026-11-30T09:00:00Z");
      await secretary.tick();
      await secretary.tick();
      assert.equal(calls, 3);
      now = new Date("2026-12-31T09:00:00Z");
      await secretary.tick();
      assert.equal(calls, 4);
      const monthly = queued(page, "Month-end synthetic review");
      await openJob(monthly);
      await monthly.getByText(/Started 12\/31\/2026/).waitFor();
      await shot(page, `${engine}-service-queue-results`);
      await monthly.getByRole("button", { name: "Cancel review", exact: true }).click();
      await monthly.locator(":scope > summary").filter({ hasText: "Cancelled" }).waitFor();
      now = new Date("2027-01-31T09:00:00Z");
      await secretary.tick();
      assert.equal(calls, 4);
      await composer(page);
      await page.getByLabel("Task instructions", { exact: true }).fill("One-time synthetic review");
      await delivery(page);
      await page.getByLabel("Run this task", { exact: true }).selectOption("once");
      await page.getByLabel("Review date and time", { exact: true }).fill("");
      await page.getByRole("button", { name: "Schedule review", exact: true }).click();
      await page
        .getByRole("alert")
        .filter({ hasText: /Date is required/ })
        .waitFor();
      await page
        .locator(".secretary-task-composer")
        .getByText("Draft saved on this device.", { exact: true })
        .waitFor();
      assert.equal((await secretary.status()).queuedTasks.length, 2);
      await page.reload();
      await composer(page);
      await delivery(page);
      assert.equal(await page.getByLabel("Review date and time", { exact: true }).inputValue(), "");
      await page.getByLabel("Review date and time", { exact: true }).fill("2027-03-14T02:30");
      await page.getByRole("button", { name: "Schedule review", exact: true }).click();
      await page
        .getByRole("alert")
        .filter({ hasText: "does not exist in America/Chicago" })
        .waitFor();
      assert.equal((await secretary.status()).queuedTasks.length, 2);
      await page.getByLabel("Review date and time", { exact: true }).fill("2027-02-01T22:00");
      await shot(page, `${engine}-service-one-time-delivery`);
      await page.getByRole("button", { name: "Schedule review", exact: true }).click();
      await page
        .getByText("Review saved. Manage it in Queue & scheduled reviews under Task reports.", {
          exact: true,
        })
        .waitFor();
      now = new Date("2027-02-02T03:59:59Z");
      await secretary.tick();
      assert.equal(calls, 4);
      now = new Date("2027-02-02T04:00:00Z");
      gate = new Promise((resolve) => {
        release = resolve;
      });
      const running = secretary.tick();
      const onceJob = queued(page, "One-time synthetic review");
      try {
        await onceJob.locator(":scope > summary").filter({ hasText: "Working" }).waitFor();
        await openJob(onceJob);
        await onceJob.getByText(/will finish automatically/).waitFor();
        await onceJob.getByText(/Once, .*America\/Chicago/).waitFor();
        assert.equal(
          await onceJob.getByRole("button", { name: /Pause review|Cancel review/ }).count(),
          0,
        );
        assert.deepEqual(lastReview, {
          asOf: now.toISOString(),
          localDate: "2027-02-01",
          timeZone: "America/Chicago",
          occurrence: "once",
        });
        await shot(page, `${engine}-service-one-time-running`);
      } finally {
        release();
        gate = undefined;
        await running;
      }
      await onceJob.locator(":scope > summary").filter({ hasText: "Finished" }).waitFor();
      await secretary.tick();
      assert.equal(calls, 5);
      const final = (await store.load()).state;
      assert.equal(finances(final), financial);
      assert.equal(workspaceData(final).secretaryMessages.length, 5);
      assert.deepEqual(errors, []);
      await context.close();
      const message = workspaceData(final).secretaryMessages.find(
        (m) => m.title === "Review ready: Queued synthetic review",
      );
      await checkBrowserFallback({
        browser,
        engine,
        base,
        state: final,
        shot,
        messageId: message.id,
      });
      console.log(
        `${engine}: busy queue/lost-response retry, pause failure/retry/resume, monthly draft/reload/clamp/once-per-day/cancel, daylight-saving gap, local date and running one-time controls, result navigation and service feedback at 1280/320 passed`,
      );
    } finally {
      release?.();
      gate = undefined;
      await waitManual();
      await browser.close();
    }
  }
} finally {
  release?.();
  secretary.close();
  await new Promise((resolve) => server.close(resolve));
  store.close();
}

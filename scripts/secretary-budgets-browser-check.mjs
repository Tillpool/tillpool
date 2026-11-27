import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, firefox } from "playwright";
import { SQLiteStore } from "../build/src/server/store.js";
import { SecretaryService } from "../build/src/server/secretary.js";
import { appServer } from "../build/src/server/http.js";
import { accountBalance, applyCommand, createState } from "../build/src/shared/domain.js";
import { planningRows } from "../build/src/shared/planning-finance.js";
import { secretaryPreparationId } from "../build/src/shared/secretary-preparations.js";
import { defaultSecretarySettings } from "../build/src/shared/secretary.js";
import { defaultAgentSettings } from "../build/src/shared/analysis.js";
import { seedBrowser, localWorkspace } from "./browser-test-utils.mjs";
const dir = await mkdtemp(join(tmpdir(), "tillpool-secretary-budgets-"));
console.log(`Evidence ${dir}`);
const store = new SQLiteStore(join(dir, "ledger.sqlite"));
const setup = {
  name: "Synthetic budget plans",
  mainBalance: "1000",
  mainCardBalance: "0",
  people: [],
  businesses: [],
};
await store.create(setup);
const analysis = {
  isBusy: () => false,
  status: () => ({
    settings: { ...defaultAgentSettings(), runner: "codex" },
    executable: "synthetic",
  }),
  processInstruction: async (_request, context) => {
    const current = context.preparation.budgets[0];
    return {
      runner: "synthetic",
      decision: {
        summary: "Prepared plans; nothing recorded",
        actions: [],
        message: {
          title: "Review category budgets",
          body: "Review and save each plan. These plans do not move money.",
          needsReply: false,
          links: [{ kind: "tool", targetId: "configuration" }],
          preparations: [
            {
              kind: "budget",
              title: "Plan utilities",
              targetId: "",
              expectedVersion: "",
              payload: {
                bookId: "household",
                category: "Utilities",
                amount: "100.01",
                startMonth: "2026-11",
                rollover: "positive",
                archived: false,
                notes: "Synthetic new plan",
              },
            },
            ...["Update groceries", "Alternative groceries"].map((title) => ({
              kind: "budget",
              title,
              targetId: current.id,
              expectedVersion: current.version,
              payload: {
                bookId: current.bookId,
                category: current.category,
                amount: "225.02",
                startMonth: current.startMonth,
                rollover: "signed",
                archived: false,
                notes: "Synthetic updated plan",
              },
            })),
          ],
        },
      },
    };
  },
};
const secretary = new SecretaryService(store, analysis, dir, undefined, false);
const server = appServer(
  store,
  "synthetic-budget-key",
  resolve("dist/web"),
  undefined,
  "tillpool_budget_browser",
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
      `${name} overflow at ${width}`,
    );
    await page.screenshot({ path: join(dir, `${name}-${width}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}
try {
  for (const [engine, type] of Object.entries({ chromium, firefox })) {
    const seed = createState(setup, "synthetic", "2026-11-03T00:00:00.000Z");
    const initial = applyCommand(seed, {
      id: "initial-plan",
      expectedRevision: seed.revision,
      type: "finance-change",
      payload: {
        kind: "category-budget",
        value: {
          id: "groceries",
          bookId: "household",
          category: "Groceries",
          monthlyCents: "20001",
          startMonth: "2026-10",
          rollover: "none",
          archived: false,
          notes: "Synthetic original",
        },
      },
    });
    const w = await store.load();
    await store.restore(initial, w.slotId, w.state.revision);
    await secretary.configure({
      revision: (await secretary.status()).revision,
      settings: { ...defaultSecretarySettings(), enabled: true, mode: "off" },
    });
    await secretary.instruct({
      instructions:
        "Prepare monthly Utilities 100.01 from November with surplus rollover and change Groceries to225.02 with signed rollover.",
      bookId: "household",
      matchText: "",
      allowTrash: false,
      allowVoid: false,
    });
    for (let n = 0; n < 500 && (await secretary.status()).activeTaskId; n++)
      await new Promise((r) => setTimeout(r, 10));
    const report = (await secretary.status()).instructionReports[0];
    assert.equal(report.outcome, "completed", JSON.stringify(report));
    const baseline = (await store.load()).state;
    assert.equal(planningRows(baseline, "category-budget").length, 1);
    const browser = await type.launch({ headless: true });
    console.log(`${engine} ${browser.version()}`);
    try {
      for (const mode of ["service", "browser"]) {
        const context = await browser.newContext(),
          page = await context.newPage(),
          errors = [];
        page.setDefaultTimeout(15000);
        page.on("pageerror", (e) => errors.push(e.message));
        const path = mode === "service" ? "/" : "/local/";
        if (mode === "service")
          await context.request.post(base + "/api/login", {
            headers: { Origin: base, "X-Tillpool-Request": "1" },
            data: { key: "synthetic-budget-key" },
          });
        else {
          await page.goto(base + path);
          await page.getByLabel("Household name", { exact: true }).waitFor();
          await seedBrowser(page, baseline);
        }
        const url = (i) =>
          `${base}${path}?page=budgets&secretaryMessage=${report.messageId}&secretaryDraft=${i}`;
        const messages = `${base}${path}?page=inbox&secretaryMessage=${report.messageId}`;
        const load = async () =>
          mode === "service"
            ? (await store.load()).state
            : (await page.evaluate(localWorkspace)).state;
        await page.goto(url(0));
        await page.getByRole("heading", { name: "Plan utilities", exact: true }).waitFor();
        assert.equal(
          await page.getByLabel("Monthly target (USD)", { exact: true }).inputValue(),
          "100.01",
        );
        assert.equal(await page.getByLabel("Book", { exact: true }).count(), 0);
        await page.getByLabel("Monthly target (USD)", { exact: true }).fill("95.03");
        await shot(page, `${engine}-${mode}-new`);
        const posted = [];
        if (mode === "service") {
          for (const [label, fetch] of [
            ["rejected", false],
            ["lost response", true],
          ]) {
            await page.route(
              "**/api/command",
              async (route) => {
                posted.push(route.request().postDataJSON());
                if (fetch) await route.fetch();
                await route.fulfill({
                  status: 503,
                  contentType: "application/json",
                  body: JSON.stringify({ error: `Synthetic ${label}` }),
                });
              },
              { times: 1 },
            );
            await page.getByRole("button", { name: "Save category budget", exact: true }).click();
            await page
              .getByRole("alert")
              .filter({ hasText: `Synthetic ${label}` })
              .waitFor();
            assert.equal(
              await page.getByLabel("Monthly target (USD)", { exact: true }).inputValue(),
              "95.03",
            );
          }
          await page.route(
            "**/api/command",
            async (route) => {
              posted.push(route.request().postDataJSON());
              await route.continue();
            },
            { times: 1 },
          );
        }
        await page.getByRole("button", { name: "Save category budget", exact: true }).click();
        await page.getByRole("heading", { name: "Review category budgets", exact: true }).waitFor();
        if (mode === "service")
          assert.equal(new Set(posted.map((c) => (c.command ?? c).id)).size, 1);
        await page.goto(url(0));
        await page.getByText("This budget has already been saved.", { exact: false }).waitFor();
        await page.reload();
        assert.equal(
          await page.getByRole("button", { name: "Save category budget", exact: true }).count(),
          0,
        );
        await shot(page, `${engine}-${mode}-saved`);
        await page.getByRole("link", { name: "View saved budget", exact: true }).click();
        assert(new URL(page.url()).searchParams.get("page") === "budgets");
        await page.goBack();
        await page.getByRole("heading", { name: "Plan utilities", exact: true }).waitFor();
        await page.goto(url(1));
        await page.getByText("Current saved budget", { exact: true }).waitFor();
        await page.getByLabel("Monthly target (USD)", { exact: true }).fill("220.03");
        await shot(page, `${engine}-${mode}-edit`);
        await page.getByRole("button", { name: "Save category budget", exact: true }).click();
        await page.getByRole("heading", { name: "Review category budgets", exact: true }).waitFor();
        await page.goto(url(2));
        await page.getByRole("alert").filter({ hasText: "budget changed" }).waitFor();
        assert.equal(
          await page.getByRole("button", { name: "Save category budget", exact: true }).count(),
          0,
        );
        const after = await load(),
          plans = planningRows(after, "category-budget");
        assert.equal(plans.length, 2);
        assert.equal(plans.find((b) => b.id === "groceries").monthlyCents, "22003");
        assert.equal(
          plans.find((b) => b.id === secretaryPreparationId(report.messageId, 0)).monthlyCents,
          "9503",
        );
        assert.equal(
          accountBalance(after, "household.bank"),
          accountBalance(baseline, "household.bank"),
        );
        assert.equal(after.purchases.length, 0);
        assert.equal(after.incomes.length, 0);
        if (mode === "service") {
          await page.goto(base + path + "?page=inbox&inboxTab=secretary");
          await page.getByRole("button", { name: "Give a task", exact: true }).click();
          await page.getByText("Task examples", { exact: true }).click();
          for (const name of ["budget", "payroll", "reconciliation"]) {
            await page
              .getByRole("button", { name: `Use ${name} help example`, exact: true })
              .click();
            assert(
              (await page.getByLabel("Task instructions", { exact: true }).inputValue()).length >
                100,
            );
          }
          await shot(page, `${engine}-${mode}-examples`);
        }
        await page.goto(messages);
        await page.getByRole("heading", { name: "Review category budgets", exact: true }).waitFor();
        await shot(page, `${engine}-${mode}-results`);
        assert.deepEqual(errors, []);
        await context.close();
        console.log(
          `${engine} ${mode}: new/current budgets, edited saves, retries/reload, stale alternatives, tool links, unchanged cash and 1280/320 layouts passed`,
        );
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await new Promise((r) => server.close(r));
  secretary.close();
  store.close();
}

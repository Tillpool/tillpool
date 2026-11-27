import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, firefox } from "playwright";
import { SQLiteStore } from "../build/src/server/store.js";
import { SecretaryService } from "../build/src/server/secretary.js";
import { appServer } from "../build/src/server/http.js";
import {
  createState,
  applyCommand,
  accountBalance,
  validateState,
} from "../build/src/shared/domain.js";
import { workspaceData } from "../build/src/shared/workspace.js";
import { refunds } from "../build/src/shared/returns-finance.js";
import { secretaryPreparationId } from "../build/src/shared/secretary-preparations.js";
import { defaultSecretarySettings } from "../build/src/shared/secretary.js";
import { defaultAgentSettings } from "../build/src/shared/analysis.js";
import { seedBrowser, localWorkspace } from "./browser-test-utils.mjs";

const dir = await mkdtemp(join(tmpdir(), "tillpool-secretary-expanded-"));
console.log(`Evidence ${dir}`);
const setup = {
  name: "Synthetic common tasks",
  mainBalance: "1000",
  mainCardBalance: "0",
  openingDate: "2026-01-01",
  people: ["Alex"],
  businesses: [{ name: "Synthetic Studio", owner: "Alex", balance: "500", cardBalance: "0" }],
};
const store = new SQLiteStore(join(dir, "ledger.sqlite"));
await store.create(setup);
const plan = {
  id: "existing-plan",
  bookId: "household",
  personId: "",
  name: "Internet",
  payee: "Synthetic ISP",
  amount: "40.25",
  frequency: "monthly",
  nextDate: "2026-11-05",
  category: "Other personal expense",
  accountId: "household.bank",
  kind: "utilities",
  notes: "Original plan",
  status: "active",
};
function fixture() {
  let s = createState(setup, crypto.randomUUID(), "2026-11-03T00:00:00.000Z");
  for (const c of [
    {
      id: "original-expense",
      type: "personal-expense",
      payload: {
        date: "2026-11-01",
        amount: "50.01",
        payee: "Synthetic shop",
        category: "Other personal expense",
        memo: "",
        fundingAccountId: "household.bank",
      },
    },
    {
      id: "original-income",
      type: "household-income",
      payload: {
        date: "2026-11-01",
        amount: "60.03",
        payer: "Synthetic payer",
        category: "Other household income",
        recipient: "household",
        reference: "",
        memo: "",
        destinationAccountId: "household.bank",
      },
    },
    { id: "plan-version-1", type: "workspace-change", payload: { kind: "recurring", value: plan } },
  ])
    s = applyCommand(s, { ...c, expectedRevision: s.revision });
  return s;
}
const analysis = {
  isBusy: () => false,
  status: () => ({
    settings: { ...defaultAgentSettings(), runner: "codex" },
    executable: "synthetic",
  }),
  processInstruction: async (_r, context) => {
    const makeReturn = (targetId, amount) => {
      const target = context.preparation.returns.find((t) => t.id === targetId);
      assert(target);
      return {
        kind: "refund",
        title: `Return for ${targetId}`,
        expectedVersion: target.version,
        payload: {
          bookId: target.bookId,
          targetId,
          date: "2026-11-03",
          amount,
          accountId: target.accountId,
          reason: "Synthetic return",
        },
      };
    };
    const { id, version, ...original } = context.preparation.recurring.find(
      (r) => r.id === plan.id,
    );
    const edit = {
      kind: "recurring-edit",
      title: "Update existing internet",
      targetId: id,
      expectedVersion: version,
      payload: { ...original, amount: "45.02", status: "paused", notes: "Plan requested by user" },
    };
    const transfer = (type, amount) => ({
      kind: "transfer",
      title: type,
      payload: {
        bookId: "business-a",
        type,
        date: "2026-11-03",
        amount,
        memo: "Synthetic owner movement",
        fromAccountId: type === "owner-funding" ? "household.bank" : "business-a.bank",
        toAccountId: type === "owner-funding" ? "business-a.bank" : "household.bank",
      },
    });
    const { id: _id, status: _status, ...newPlan } = plan;
    return {
      runner: "synthetic",
      decision: {
        summary: "Twelve forms ready for human review",
        actions: [],
        message: {
          title: "Common tasks prepared",
          body: "Review these forms and explicitly save each one. No money or plan has changed.",
          needsReply: false,
          links: [],
          preparations: [
            makeReturn("original-expense", "20.01"),
            makeReturn("original-income", "10.02"),
            transfer("owner-funding", "100.01"),
            transfer("owner-withdrawal", "25.02"),
            edit,
            { ...edit, title: "Alternative plan edit becomes stale" },
            {
              ...makeReturn("original-expense", "5.00"),
              title: "Alternative return becomes stale",
            },
            ...Array.from({ length: 5 }, (_, i) => ({
              kind: "recurring",
              title: `New expected income ${i + 1}`,
              payload: {
                ...newPlan,
                name: `Expected income ${i + 1}`,
                kind: "income",
                category: "Other household income",
                amount: "1200.30",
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
  "synthetic-expanded-key",
  resolve("dist/web"),
  undefined,
  "tillpool_expanded_browser",
  undefined,
  undefined,
  undefined,
  secretary,
);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
async function waitTask() {
  for (let i = 0; i < 500; i++) {
    const status = await secretary.status();
    if (!status.activeTaskId) return status.instructionReports[0];
    await new Promise((r) => setTimeout(r, 10));
  }
  throw Error("Synthetic task timeout");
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
try {
  for (const [engine, type] of Object.entries({ chromium, firefox })) {
    let w = await store.load();
    await store.restore(fixture(), w.slotId, w.state.revision);
    await secretary.configure({
      revision: (await secretary.status()).revision,
      settings: { ...defaultSecretarySettings(), enabled: true, mode: "off" },
    });
    const before = (await store.load()).state;
    await secretary.instruct({
      instructions:
        "Prepare the synthetic returns, owner funding/withdrawal and recurring changes described by this fixture.",
      bookId: "",
      matchText: "",
      allowVoid: false,
      allowTrash: false,
    });
    const report = await waitTask();
    assert.equal(report.outcome, "completed", JSON.stringify(report));
    const baseline = (await store.load()).state;
    assert.equal(refunds(baseline).length, 0);
    assert.equal(baseline.transfers.length, 0);
    assert.deepEqual(workspaceData(baseline).recurring, workspaceData(before).recurring);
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
            data: { key: "synthetic-expanded-key" },
          });
        else {
          await page.goto(base + path);
          await page.getByLabel("Household name", { exact: true }).waitFor();
          await seedBrowser(page, baseline);
        }
        const messageUrl = `${base}${path}?page=inbox&secretaryMessage=${report.messageId}`;
        const preparedUrl = (index, route) =>
          `${base}${path}?page=${route}&secretaryMessage=${report.messageId}&secretaryDraft=${index}`;
        await page.goto(messageUrl);
        await page.getByRole("heading", { name: "Common tasks prepared", exact: true }).waitFor();
        assert.equal(await page.locator(".secretary-prepared-form").count(), 12);
        assert.equal(
          await page
            .getByRole("link", { name: "Review prepared form", exact: true })
            .nth(4)
            .isVisible(),
          false,
        );
        await shot(page, `${engine}-${mode}-compact-message`);
        await page.getByText("8 more prepared items", { exact: true }).click();
        await page.getByRole("link", { name: "Review prepared form", exact: true }).nth(0).click();
        assert.equal(
          await page.getByLabel("Amount returned (USD)", { exact: true }).inputValue(),
          "20.01",
        );
        await page.getByLabel("Amount returned (USD)", { exact: true }).fill("19.02");
        await shot(page, `${engine}-${mode}-refund`);
        const posted = [];
        if (mode === "service") {
          await page.route(
            "**/api/command",
            async (route) => {
              posted.push(route.request().postDataJSON());
              await route.fulfill({
                status: 503,
                contentType: "application/json",
                body: JSON.stringify({ error: "Synthetic rejected refund" }),
              });
            },
            { times: 1 },
          );
          await page.getByRole("button", { name: "Record return", exact: true }).click();
          await page.getByRole("alert").filter({ hasText: "Synthetic rejected refund" }).waitFor();
          assert.equal(
            await page.getByLabel("Amount returned (USD)", { exact: true }).inputValue(),
            "19.02",
          );
          await page.route(
            "**/api/command",
            async (route) => {
              posted.push(route.request().postDataJSON());
              await route.fetch();
              await route.fulfill({
                status: 503,
                contentType: "application/json",
                body: JSON.stringify({ error: "Synthetic lost refund response" }),
              });
            },
            { times: 1 },
          );
          await page.getByRole("button", { name: "Record return", exact: true }).click();
          await page
            .getByRole("alert")
            .filter({ hasText: "Synthetic lost refund response" })
            .waitFor();
          await page.route(
            "**/api/command",
            async (route) => {
              posted.push(route.request().postDataJSON());
              await route.continue();
            },
            { times: 1 },
          );
        }
        await page.getByRole("button", { name: "Record return", exact: true }).click();
        await page.getByRole("heading", { name: "Common tasks prepared", exact: true }).waitFor();
        if (mode === "service") {
          const commands = posted.map((c) => c.command ?? c);
          assert.equal(new Set(commands.map((c) => c.id)).size, 1);
          assert(commands.every((c) => c.id === c.payload.value.id));
        }
        await page.goto(preparedUrl(0, "refunds"));
        await page.getByText("This return is already recorded.", { exact: false }).waitFor();
        await page.reload();
        assert.equal(
          await page.getByRole("button", { name: "Record return", exact: true }).count(),
          0,
        );
        await page.getByRole("link", { name: "View saved return", exact: true }).click();
        await page.getByRole("heading", { name: "Refunds & returns", exact: true }).waitFor();
        await page.goBack();
        await page.getByText("This return is already recorded.", { exact: false }).waitFor();
        await page.goto(preparedUrl(1, "refunds"));
        assert.equal(
          await page.getByLabel("Paid from", { exact: true }).inputValue(),
          "household.bank",
        );
        await page.getByRole("button", { name: "Record return", exact: true }).click();
        await page.getByRole("heading", { name: "Common tasks prepared", exact: true }).waitFor();
        for (const i of [2, 3]) {
          await page.goto(preparedUrl(i, "transfer"));
          await shot(page, `${engine}-${mode}-owner-${i}`);
          await page.getByRole("button", { name: "Save transfer", exact: true }).click();
          await page.getByRole("heading", { name: "Common tasks prepared", exact: true }).waitFor();
        }
        await page.goto(preparedUrl(4, "recurring"));
        await page.getByLabel("Amount", { exact: true }).waitFor();
        assert.equal(await page.getByLabel("Book", { exact: true }).isDisabled(), true);
        assert.equal(await page.getByLabel("Amount", { exact: true }).inputValue(), "45.02");
        assert.equal(await page.getByLabel("Status", { exact: true }).inputValue(), "paused");
        const concurrentPage = await context.newPage();
        concurrentPage.setDefaultTimeout(15000);
        concurrentPage.on("pageerror", (e) => errors.push(e.message));
        await concurrentPage.goto(preparedUrl(5, "recurring"));
        await concurrentPage.getByLabel("Amount", { exact: true }).fill("999.99");
        await page.getByLabel("Amount", { exact: true }).fill("46.03");
        await shot(page, `${engine}-${mode}-recurring-edit`);
        if (mode === "service") {
          await page.route(
            "**/api/command",
            async (route) => {
              await route.fetch();
              await route.fulfill({
                status: 503,
                contentType: "application/json",
                body: JSON.stringify({ error: "Synthetic lost plan response" }),
              });
            },
            { times: 1 },
          );
          await page.getByRole("button", { name: "Save recurring item", exact: true }).click();
          await page
            .getByRole("alert")
            .filter({ hasText: "Synthetic lost plan response" })
            .waitFor();
        }
        await page.getByRole("button", { name: "Save recurring item", exact: true }).click();
        await page.getByRole("heading", { name: "Common tasks prepared", exact: true }).waitFor();
        if (
          await concurrentPage
            .getByRole("button", { name: "Save recurring item", exact: true })
            .count()
        ) {
          await concurrentPage
            .getByRole("button", { name: "Save recurring item", exact: true })
            .click();
          await concurrentPage
            .getByText(/changed|conflict|refresh|Could not save/i)
            .first()
            .waitFor();
        }
        await concurrentPage.reload();
        await concurrentPage.getByRole("alert").filter({ hasText: "refreshed form" }).waitFor();
        await concurrentPage.close();
        await page.goto(preparedUrl(4, "recurring"));
        await page
          .getByText("This recurring item has already been updated.", { exact: false })
          .waitFor();
        await page.reload();
        assert.equal(
          await page.getByRole("button", { name: "Save recurring item", exact: true }).count(),
          0,
        );
        for (const [i, route] of [
          [5, "recurring"],
          [6, "refunds"],
        ]) {
          await page.goto(preparedUrl(i, route));
          await page.getByRole("alert").filter({ hasText: "refreshed form" }).waitFor();
          assert.equal(
            await page
              .getByRole("button", {
                name: i === 5 ? "Save recurring item" : "Record return",
                exact: true,
              })
              .count(),
            0,
          );
          await shot(page, `${engine}-${mode}-stale-${i}`);
        }
        await page.goto(messageUrl);
        await page.getByText("8 more prepared items", { exact: true }).click();
        await page
          .locator(".secretary-prepared-form")
          .nth(11)
          .getByRole("link", { name: "Review prepared form", exact: true })
          .click();
        assert.equal(new URL(page.url()).searchParams.get("secretaryDraft"), "11");
        await page.getByRole("button", { name: "Save recurring item", exact: true }).click();
        await page.getByRole("heading", { name: "Common tasks prepared", exact: true }).waitFor();
        await page.reload();
        await page.getByRole("heading", { name: "Common tasks prepared", exact: true }).waitFor();
        const result =
          mode === "service"
            ? (await store.load()).state
            : (await page.evaluate(localWorkspace)).state;
        validateState(result);
        assert.equal(refunds(result).length, 2);
        assert.equal(refunds(result)[0].amount, "19.02");
        assert.equal(refunds(result)[0].id, secretaryPreparationId(report.messageId, 0));
        assert.equal(result.transfers.length, 2);
        assert.equal(workspaceData(result).recurring.length, 2);
        assert.equal(workspaceData(result).recurring[0].id, "existing-plan");
        assert.equal(workspaceData(result).recurring[0].amount, "46.03");
        assert.equal(workspaceData(result).recurring[0].status, "paused");
        assert.equal(result.householdTransactions.length, 2);
        assert.equal(
          accountBalance(result, "household.bank"),
          accountBalance(baseline, "household.bank") + 1902n - 1002n - 10001n + 2502n,
        );
        assert.deepEqual(errors, []);
        await context.close();
        console.log(
          `${engine} ${mode}: returns, owner movements, existing-plan edits, stale guards, twelve compact forms, retry/reload, current results and 1280/320 layouts passed`,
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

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
import { secretaryPreparationId } from "../build/src/shared/secretary-preparations.js";
import { seedBrowser, localWorkspace } from "./browser-test-utils.mjs";

const dir = await mkdtemp(join(tmpdir(), "tillpool-secretary-preparations-"));
console.log(`Evidence ${dir}`);
const setup = {
  name: "Synthetic prepared forms",
  mainBalance: "1000",
  mainCardBalance: "100",
  openingDate: "2026-01-01",
  people: ["Alex"],
  businesses: [],
};
const store = new SQLiteStore(join(dir, "ledger.sqlite"));
await store.create(setup);
const transfer = {
  kind: "transfer",
  title: "Pay the card",
  payload: {
    bookId: "household",
    type: "card-payment",
    date: "2026-11-03",
    amount: "25.01",
    memo: "Synthetic card payment",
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
    notes: "Synthetic monthly bill",
  },
};
const expectedIncome = {
  kind: "recurring",
  title: "Plan expected income",
  payload: {
    ...recurring.payload,
    name: "Expected pay",
    payee: "Synthetic employer",
    amount: "1200.30",
    frequency: "biweekly",
    nextDate: "2026-11-06",
    category: "Other household income",
    kind: "income",
    notes: "Expected take-home deposit, not a posted receipt",
  },
};
const request = {
  instructions:
    "Prepare a 25.01 card payment on 2026-11-03 from Household bank to Household card, and a monthly internet bill of 40.25 starting 2026-11-05, paid from Household bank to Synthetic internet.",
  bookId: "household",
  matchText: "",
  allowTrash: false,
  allowVoid: false,
};
const analysis = {
  isBusy: () => false,
  status: () => ({
    settings: { ...defaultAgentSettings(), runner: "codex" },
    executable: "synthetic",
  }),
  processInstruction: async (r, context) => {
    assert(context.preparation);
    assert(context.preparation.accounts.every((a) => a.bookId === "household"));
    const other = r.instructions === "Another update";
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
        summary: "Forms ready for review",
        actions: [],
        message: {
          title: other ? "A newer update" : "Your prepared forms",
          body: other
            ? "A separate update for navigation checks."
            : "Review and save the prepared forms. No transfer or recurring item has been saved.",
          needsReply: false,
          links: [],
          preparations: other ? [] : [transfer, recurring, expectedIncome],
        },
      },
    };
  },
};
const secretary = new SecretaryService(store, analysis, dir, undefined, false);
const server = appServer(
  store,
  "synthetic-preparation-key",
  resolve("dist/web"),
  undefined,
  "tillpool_preparations_browser",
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
    const status = await secretary.status();
    if (!status.activeTaskId) return status.instructionReports[0];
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
    await secretary.instruct(request);
    const first = await waitTask();
    await secretary.instruct({ ...request, instructions: "Another update" });
    const second = await waitTask();
    const w = await store.load();
    const secondMessage = workspaceData(w.state).secretaryMessages.find(
      (m) => m.id === second.messageId,
    );
    await store.execute(w.slotId, {
      id: crypto.randomUUID(),
      expectedRevision: w.state.revision,
      type: "workspace-change",
      payload: { kind: "secretary-message", value: { ...secondMessage, status: "done" } },
    });
    const baseline = (await store.load()).state;
    assert.equal(baseline.transfers.length, 0);
    assert.equal(workspaceData(baseline).recurring.length, 0);
    const browser = await type.launch({ headless: true });
    console.log(`${engine} ${browser.version()}`);
    try {
      for (const mode of ["service", "browser"]) {
        const context = await browser.newContext();
        const page = await context.newPage();
        page.setDefaultTimeout(15000);
        const errors = [];
        page.on("pageerror", (e) => errors.push(e.message));
        const path = mode === "service" ? "/" : "/local/";
        if (mode === "service")
          await context.request.post(base + "/api/login", {
            headers: { Origin: base, "X-Tillpool-Request": "1" },
            data: { key: "synthetic-preparation-key" },
          });
        else {
          await page.goto(base + path);
          await page.getByLabel("Household name", { exact: true }).waitFor();
          await seedBrowser(page, baseline);
        }
        const messageUrl = `${base}${path}?page=inbox&inboxTab=messages&secretaryMessage=${first.messageId}`;
        await page.goto(messageUrl);
        await page.getByRole("heading", { name: "Your prepared forms", exact: true }).waitFor();
        await shot(page, `${engine}-${mode}-message`);
        await page.goto(`${base}${path}?page=inbox&secretaryMessage=${second.messageId}`);
        await page.getByRole("heading", { name: "A newer update", exact: true }).waitFor();
        await page.goBack();
        await page.getByRole("heading", { name: "Your prepared forms", exact: true }).waitFor();
        await page.goForward();
        await page.getByRole("heading", { name: "A newer update", exact: true }).waitFor();
        await page.goto(messageUrl);
        await page.getByRole("link", { name: "Review prepared form", exact: true }).nth(0).click();
        assert.equal(await page.getByLabel("Amount (USD)", { exact: true }).inputValue(), "25.01");
        assert.equal(
          await page.getByLabel("Transfer date", { exact: true }).inputValue(),
          "2026-11-03",
        );
        assert.equal(
          await page.getByLabel("From account", { exact: true }).inputValue(),
          "household.bank",
        );
        await page.getByLabel("Amount (USD)", { exact: true }).fill("26.02");
        await shot(page, `${engine}-${mode}-transfer`);
        const save = page.getByRole("button", { name: "Save transfer", exact: true });
        const posted = [];
        if (mode === "service") {
          await page.route(
            "**/api/command",
            async (route) => {
              posted.push(route.request().postDataJSON());
              await route.fulfill({
                status: 503,
                contentType: "application/json",
                body: JSON.stringify({ error: "Synthetic save failure" }),
              });
            },
            { times: 1 },
          );
          await save.click();
          await page.getByRole("alert").filter({ hasText: "Synthetic save failure" }).waitFor();
          assert.equal(
            await page.getByLabel("Amount (USD)", { exact: true }).inputValue(),
            "26.02",
          );
          await page.route(
            "**/api/command",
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
          await save.click();
          await page.getByRole("alert").filter({ hasText: "Synthetic lost response" }).waitFor();
          await page.route(
            "**/api/command",
            async (route) => {
              posted.push(route.request().postDataJSON());
              await route.continue();
            },
            { times: 1 },
          );
        }
        await save.click();
        await page.getByRole("heading", { name: "Your prepared forms", exact: true }).waitFor();
        if (mode === "service")
          assert.equal(new Set(posted.map((c) => c.command?.id ?? c.id)).size, 1);
        await page.getByRole("link", { name: "View saved result", exact: true }).click();
        await page.getByText("This transfer is already recorded.", { exact: false }).waitFor();
        await page.reload();
        await page.getByText("This transfer is already recorded.", { exact: false }).waitFor();
        assert.equal(
          await page.getByRole("button", { name: "Save transfer", exact: true }).count(),
          0,
        );
        await page.getByRole("link", { name: "Return to Secretary message", exact: false }).click();
        await page.getByRole("link", { name: "Review prepared form", exact: true }).nth(0).click();
        assert.equal(await page.getByLabel("Amount", { exact: true }).inputValue(), "40.25");
        assert.equal(await page.getByLabel("Frequency", { exact: true }).inputValue(), "monthly");
        await page.getByLabel("Amount", { exact: true }).fill("41.26");
        await shot(page, `${engine}-${mode}-recurring`);
        if (mode === "service") {
          await page.route(
            "**/api/command",
            async (route) => {
              await route.fetch();
              await route.fulfill({
                status: 503,
                contentType: "application/json",
                body: JSON.stringify({ error: "Synthetic recurring lost response" }),
              });
            },
            { times: 1 },
          );
          await page.getByRole("button", { name: "Save recurring item", exact: true }).click();
          await page
            .getByRole("alert")
            .filter({ hasText: "Synthetic recurring lost response" })
            .waitFor();
          assert.equal(await page.getByLabel("Amount", { exact: true }).inputValue(), "41.26");
        }
        await page.getByRole("button", { name: "Save recurring item", exact: true }).click();
        await page.getByRole("heading", { name: "Your prepared forms", exact: true }).waitFor();
        await page.getByRole("link", { name: "View saved result", exact: true }).nth(1).click();
        await page.getByText("This recurring item is already saved.", { exact: false }).waitFor();
        await page.reload();
        await page.getByText("This recurring item is already saved.", { exact: false }).waitFor();
        await page.getByRole("link", { name: "Return to Secretary message", exact: false }).click();
        await page.getByRole("link", { name: "Review prepared form", exact: true }).click();
        assert.equal(
          await page.getByLabel("Payer", { exact: true }).inputValue(),
          "Synthetic employer",
        );
        assert.equal(await page.getByLabel("Frequency", { exact: true }).inputValue(), "biweekly");
        assert.equal(await page.getByLabel("Amount", { exact: true }).inputValue(), "1200.30");
        await page.getByRole("button", { name: "Save recurring item", exact: true }).click();
        await page.getByRole("heading", { name: "Your prepared forms", exact: true }).waitFor();
        const result =
          mode === "service"
            ? (await store.load()).state
            : (await page.evaluate(localWorkspace)).state;
        assert.equal(result.transfers.length, 1);
        assert.equal(result.transfers[0].cents, "2602");
        assert.equal(result.transfers[0].id, secretaryPreparationId(first.messageId, 0));
        assert.equal(workspaceData(result).recurring.length, 2);
        assert.equal(workspaceData(result).recurring[1].kind, "income");
        assert.equal(result.householdTransactions.length, 0);
        assert.equal(workspaceData(result).recurring[0].amount, "41.26");
        await page.goto(`${base}${path}?page=transfer&secretaryMessage=missing&secretaryDraft=0`);
        await page.getByText("This prepared form is unavailable", { exact: false }).waitFor();
        await page.goto(`${base}${path}?page=inbox&secretaryMessage=missing`);
        await page.getByRole("heading", { name: "Message unavailable", exact: true }).waitFor();
        assert.deepEqual(errors, []);
        await context.close();
        console.log(
          `${engine} ${mode}: exact messages, prepared forms, editing, save/retry/reopen and 1280/320 layouts passed`,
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

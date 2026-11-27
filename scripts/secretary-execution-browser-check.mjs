import { sourceVersion } from "../build/src/shared/secretary-bookkeeping.js";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, firefox } from "playwright";
import { SQLiteStore } from "../build/src/server/store.js";
import { appServer } from "../build/src/server/http.js";
import { accountBalance, validateState } from "../build/src/shared/domain.js";
import { workspaceData } from "../build/src/shared/workspace.js";
import { portfolioData } from "../build/src/shared/portfolio.js";
import { rowStatus } from "../build/src/shared/imports.js";
import {
  executionFixture,
  executionPreparations,
  retainExecutionMessage,
  statementReviewFixture,
  statementReviewPreparations,
} from "../build/test/support/secretary-execution-fixture.js";
import { seedBrowser, localWorkspace } from "./browser-test-utils.mjs";

const dir = await mkdtemp(join(tmpdir(), "tillpool-secretary-execution-"));
console.log(`Evidence ${dir}`);
const store = new SQLiteStore(join(dir, "ledger.sqlite"));
const server = appServer(
  store,
  "synthetic-execution-key",
  resolve("dist/web"),
  undefined,
  "tillpool_execution_browser",
);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
await store.create({
  name: "Disposable setup",
  mainBalance: "0",
  mainCardBalance: "0",
  people: [],
  businesses: [],
});
async function restore(state) {
  const w = await store.load();
  await store.restore(state, w.slotId, w.state.revision);
}
async function shot(page, name) {
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 900 });
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      `${name} overflow ${width}`,
    );
    await page.screenshot({ path: join(dir, `${name}-${width}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}
try {
  for (const [engine, type] of Object.entries({ chromium, firefox })) {
    const browser = await type.launch({ headless: true });
    console.log(`${engine} ${browser.version()}`);
    try {
      for (const mode of ["service", "browser"]) {
        const baseline = retainExecutionMessage(executionFixture()),
          context = await browser.newContext(),
          page = await context.newPage(),
          errors = [];
        page.setDefaultTimeout(15000);
        page.on("pageerror", (e) => errors.push(e.message));
        const path = mode === "service" ? "/" : "/local/";
        const state = async () =>
          mode === "service"
            ? (await store.load()).state
            : page.evaluate(localWorkspace).then((w) => w.state);
        if (mode === "service") {
          await restore(baseline);
          await context.request.post(base + "/api/login", {
            headers: { Origin: base, "X-Tillpool-Request": "1" },
            data: { key: "synthetic-execution-key" },
          });
        } else {
          await page.goto(base + path);
          await page.getByLabel("Household name", { exact: true }).waitFor();
          await seedBrowser(page, baseline);
        }
        const messageUrl = `${base}${path}?page=inbox&secretaryMessage=execution-message`;
        const formUrl = (index, route) =>
          `${base}${path}?page=${route}&secretaryMessage=execution-message&secretaryDraft=${index}`;
        await page.goto(messageUrl);
        await page.getByRole("heading", { name: "Ready for your review", exact: true }).waitFor();
        assert.equal(
          await page
            .getByRole("checkbox", { name: "Select Prepare statement close", exact: true })
            .count(),
          0,
        );
        await page.getByRole("button", { name: "Select ready items", exact: true }).click();
        // Keep correction separate so the original statement matches remain meaningful.
        await page.getByText("3 more prepared items", { exact: true }).click();
        await page
          .getByRole("checkbox", { name: "Select Correct purchase category", exact: true })
          .uncheck();
        await page.getByRole("button", { name: "Review selected items (5)", exact: true }).click();
        await shot(page, `${engine}-${mode}-batch-review`);
        await page.getByRole("button", { name: "Cancel batch review", exact: true }).click();
        assert.equal((await state()).revision, baseline.revision);
        await page.getByRole("button", { name: "Review selected items (5)", exact: true }).click();
        if (mode === "service") {
          // Commit one command, then lose its response: later actions must wait for refresh.
          await page.route(
            "**/api/command",
            async (route) => {
              await route.fetch();
              await route.fulfill({
                status: 503,
                contentType: "application/json",
                body: JSON.stringify({ error: "Synthetic uncertain batch response" }),
              });
            },
            { times: 1 },
          );
          await page
            .getByRole("button", { name: "Approve & save selected items", exact: true })
            .click();
          await page.getByRole("status").filter({ hasText: "Saving stopped" }).waitFor();
          assert.equal(portfolioData(await state()).paychecks.length, 0);
          await page.reload();
          await page.getByRole("heading", { name: "Ready for your review", exact: true }).waitFor();
          await page.getByRole("button", { name: "Select ready items", exact: true }).click();
          await page.getByText("3 more prepared items", { exact: true }).click();
          await page
            .getByRole("checkbox", { name: "Select Correct purchase category", exact: true })
            .uncheck();
          await page
            .getByRole("button", { name: "Review selected items (4)", exact: true })
            .click();
        }
        await page
          .getByRole("button", { name: "Approve & save selected items", exact: true })
          .click();
        await page
          .getByRole("status")
          .filter({ hasText: mode === "service" ? "4 saved" : "5 saved" })
          .waitFor();
        let saved = await state();
        assert.equal(portfolioData(saved).paychecks.length, 1);
        assert.equal(saved.importResolutions.length, 2);
        assert.deepEqual(workspaceData(saved).inbox[0].transactionIds, ["expense"]);
        assert.equal(
          accountBalance(saved, "household.bank"),
          accountBalance(baseline, "household.bank"),
        );
        assert.equal(saved.reconciliations.length, 0);
        await page.reload();
        await page.getByRole("heading", { name: "Ready for your review", exact: true }).waitFor();
        await page.goto(formUrl(1, "employment"));
        await page.getByRole("status").filter({ hasText: "Paycheck recorded" }).waitFor();
        assert.equal(
          await page
            .getByRole("button", { name: "Approve & save prepared item", exact: true })
            .count(),
          0,
        );
        await shot(page, `${engine}-${mode}-paycheck-result`);
        await page.goBack();
        await page.getByRole("heading", { name: "Ready for your review", exact: true }).waitFor();
        await page.goForward();
        await page.getByRole("status").filter({ hasText: "Paycheck recorded" }).waitFor();
        await page.goto(formUrl(6, "reconcile"));
        await page.getByRole("heading", { name: "Reconcile", exact: true }).waitFor();
        // No account movements changed, so the original close proposal remains current.
        await shot(page, `${engine}-${mode}-statement-close`);
        const complete = page.getByRole("button", { name: /Complete reconciliation/ });
        await complete.click();
        await page.getByRole("status").filter({ hasText: "Statement completed" }).waitFor();
        saved = await state();
        assert.equal(saved.reconciliations.length, 1);
        await page.goto(formUrl(5, "transactions"));
        await page
          .getByRole("heading", { name: "Correct purchase category", exact: true })
          .waitFor();
        await shot(page, `${engine}-${mode}-correction-preview`);
        await page
          .getByRole("alert")
          .filter({ hasText: /source changed/ })
          .waitFor();
        assert.equal(
          await page
            .getByRole("button", { name: "Approve & save prepared item", exact: true })
            .count(),
          0,
        );
        const refreshed = {
          ...executionPreparations(executionFixture())[5],
          expectedSourceVersion: sourceVersion(workspaceData(saved).inbox[0]),
        };
        const protectedMessage = retainExecutionMessage(saved, [refreshed], "protected-correction");
        if (mode === "service") await restore(protectedMessage);
        else await seedBrowser(page, protectedMessage);
        await page.goto(
          `${base}${path}?page=transactions&secretaryMessage=protected-correction&secretaryDraft=0`,
        );
        await page
          .getByRole("button", { name: "Approve & save prepared item", exact: true })
          .click();
        await page
          .getByRole("alert")
          .filter({ hasText: /Reopen/ })
          .waitFor();
        assert.equal((await state()).voids.length, 0);
        // A separate disposable fixture exercises the successful correction controls.
        const fresh = executionFixture(),
          preparations = executionPreparations(fresh),
          correctionOnly = retainExecutionMessage(fresh, [preparations[5]], "correction-only");
        if (mode === "service") await restore(correctionOnly);
        else await seedBrowser(page, correctionOnly);
        await page.goto(
          `${base}${path}?page=transactions&secretaryMessage=correction-only&secretaryDraft=0`,
        );
        await page
          .getByRole("button", { name: "Approve & save prepared item", exact: true })
          .click();
        await page.getByRole("heading", { name: "Ready for your review", exact: true }).waitFor();
        saved = await state();
        assert.equal(saved.voids.length, 1);
        assert.equal(
          saved.householdTransactions.find((t) => t.category === "Groceries").cents,
          "2001",
        );
        assert.deepEqual(validateState(JSON.parse(JSON.stringify(saved))), saved);
        await page.reload();
        await shot(page, `${engine}-${mode}-corrected-message`);
        assert.equal((await state()).revision, saved.revision);

        const exceptions = statementReviewFixture(),
          reviewState = retainExecutionMessage(
            exceptions,
            statementReviewPreparations(exceptions),
            "statement-exceptions",
          ),
          exceptionsUrl = `${base}${path}?page=inbox&secretaryMessage=statement-exceptions`,
          exceptionFormUrl = (index) =>
            `${base}${path}?page=imports&secretaryMessage=statement-exceptions&secretaryDraft=${index}`;
        if (mode === "service") await restore(reviewState);
        else await seedBrowser(page, reviewState);
        await page.goto(exceptionFormUrl(3));
        await page.getByText("Synthetic rejected amount", { exact: false }).waitFor();
        await page.getByText("Unavailable from the imported row", { exact: true }).waitFor();
        await shot(page, `${engine}-${mode}-statement-exception-details`);
        await page.getByRole("button", { name: "Return to message", exact: true }).click();
        await page.getByRole("button", { name: "Select ready items", exact: true }).click();
        await page.getByRole("button", { name: "Review selected items (5)", exact: true }).click();
        await shot(page, `${engine}-${mode}-statement-exception-batch`);
        await page.getByRole("button", { name: "Cancel batch review", exact: true }).click();
        assert.equal((await state()).revision, reviewState.revision);
        await page.getByRole("button", { name: "Review selected items (5)", exact: true }).click();
        if (mode === "service") {
          await page.route(
            "**/api/command",
            async (route) => {
              await route.fetch();
              await route.fulfill({
                status: 503,
                contentType: "application/json",
                body: JSON.stringify({ error: "Synthetic uncertain skip response" }),
              });
            },
            { times: 1 },
          );
          await page
            .getByRole("button", { name: "Approve & save selected items", exact: true })
            .click();
          await page.getByRole("status").filter({ hasText: "Saving stopped" }).waitFor();
          assert.equal(
            (await state()).importResolutions.length,
            exceptions.importResolutions.length + 1,
          );
          await page.reload();
          await page.getByRole("button", { name: "Select ready items", exact: true }).click();
          await page
            .getByRole("button", { name: "Review selected items (4)", exact: true })
            .click();
        }
        await page
          .getByRole("button", { name: "Approve & save selected items", exact: true })
          .click();
        await page
          .getByRole("status")
          .filter({ hasText: mode === "service" ? "4 saved" : "5 saved" })
          .waitFor();
        saved = await state();
        const exceptionBatch = saved.imports.find((b) => b.id === "statement-review");
        assert(
          exceptionBatch.rows.every((r) => rowStatus(saved, exceptionBatch, r).kind === "skipped"),
        );
        assert.equal(saved.importResolutions.length, exceptions.importResolutions.length + 5);
        assert.deepEqual(saved.entries, exceptions.entries);
        assert.deepEqual(saved.imports, exceptions.imports);
        await page.reload();
        await page.goto(exceptionFormUrl(0));
        await page
          .getByRole("status")
          .filter({ hasText: "Statement row current status: skipped" })
          .waitFor();
        assert.equal(
          await page
            .getByRole("button", { name: "Approve & save prepared item", exact: true })
            .count(),
          0,
        );
        await page.getByRole("link", { name: "Inspect current saved result", exact: true }).click();
        assert.equal(new URL(page.url()).searchParams.get("record"), "statement-review");
        await page.reload();
        await page
          .getByRole("heading", { name: "Synthetic statement exceptions.csv", exact: true })
          .waitFor();
        await page.goBack();
        await page
          .getByRole("status")
          .filter({ hasText: "Statement row current status: skipped" })
          .waitFor();
        await page.goForward();
        await page
          .getByRole("heading", { name: "Synthetic statement exceptions.csv", exact: true })
          .waitFor();
        const allRows = page.getByRole("button", { name: "Show all rows", exact: true });
        if (await allRows.count()) await allRows.click();
        await page
          .getByRole("row")
          .filter({ hasText: "Synthetic rejected amount" })
          .getByRole("cell", { name: "Unavailable", exact: true })
          .waitFor();
        await page
          .getByRole("row")
          .filter({ hasText: "Synthetic duplicate shop" })
          .getByRole("button", { name: "Reopen row", exact: true })
          .click();
        await page
          .getByLabel("Row reopen reason", { exact: true })
          .fill("Inspect the original source again");
        await page.getByRole("button", { name: "Reopen source row", exact: true }).click();
        await page
          .getByRole("row")
          .filter({ hasText: "Synthetic duplicate shop" })
          .getByRole("button", { name: "Review row", exact: true })
          .waitFor();
        await page.goto(exceptionsUrl);
        await page.getByText(/Statement row current status: duplicate/).waitFor();
        await shot(page, `${engine}-${mode}-statement-exception-reopened`);
        await page.goto(
          `${base}${path}?page=imports&view=bank&account=household.bank&record=missing-statement`,
        );
        await page
          .getByRole("alert")
          .filter({ hasText: "statement file in this link is unavailable" })
          .waitFor();
        await page
          .getByRole("row")
          .filter({ hasText: "Synthetic statement exceptions.csv" })
          .getByRole("button", { name: "Review file", exact: true })
          .click();
        await page
          .getByRole("heading", { name: "Synthetic statement exceptions.csv", exact: true })
          .waitFor();
        await page.reload();
        await page
          .getByRole("heading", { name: "Synthetic statement exceptions.csv", exact: true })
          .waitFor();
        saved = await state();
        assert.deepEqual(saved.entries, exceptions.entries);
        assert.deepEqual(validateState(JSON.parse(JSON.stringify(saved))), saved);
        assert.deepEqual(errors, []);
        await context.close();
        console.log(
          `${engine} ${mode}: batch review/cancel, uncertain response/reload, exact saves, paycheck/receipt/matches, human close, protected/successful correction, statement exceptions/reopen, history and narrow layout passed`,
        );
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await new Promise((resolve) => server.close(resolve));
  await store.close();
}

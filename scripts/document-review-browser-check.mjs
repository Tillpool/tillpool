// Manual document review uses disposable synthetic records and no host agent.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, firefox } from "playwright";
import { createState, applyCommand } from "../build/src/shared/domain.js";
import { revisionTarget } from "../build/src/shared/document-transactions.js";
import { intakeDraft } from "../build/src/shared/secretary.js";
import { workspaceData } from "../build/src/shared/workspace.js";
import { SQLiteStore } from "../build/src/server/store.js";
import { startService } from "../build/src/server/runtime.js";
import { MemorySessions } from "../build/src/server/sessions.js";
import { localWorkspace, seedBrowser } from "./browser-test-utils.mjs";

const evidence = await mkdtemp(join(tmpdir(), "tillpool-review-form-evidence-"));
console.log(`Evidence ${evidence}`);
let fixture = createState(
  {
    name: "Synthetic review forms",
    people: ["Alex"],
    businesses: [],
    mainBalance: "1000",
    mainCardBalance: "0",
  },
  "review-forms",
  "2026-11-17T12:00:00.000Z",
);
fixture = applyCommand(fixture, {
  id: "original-expense",
  expectedRevision: fixture.revision,
  type: "personal-expense",
  payload: {
    date: "2026-11-17",
    payee: "Synthetic Corner Store",
    amount: "18.00",
    category: "Groceries",
    fundingAccountId: "household.bank",
    memo: "",
  },
});
for (const id of ["review-first", "review-second", "review-long", "review-correction"]) {
  const item = {
    id,
    title: id === "review-first" ? "First synthetic receipt" : "Second synthetic receipt",
    text: "Merchant: Synthetic Corner Store\nDate: 2026-11-17\nTotal: $18.40",
    kind: "expense",
    bookId: "household",
    personId: "",
    documents: [],
    status: "new",
    transactionIds: [],
    recordedAt: "2026-11-17T12:00:00.000Z",
  };
  if (id === "review-long") {
    item.title = "Long synthetic receipt";
    item.text += "\nTotal: $19.50\nTotal: $21.60\nTotal: $23.70\nTotal: $25.80";
  }
  if (id === "review-second")
    item.drafts = ["draft-one", "draft-two"].map((draftId, n) => ({
      id: draftId,
      transactionId: "",
      proposal: {
        ...intakeDraft(item, fixture),
        draftId,
        amount: n ? "21.10" : "18.40",
        category: "Groceries",
        memo: `Saved draft ${n + 1}`,
      },
    }));
  if (id === "review-correction") {
    item.title = "Correction with receipt";
    item.status = "reviewed";
    const draftId = "correction-draft";
    item.drafts = [
      {
        id: draftId,
        transactionId: "",
        proposal: {
          ...intakeDraft(item, fixture),
          draftId,
          category: "Groceries",
          revision: {
            targetId: "original-expense",
            expectedRecord: revisionTarget(fixture, "original-expense").expectedRecord,
            reason: "Correct the recorded total from the receipt",
          },
        },
      },
    ];
  }
  fixture = applyCommand(fixture, {
    id: `capture-${id}`,
    expectedRevision: fixture.revision,
    type: "workspace-change",
    payload: { kind: "intake", value: item },
  });
}
for (const [engine, type] of Object.entries({ chromium, firefox })) {
  const browser = await type.launch({ headless: true });
  try {
    for (const local of [false, true]) {
      const mode = local ? "browser" : "service";
      const directory = await mkdtemp(join(tmpdir(), "tillpool-review-form-store-"));
      const store = new SQLiteStore(join(directory, "ledger.sqlite"));
      await store.restore(fixture, null, null);
      const runtime = await startService({
        data: directory,
        webRoot: resolve("dist/web"),
        accessKey: "synthetic-review-key",
        cookieName: "tillpool_review_forms",
        sessions: new MemorySessions(),
      });
      const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        serviceWorkers: "block",
      });
      const page = await context.newPage();
      const base = `http://127.0.0.1:${runtime.port}`;
      const root = `${base}${local ? "/local/" : "/"}`;
      try {
        page.setDefaultTimeout(10000);
        const errors = [];
        page.on("pageerror", (e) => errors.push(e.message));
        if (!local)
          assert.equal(
            (
              await context.request.post(`${base}/api/login`, {
                headers: { Origin: base, "X-Tillpool-Request": "1" },
                data: { key: "synthetic-review-key" },
              })
            ).status(),
            200,
          );
        await page.goto(root);
        if (local) {
          await seedBrowser(page, fixture);
          await page.reload();
        }
        await page.goto(`${root}?page=inbox&item=review-first&inboxDetail=prepare`);
        const panel = page.locator(".document-review");
        const amount = panel.getByLabel("Positive amount (USD)", { exact: true });
        const memo = panel.getByLabel("Entry memo", { exact: true });
        const ack = panel.getByRole("checkbox", {
          name: "I checked the fields against the sources and reviewed possible duplicates.",
          exact: true,
        });
        const nav = (name) =>
          page.locator(".sidebar").getByRole("link", { name, exact: true }).click();
        const snapshot = async () =>
          local ? (await page.evaluate(localWorkspace)).state : (await store.load()).state;
        const loseSaveResponse = () =>
          page.route(
            "**/api/command",
            async (route) => {
              assert.equal((await route.fetch()).status(), 200);
              await route.abort();
            },
            { times: 1 },
          );
        const lostResponse = page
          .getByRole("alert")
          .filter({ hasText: "Could not reach the service" });
        await panel.getByRole("button", { name: "Use payee", exact: true }).click();
        await amount.fill("19.25");
        await memo.fill("Unfinished review while checking accounts");
        await panel.getByLabel("Category", { exact: true }).selectOption("Groceries");
        await ack.check();
        await nav("Accounts");
        await page.goBack();
        await amount.waitFor();
        assert.equal(await amount.inputValue(), "19.25");
        assert.equal(await memo.inputValue(), "Unfinished review while checking accounts");
        assert.equal(
          await ack.isChecked(),
          false,
          "Returning requires a fresh source acknowledgement",
        );
        assert.equal(
          await panel
            .getByRole("button", { name: "Use payee", exact: true })
            .getAttribute("aria-pressed"),
          "true",
        );
        await panel.getByRole("button", { name: "Close review", exact: true }).click();
        await page.getByRole("button", { name: "Review suggestions", exact: true }).click();
        assert.equal(await amount.inputValue(), "19.25");
        await panel.getByRole("button", { name: "Next item", exact: true }).click();
        await page.waitForURL((url) => url.searchParams.get("item") !== "review-first");
        if (new URL(page.url()).searchParams.get("item") !== "review-second")
          await page.getByRole("button", { name: "Next item needing review", exact: true }).click();
        await page.waitForURL((url) => url.searchParams.get("item") === "review-second");
        await page.getByRole("button", { name: "Review & prepare", exact: true }).nth(1).click();
        assert.equal(
          await panel.getByLabel("Transaction draft", { exact: true }).inputValue(),
          "draft-two",
        );
        await amount.fill("33.45");
        await nav("Accounts");
        await page.goBack();
        await amount.waitFor();
        assert.equal(
          await panel.getByLabel("Transaction draft", { exact: true }).inputValue(),
          "draft-two",
        );
        assert.equal(
          await amount.inputValue(),
          "33.45",
          "An explicitly opened second draft survives parent remount",
        );
        await panel.getByRole("button", { name: "Close review", exact: true }).click();
        await page.getByRole("button", { name: "Back to inbox", exact: true }).click();
        await page.locator(".inbox-row").filter({ hasText: "First synthetic receipt" }).click();
        await page.getByRole("button", { name: "Review suggestions", exact: true }).click();
        assert.equal(await amount.inputValue(), "19.25", "Each source keeps its own review");
        assert.deepEqual(
          await snapshot(),
          fixture,
          "Temporary review navigation cannot save records",
        );
        for (const width of [1280, 320]) {
          await page.setViewportSize({ width, height: 800 });
          await memo.scrollIntoViewIfNeeded();
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          await page.screenshot({ path: join(evidence, `${engine}-${mode}-${width}.png`) });
        }
        await page.setViewportSize({ width: 1280, height: 800 });
        await panel.getByRole("button", { name: "Reset reviewed fields", exact: true }).click();
        assert.equal(await amount.inputValue(), "18.40");
        assert.equal(
          await memo.inputValue(),
          workspaceData(fixture).inbox.find((i) => i.id === "review-first").text,
        );
        await amount.fill("25.55");
        if (!local) {
          await context.clearCookies();
          await panel.getByRole("button", { name: "Save draft for later", exact: true }).click();
          const unlock = page.getByRole("dialog", { name: "Unlock service", exact: true });
          await unlock
            .getByLabel("Service access key", { exact: true })
            .fill("synthetic-review-key");
          await unlock.getByRole("button", { name: "Unlock workspace", exact: true }).click();
          await unlock.waitFor({ state: "hidden" });
          assert.equal(await amount.inputValue(), "25.55");
          await loseSaveResponse();
          await panel.getByRole("button", { name: "Save draft for later", exact: true }).click();
          await lostResponse.waitFor();
        }
        await panel.getByRole("button", { name: "Save draft for later", exact: true }).click();
        await panel.getByLabel("Transaction draft", { exact: true }).waitFor();
        assert.equal(
          workspaceData(await snapshot()).inbox.find((item) => item.id === "review-first").drafts
            .length,
          1,
        );
        await page.reload();
        await amount.waitFor();
        assert.equal(await amount.inputValue(), "25.55", "An explicit saved draft survives reload");
        await amount.fill("26.66");
        await nav("Accounts");
        await page.goBack();
        await amount.waitFor();
        assert.equal(await amount.inputValue(), "26.66");
        await page.reload();
        await amount.waitFor();
        assert.equal(
          await amount.inputValue(),
          "25.55",
          "Reload uses the saved draft rather than temporary edits",
        );
        await amount.fill("40.00");
        await panel.getByRole("button", { name: "Close review", exact: true }).click();
        await page
          .getByRole("navigation", { name: "Item sections", exact: true })
          .getByRole("button", { name: "Source", exact: true })
          .click();
        await page.getByRole("button", { name: "Edit / link record", exact: true }).click();
        await page
          .getByLabel("Inbox notes", { exact: true })
          .fill("Merchant: Updated Synthetic Store\nDate: 2026-11-17\nTotal: $20.00");
        await page.getByRole("button", { name: "Save changes", exact: true }).click();
        await page.getByRole("button", { name: "Edit / link record", exact: true }).waitFor();
        await page
          .getByRole("navigation", { name: "Item sections", exact: true })
          .getByRole("button", { name: "To do", exact: true })
          .click();
        await page.getByRole("button", { name: "Review suggestions", exact: true }).click();
        assert.equal(
          await amount.inputValue(),
          "20.00",
          "Source changes invalidate a retained review",
        );
        const current = await snapshot();
        assert.deepEqual(current.entries, fixture.entries);
        assert.deepEqual(current.householdTransactions, fixture.householdTransactions);
        await amount.fill("41.00");
        // Replace the slot with exactly the same source snapshot to isolate workspace identity.
        if (local) {
          await page.evaluate(async (state) => {
            const db = await new Promise((resolve, reject) => {
              const r = indexedDB.open("tillpool-v1", 1);
              r.onsuccess = () => resolve(r.result);
              r.onerror = () => reject(r.error);
            });
            await new Promise((resolve, reject) => {
              const tx = db.transaction(["datasets", "meta"], "readwrite");
              tx.objectStore("datasets").put({ slotId: "synthetic-review-replacement", state });
              tx.objectStore("meta").put("synthetic-review-replacement", "active");
              tx.oncomplete = resolve;
              tx.onabort = () => reject(tx.error);
            });
            db.close();
          }, current);
        } else {
          const ws = await store.load();
          await store.restore(current, ws.slotId, ws.state.revision);
        }
        await page.getByRole("button", { name: "Refresh records", exact: true }).click();
        await page
          .getByRole("status")
          .filter({ hasText: "The active workspace changed" })
          .waitFor();
        assert.equal(
          await amount.inputValue(),
          "20.00",
          "The replacement workspace cannot inherit temporary review fields",
        );
        assert.deepEqual(await snapshot(), current);
        await page.goto(`${root}?page=inbox&item=review-long&inboxDetail=prepare`);
        const findings = panel.getByRole("region", {
          name: "Findings and evidence · 7",
          exact: true,
        });
        await findings.waitFor();
        await page.setViewportSize({ width: 1280, height: 800 });
        await findings.focus();
        await page.keyboard.press("PageDown");
        await page.waitForFunction(
          () => document.querySelector(".document-review-findings").scrollTop > 0,
        );
        const choices = findings.getByRole("button", { name: "Use amount", exact: true });
        await choices.nth(0).click();
        assert.match(await choices.nth(0).innerText(), /Selected/);
        const selectedBackground = await choices
          .nth(0)
          .evaluate((b) => getComputedStyle(b).backgroundColor);
        await choices.nth(1).click();
        assert.doesNotMatch(await choices.nth(0).innerText(), /Selected/);
        assert.match(await choices.nth(1).innerText(), /Selected/);
        assert.equal(await amount.inputValue(), "19.50");
        await page.setViewportSize({ width: 320, height: 800 });
        assert(
          await findings.evaluate((f) => f.scrollHeight <= f.clientHeight + 1),
          "Narrow findings use page scrolling",
        );
        assert.notEqual(
          await choices.nth(0).evaluate((b) => getComputedStyle(b).backgroundColor),
          selectedBackground,
        );
        await choices.nth(4).click();
        assert.equal(
          await amount.inputValue(),
          "25.80",
          "The last finding is reachable on narrow screens",
        );
        await choices.nth(4).scrollIntoViewIfNeeded();
        await page.screenshot({ path: join(evidence, `${engine}-${mode}-selected-320.png`) });
        await amount.fill("26.00");
        assert.equal(await findings.getByRole("button", { pressed: true }).count(), 0);
        assert.deepEqual(await snapshot(), current);

        await page.goto(`${root}?page=inbox&item=review-long`);
        const add = page.getByRole("button", { name: "Add transaction", exact: true });
        if (!local) {
          await loseSaveResponse();
          await add.click();
          await lostResponse.waitFor();
        }
        await add.click();
        await amount.waitFor();
        const addedDrafts = workspaceData(await snapshot()).inbox.find(
          (item) => item.id === "review-long",
        ).drafts;
        assert.equal(addedDrafts.length, 1);
        assert.equal(addedDrafts[0].transactionId, "");

        await page.goto(`${root}?page=inbox&item=review-correction&inboxDetail=prepare`);
        const revise = panel.getByRole("button", { name: "Apply reviewed revision", exact: true });
        if (!local) {
          await page.route(
            "**/api/command",
            (request) => request.fulfill({ status: 409, json: { error: "Synthetic conflict" } }),
            { times: 1 },
          );
          await amount.fill("18.25");
          await ack.check();
          await revise.click();
          await page.getByRole("alert").filter({ hasText: "Synthetic conflict" }).waitFor();
        }
        await amount.fill("18.40");
        await ack.check();
        await revise.click();
        await panel.getByRole("button", { name: "Already saved", exact: true }).waitFor();
        const revised = await snapshot();
        const [draft] = workspaceData(revised).inbox.find(
          (item) => item.id === "review-correction",
        ).drafts;
        assert.equal(draft.proposal.amount, "18.40");
        assert.equal(
          revised.voids.filter((entry) => entry.targetId === "original-expense").length,
          1,
        );
        assert.equal(
          revised.householdTransactions.find((entry) => entry.id === draft.transactionId).cents,
          "1840",
        );
        assert.deepEqual(errors, []);
        console.log(
          `${engine} ${mode}: review fields and evidence, navigation, save and reload, workspace isolation, narrow layout, adding a draft and applying a revision passed`,
        );
      } catch (error) {
        await page.screenshot({
          path: join(evidence, `${engine}-${mode}-failure.png`),
          fullPage: true,
        });
        throw error;
      } finally {
        await context.close();
        await runtime.close();
        store.close();
        await rm(directory, { recursive: true, force: true });
      }
    }
  } finally {
    await browser.close();
  }
}

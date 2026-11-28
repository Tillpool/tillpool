// End-user UX regressions using disposable synthetic stores; no live provider calls.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, firefox } from "playwright";
import { SQLiteStore } from "../build/src/server/store.js";
import { startService } from "../build/src/server/runtime.js";
import { MemorySessions } from "../build/src/server/sessions.js";
import { applyCommand } from "../build/src/shared/domain.js";
import { defaultAgentSettings } from "../build/src/shared/analysis.js";
import { workspaceData } from "../build/src/shared/workspace.js";
import { downloadBytes, localWorkspace, seedBrowser } from "./browser-test-utils.mjs";

const evidence = await mkdtemp(join(tmpdir(), "tillpool-usability-evidence-"));
console.log(`Evidence ${evidence}`);
async function inViewport(locator) {
  await locator.waitFor();
  assert(
    await locator.evaluate((element) => {
      const r = element.getBoundingClientRect();
      return r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
    }),
    `Control outside viewport: ${await locator.innerText()}`,
  );
}
for (const [engine, type] of Object.entries({ chromium, firefox })) {
  const browser = await type.launch({ headless: true });
  try {
    for (const local of [false, true]) {
      const mode = local ? "browser" : "service";
      const directory = await mkdtemp(join(tmpdir(), "tillpool-usability-store-"));
      const store = new SQLiteStore(join(directory, "ledger.sqlite"));
      const runtime = await startService({
        data: directory,
        webRoot: resolve("dist/web"),
        sessions: new MemorySessions(),
        accessKey: "synthetic-usability-key",
        cookieName: "tillpool_usability_check",
      });
      const base = `http://127.0.0.1:${runtime.port}`;
      const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        serviceWorkers: "block",
      });
      const page = await context.newPage();
      try {
        page.setDefaultTimeout(10000);
        const errors = [];
        page.on("pageerror", (e) => errors.push(e.message));
        if (!local) {
          const response = await context.request.post(`${base}/api/login`, {
            headers: { Origin: base, "X-Tillpool-Request": "1" },
            data: { key: "synthetic-usability-key" },
          });
          assert.equal(response.status(), 200);
        }
        const root = `${base}${local ? "/local/" : "/"}`;
        const go = (query) => page.goto(`${root}?${query}`);
        const snapshot = async () =>
          local ? (await page.evaluate(localWorkspace)).state : (await store.load()).state;
        const shot = (name) =>
          page.screenshot({ path: join(evidence, `${engine}-${mode}-${name}.png`) });
        await page.goto(root);
        const create = page.getByRole("button", { name: "Create workspace", exact: true });
        await inViewport(create);
        await shot("setup");
        await page.setViewportSize({ width: 320, height: 800 });
        await inViewport(create);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await shot("setup-320");
        await page.setViewportSize({ width: 1280, height: 800 });
        const day = await page.evaluate(() => new Date().toLocaleDateString("sv-SE"));
        await page.getByRole("button", { name: "Start today", exact: true }).click();
        assert.equal(
          await page.getByLabel("Opening balance date", { exact: true }).inputValue(),
          day,
        );
        await page.getByRole("button", { name: "Start of year", exact: true }).click();
        assert.equal(
          await page.getByLabel("Opening balance date", { exact: true }).inputValue(),
          `${day.slice(0, 4)}-01-01`,
        );
        await page.getByRole("button", { name: "Start today", exact: true }).click();
        await page.getByLabel("Household name", { exact: true }).fill("Synthetic UX household");
        await page.getByLabel("Household checking balance (USD)", { exact: true }).fill("2500");
        await page.getByLabel("Person 1", { exact: true }).fill("Alex");
        await create.click();
        await page.getByRole("heading", { name: "Overview", exact: true }).waitFor();
        assert.equal((await snapshot()).openingDate, day);
        const today = page.locator(".today-summary");
        await today.getByText("No unresolved imports in this scope.", { exact: false }).waitFor();
        assert.equal(
          await today.getByRole("link", { name: "Review imports", exact: true }).count(),
          0,
        );
        const nav = (name) =>
          page.locator(".sidebar").getByRole("link", { name, exact: true }).click();
        const notes = page.getByLabel("Notes or pasted text", { exact: true });
        await notes.fill("Separate unfinished Overview capture");
        await nav("Inbox");
        await page
          .locator(".inbox-heading-actions")
          .getByRole("button", { name: "Add notes or documents", exact: true })
          .click();
        assert.equal(await notes.inputValue(), "");
        await notes.fill("Synthetic income note. No transaction should be created by capture.");
        await page.getByText("Optional title & context", { exact: false }).click();
        await page.getByLabel("Title", { exact: true }).fill("Income test note");
        await page.getByLabel("Information type", { exact: true }).selectOption("income");
        await page.getByLabel("Book (optional)", { exact: true }).selectOption("household");
        await page.getByLabel("Person (optional)", { exact: true }).selectOption("person-1");
        const attachment = Buffer.from("Synthetic retained attachment bytes.\n");
        await page.getByLabel("Choose inbox attachments", { exact: true }).setInputFiles({
          name: "synthetic-retained.txt",
          mimeType: "text/plain",
          buffer: attachment,
        });
        const beforeCapture = await snapshot();
        await nav("Accounts");
        await page.getByRole("heading", { name: "Accounts", exact: true }).waitFor();
        await page.goBack();
        await notes.waitFor();
        assert((await notes.inputValue()).startsWith("Synthetic income note."));
        assert.equal(
          await page.getByLabel("Information type", { exact: true }).inputValue(),
          "income",
        );
        assert.equal(
          await page.getByLabel("Book (optional)", { exact: true }).inputValue(),
          "household",
        );
        assert.equal(
          await page.getByLabel("Person (optional)", { exact: true }).inputValue(),
          "person-1",
        );
        await page
          .getByRole("button", { name: "Remove synthetic-retained.txt", exact: true })
          .waitFor();
        const captureOrigin = await page.evaluate(() => performance.timeOrigin);
        await page.getByRole("link", { name: "Storage & media", exact: true }).click();
        await page.waitForURL((url) => url.searchParams.get("page") === "media");
        assert.equal(await page.evaluate(() => performance.timeOrigin), captureOrigin);
        await page.goBack();
        await notes.waitFor();
        assert((await notes.inputValue()).startsWith("Synthetic income note."));
        assert.deepEqual(await snapshot(), beforeCapture, "Switching tools cannot save a capture");
        await page.setViewportSize({ width: 320, height: 800 });
        await notes.scrollIntoViewIfNeeded();
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await shot("capture-retained-320");
        await page.setViewportSize({ width: 1280, height: 800 });
        if (!local) {
          await context.clearCookies();
          await page.getByRole("button", { name: "Save to inbox", exact: true }).click();
          const unlock = page.getByRole("dialog", { name: "Unlock service", exact: true });
          await unlock
            .getByLabel("Service access key", { exact: true })
            .fill("synthetic-usability-key");
          await unlock.getByRole("button", { name: "Unlock workspace", exact: true }).click();
          await unlock.waitFor({ state: "hidden" });
          assert((await notes.inputValue()).startsWith("Synthetic income note."));
          await page
            .getByRole("button", { name: "Remove synthetic-retained.txt", exact: true })
            .waitFor();
          // Lose the response after commit, then switch tools before retrying the same capture.
          await page.route(
            "**/api/command",
            async (route) => {
              await route.fetch();
              await route.abort("failed");
            },
            { times: 1 },
          );
          await page.getByRole("button", { name: "Save to inbox", exact: true }).click();
          await page.getByRole("alert").filter({ hasText: "service" }).first().waitFor();
          assert.equal(workspaceData(await snapshot()).inbox.length, 1);
          await nav("Accounts");
          await nav("Inbox");
          await notes.waitFor();
          assert((await notes.inputValue()).startsWith("Synthetic income note."));
        }
        await page.getByRole("button", { name: "Save to inbox", exact: true }).click();
        await page.getByRole("button", { name: "Review saved item", exact: true }).waitFor();
        let capturedState = await snapshot();
        assert.equal(
          workspaceData(capturedState).inbox.length,
          1,
          "Retry retains one capture identity",
        );
        const capturedId = workspaceData(capturedState).inbox[0].id;
        assert.equal(capturedState.entries.length, beforeCapture.entries.length);
        assert.equal(workspaceData(capturedState).inbox[0].documents.length, 1);
        await page.getByRole("button", { name: "Review saved item", exact: true }).click();
        const item = page.locator(".inbox-focused-item");
        const source = item
          .getByRole("navigation", { name: "Item sections", exact: true })
          .getByRole("button", { name: /^Source/ });
        await source.click();
        const download = page.waitForEvent("download");
        await item.getByRole("button", { name: "Download", exact: true }).click();
        assert.deepEqual(await downloadBytes(await download), attachment);
        await item.getByRole("button", { name: "Edit / link record", exact: true }).click();
        const editNotes = item.getByLabel("Inbox notes", { exact: true });
        await editNotes.fill("Unsent source edit retained across tools");
        await nav("Accounts");
        await page.goBack();
        await editNotes.waitFor();
        assert.equal(await editNotes.inputValue(), "Unsent source edit retained across tools");
        assert(await page.getByRole("button", { name: "Back to inbox", exact: true }).isDisabled());
        assert.deepEqual(
          await snapshot(),
          capturedState,
          "Restoring an editor cannot save its draft",
        );
        await page.setViewportSize({ width: 320, height: 800 });
        await editNotes.scrollIntoViewIfNeeded();
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await shot("source-retained-320");
        await page.setViewportSize({ width: 1280, height: 800 });
        // A source changed elsewhere must still block an old retained editor from overwriting it.
        const changedSource = applyCommand(capturedState, {
          id: "synthetic-source-update",
          expectedRevision: capturedState.revision,
          type: "workspace-change",
          payload: {
            kind: "intake",
            value: {
              ...workspaceData(capturedState).inbox[0],
              title: "Income note updated elsewhere",
            },
          },
        });
        if (local) {
          // Update this active slot in place, just as another tab would.
          await page.evaluate(async (state) => {
            const db = await new Promise((resolve, reject) => {
              const request = indexedDB.open("tillpool-v1", 1);
              request.onsuccess = () => resolve(request.result);
              request.onerror = () => reject(request.error);
            });
            await new Promise((resolve, reject) => {
              const tx = db.transaction(["datasets", "meta"], "readwrite");
              const active = tx.objectStore("meta").get("active");
              active.onsuccess = () =>
                tx.objectStore("datasets").put({ slotId: active.result, state });
              tx.oncomplete = resolve;
              tx.onabort = () => reject(tx.error);
            });
            db.close();
          }, changedSource);
        } else {
          await store.execute((await store.load()).slotId, {
            id: "synthetic-source-update",
            expectedRevision: capturedState.revision,
            type: "workspace-change",
            payload: {
              kind: "intake",
              value: {
                ...workspaceData(capturedState).inbox[0],
                title: "Income note updated elsewhere",
              },
            },
          });
        }
        await page.getByRole("button", { name: "Refresh records", exact: true }).click();
        await item
          .getByRole("alert")
          .filter({ hasText: "changed while you were editing" })
          .waitFor();
        assert.equal(await editNotes.inputValue(), "Unsent source edit retained across tools");
        assert(await item.getByRole("button", { name: "Save changes", exact: true }).isDisabled());
        await item.getByRole("button", { name: "Cancel editing", exact: true }).click();
        await item.getByRole("button", { name: "Edit / link record", exact: true }).click();
        assert.equal(
          await item.getByLabel("Inbox title", { exact: true }).inputValue(),
          "Income note updated elsewhere",
        );
        await editNotes.fill("Confirmed synthetic income note after review.");
        await item.getByRole("button", { name: "Save changes", exact: true }).click();
        await editNotes.waitFor({ state: "detached" });
        await item
          .getByText("Confirmed synthetic income note after review.", { exact: true })
          .waitFor();
        capturedState = await snapshot();
        await page.locator(".page-search-trigger:enabled").waitFor();
        await page.keyboard.press("Control+k");
        const finder = page.getByRole("dialog", { name: "All tools", exact: true });
        const searchTools = finder.getByLabel("Search tools and records", { exact: true });
        await searchTools.fill("income");
        await finder.locator(".record-search-result").first().waitFor();
        assert(await finder.getByRole("button", { name: /Record income/ }).count());
        await searchTools.press("Enter");
        await page.waitForURL((url) => url.searchParams.get("item") === capturedId);
        assert.equal(new URL(page.url()).searchParams.get("inboxDetail"), "source");
        assert.equal(await item.getByLabel("Inbox notes", { exact: true }).count(), 0);
        assert.deepEqual(await snapshot(), capturedState);
        await page.keyboard.press("Control+k");
        await searchTools.fill("Record a transfer");
        await searchTools.press("Enter");
        await page.waitForURL((url) => url.searchParams.get("page") === "transfer");
        await nav("Overview");
        assert.equal(await notes.inputValue(), "Separate unfinished Overview capture");
        await notes.fill("");
        await page.getByRole("button", { name: "Record expense", exact: true }).click();
        await page.getByLabel("Total amount (USD)", { exact: true }).fill("62.35");
        await page.getByLabel("Payee", { exact: true }).fill("Synthetic Grocery");
        await page.getByRole("button", { name: "Save expense", exact: true }).click();
        const feedback = page.locator('[aria-label="Saved entry"]');
        await feedback.getByRole("link", { name: "View entry", exact: true }).waitFor();
        assert.equal(await feedback.locator("details").getAttribute("open"), "");
        await page.locator(".sidebar").getByRole("link", { name: "Inbox", exact: true }).click();
        await page.getByRole("heading", { name: "Document inbox", exact: true }).waitFor();
        await page.waitForFunction(
          () => !document.querySelector('[aria-label="Saved entry"] details')?.open,
        );
        assert.equal(
          await feedback.getByRole("button", { name: "Correct entry", exact: true }).isVisible(),
          false,
        );
        await feedback.locator("summary").click();
        await feedback.getByRole("link", { name: "View entry", exact: true }).waitFor();
        assert((await feedback.locator("summary").innerText()).includes("Last saved"));
        await feedback.locator("summary").click();
        const intro = page.getByRole("complementary", {
          name: "Optional AI Secretary",
          exact: true,
        });
        if (local) {
          assert.equal(await intro.count(), 0);
          await go("page=settings&settingsSection=automation");
          await page.getByRole("heading", { name: "Preferences", exact: true }).waitFor();
          assert.equal(await page.getByText(/secretary/i).count(), 0);
          assert.equal(await page.title(), "Settings · Tillpool");
        } else {
          await intro.getByRole("link").click();
          await page.getByRole("heading", { name: "Document analysis", exact: true }).waitFor();
          assert.equal(new URL(page.url()).searchParams.get("settingsSection"), "automation");
          // Stub only synthetic analysis endpoints: no actual runner configuration/inference.
          let settings = defaultAgentSettings();
          let rejectSave = true;
          await page.route("**/api/analysis/settings", async (route) => {
            if (route.request().method() === "POST") {
              if (rejectSave) {
                rejectSave = false;
                return route.fulfill({
                  status: 503,
                  json: { error: "Synthetic save unavailable" },
                });
              }
              settings = route.request().postDataJSON();
            }
            await route.fulfill({ json: { settings, executable: "synthetic-runner" } });
          });
          await page.route("**/api/analysis/models", (route) =>
            route.fulfill({
              json: {
                runner: "codex",
                profile: "",
                models: [
                  {
                    id: "gpt-6-luna",
                    name: "Synthetic economy",
                    reasoningEfforts: ["medium", "high"],
                  },
                ],
              },
            }),
          );
          await page.route("**/api/analysis/check-runner", (route) =>
            route.fulfill({
              json: {
                settings,
                executable: "synthetic-runner",
                version: "synthetic-version",
              },
            }),
          );
          await page.reload();
          const runner = page.getByLabel("Host agent runner", { exact: true });
          await runner.selectOption("codex");
          const advanced = page.locator(".analysis-advanced");
          assert.equal(await advanced.getAttribute("open"), null);
          const save = page.getByRole("button", { name: "Save & check runner", exact: true });
          await save.scrollIntoViewIfNeeded();
          await inViewport(save);
          await save.click();
          await page
            .getByRole("status")
            .filter({ hasText: "Synthetic save unavailable" })
            .waitFor();
          assert.equal(await runner.inputValue(), "codex");
          await save.click();
          await page.getByRole("status").filter({ hasText: "Found synthetic-version" }).waitFor();
          await shot("runner-basic");
          await advanced.locator("summary").first().click();
          await page
            .getByLabel("Manual document review policy", { exact: true })
            .selectOption("custom");
          await advanced.locator("summary").first().click();
          await page.getByRole("button", { name: "Save analysis settings", exact: true }).click();
          await page.waitForFunction(() => document.querySelector(".analysis-advanced")?.open);
          assert.equal(
            await page.getByLabel("Manual document review model", { exact: true }).inputValue(),
            "",
          );
          await advanced.locator("summary").first().click();
          await save.click();
          await page.waitForFunction(() => document.querySelector(".analysis-advanced")?.open);
          assert.equal(settings.tasks.review.mode, "default");
          await page
            .getByLabel("Manual document review policy", { exact: true })
            .selectOption("default");
          await page.getByRole("button", { name: "Save analysis settings", exact: true }).click();
          await page
            .getByRole("status")
            .filter({ hasText: "Document analysis settings saved." })
            .waitFor();
        }
        // Add a retained synthetic answer, then inspect it without any financial write.
        let fixture = await snapshot();
        const expense = fixture.householdTransactions.at(-1);
        fixture = applyCommand(fixture, {
          id: "save-answer",
          expectedRevision: fixture.revision,
          type: "workspace-change",
          payload: {
            kind: "secretary-message",
            value: {
              id: "ux-answer",
              title: "Synthetic spending answer",
              body: "Recorded grocery spending was $62.35. Opening cash is separate.",
              status: "unread",
              needsReply: false,
              createdAt: `${day}T12:00:00.000Z`,
              links: [{ kind: "transaction", targetId: expense.id }],
              origin: {
                kind: "task",
                id: "synthetic-task",
                instructions: "Explain saved spending.",
                bookId: "household",
                matchText: "",
              },
            },
          },
        });
        if (local) await seedBrowser(page, fixture);
        else {
          const current = await store.load();
          await store.restore(fixture, current.slotId, current.state.revision);
        }
        for (const width of [1280, 1024, 760, 320]) {
          await page.setViewportSize({ width, height: 800 });
          await go("page=transactions&activity=all");
          const amount = page.locator(".transaction-row .transaction-amount").first();
          await amount.waitFor();
          await page.locator(".transaction-row").first().scrollIntoViewIfNeeded();
          await inViewport(amount);
          assert(
            await page.locator(".table-scroll").evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
          );
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          await shot(`transactions-${width}`);
          await go("page=inbox&inboxTab=messages&secretaryMessage=ux-answer");
          if (local) {
            await page.getByRole("heading", { name: "Document inbox", exact: true }).waitFor();
            assert.equal(await page.getByText(/secretary|synthetic spending answer/i).count(), 0);
            continue;
          }
          const selected = page.getByRole("article", { name: "Selected message", exact: true });
          await selected.waitFor();
          await page.waitForFunction(
            () => document.activeElement?.getAttribute("aria-label") === "Selected message",
          );
          const title = selected.getByRole("heading", {
            name: "Synthetic spending answer",
            exact: true,
          });
          await inViewport(title);
          await shot(`message-${width}`);
          await page.reload();
          await page.waitForFunction(
            () => document.activeElement?.getAttribute("aria-label") === "Selected message",
          );
          await inViewport(title);
        }
        if (local) {
          await go("page=overview");
          await page.getByRole("heading", { name: "Inbox", exact: true }).waitFor();
          assert.equal(await page.getByText(/secretary/i).count(), 0);
        }
        assert.deepEqual(await snapshot(), fixture);
        await page.setViewportSize({ width: 1280, height: 800 });
        await nav("Inbox");
        await page
          .locator(".inbox-heading-actions")
          .getByRole("button", { name: "Add notes or documents", exact: true })
          .click();
        assert.equal(await notes.inputValue(), "", "A saved capture starts with cleared fields");
        await notes.fill("Unsent note belongs only to this active workspace");
        await nav("Accounts");
        await nav("Inbox");
        await page
          .locator(".inbox-heading-actions")
          .getByRole("button", { name: "Add notes or documents", exact: true })
          .click();
        assert.equal(await notes.inputValue(), "Unsent note belongs only to this active workspace");
        if (local) {
          await page.evaluate(async (state) => {
            const db = await new Promise((resolve, reject) => {
              const request = indexedDB.open("tillpool-v1", 1);
              request.onsuccess = () => resolve(request.result);
              request.onerror = () => reject(request.error);
            });
            await new Promise((resolve, reject) => {
              const tx = db.transaction(["datasets", "meta"], "readwrite");
              tx.objectStore("datasets").put({ slotId: "synthetic-replacement-slot", state });
              tx.objectStore("meta").put("synthetic-replacement-slot", "active");
              tx.oncomplete = resolve;
              tx.onabort = () => reject(tx.error);
            });
            db.close();
          }, fixture);
        } else {
          const active = await store.load();
          await store.restore(fixture, active.slotId, active.state.revision);
        }
        await page.getByRole("button", { name: "Refresh records", exact: true }).click();
        await page
          .getByRole("status")
          .filter({ hasText: "The active workspace changed. Entry forms were reset" })
          .waitFor();
        await page
          .locator(".inbox-heading-actions")
          .getByRole("button", { name: "Add notes or documents", exact: true })
          .click();
        assert.equal(
          await notes.inputValue(),
          "",
          "A replacement workspace cannot inherit unsent text",
        );
        assert.deepEqual(errors, []);
        console.log(
          `${engine} ${mode}: setup/date, retained capture/files/source edits, stale edits, workspace isolation, record/tool search, save feedback, narrow transactions and edition-specific Secretary visibility passed`,
        );
      } catch (error) {
        await page.screenshot({
          path: join(evidence, `${engine}-${mode}-failure.png`),
          fullPage: true,
        });
        console.error(
          await page.locator('[role="alert"], :invalid').evaluateAll((elements) =>
            elements.map((element) => ({
              text: element.textContent?.slice(0, 300),
              message: element.validationMessage,
            })),
          ),
        );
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

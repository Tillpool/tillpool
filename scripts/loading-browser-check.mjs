// Cold loads, failed chunks and offline navigation on disposable synthetic records.
import assert from "node:assert/strict";
import { checkHosting } from "./check-hosting.mjs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, firefox } from "playwright";
import { SQLiteStore } from "../build/src/server/store.js";
import { startService } from "../build/src/server/runtime.js";
import { MemorySessions } from "../build/src/server/sessions.js";
import { localWorkspace, screenshotDirectory, seedBrowser } from "./browser-test-utils.mjs";

const evidence = await screenshotDirectory("loading");
const directory = await mkdtemp(join(tmpdir(), "tillpool-loading-check-"));
const store = new SQLiteStore(join(directory, "ledger.sqlite"));
await store.create({
  name: "Synthetic loading",
  mainBalance: "100",
  mainCardBalance: "0",
  people: [],
  businesses: [],
});
const original = await store.load();
const runtime = await startService({
  data: directory,
  webRoot: resolve("dist/web"),
  accessKey: "synthetic-loading-key",
  sessions: new MemorySessions(),
  cookieName: "tillpool_loading_check",
});
const base = `http://127.0.0.1:${runtime.port}`;
console.log(`Evidence ${evidence}`);
async function opened(page) {
  await page.locator(".content h1").waitFor();
  assert.equal(await page.getByRole("alert").count(), 0);
}
async function choose(page, label) {
  await page.getByRole("button", { name: /^All tools/ }).click();
  const finder = page.getByRole("dialog", { name: "All tools", exact: true });
  await finder.getByRole("textbox").fill(label);
  await finder.getByRole("button").filter({ hasText: label }).last().click();
}
async function capture(page, name) {
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 900 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: join(evidence, `${name}-${width}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}
async function mediaOpened(page) {
  await page.getByRole("heading", { name: "Storage & media", exact: true }).waitFor();
  await opened(page);
  assert.equal(
    await page.locator(".media-metrics").evaluate((el) => getComputedStyle(el).display),
    "grid",
  );
}
const moneyScreens = [
  ["Transactions", "transactions"],
  ["Accounts", "accounts"],
  ["Record income", "income"],
  ["Record an expense", "expense"],
  ["Reconcile", "reconciliation"],
];
async function moneyOpened(page, label) {
  await page.getByRole("heading", { name: label, exact: true }).waitFor();
  if (
    (label === "Record income" || label === "Record an expense") &&
    (await page.getByRole("heading", { name: "Choose a book", exact: true }).isVisible())
  )
    await page.getByLabel("Book", { exact: true }).selectOption("household");
  await opened(page);
  if (label === "Transactions") {
    await page.getByRole("heading", { name: "No transactions yet", exact: true }).waitFor();
    assert.equal(
      await page
        .locator(".transaction-primary-filters")
        .evaluate((el) => getComputedStyle(el).display),
      "grid",
    );
  } else if (label === "Accounts")
    assert.equal(
      await page
        .locator(".account-card-summary")
        .first()
        .evaluate((el) => getComputedStyle(el).display),
      "grid",
    );
  else if (label === "Record income")
    await page.getByLabel("Amount deposited (USD)", { exact: true }).waitFor();
  else if (label === "Record an expense")
    await page.getByLabel("Total amount (USD)", { exact: true }).waitFor();
  else await page.getByLabel("Statement ending balance (USD)", { exact: true }).waitFor();
}
try {
  await checkHosting([base], "dist", { offlineAssets: true });
  for (const [engine, type] of Object.entries({ chromium, firefox })) {
    const browser = await type.launch({ headless: true });
    try {
      for (const mode of ["service", "browser"]) {
        const context = await browser.newContext({
          serviceWorkers: "block",
          viewport: { width: 1280, height: 900 },
        });
        try {
          const page = await context.newPage(),
            errors = [],
            scripts = [];
          page.on("pageerror", (error) => errors.push(error.message));
          page.on("request", (request) => {
            if (request.resourceType() === "script") scripts.push(request.url());
          });
          const prefix = mode === "browser" ? "/local/" : "/";
          if (mode === "service") {
            let unlocks = 0;
            await page.route("**/api/login", async (route) => {
              unlocks++;
              await new Promise((resolve) => setTimeout(resolve, 150));
              await route.continue();
            });
            await page.goto(`${base}/?page=overview#key=synthetic-loading-key`);
            await opened(page);
            assert.equal(unlocks, 1);
            assert.equal(new URL(page.url()).hash, "");
          } else {
            await page.goto(base + prefix);
          }
          if (mode === "browser") {
            await seedBrowser(page, original.state);
            await page.reload();
          }
          await opened(page);
          for (const screen of ["tax", "media", ...moneyScreens.map(([, chunk]) => chunk)])
            assert(
              !scripts.some((url) => new RegExp(`/${screen}-[^/]+\\.js$`).test(url)),
              `${screen} screen must not load at startup`,
            );
          assert.equal(await page.locator('link[href*="/media-"]').count(), 0);
          assert.equal(
            await page.locator('link[href*="/transactions-"], link[href*="/accounts-"]').count(),
            0,
          );
          const summary = page.locator(".media-summary");
          assert.match(await summary.innerText(), /0 document originals · 0 B referenced files/);
          assert.equal(await summary.evaluate((el) => getComputedStyle(el).display), "flex");
          await capture(page, `${engine}-${mode}-overview`);
          let rejectTransactions = true;
          await page.route(/\/assets\/transactions-[^/]+\.js$/, (route) =>
            rejectTransactions ? route.abort() : route.continue(),
          );
          await choose(page, "Transactions");
          await page.getByRole("alert").filter({ hasText: "Could not open this page" }).waitFor();
          rejectTransactions = false;
          await page.getByRole("button", { name: "Try opening page again", exact: true }).click();
          await moneyOpened(page, "Transactions");
          for (const [label, chunk] of moneyScreens) {
            await choose(page, label);
            await moneyOpened(page, label);
            assert(
              scripts.some((url) => new RegExp(`/${chunk}-[^/]+\\.js$`).test(url)),
              `${label} screen must load on demand`,
            );
            await capture(page, `${engine}-${mode}-${label.replaceAll(" ", "-")}`);
            await page.reload();
            await moneyOpened(page, label);
            await choose(page, "Overview");
            await opened(page);
            await page.goBack();
            await moneyOpened(page, label);
            await page.goForward();
            await page.locator(".media-summary").waitFor();
          }
          let rejectMedia = true;
          await page.route(/\/assets\/media-[^/]+\.js$/, (route) =>
            rejectMedia ? route.abort() : route.continue(),
          );
          await summary.getByRole("link", { name: "Storage & media", exact: true }).click();
          await page.getByRole("alert").filter({ hasText: "Could not open this page" }).waitFor();
          rejectMedia = false;
          await page.getByRole("button", { name: "Try opening page again", exact: true }).click();
          await mediaOpened(page);
          assert(scripts.some((url) => /\/media-[^/]+\.js$/.test(url)));
          assert.equal(await page.locator('link[rel="stylesheet"][href*="/media-"]').count(), 1);
          await page.getByRole("button", { name: /^Media trash/ }).click();
          await page.getByText("No originals awaiting deletion.", { exact: false }).waitFor();
          await page.getByRole("button", { name: /^Deletion history/ }).click();
          await page
            .getByText("No originals have been permanently deleted.", { exact: true })
            .waitFor();
          await page.getByRole("button", { name: /^Library/ }).click();
          await page.getByLabel("Search documents", { exact: true }).fill("Synthetic missing file");
          await page.getByText("No documents match these filters.", { exact: false }).waitFor();
          await capture(page, `${engine}-${mode}-media`);
          await page.goBack();
          await page.locator(".media-summary").waitFor();
          await page.goForward();
          await mediaOpened(page);
          await page.reload();
          await mediaOpened(page);
          let rejectChunks = true;
          await page.route(/\/assets\/tax-[^/]+\.js$/, (route) =>
            rejectChunks ? route.abort() : route.continue(),
          );
          await choose(page, "Tax preparation");
          await page.getByRole("alert").filter({ hasText: "Could not open this page" }).waitFor();
          rejectChunks = false;
          await page.getByRole("button", { name: "Try opening page again", exact: true }).click();
          await page.getByRole("heading", { name: "Tax preparation", exact: true }).waitFor();
          await choose(page, "Budgets");
          await opened(page);
          await page.goBack();
          await page.getByRole("heading", { name: "Tax preparation", exact: true }).waitFor();
          await page.goForward();
          await opened(page);
          for (const label of [
            "Document inbox",
            "Cash forecast & goals",
            "Backup & restore",
            "Settings",
          ]) {
            await choose(page, label);
            await opened(page);
          }
          if (mode === "service") {
            // Settings opens from the loop above. An unsaved path survives a section change.
            const sections = page.getByRole("navigation", { name: "Settings sections" });
            const path = page.getByLabel("Server document directory", { exact: true });
            assert.equal(await path.count(), 0);
            await sections.getByRole("link", { name: "Storage & backups", exact: true }).click();
            await path.fill("/synthetic/unsaved-documents");
            await sections.getByRole("link", { name: "General", exact: true }).click();
            await path.waitFor({ state: "hidden" });
            await sections.getByRole("link", { name: "Storage & backups", exact: true }).click();
            await path.waitFor();
            assert.equal(await path.inputValue(), "/synthetic/unsaved-documents");
          }
          for (const width of [1280, 320]) {
            await page.setViewportSize({ width, height: 900 });
            assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
            await page.screenshot({
              path: join(evidence, `${engine}-${mode}-${width}.png`),
              fullPage: true,
            });
          }
          await page.reload();
          await opened(page);
          const actual =
            mode === "browser" ? await page.evaluate(localWorkspace) : await store.load();
          assert.deepEqual(actual.state, original.state);
          assert.deepEqual(errors, []);
          console.log(
            `${engine} ${browser.version()} ${mode}: cold startup, deferred money screens/styles, overview summary, transactions/media/tax failed-chunk retry, media controls/styles, navigation/history/reload and unchanged records at 1280/320px passed`,
          );
        } catch (error) {
          for (const p of context.pages()) {
            console.log(await p.locator("body").innerText());
            await p.screenshot({
              path: join(evidence, `${engine}-${mode}-failure.png`),
              fullPage: true,
            });
          }
          throw error;
        } finally {
          await context.close();
        }
      }
      const stale = await browser.newContext({ serviceWorkers: "block" });
      try {
        // An update can remove old chunks while a form is open. Saving must not need them.
        const page = await stale.newPage();
        await page.goto(`${base}/local/`);
        await seedBrowser(page, original.state);
        await page.goto(`${base}/local/?page=expense&book=household`);
        await page.getByLabel("Total amount (USD)", { exact: true }).fill("12.34");
        await page.getByLabel("Payee", { exact: true }).fill("Synthetic stale tab");
        await page.getByLabel("Category", { exact: true }).selectOption({ index: 1 });
        await page.route(/\/assets\/[^/]+\.js$/, (route) => route.abort());
        await page.getByRole("button", { name: "Save expense", exact: true }).click();
        await page
          .getByRole("button", { name: "Save expense", exact: true })
          .waitFor({ state: "hidden" });
        const { state } = await page.evaluate(localWorkspace);
        assert.deepEqual(
          state.householdTransactions.map((t) => [t.payee, t.cents]),
          [["Synthetic stale tab", "1234"]],
        );
        console.log(`${engine} browser: saving works after an update removes old chunks`);
      } finally {
        await stale.close();
      }
      const offline = await browser.newContext();
      try {
        const page = await offline.newPage(),
          errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(`${base}/local/`);
        await seedBrowser(page, original.state);
        await page.reload();
        await opened(page);
        await page.evaluate(async () => {
          await navigator.serviceWorker.ready;
        });
        await page.reload();
        await opened(page);
        await offline.setOffline(true);
        // These screens were never opened online in this profile.
        for (const [label] of moneyScreens) {
          await choose(page, label);
          await moneyOpened(page, label);
          await capture(page, `${engine}-offline-${label.replaceAll(" ", "-")}`);
          await page.reload();
          await moneyOpened(page, label);
        }
        for (const label of [
          "Tax preparation",
          "Storage & media",
          "Budgets",
          "Document inbox",
          "Cash forecast & goals",
          "Backup & restore",
          "Settings",
        ]) {
          await choose(page, label);
          if (label === "Storage & media") {
            await mediaOpened(page);
            await capture(page, `${engine}-offline-media`);
            await page.reload();
            await mediaOpened(page);
          } else await opened(page);
        }
        await page.reload();
        await opened(page);
        assert.deepEqual((await page.evaluate(localWorkspace)).state, original.state);
        assert.deepEqual(errors, []);
        console.log(
          `${engine} browser: unopened deferred screens and styles remain available offline, including reload`,
        );
      } finally {
        await offline.close();
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await runtime.close();
  store.close();
  await rm(directory, { recursive: true, force: true });
}

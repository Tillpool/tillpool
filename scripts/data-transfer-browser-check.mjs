// This harness accepts no live address, credentials or household data path.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, firefox } from "playwright";
import { appServer } from "../build/src/server/http.js";
import { SQLiteStore } from "../build/src/server/store.js";
import { DocumentStore } from "../build/src/server/documents.js";
import { RecoveryService } from "../build/src/server/recovery.js";
import { applyCommand, createState, accountBalance } from "../build/src/shared/domain.js";
import { remapRecoveryState } from "../build/src/shared/recovery.js";
import { canonical } from "../build/src/shared/validation.js";
import {
  downloadBytes,
  localWorkspace,
  readTar,
  screenshotDirectory,
  seedBrowser,
} from "./browser-test-utils.mjs";

const evidence = await screenshotDirectory("transfer");
const directory = await mkdtemp(join(tmpdir(), "tillpool-transfer-check-"));
const store = new SQLiteStore(join(directory, "ledger.sqlite"));
const documents = new DocumentStore(
  join(directory, "documents.json"),
  join(directory, "documents"),
);
const recovery = new RecoveryService(store, documents, directory);
const original = Buffer.alloc(2 * 1024 * 1024 + 123, 65);
const doc = {
  id: "synthetic-original",
  name: "Supporting résumé.txt",
  type: "text/plain",
  size: original.length,
  sha256: createHash("sha256").update(original).digest("hex"),
  location: "server",
  storageKey: "synthetic-original",
};
await documents.start(doc);
await documents.append(doc.id, 0, original);
await documents.finish(doc.id);
let fixture = createState(
  {
    name: "Synthetic transfer household ".padEnd(140, "x"),
    people: ["Alex", "Sam"],
    businesses: [{ name: "Studio", owner: "Alex", balance: "25", cardBalance: "0" }],
    mainBalance: "1000",
    mainCardBalance: "0",
  },
  "transfer-fixture",
  "2026-11-01T12:00:00.000Z",
);
fixture = applyCommand(fixture, {
  id: "intake-original",
  expectedRevision: fixture.revision,
  type: "workspace-change",
  payload: {
    kind: "intake",
    value: {
      id: "inbox",
      title: "Synthetic retained original",
      text: "Portable supporting notes",
      kind: "expense",
      bookId: "business-a",
      personId: "",
      documents: [doc],
      status: "archived",
      recordedAt: "2026-11-01T12:00:00.000Z",
      transactionIds: [],
    },
  },
});
const server = appServer(
  store,
  "synthetic-transfer-key",
  resolve("dist/web"),
  undefined,
  "tillpool_transfer_check",
  documents,
  recovery,
);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
const passphrase = "synthetic-transfer-passphrase";
const expense = (state, id, amount) =>
  applyCommand(state, {
    id,
    expectedRevision: state.revision,
    type: "personal-expense",
    payload: {
      date: "2026-11-01",
      amount,
      payee: "Synthetic purchase",
      category: "Groceries",
      fundingAccountId: "household.bank",
      memo: "Independent edit",
    },
  });

async function capture(page, name) {
  for (const width of [1100, 320]) {
    await page.setViewportSize({ width, height: 850 });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
      `${name} ${width}px overflow`,
    );
    await page.screenshot({ path: join(evidence, `${name}-${width}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1100, height: 850 });
}
async function exportBundle(page) {
  await page.getByLabel("Recovery passphrase", { exact: true }).fill(passphrase);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save complete recovery bundle", exact: true }).click();
  const result = await download;
  assert.match(result.suggestedFilename(), /^tillpool-\d{4}-\d{2}-\d{2}-r\d+\.tillrec$/);
  return downloadBytes(result);
}
async function verify(page, bundle) {
  await page.getByLabel("Complete recovery file", { exact: true }).setInputFiles({
    name: "synthetic.tillrec",
    mimeType: "application/octet-stream",
    buffer: bundle,
  });
  const panel = page
    .getByRole("heading", { name: "Restore a recovery bundle", exact: true })
    .locator("..");
  await panel.getByLabel("Backup passphrase", { exact: true }).fill(passphrase);
  await page.getByRole("button", { name: "Verify and preview", exact: true }).click();
  await page.getByRole("heading", { name: "Verified recovery preview", exact: true }).waitFor();
}
async function activate(page) {
  await page
    .getByRole("button", { name: "Confirm and activate restored workspace", exact: true })
    .click();
  await page.getByRole("status").filter({ hasText: "Recovery activated." }).first().waitFor();
}
async function openArchive(page, state) {
  const button = page.getByRole("button", { name: "Download open data archive", exact: true });
  assert.equal(await button.isDisabled(), true);
  await page
    .getByLabel(
      "I understand this archive is unencrypted and contains private financial data and documents.",
      { exact: true },
    )
    .check();
  const downloaded = page.waitForEvent("download");
  await button.click();
  const file = await downloaded;
  assert.match(file.suggestedFilename(), /\.tar$/);
  const files = readTar(await downloadBytes(file));
  assert.equal(canonical(JSON.parse(files.get("workspace.json").toString())), canonical(state));
  const manifest = JSON.parse(files.get("manifest.json").toString());
  assert.equal(manifest.members.length, files.size - 1);
  assert.equal(files.has("csv/transactions.csv"), true);
  for (const member of manifest.members) {
    assert.equal(files.get(member.path).length, member.size);
    assert.equal(createHash("sha256").update(files.get(member.path)).digest("hex"), member.sha256);
    if (member.kind === "document") {
      assert.equal(member.originalName, doc.name);
      assert.deepEqual(files.get(member.path), original);
    }
  }
  await page
    .getByText("Open data archive prepared for download. Keep it in private storage.", {
      exact: true,
    })
    .waitFor();
  assert.equal(await button.isDisabled(), true);
}

try {
  for (const [engine, browserType] of Object.entries({ chromium, firefox })) {
    const browser = await browserType.launch({ headless: true });
    const context = await browser.newContext({
      acceptDownloads: true,
      viewport: { width: 1100, height: 850 },
    });
    // Native OS dialogs are outside automated coverage; use bounded browser downloads.
    await context.addInitScript(() => {
      window.showSaveFilePicker = undefined;
    });
    const servicePage = await context.newPage(),
      browserPage = await context.newPage();
    const errors = [],
      browserApiCalls = [];
    for (const page of [servicePage, browserPage]) {
      page.setDefaultTimeout(20000);
      page.on("pageerror", (error) => errors.push(error.message));
    }
    browserPage.on("request", (request) => {
      if (new URL(request.url()).pathname.startsWith("/api/")) browserApiCalls.push(request.url());
    });
    try {
      const current = await store.load();
      await store.restore(fixture, current?.slotId ?? null, current?.state.revision ?? null);
      const login = await context.request.post(`${base}/api/login`, {
        headers: { Origin: base, "X-Tillpool-Request": "1" },
        data: { key: "synthetic-transfer-key" },
      });
      assert.equal(login.status(), 200);
      await servicePage.goto(`${base}/?page=imports`);
      await servicePage
        .getByRole("button", { name: "Backups & data transfer", exact: true })
        .click();
      await servicePage
        .getByRole("heading", { name: "Move between editions", exact: true })
        .waitFor();
      await servicePage
        .getByLabel("Where will you use the copy?", { exact: true })
        .selectOption("service");
      await servicePage.goBack();
      assert.equal(new URL(servicePage.url()).searchParams.get("page"), "imports");
      await servicePage.goForward();
      await servicePage.getByRole("link", { name: "Save a complete copy", exact: true }).focus();
      await servicePage.keyboard.press("Enter");
      assert.equal(
        await servicePage.evaluate(() => document.activeElement.id),
        "save-complete-copy",
      );
      await servicePage.getByRole("link", { name: "Restore a copy", exact: true }).click();
      assert.equal(
        await servicePage.evaluate(() => document.activeElement.id),
        "restore-complete-copy",
      );
      await servicePage.getByText("Steps for moving your workspace", { exact: true }).click();
      await servicePage
        .getByText("Open offline browser edition in a new tab", { exact: true })
        .waitFor();
      await servicePage.getByText("Steps for moving your workspace", { exact: true }).click();
      await capture(servicePage, `${engine}-service`);
      const serviceBundle = await exportBundle(servicePage);
      await openArchive(servicePage, fixture);
      await browserPage.goto(`${base}/local/?page=backup`);
      await verify(browserPage, serviceBundle);
      assert.equal(
        await browserPage
          .getByRole("table")
          .filter({ hasText: "Review the workspace switch" })
          .count(),
        1,
      );
      const emptyActive = await browserPage.evaluate(async () => {
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open("tillpool-v1", 1);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        try {
          return await new Promise((resolve, reject) => {
            const request = db.transaction("meta", "readonly").objectStore("meta").get("active");
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
        } finally {
          db.close();
        }
      });
      assert.equal(emptyActive, undefined);
      await capture(browserPage, `${engine}-browser-empty-preview`);
      await activate(browserPage);
      const moved = await browserPage.evaluate(localWorkspace);
      assert.equal(canonical(moved.state), canonical(remapRecoveryState(fixture, "browser")));
      await browserPage.reload();
      await openArchive(browserPage, moved.state);
      assert.equal(canonical((await store.load()).state), canonical(fixture));
      const localEdited = expense(moved.state, "browser-edit", "12.34");
      await seedBrowser(browserPage, localEdited);
      await browserPage.reload();
      const returnBundle = await exportBundle(browserPage);
      const active = await store.load();
      const serviceEdited = expense(active.state, "service-edit", "45.67");
      await store.execute(active.slotId, {
        id: "service-edit",
        expectedRevision: active.state.revision,
        type: "personal-expense",
        payload: {
          date: "2026-11-01",
          amount: "45.67",
          payee: "Synthetic purchase",
          category: "Groceries",
          fundingAccountId: "household.bank",
          memo: "Independent edit",
        },
      });
      assert.equal(localEdited.revision, serviceEdited.revision);
      await servicePage.reload();
      await verify(servicePage, returnBundle);
      await servicePage.getByText(/incoming copy does not contain 1 saved change/).waitFor();
      assert.equal(canonical((await store.load()).state), canonical(serviceEdited));
      await capture(servicePage, `${engine}-service-fork-preview`);
      await servicePage
        .getByRole("button", { name: "Discard preview", exact: true })
        .first()
        .click();
      assert.equal(canonical((await store.load()).state), canonical(serviceEdited));
      await verify(servicePage, returnBundle);
      await activate(servicePage);
      const returned = await store.load();
      assert.notEqual(returned.slotId, active.slotId);
      assert.equal(canonical(returned.state), canonical(remapRecoveryState(localEdited, "server")));
      assert.equal(accountBalance(returned.state, "household.bank"), 98766n);
      assert.deepEqual(await readFile(join(directory, "documents", `${doc.id}.blob`)), original);
      assert.ok((await store.workspaceHistory()).some((copy) => copy.slotId === active.slotId));
      assert.equal(
        canonical((await browserPage.evaluate(localWorkspace)).state),
        canonical(localEdited),
      );
      await servicePage.reload();
      await openArchive(servicePage, returned.state);
      assert.deepEqual(errors, []);
      assert.deepEqual(browserApiCalls, []);
      console.log(
        `${engine} ${browser.version()}: service → browser → service, verified originals, open archives/checksums, equal-revision fork warning, discard/activation, source preservation, reload, Back/Forward and 1100/320px layouts passed`,
      );
    } catch (error) {
      await servicePage
        .screenshot({ path: join(evidence, `${engine}-failure.png`), fullPage: true })
        .catch(() => {});
      console.error(`${engine} service: ${await servicePage.locator("body").innerText()}`);
      console.error(`${engine} browser: ${await browserPage.locator("body").innerText()}`);
      throw error;
    } finally {
      await context.close();
      await browser.close();
    }
  }
  console.log(`Data transfer screenshots: ${evidence}`);
} finally {
  recovery.close();
  server.close();
  await once(server, "close");
  store.close();
  await rm(directory, { recursive: true, force: true });
}

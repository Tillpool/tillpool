// No live URL, account, data directory or secret can be supplied to this harness.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, firefox } from "playwright";
import { appServer } from "../build/src/server/http.js";
import { SQLiteStore } from "../build/src/server/store.js";
import { DocumentStore } from "../build/src/server/documents.js";
import { RecoveryService, nativeRecoveryHash } from "../build/src/server/recovery.js";
import { exportRecovery } from "../build/src/shared/recovery.js";
import { createState, applyCommand, accountBalance } from "../build/src/shared/domain.js";
import { canonical } from "../build/src/shared/validation.js";
import { decryptBackup } from "../build/src/shared/backup.js";
import { rowStatus } from "../build/src/shared/imports.js";
import { localWorkspace, seedBrowser, readTar, downloadBytes } from "./browser-test-utils.mjs";

let fixture = createState(
  {
    name: "Synthetic monthly household",
    people: ["Alex", "Sam"],
    businesses: Array.from({ length: 4 }, (_, i) => ({
      name: `Studio ${i + 1}`,
      owner: "Alex",
      balance: i ? "0" : "1000",
      cardBalance: i ? "0" : "50",
    })),
    mainBalance: "2000",
    mainCardBalance: "0",
    openingDate: "2026-10-01",
  },
  "monthly-fixture",
  "2026-10-01T00:00:00Z",
);
const purchase = {
  bookId: "business-a",
  date: "2026-10-10",
  payee: "Synthetic tools",
  category: "Software subscriptions",
  total: "100",
  businessPercent: "100",
  memo: "October tools",
  fundingAccountId: "business-a.bank",
};
for (const command of [
  {
    id: "existing-income",
    type: "income",
    payload: {
      bookId: "business-a",
      date: "2026-10-05",
      payer: "Synthetic client",
      category: "Other business income",
      channel: "Other",
      gross: "1050",
      fees: "50",
      reference: "D1",
      memo: "October net deposit",
      destinationAccountId: "business-a.bank",
    },
  },
  { id: "existing-expense", type: "purchase", payload: purchase },
  {
    id: "existing-transfer",
    type: "transfer",
    payload: {
      bookId: "business-a",
      date: "2026-10-20",
      type: "card-payment",
      amount: "50",
      memo: "October card payment",
      fromAccountId: "business-a.bank",
      toAccountId: "business-a.card",
    },
  },
])
  fixture = applyCommand(fixture, { ...command, expectedRevision: fixture.revision });

const csv = [
  "Date,Description,Amount,ID",
  "2026-10-05,Synthetic client,1000,D1",
  "2026-10-10,Synthetic tools,-100,E1",
  "2026-10-15,Stationery,-30,N1",
  "2026-10-15,Separate supplies,-30,N2",
  "2026-10-20,Card payment,-50,T1",
  "2026-11-01,Synthetic following month,-20,NOV",
].join("\n");
const secret = "synthetic-recovery-passphrase";
const original = Buffer.from("Synthetic October supporting statement. Never household data.\n");
const emptyParts = [];
for await (const part of exportRecovery(
  fixture,
  secret,
  async () => {
    throw Error("Unexpected fixture document");
  },
  { hash: nativeRecoveryHash },
))
  emptyParts.push(Buffer.from(part));
const documentFreeBundle = Buffer.concat(emptyParts);
const directory = await mkdtemp(join(tmpdir(), "tillpool-monthly-check-"));
const evidence = await mkdtemp(join(tmpdir(), "tillpool-monthly-evidence-"));
const store = new SQLiteStore(join(directory, "ledger.sqlite"));
const documents = new DocumentStore(
  join(directory, "document-storage.json"),
  join(directory, "documents"),
);
const recovery = new RecoveryService(store, documents, directory);
await store.restore(fixture, null, null);
const server = appServer(
  store,
  "synthetic-monthly-key",
  resolve("dist/web"),
  undefined,
  "tillpool_monthly_check",
  documents,
  recovery,
);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;

async function capture(page, name) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(
    await page.locator(".monthly-review-totals dd").evaluateAll((values) =>
      values.every((value) => {
        const range = document.createRange();
        range.selectNodeContents(value);
        const rectangles = [...range.getClientRects()];
        return rectangles.length > 0 && rectangles.every((r) => r.top === rectangles[0].top);
      }),
    ),
    true,
    "Monthly money amounts must retain their cents on one line.",
  );
  await page.screenshot({ path: join(evidence, name + ".png"), fullPage: true });
}
async function upload(page, account, name, contents) {
  await page.getByRole("heading", { name: "Bank statement import", exact: true }).waitFor();
  if (!(await page.getByLabel("Statement file (CSV / TSV)", { exact: true }).isVisible()))
    await page.getByRole("button", { name: "Import CSV / TSV", exact: true }).click();
  await page.getByLabel("Import into account", { exact: true }).selectOption(account);
  await page
    .getByLabel("Statement file (CSV / TSV)", { exact: true })
    .setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(contents) });
  await page.getByRole("button", { name: "Save file for review", exact: true }).click();
  await page.getByRole("heading", { name, exact: true }).waitFor();
}
async function review(page, description, choice) {
  const row = page
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name: description, exact: false }) });
  await row.getByRole("button", { name: "Review row", exact: true }).click();
  await page.getByLabel("Row action", { exact: true }).selectOption(choice);
  if (choice === "skip")
    await page
      .getByLabel("Skip reason", { exact: true })
      .fill("Synthetic overlapping or unsupported evidence retained; no new posting.");
  await page.getByRole("button", { name: "Add to review", exact: true }).click();
}

async function monthlyFlow(page, context, mode, engine) {
  const prefix = mode === "browser" ? "/local/" : "/";
  const go = (query) => page.goto(`${base}${prefix}?${query}`);
  const snapshot = () => (mode === "service" ? store.load() : page.evaluate(localWorkspace));
  await go("page=monthly-review&book=business-a&from=2026-10-01");
  await page.getByRole("link", { name: "Unresolved import rows (0)", exact: true }).click();
  await upload(page, "business-a.bank", "october-bank.csv", csv);
  const importUrl = new URL(page.url());
  assert.equal(importUrl.searchParams.get("from"), "2026-10-01");
  assert.equal(importUrl.searchParams.get("through"), "2026-10-31");
  assert.equal(importUrl.searchParams.get("book"), "business-a");
  await page.getByText("0 of 5 rows resolved", { exact: true }).waitFor();
  assert.equal(await page.getByRole("rowheader", { name: /Synthetic following month/ }).count(), 0);
  await page.getByRole("link", { name: "Back to monthly review", exact: true }).click();
  await page.getByRole("link", { name: "Unresolved import rows (5)", exact: true }).click();
  await page.getByRole("heading", { name: "october-bank.csv", exact: true }).waitFor();
  assert.equal((await snapshot()).state.purchases.length, 1);
  await review(page, "Synthetic client", "match");
  await review(page, "Synthetic tools", "match");
  await review(page, "Stationery", "purchase");
  await review(page, "Separate supplies", "purchase");
  await review(page, "Card payment", "match");
  await page.setViewportSize({ width: 320, height: 800 });
  await capture(page, `${engine}-${mode}-staged-import`);
  const beforeImport = await snapshot();
  if (mode === "service") {
    // Interrupt before dispatch, then after commit but before the response arrives.
    const interruptBefore = (route) => route.abort("failed");
    await page.route("**/api/command", interruptBefore);
    const beforeFailure = page.waitForEvent("requestfailed", {
      predicate: (r) => r.url().endsWith("/api/command"),
    });
    await page.getByRole("button", { name: "Save reviewed rows", exact: true }).click();
    await beforeFailure;
    await page
      .getByRole("alert")
      .filter({ hasText: /Could not reach the service/ })
      .waitFor();
    assert.equal(canonical((await snapshot()).state), canonical(beforeImport.state));
    await page.unroute("**/api/command", interruptBefore);
    const interruptAfter = async (route) => {
      await route.fetch();
      await route.abort("failed");
    };
    await page.route("**/api/command", interruptAfter);
    const afterFailure = page.waitForEvent("requestfailed", {
      predicate: (r) => r.url().endsWith("/api/command"),
    });
    await page.getByRole("button", { name: "Save reviewed rows", exact: true }).click();
    await afterFailure;
    await page
      .getByRole("alert")
      .filter({ hasText: /Could not reach the service/ })
      .waitFor();
    assert.equal((await snapshot()).state.purchases.length, 3);
    await page.unroute("**/api/command", interruptAfter);
  }
  await page.getByRole("button", { name: "Save reviewed rows", exact: true }).click();
  await page
    .getByRole("button", { name: "Save reviewed rows", exact: true })
    .waitFor({ state: "hidden" });
  let current = await snapshot();
  assert.equal(current.state.purchases.length, 3);
  assert.equal(current.state.incomes.length, 1);
  assert.equal(current.state.transfers.length, 1);
  assert.equal(accountBalance(current.state, "business-a.bank"), 179000n);
  await page.getByRole("link", { name: "Reconcile this account", exact: true }).click();
  assert.equal(
    await page.getByLabel("Statement ending date", { exact: true }).inputValue(),
    "2026-10-31",
  );
  await page.goBack();
  await page.getByText("5 of 5 rows resolved", { exact: true }).waitFor();
  await page.getByRole("link", { name: "Clear review filters", exact: true }).click();
  await page.getByRole("rowheader", { name: /Synthetic following month/ }).waitFor();
  const revision = current.state.revision;
  await upload(page, "business-a.bank", "october-bank.csv", csv);
  current = await snapshot();
  assert.equal(current.state.revision, revision);
  assert.equal(current.state.imports.length, 1);
  await upload(
    page,
    "business-a.bank",
    "october-overlap.csv",
    [
      "Date,Description,Amount,ID,Currency",
      "2026-10-05,Repeated deposit,1000,D1,USD",
      "2026-10-10,Conflicting tools,-101,E1,USD",
      "2026-10-16,Foreign row,10,X1,EUR",
    ].join("\n"),
  );
  current = await snapshot();
  const overlap = current.state.imports.at(-1);
  assert.deepEqual(
    overlap.rows.map((r) => rowStatus(current.state, overlap, r).kind),
    ["duplicate", "conflict", "rejected"],
  );
  for (const description of ["Repeated deposit", "Conflicting tools", "Foreign row"])
    await review(page, description, "skip");
  await page.getByRole("button", { name: "Save reviewed rows", exact: true }).click();
  await page
    .getByRole("button", { name: "Save reviewed rows", exact: true })
    .waitFor({ state: "hidden" });
  assert.equal(accountBalance((await snapshot()).state, "business-a.bank"), 179000n);
  await go("page=imports&view=bank&account=business-a.card");
  await upload(
    page,
    "business-a.card",
    "october-card.csv",
    "Date,Description,Amount,ID\n2026-10-20,Card payment,-50,C1",
  );
  await review(page, "Card payment", "match");
  await page.getByRole("button", { name: "Save reviewed rows", exact: true }).click();
  await page
    .getByRole("button", { name: "Save reviewed rows", exact: true })
    .waitFor({ state: "hidden" });
  assert.equal((await snapshot()).state.transfers.length, 1);

  // A link to an unavailable account must still let the user choose another one.
  await go("page=reconcile&account=synthetic-missing.bank&through=2026-10-31");
  await page.getByText("The account in this link is unavailable.", { exact: false }).waitFor();
  await page.getByLabel("Account", { exact: true }).selectOption("business-a.bank");
  await page.getByRole("button", { name: "Mark all cleared", exact: true }).waitFor();

  for (const [account, balance] of [
    ["business-a.bank", "1790"],
    ["business-a.card", "0"],
  ]) {
    await go(`page=reconcile&account=${account}&through=2026-10-31`);
    await page
      .getByLabel("Statement ending balance (USD)", { exact: true })
      .fill(account.endsWith("bank") ? "1795" : "1");
    await page.getByRole("button", { name: "Mark all cleared", exact: true }).click();
    assert.equal(
      await page.getByRole("button", { name: "Complete reconciliation", exact: true }).isDisabled(),
      true,
    );
    await capture(page, `${engine}-${mode}-${account.split(".")[1]}-residual`);
    await page.getByLabel("Statement ending balance (USD)", { exact: true }).fill(balance);
    await page.getByRole("button", { name: "Complete reconciliation", exact: true }).click();
    await page.getByRole("button", { name: "View cleared entries", exact: true }).waitFor();
  }
  current = await snapshot();
  assert.equal(current.state.reconciliations.length, 2);
  assert.equal(accountBalance(current.state, "business-a.card"), 0n);

  await go("page=inbox");
  await page
    .getByLabel("Notes or pasted text", { exact: true })
    .fill("Synthetic October source evidence");
  await page
    .getByLabel("Choose inbox attachments", { exact: true })
    .setInputFiles({ name: "synthetic-october.txt", mimeType: "text/plain", buffer: original });
  await page.getByRole("button", { name: "Save to inbox", exact: true }).click();
  await page.getByText(/Saved .+ to the inbox\./).waitFor();
  assert.equal(
    (await snapshot()).state.workspaceChanges.filter((c) => c.type === "intake").length,
    1,
  );
  await go("page=monthly-review&book=business-a&from=2026-10-01");
  await page.getByLabel("Review notes", { exact: true }).waitFor();
  await page.setViewportSize({ width: 1100, height: 850 });
  const checklist = page.getByRole("checkbox");
  assert.equal(await checklist.count(), 4);
  for (const check of await checklist.all()) {
    await check.focus();
    await page.keyboard.press("Space");
    assert.equal(await check.isChecked(), true);
    assert.equal(
      await check.evaluate((e) => document.activeElement === e && e.matches(":focus-visible")),
      true,
    );
  }
  await page.keyboard.press("Tab");
  assert.equal(
    await page
      .getByLabel("Review notes", { exact: true })
      .evaluate((e) => e === document.activeElement),
    true,
  );
  await page
    .getByLabel("Review notes", { exact: true })
    .fill("Synthetic October reconciled; independent sources retained.");
  await capture(page, `${engine}-${mode}-monthly-desktop`);
  const beforeReview = await snapshot();
  if (mode === "service") {
    await context.clearCookies();
    await page.getByRole("button", { name: "Save checklist", exact: true }).click();
    const unlock = page.getByRole("dialog", { name: "Unlock service", exact: true });
    await unlock.waitFor();
    await unlock.getByLabel("Service access key", { exact: true }).fill("synthetic-monthly-key");
    await unlock.getByRole("button", { name: "Unlock workspace", exact: true }).click();
    await unlock.waitFor({ state: "hidden" });
    assert.equal(canonical((await snapshot()).state), canonical(beforeReview.state));
    assert.match(
      await page.getByLabel("Review notes", { exact: true }).inputValue(),
      /independent sources retained/,
    );
    for (const check of await checklist.all()) assert.equal(await check.isChecked(), true);
  }
  if (mode === "browser") {
    // Deterministic browser storage failures without exhausting a host/profile.
    for (const failure of ["quota", "abort"]) {
      await page.evaluate((failure) => {
        window.monthlyStorageFailure = "";
        const originalPut = IDBObjectStore.prototype.put;
        window.monthlyRestorePut = () => {
          IDBObjectStore.prototype.put = originalPut;
        };
        IDBObjectStore.prototype.put = function (...args) {
          if (this.name === "datasets") {
            window.monthlyStorageFailure = failure;
            if (failure === "quota")
              throw new DOMException("Synthetic quota exceeded", "QuotaExceededError");
            const result = Reflect.apply(originalPut, this, args);
            this.transaction.abort();
            return result;
          }
          return Reflect.apply(originalPut, this, args);
        };
      }, failure);
      await page.getByRole("button", { name: "Save checklist", exact: true }).click();
      await page.waitForFunction((failure) => window.monthlyStorageFailure === failure, failure);
      await page
        .getByRole("alert")
        .filter({ hasText: /quota|abort|IDBTransaction/i })
        .waitFor();
      await page.evaluate(() => window.monthlyRestorePut());
      assert.equal(canonical((await snapshot()).state), canonical(beforeReview.state));
      assert.match(
        await page.getByLabel("Review notes", { exact: true }).inputValue(),
        /independent sources retained/,
      );
    }
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await context.setOffline(true);
  }
  await page.getByRole("button", { name: "Save checklist", exact: true }).click();
  await page.getByText(/Saved\./, { exact: true }).waitFor();
  await page.getByRole("button", { name: "Close month", exact: true }).click();
  await page.getByRole("heading", { name: "Month closed", exact: true }).waitFor();
  current = await snapshot();
  assert.throws(
    () =>
      applyCommand(current.state, {
        id: "closed-attempt",
        expectedRevision: current.state.revision,
        type: "purchase",
        payload: { ...purchase, total: "1", date: "2026-10-25" },
      }),
    /closed/i,
  );
  await page.reload();
  await page.getByRole("heading", { name: "Month closed", exact: true }).waitFor();
  await page.getByLabel("Reason for reopening", { exact: true }).fill("Synthetic review drill");
  await page.getByRole("button", { name: "Reopen month", exact: true }).click();
  await page.getByRole("button", { name: "Close month", exact: true }).waitFor();
  await page.getByRole("button", { name: "Close month", exact: true }).click();
  await page.getByRole("heading", { name: "Month closed", exact: true }).waitFor();
  if (mode === "browser") await context.setOffline(false);
  await page.setViewportSize({ width: 320, height: 800 });
  await capture(page, `${engine}-${mode}-monthly-closed`);

  await go("page=year-end&year=2026&book=business-a");
  const accountantDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download accountant archive", exact: true }).click();
  const reports = readTar(await downloadBytes(await accountantDownload));
  assert.match(reports.get("transactions.csv").toString(), /Stationery/);
  assert.match(reports.get("evidence-manifest.csv").toString(), /D1/);
  const checkpoint = await snapshot();
  await recoveryFlow(page, mode, snapshot, checkpoint);
}

async function recoveryFlow(page, mode, snapshot, checkpoint) {
  await page.goto(`${base}${mode === "browser" ? "/local/" : "/"}?page=backup`);
  await page.getByText("Ledger-only backups (.tillpool)", { exact: true }).click();
  await page.getByLabel("New backup passphrase", { exact: true }).fill(secret);
  const ledgerDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download encrypted backup", exact: true }).click();
  const ledger = await downloadBytes(await ledgerDownload);
  assert.equal(
    canonical(await decryptBackup(ledger.toString(), secret)),
    canonical(checkpoint.state),
  );
  await page.getByLabel("Recovery passphrase", { exact: true }).fill(secret);
  const completeDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save complete recovery bundle", exact: true }).click();
  const bundle = await downloadBytes(await completeDownload);
  const ref = checkpoint.state.workspaceChanges.find((c) => c.type === "intake").value.documents[0];
  // Remove only this disposable original. Activation must reconstruct its exact bytes.
  if (mode === "service") {
    await rm(join(directory, "documents", `${ref.id}.blob`));
    await rm(join(directory, "documents", `${ref.id}.json`));
  } else
    await page.evaluate(async (id) => {
      const db = await new Promise((resolve, reject) => {
        const r = indexedDB.open("tillpool-documents-v1", 1);
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
      await new Promise((resolve, reject) => {
        const t = db.transaction("files", "readwrite");
        t.objectStore("files").delete(id);
        t.oncomplete = resolve;
        t.onabort = () => reject(t.error);
      });
      db.close();
    }, ref.id);
  await page.getByLabel("Complete recovery file", { exact: true }).setInputFiles({
    name: "synthetic.tillrec",
    mimeType: "application/octet-stream",
    buffer: bundle,
  });
  const restorePanel = page
    .getByRole("heading", { name: "Restore a recovery bundle", exact: true })
    .locator("..");
  await restorePanel
    .getByLabel("Backup passphrase", { exact: true })
    .fill("synthetic-wrong-passphrase");
  await page.getByRole("button", { name: "Verify and preview", exact: true }).click();
  await page
    .getByRole("alert")
    .filter({ hasText: /passphrase|decrypt|password|corrupt/i })
    .first()
    .waitFor();
  assert.equal(canonical((await snapshot()).state), canonical(checkpoint.state));
  const damaged = Buffer.from(bundle);
  damaged[damaged.length - 10] ^= 1;
  await page.getByLabel("Complete recovery file", { exact: true }).setInputFiles({
    name: "damaged.tillrec",
    mimeType: "application/octet-stream",
    buffer: damaged,
  });
  await restorePanel.getByLabel("Backup passphrase", { exact: true }).fill(secret);
  await page.getByRole("button", { name: "Verify and preview", exact: true }).click();
  await page
    .getByRole("alert")
    .filter({ hasText: /unlock recovery bundle|integrity|corrupt/i })
    .first()
    .waitFor();
  assert.equal((await snapshot()).slotId, checkpoint.slotId);
  await page.getByLabel("Complete recovery file", { exact: true }).setInputFiles({
    name: "synthetic.tillrec",
    mimeType: "application/octet-stream",
    buffer: bundle,
  });
  await page.evaluate(() => {
    Object.defineProperty(navigator.storage, "getDirectory", {
      configurable: true,
      value: undefined,
    });
  });
  await restorePanel.getByLabel("Backup passphrase", { exact: true }).fill(secret);
  await page.getByRole("button", { name: "Verify and preview", exact: true }).click();
  await page
    .getByRole("alert")
    .filter({ hasText: /requires browser private file storage/ })
    .first()
    .waitFor();
  assert.equal(canonical((await snapshot()).state), canonical(checkpoint.state));
  await page.getByLabel("Complete recovery file", { exact: true }).setInputFiles({
    name: "no-documents.tillrec",
    mimeType: "application/octet-stream",
    buffer: documentFreeBundle,
  });
  await restorePanel.getByLabel("Backup passphrase", { exact: true }).fill(secret);
  await page.getByRole("button", { name: "Verify and preview", exact: true }).click();
  await page.getByRole("heading", { name: "Verified recovery preview", exact: true }).waitFor();
  await page.getByRole("button", { name: "Discard preview", exact: true }).first().click();
  await page.evaluate(() => {
    delete navigator.storage.getDirectory;
  });
  await page.getByLabel("Complete recovery file", { exact: true }).setInputFiles({
    name: "synthetic.tillrec",
    mimeType: "application/octet-stream",
    buffer: bundle,
  });
  await restorePanel.getByLabel("Backup passphrase", { exact: true }).fill(secret);
  await page.getByRole("button", { name: "Verify and preview", exact: true }).click();
  await page.getByRole("heading", { name: "Verified recovery preview", exact: true }).waitFor();
  const active = await snapshot();
  const changedCommand = {
    id: "external-review-change",
    expectedRevision: active.state.revision,
    type: "finance-change",
    payload: {
      kind: "month-review",
      value: {
        id: "external-review-change",
        bookId: "household",
        month: "2026-10",
        checks: [],
        note: "Synthetic second-tab edit",
        recordedAt: "2026-10-30T12:00:00.000Z",
      },
    },
  };
  if (mode === "service") await store.execute(active.slotId, changedCommand);
  else await seedBrowser(page, applyCommand(active.state, changedCommand));
  await page.getByRole("button", { name: "Refresh records", exact: true }).click();
  await page.getByText(/Active records changed after this preview/).waitFor();
  assert.equal(
    await page
      .getByRole("button", { name: "Confirm and activate restored workspace", exact: true })
      .isDisabled(),
    true,
  );
  await page.getByRole("button", { name: "Discard preview", exact: true }).first().click();
  assert.equal((await snapshot()).slotId, checkpoint.slotId);
  await restorePanel.getByLabel("Backup passphrase", { exact: true }).fill(secret);
  await page.getByRole("button", { name: "Verify and preview", exact: true }).click();
  await page.getByRole("heading", { name: "Verified recovery preview", exact: true }).waitFor();
  await page
    .getByRole("button", { name: "Confirm and activate restored workspace", exact: true })
    .click();
  await page
    .getByText(/Recovery activated\./, { exact: true })
    .first()
    .waitFor();
  const restored = await snapshot();
  assert.notEqual(restored.slotId, checkpoint.slotId);
  assert.equal(canonical(restored.state), canonical(checkpoint.state));
  if (mode === "service")
    assert.deepEqual(await readFile(join(directory, "documents", `${ref.id}.blob`)), original);
  else
    assert.deepEqual(
      Buffer.from(
        await page.evaluate(async (id) => {
          const db = await new Promise((resolve, reject) => {
            const r = indexedDB.open("tillpool-documents-v1", 1);
            r.onsuccess = () => resolve(r.result);
            r.onerror = () => reject(r.error);
          });
          const file = await new Promise((resolve, reject) => {
            const r = db.transaction("files").objectStore("files").get(id);
            r.onsuccess = () => resolve(r.result);
            r.onerror = () => reject(r.error);
          });
          db.close();
          return [...new Uint8Array(await file.arrayBuffer())];
        }, ref.id),
      ),
      original,
    );
}

try {
  for (const [engine, browserType] of Object.entries({ chromium, firefox })) {
    const browser = await browserType.launch({ headless: true });
    try {
      for (const mode of ["service", "browser"]) {
        const context = await browser.newContext({
          viewport: { width: 1100, height: 850 },
          acceptDownloads: true,
        });
        // OS save dialogs are outside automation; exercise the supported download fallback.
        await context.addInitScript(() => {
          window.showSaveFilePicker = undefined;
        });
        const page = await context.newPage();
        page.setDefaultTimeout(15000);
        const errors = [];
        const financialRequests = [];
        page.on("pageerror", (e) => errors.push(e.message));
        page.on("request", (r) => {
          if (mode === "browser" && new URL(r.url()).pathname.startsWith("/api/"))
            financialRequests.push(r.url());
        });
        try {
          if (mode === "service") {
            const current = await store.load();
            await store.restore(fixture, current.slotId, current.state.revision);
            const login = await context.request.post(`${base}/api/login`, {
              headers: { Origin: base, "X-Tillpool-Request": "1" },
              data: { key: "synthetic-monthly-key" },
            });
            assert.equal(login.status(), 200);
          }
          await page.goto(base + (mode === "browser" ? "/local/" : "/"));
          if (mode === "browser") await seedBrowser(page, fixture);
          await monthlyFlow(page, context, mode, engine);
          assert.deepEqual(errors, []);
          assert.deepEqual(financialRequests, []);
          console.log(
            `${engine} ${browser.version()} ${mode}: monthly import/retry/deduplication, transfer matching, exact reconciliation, keyboard checklist, close/reopen, exports and complete restore passed`,
          );
        } catch (error) {
          await context.setOffline(false);
          console.error(`${engine} ${mode}: ${await page.locator("body").innerText()}`);
          await page.screenshot({
            path: join(evidence, `${engine}-${mode}-failure.png`),
            fullPage: true,
          });
          console.error(`Failure screenshot: ${evidence}`);
          throw error;
        } finally {
          await context.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
  console.log(`Monthly screenshots: ${evidence}`);
} finally {
  recovery.close();
  server.close();
  await once(server, "close");
  store.close();
  await rm(directory, { recursive: true, force: true });
}

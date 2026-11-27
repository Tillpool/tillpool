// Read-only inspection of retained messages against disposable synthetic records.
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { once } from "node:events";
import { chromium, firefox } from "playwright";
import { SQLiteStore } from "../build/src/server/store.js";
import { appServer } from "../build/src/server/http.js";
import { applyCommand } from "../build/src/shared/domain.js";
import { secretaryAdviceFixture } from "../build/test/support/secretary-advice-fixture.js";
import { seedBrowser, localWorkspace } from "./browser-test-utils.mjs";

const dir = await mkdtemp(join(tmpdir(), "tillpool-secretary-references-"));
console.log(`Evidence ${dir}`);
let initial = secretaryAdviceFixture();
const apply = (id, type, payload) => {
  initial = applyCommand(initial, { id, type, payload, expectedRevision: initial.revision });
};
const item = {
  id: "synthetic-source",
  title: '<img src=x onerror="alert(1)"> & Synthetic receipt with a long descriptive source title',
  text: "Synthetic receipt retained for reference navigation.",
  kind: "expense",
  bookId: "household",
  personId: "",
  documents: [],
  status: "new",
  transactionIds: [],
  recordedAt: "2026-10-02T12:00:00.000Z",
};
apply("save-source", "workspace-change", { kind: "intake", value: item });
function message(id, title, links) {
  apply(`save-${id}`, "workspace-change", {
    kind: "secretary-message",
    value: {
      id,
      title,
      body: "Synthetic retained explanation. Inspect the named references below.",
      status: "unread",
      needsReply: false,
      createdAt: "2026-11-02T12:00:00.000Z",
      links,
      origin: {
        kind: "task",
        id: `task-${id}`,
        instructions: "Explain these records.",
        bookId: "",
        matchText: "",
      },
    },
  });
}
message("spending", "Synthetic spending references", [
  { kind: "transaction", targetId: "purchase" },
  { kind: "transaction", targetId: "refund" },
  { kind: "tool", targetId: "accounts" },
]);
message("retained", "Synthetic retained references", [
  { kind: "transaction", targetId: "later" },
  { kind: "inbox", targetId: item.id },
]);
message("missing", "Synthetic unavailable references", [
  { kind: "transaction", targetId: "missing-transaction" },
  { kind: "inbox", targetId: "missing-source" },
]);
message("empty", "Synthetic message without references", []);
// Source disposition changes after the explanation was saved.
apply("void-source-expense", "void", {
  targetId: "later",
  reason: "Synthetic correction after the explanation",
  recordedAt: "2026-11-03T00:00:00.000Z",
});
apply("archive-source", "workspace-change", {
  kind: "intake",
  value: { ...item, status: "archived" },
});
const store = new SQLiteStore(join(dir, "ledger.sqlite"));
await store.restore(initial, null, null);
const server = appServer(
  store,
  "synthetic-reference-key",
  resolve("dist/web"),
  undefined,
  "tillpool_reference_browser",
);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
const messageUrl = (id, local) =>
  `${base}${local ? "/local/" : "/"}?page=inbox&inboxTab=messages&secretaryMessage=${id}`;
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
    const browser = await type.launch({ headless: true });
    try {
      for (const local of [false, true]) {
        const mode = local ? "browser-only" : "service";
        const context = await browser.newContext();
        try {
          const page = await context.newPage(),
            errors = [];
          page.setDefaultTimeout(15000);
          page.on("pageerror", (error) => errors.push(error.message));
          if (local) {
            await page.goto(base + "/local/");
            await page.getByLabel("Household name", { exact: true }).waitFor();
            await seedBrowser(page, initial);
          } else {
            const login = await context.request.post(base + "/api/login", {
              headers: { Origin: base, "X-Tillpool-Request": "1" },
              data: { key: "synthetic-reference-key" },
            });
            assert(login.ok());
          }
          await page.goto(messageUrl("spending", local));
          const refs = page.getByRole("region", { name: "Message references", exact: true });
          await refs.waitFor();
          assert.equal(await refs.getByRole("listitem").count(), 3);
          const purchase = refs.getByRole("listitem").filter({ hasText: "Synthetic hosting" });
          assert.match(await purchase.innerText(), /Full transaction amount: \$80\.01/);
          assert.match(await purchase.innerText(), /Synthetic advice household · Synthetic studio/);
          assert.match(await purchase.innerText(), /2026-10-02/);
          assert.match(await refs.innerText(), /Full transaction amount: −\$10\.00/);
          await shot(page, `${engine}-${mode}-spending`);
          // Exercise exact navigation with keyboard activation at the narrow width.
          await page.setViewportSize({ width: 320, height: 900 });
          const link = refs.getByRole("link", {
            name: "View transaction: Synthetic hosting",
            exact: true,
          });
          await link.focus();
          await page.keyboard.press("Enter");
          await page.getByRole("heading", { name: "Synthetic hosting", exact: true }).waitFor();
          assert.equal(new URL(page.url()).searchParams.get("record"), "purchase");
          assert.equal(new URL(page.url()).searchParams.get("activity"), "all");
          await page.goBack();
          await refs.waitFor();
          await page.goForward();
          await page.getByRole("heading", { name: "Synthetic hosting", exact: true }).waitFor();
          await page.goBack();
          await refs.getByRole("link", { name: "Accounts", exact: true }).click();
          await page.getByRole("heading", { name: "Accounts", exact: true }).waitFor();
          assert.equal(new URL(page.url()).searchParams.get("page"), "accounts");
          await page.goBack();
          await page.reload();
          await refs.waitFor();
          assert.equal(new URL(page.url()).searchParams.get("secretaryMessage"), "spending");

          await page.goto(messageUrl("retained", local));
          await refs.waitFor();
          assert.match(await refs.innerText(), /Voided · Personal expense · 2026-11-01/);
          assert.match(await refs.innerText(), /Archived · Synthetic advice household/);
          assert.match(await refs.innerText(), /Received 2026-10-02 UTC/);
          assert.equal(await refs.locator("img").count(), 0);
          await shot(page, `${engine}-${mode}-retained`);
          await refs
            .getByRole("link", { name: "View transaction: Synthetic later purchase", exact: true })
            .click();
          await page
            .getByRole("heading", { name: "Synthetic later purchase", exact: true })
            .waitFor();
          assert.match(await page.locator(".transaction-record-heading").innerText(), /Voided/);
          assert.equal(new URL(page.url()).searchParams.get("record"), "later");
          await page.goBack();
          await refs
            .getByRole("button", { name: `Open inbox item: ${item.title}`, exact: true })
            .click();
          await page
            .getByRole("article", { name: `Inbox item: ${item.title}`, exact: true })
            .waitFor();
          assert.equal(new URL(page.url()).searchParams.get("item"), item.id);
          await page.reload();
          await page
            .getByRole("article", { name: `Inbox item: ${item.title}`, exact: true })
            .waitFor();

          await page.goto(messageUrl("missing", local));
          await refs.waitFor();
          assert.match(await refs.innerText(), /Transaction unavailable/);
          assert.match(await refs.innerText(), /Inbox item unavailable/);
          assert.equal(await refs.locator("a, button").count(), 0);
          await shot(page, `${engine}-${mode}-unavailable`);
          await page.reload();
          await refs.getByText("Transaction unavailable", { exact: true }).waitFor();
          await page.goto(messageUrl("empty", local));
          await page
            .getByRole("heading", { name: "Synthetic message without references", exact: true })
            .waitFor();
          assert.equal(await refs.count(), 0);
          const saved = local
            ? (await page.evaluate(localWorkspace)).state
            : (await store.load()).state;
          assert.deepEqual(
            saved,
            initial,
            "Inspecting references must leave all workspace records unchanged",
          );
          assert.deepEqual(errors, []);
          console.log(
            `${engine} ${browser.version()} ${mode}: named sources, full amounts, void/archive status, literal titles, missing/empty states, exact links/history/reload and unchanged records at 1280/320px passed`,
          );
        } finally {
          await context.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  store.close();
}

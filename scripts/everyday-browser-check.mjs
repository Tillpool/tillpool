// Disposable synthetic records and loopback only. No household paths or live URLs accepted.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, firefox } from "playwright";
import { SQLiteStore } from "../build/src/server/store.js";
import { appServer } from "../build/src/server/http.js";
import { createState, applyCommand } from "../build/src/shared/domain.js";
import { checksum } from "../build/src/shared/backup.js";
import { inferMapping } from "../build/src/shared/csv.js";
import { seedBrowser, localWorkspace } from "./browser-test-utils.mjs";
const day = new Date().toISOString().slice(0, 10);
const shift = (n) =>
  new Date(Date.parse(`${day}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const stamp = `${day}T12:00:00.000Z`;
let fixture = createState(
  {
    name: "Synthetic casual workflows",
    openingDate: shift(-30),
    mainBalance: "500",
    mainCardBalance: "0",
    people: ["Alex"],
    businesses: [{ name: "Studio", owner: "Alex", balance: "100", cardBalance: "0" }],
  },
  "everyday-browser",
  stamp,
);
const change = (id, type, payload) => {
  fixture = applyCommand(fixture, { id, type, payload, expectedRevision: fixture.revision });
};
change("hardware", "personal-expense", {
  date: shift(-1),
  amount: "12.34",
  payee: "Synthetic Hardware",
  category: "Groceries",
  memo: "A literal synthetic purchase",
  fundingAccountId: "household.card",
});
change("pay", "household-income", {
  date: shift(-1),
  amount: "50.01",
  payer: "Synthetic employer",
  category: "Take-home pay",
  recipient: "person-1",
  memo: "",
  reference: "OLD-PAY",
  destinationAccountId: "household.bank",
});
change("archived-channel-income", "income", {
  bookId: "business-a",
  date: shift(-1),
  gross: "10.03",
  fees: "0.02",
  payer: "Synthetic old channel",
  category: "Services",
  channel: "Other",
  reference: "",
  destinationAccountId: "business-a.bank",
  memo: "",
});
change("archive-channel", "workspace-change", {
  kind: "category",
  value: { id: "old-channel", scope: "channel", name: "Other", archived: true },
});
change("bill-template", "workspace-change", {
  kind: "recurring",
  value: {
    id: "bill",
    bookId: "household",
    personId: "",
    name: "Synthetic upcoming bill",
    payee: "Utility",
    amount: "700",
    frequency: "monthly",
    nextDate: shift(1),
    category: "Utilities",
    accountId: "household.bank",
    kind: "utilities",
    status: "active",
    notes: "",
  },
});
change("invoice-create", "portfolio-change", {
  kind: "invoice",
  value: {
    id: "invoice",
    bookId: "business-a",
    payer: "Synthetic client",
    reference: "CASUAL-INVOICE",
    issuedDate: shift(-1),
    dueDate: shift(1),
    amount: "25.01",
    status: "open",
    notes: "",
  },
});
// Tied dates force a stable ID order across the record page boundary.
for (let i = 21; i >= 0; i--) {
  const id = `archive-${String(i).padStart(2, "0")}`;
  change(`add-${id}`, "portfolio-change", {
    kind: "invoice",
    value: {
      id,
      bookId: "business-a",
      payer: "Finder fixture",
      reference: id,
      issuedDate: shift(-5),
      dueDate: shift(-1),
      amount: `${i + 1}.25`,
      status: "cancelled",
      notes: "",
    },
  });
}
for (const id of ["alpha", "beta"])
  change(`note-${id}`, "workspace-change", {
    kind: "intake",
    value: {
      id: `note-${id}`,
      title: `Synthetic receipt ${id}`,
      kind: "expense",
      documents: [],
      transactionIds: [],
      bookId: "household",
      personId: "",
      text: `Synthetic ${id} document text`,
      status: "new",
      recordedAt: stamp,
    },
  });
const longText =
  "Date,Description,Amount,ID\n" +
  Array.from(
    { length: 50 },
    (_, i) => `${shift(-1)},Synthetic long ${i + 1},-1.01,long-${i + 1}`,
  ).join("\n");
change("long-statement", "import-file", {
  accountId: "household.bank",
  fileName: "long-casual.csv",
  sourceText: longText,
  sha256: await checksum(new TextEncoder().encode(longText)),
  mapping: inferMapping(["Date", "Description", "Amount", "ID"], ","),
  recordedAt: stamp,
});
change("long-review", "import-review", {
  batchId: "long-statement",
  recordedAt: stamp,
  actions: Array.from({ length: 24 }, (_, i) => ({
    rowIndex: i + 2,
    action: "skip",
    reason: "Synthetic focus fixture",
  })),
});
const sourceText = `Date,Description,Amount,ID\n${shift(-1)},SYNTHETIC IMPORT ALPHA,-2.01,alpha\n${shift(-1)},SYNTHETIC IMPORT BETA,-3.02,beta`;
change("statement", "import-file", {
  accountId: "household.bank",
  fileName: "casual.csv",
  sourceText,
  sha256: await checksum(new TextEncoder().encode(sourceText)),
  mapping: inferMapping(["Date", "Description", "Amount", "ID"], ","),
  recordedAt: stamp,
});
const directory = await mkdtemp(join(tmpdir(), "tillpool-everyday-fixture-"));
const evidence = await mkdtemp(join(tmpdir(), "tillpool-everyday-evidence-"));
const store = new SQLiteStore(join(directory, "ledger.sqlite"));
await store.restore(fixture, null, null);
const server = appServer(
  store,
  "synthetic-everyday-key",
  resolve("dist/web"),
  undefined,
  "tillpool_everyday_check",
);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
try {
  for (const [engine, type] of Object.entries({ chromium, firefox })) {
    const browser = await type.launch({ headless: true });
    try {
      for (const mode of ["service", "browser"]) {
        const context = await browser.newContext({
          viewport: { width: 1280, height: 900 },
          timezoneId: "UTC",
        });
        const page = await context.newPage();
        page.setDefaultTimeout(12000);
        const errors = [];
        page.on("pageerror", (e) => errors.push(e.message));
        const prefix = base + (mode === "browser" ? "/local/" : "/");
        const go = async (query) => {
          await page.goto(prefix + "?" + query);
        };
        const snapshot = async () =>
          mode === "service"
            ? (await store.load()).state
            : (await page.evaluate(localWorkspace)).state;
        const savedDraft = async (target = page) =>
          target
            .locator(".entry-draft-status")
            .getByText("Draft saved on this device. It is not a recorded transaction.", {
              exact: true,
            })
            .waitFor();
        const shot = async (name) => {
          for (const width of [1280, 320]) {
            await page.setViewportSize({ width, height: 900 });
            assert(
              await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
              `${name} overflow at ${width}`,
            );
            await page.screenshot({
              path: join(evidence, `${engine}-${mode}-${name}-${width}.png`),
              fullPage: true,
            });
          }
          await page.setViewportSize({ width: 1280, height: 900 });
        };
        try {
          if (mode === "service") {
            const current = await store.load();
            await store.restore(fixture, current.slotId, current.state.revision);
            const response = await context.request.post(base + "/api/login", {
              headers: { Origin: base, "X-Tillpool-Request": "1" },
              data: { key: "synthetic-everyday-key" },
            });
            assert.equal(response.status(), 200);
          }
          await page.goto(prefix);
          if (mode === "browser") {
            await seedBrowser(page, fixture);
            await page.reload();
          }
          await go("page=overview&book=all");
          const today = page.locator(".today-summary");
          await today.getByRole("heading", { name: "Today", exact: true }).waitFor();
          assert((await today.innerText()).includes("Expected account shortfall"));
          assert(
            (await today.innerText()).includes("Recorded balances are not live bank balances"),
          );
          assert((await today.innerText()).includes("Synthetic upcoming bill"));
          await today.getByLabel("Today’s book").selectOption("business-a");
          assert(!(await today.innerText()).includes("Expected account shortfall"));
          await today.getByRole("link", { name: "CASUAL-INVOICE", exact: false }).first().click();
          assert.equal(new URL(page.url()).searchParams.get("record"), "invoice");
          await page.getByText("Showing selected invoice #invoice.", { exact: true }).waitFor();
          await page.goBack();
          await shot("today");

          await checkFinder(page, shot, snapshot);
          await go("page=inbox");
          const inboxSearch = page.getByLabel("Search inbox", { exact: true });
          await inboxSearch.fill("alpha");
          await page.getByLabel("Inbox book", { exact: true }).selectOption("household");
          await inboxSearch.fill("beta");
          await page.getByRole("button", { name: "Clear filters", exact: true }).click();
          assert.equal(
            await inboxSearch.inputValue(),
            "",
            "Clear filters clears the destination scope",
          );
          assert.equal(await page.locator(".inbox-row").count(), 2);
          await inboxSearch.fill("no synthetic capture match");
          await page.getByRole("button", { name: /^Archived/ }).click();
          await page.getByLabel("Inbox book", { exact: true }).selectOption("business-a");
          await inboxSearch.fill("old archived context");
          await page.getByRole("button", { name: "Add notes or documents", exact: true }).click();
          await page
            .getByLabel("Notes or pasted text", { exact: true })
            .fill("Synthetic captured context");
          await page.getByRole("button", { name: "Save to inbox", exact: true }).click();
          const captured = page
            .locator(".inbox-row")
            .filter({ hasText: "Synthetic captured context" });
          await captured.waitFor();
          assert.equal(
            await inboxSearch.inputValue(),
            "",
            "Capture resets the destination review search",
          );
          assert.equal(await page.getByLabel("Inbox book", { exact: true }).inputValue(), "");
          await captured.click();
          await page.getByText("Organize item", { exact: true }).click();
          await page.getByRole("button", { name: "Archive", exact: true }).click();
          await page.getByRole("button", { name: "Back to inbox", exact: true }).click();

          await go("page=expense&book=household");
          await page.getByLabel("Total amount (USD)", { exact: true }).fill("12.34");
          await page.getByLabel("Payee", { exact: true }).fill("Synthetic Hardware");
          await page
            .getByRole("button", { name: "Use previous category and account", exact: true })
            .click();
          assert.equal(
            await page.getByLabel("Paid from", { exact: true }).inputValue(),
            "household.card",
          );
          await page.getByLabel("Category", { exact: true }).selectOption("Utilities");
          await page.getByLabel("Paid from", { exact: true }).selectOption("household.bank");
          await page.getByLabel("Payee", { exact: true }).fill("Synthetic Hardware ");
          assert.equal(
            await page.getByLabel("Category", { exact: true }).inputValue(),
            "Utilities",
          );
          await savedDraft();
          const beforeEntry = (await snapshot()).revision;
          await go("page=overview");
          await go("page=expense&book=household");
          await page.reload();
          await page.getByRole("button", { name: "Resume draft", exact: true }).click();
          assert.equal(
            await page.getByLabel("Total amount (USD)", { exact: true }).inputValue(),
            "12.34",
          );
          assert.equal(
            await page.getByLabel("Category", { exact: true }).inputValue(),
            "Utilities",
          );
          assert.equal(
            await page.getByLabel("Paid from", { exact: true }).inputValue(),
            "household.bank",
          );
          assert.equal((await snapshot()).revision, beforeEntry);
          await page.getByText("Note and receipt (optional)", { exact: true }).click();
          await page.getByLabel("Receipt (optional)", { exact: true }).setInputFiles({
            name: "receipt-a.txt",
            mimeType: "text/plain",
            buffer: Buffer.from("Synthetic receipt A"),
          });
          await savedDraft();
          const other = await context.newPage();
          await other.goto(prefix + "?page=expense&book=household");
          await other.getByRole("button", { name: "Discard draft", exact: true }).click();
          await other
            .getByRole("button", { name: "Discard draft", exact: true })
            .waitFor({ state: "hidden" });
          await page.getByLabel("Total amount (USD)", { exact: true }).fill("12.35");
          await page
            .getByText("This draft changed in another tab. Choose which copy to keep.", {
              exact: true,
            })
            .waitFor();
          await page.getByRole("button", { name: "Load saved draft", exact: true }).click();
          await page
            .getByRole("button", { name: "Load saved draft", exact: true })
            .waitFor({ state: "hidden" });
          assert.equal(
            await page.getByLabel("Receipt (optional)", { exact: true }).inputValue(),
            "",
          );
          assert.equal(
            await page.getByLabel("Total amount (USD)", { exact: true }).inputValue(),
            "",
          );
          await other.close();
          await page.getByLabel("Total amount (USD)", { exact: true }).fill("13.00");
          await page.getByLabel("Payee", { exact: true }).fill("Synthetic Hardware");
          await page.getByLabel("Category", { exact: true }).selectOption("Utilities");
          await page.getByLabel("Paid from", { exact: true }).selectOption("household.bank");
          await savedDraft();
          await shot("quick-expense");
          // Lose a response after the real disposable service committed; retry with the retained ID.
          if (mode === "service") {
            await page.route(
              "**/api/command",
              async (route) => {
                await route.fetch();
                await route.abort("failed");
              },
              { times: 1 },
            );
            await page.getByRole("button", { name: "Save expense", exact: true }).click();
            await page.getByRole("alert").filter({ hasText: "service" }).first().waitFor();
            assert.equal((await snapshot()).revision, beforeEntry + 1);
            await page.reload();
            await page
              .getByText(
                "This entry is already saved. Review its record before creating another.",
                { exact: true },
              )
              .waitFor();
            await page.getByRole("button", { name: "Dismiss saved draft", exact: true }).click();
            assert.equal((await snapshot()).revision, beforeEntry + 1);
            await go("page=transactions&activity=all&sort=saved-desc");
            const state = await snapshot();
            const saved = state.householdTransactions.at(-1);
            await go(`page=transactions&record=${saved.id}&activity=all`);
            await page.getByRole("link", { name: "Record another like this", exact: true }).click();
          } else {
            await page.getByRole("button", { name: "Save expense", exact: true }).click();
            const banner = page.getByRole("region", { name: "Saved entry", exact: true });
            // Section is labelled but not explicitly a region in older browser mappings.
            const feedback = page.locator('[aria-label="Saved entry"]');
            await feedback.getByRole("link", { name: "View entry", exact: true }).waitFor();
            assert((await feedback.innerText()).includes("$13.00"));
            await feedback
              .getByRole("link", { name: "Record another like this", exact: true })
              .click();
            void banner;
          }
          assert.equal(await page.getByLabel("Date", { exact: true }).inputValue(), day);
          assert.equal(
            await page.getByLabel("Total amount (USD)", { exact: true }).inputValue(),
            "13.00",
          );
          assert.equal(
            await page.getByLabel("Receipt (optional)", { exact: true }).inputValue(),
            "",
          );
          assert.equal((await snapshot()).receipts.length, 0);
          await page.getByLabel("Total amount (USD)", { exact: true }).fill("14.01");
          await savedDraft();
          await page.getByRole("button", { name: "Save expense", exact: true }).click();
          const feedback = page.locator('[aria-label="Saved entry"]');
          await feedback.getByRole("button", { name: "Correct entry", exact: true }).click();
          const correction = page.getByRole("dialog", {
            name: "Void mistaken record",
            exact: true,
          });
          assert.equal(await feedback.count(), 1, "Correction keeps one saved-entry notice");
          await correction
            .getByLabel("Prepare a corrected entry after voiding", { exact: true })
            .check();
          await correction.getByRole("button", { name: "Incorrect details", exact: true }).click();
          if (mode === "service") {
            await page.route(
              "**/api/command",
              async (route) => {
                await route.fetch();
                await route.abort("failed");
              },
              { times: 1 },
            );
          }
          await correction.getByRole("button", { name: "Void record", exact: true }).click();
          if (mode === "service") {
            await correction.getByRole("alert").filter({ hasText: "service" }).waitFor();
            assert.equal((await snapshot()).voids.length, 1);
            await correction.getByRole("button", { name: "Refresh records", exact: true }).click();
            const completed = correction.getByRole("status");
            await completed.waitFor();
            assert((await completed.innerText()).includes("Record voided. Incorrect details"));
            assert.equal(
              await correction.getByRole("button", { name: "Void record", exact: true }).count(),
              0,
            );
            await shot("correction-recovered");
            await correction
              .getByRole("button", { name: "Prepare corrected entry", exact: true })
              .click();
            assert.equal((await snapshot()).voids.length, 1);
          }
          await page.getByText("Prepare the corrected entry:", { exact: false }).waitFor();
          assert.equal(await page.getByLabel("Date", { exact: true }).inputValue(), day);
          await page.getByLabel("Total amount (USD)", { exact: true }).fill("15.02");
          await savedDraft();
          await page.getByRole("button", { name: "Save expense", exact: true }).click();
          assert.equal((await snapshot()).voids.length, 1);
          await feedback.getByRole("button", { name: "Dismiss saved entry", exact: true }).click();

          assert.equal(await feedback.count(), 0, "Dismiss removes the only saved-entry notice");

          await go("page=income&book=household");
          await page.getByLabel("Amount deposited (USD)", { exact: true }).fill("25.01");
          await page.getByLabel("Employer or payer", { exact: true }).fill("Synthetic employer");
          await page
            .getByRole("button", { name: "Use previous category and account", exact: true })
            .click();
          await page.getByLabel("Received by", { exact: true }).selectOption("person-1");
          await savedDraft();
          await page.reload();
          await page.getByRole("button", { name: "Resume draft", exact: true }).click();
          assert.equal(
            await page.getByLabel("Amount deposited (USD)", { exact: true }).inputValue(),
            "25.01",
          );
          assert.equal(
            await page.getByLabel("Payment reference (optional)", { exact: true }).inputValue(),
            "",
          );
          await page.getByRole("button", { name: "Save income", exact: true }).click();
          await feedback.getByRole("link", { name: "View entry", exact: true }).waitFor();
          assert((await feedback.innerText()).includes("income received"));
          assert(!(await feedback.innerText()).includes("gross income"));
          await feedback.getByRole("button", { name: "Correct entry", exact: true }).click();
          await correction.waitFor();
          assert.equal(
            await correction
              .locator("dt")
              .filter({ hasText: /^Full amount$/ })
              .count(),
            1,
          );
          assert.equal(
            await correction
              .locator("dt")
              .filter({ hasText: /^Gross amount$/ })
              .count(),
            0,
          );
          await correction.getByRole("button", { name: "Cancel", exact: true }).click();
          await feedback.getByRole("button", { name: "Dismiss saved entry", exact: true }).click();

          await go("page=income&book=business-a&repeat=archived-channel-income");
          const channel = page.getByLabel("Channel", { exact: true });
          await channel.waitFor();
          assert.equal(await channel.inputValue(), "");
          assert.equal(await channel.evaluate((el) => el.checkValidity()), false);
          await channel.selectOption("Client invoice");
          await savedDraft();
          await page.reload();
          await page.getByRole("button", { name: "Resume draft", exact: true }).click();
          assert.equal(await channel.inputValue(), "Client invoice");
          await page.getByRole("button", { name: "Save income", exact: true }).click();
          await feedback.getByRole("link", { name: "View entry", exact: true }).waitFor();
          assert((await feedback.innerText()).includes("$10.03 gross income"));
          await feedback.getByRole("button", { name: "Correct entry", exact: true }).click();
          await correction.waitFor();
          assert.equal(
            await correction
              .locator("dt")
              .filter({ hasText: /^Gross amount$/ })
              .count(),
            1,
          );
          await correction.getByRole("button", { name: "Cancel", exact: true }).click();
          await feedback.getByRole("button", { name: "Dismiss saved entry", exact: true }).click();

          await page.getByRole("button", { name: "All tools", exact: false }).first().click();
          const finder = page.getByRole("dialog", { name: "All tools", exact: true });
          await finder.getByRole("textbox").fill("Synthetic Hardware");
          assert((await finder.innerText()).includes("matching records"));
          await shot("record-search");
          await finder.locator(".record-search-result").first().click();
          assert.equal(new URL(page.url()).searchParams.get("page"), "transactions");
          assert(new URL(page.url()).searchParams.get("record"));
          await page.goBack();
          await page.getByRole("button", { name: "All tools", exact: false }).first().click();
          await finder.getByRole("textbox").fill("CASUAL-INVOICE");
          await finder.locator(".record-search-result").click();
          await page.getByText("Showing selected invoice #invoice.", { exact: true }).waitFor();
          await page.getByRole("button", { name: "All tools", exact: false }).first().click();
          await finder.getByRole("textbox").fill("receipt alpha");
          await finder.locator(".record-search-result").click();
          assert.equal(new URL(page.url()).searchParams.get("item"), "note-alpha");
          await page.getByText("Organize item", { exact: true }).click();
          await page.getByRole("button", { name: "Mark reviewed", exact: true }).click();
          await page.getByRole("button", { name: "Next item needing review", exact: true }).click();
          assert.equal(new URL(page.url()).searchParams.get("item"), "note-beta");
          await go("page=inbox&book=household&status=new");
          await page.getByLabel("Search inbox", { exact: true }).fill("beta");
          await page.getByRole("button", { name: /^Archived/ }).click();
          await page.getByLabel("Search inbox", { exact: true }).fill("policy");
          await page.getByRole("button", { name: /^Needs review/ }).click();
          assert.equal(await page.getByLabel("Search inbox", { exact: true }).inputValue(), "beta");
          await go("page=overview");
          await page.goBack();
          assert.equal(await page.getByLabel("Search inbox", { exact: true }).inputValue(), "beta");
          await shot("review-inbox");

          await go("page=inbox&book=household&status=all&item=note-beta");
          await page.getByRole("button", { name: "Review suggestions", exact: true }).click();
          await page.getByLabel("Payee", { exact: true }).fill("Synthetic document purchase");
          await page.getByLabel("Transaction date", { exact: true }).fill(day);
          await page.getByLabel("Positive amount (USD)", { exact: true }).fill("4.03");
          await page.getByLabel("Category", { exact: true }).selectOption("Groceries");
          await page
            .getByLabel("I checked the fields against the sources", { exact: false })
            .check();
          await page.getByRole("button", { name: "Prepare reviewed entry", exact: true }).click();
          await page.getByRole("button", { name: "Cancel", exact: true }).click();
          assert.equal(new URL(page.url()).searchParams.get("book"), "household");
          assert.equal(new URL(page.url()).searchParams.get("status"), "all");
          assert.equal(new URL(page.url()).searchParams.get("item"), "note-beta");
          await page.getByRole("button", { name: "Review suggestions", exact: true }).click();
          await page.getByLabel("Payee", { exact: true }).fill("Synthetic document purchase");
          await page.getByLabel("Transaction date", { exact: true }).fill(day);
          await page.getByLabel("Positive amount (USD)", { exact: true }).fill("4.03");
          await page.getByLabel("Category", { exact: true }).selectOption("Groceries");
          await page
            .getByLabel("I checked the fields against the sources", { exact: false })
            .check();
          await page.getByRole("button", { name: "Prepare reviewed entry", exact: true }).click();
          await page.getByRole("button", { name: "Save expense", exact: true }).click();
          await feedback.getByRole("link", { name: "View entry", exact: true }).waitFor();
          assert((await feedback.innerText()).includes("$4.03"));
          assert.equal(new URL(page.url()).searchParams.get("book"), "household");
          assert.equal(new URL(page.url()).searchParams.get("status"), "all");
          const documentRecord = new URL(
            await feedback
              .getByRole("link", { name: "View entry", exact: true })
              .getAttribute("href"),
            prefix,
          ).searchParams.get("record");
          assert(documentRecord.endsWith(".record"));
          await feedback.getByRole("button", { name: "Dismiss saved entry", exact: true }).click();

          await go("page=imports&view=bank&account=household.bank&record=statement");
          await page.getByText("0 of 2 rows resolved", { exact: true }).waitFor();
          await page.getByRole("button", { name: "Show rows needing review", exact: true }).click();
          await page.getByRole("button", { name: "Next unresolved row:", exact: false }).click();
          await page.waitForFunction(() =>
            document.activeElement?.classList.contains("import-editor"),
          );
          await page.getByLabel("Row action", { exact: true }).selectOption("skip");
          await page.getByLabel("Skip reason", { exact: true }).fill("Synthetic review only");
          await page.getByRole("button", { name: "Add and review next", exact: true }).click();
          await page.getByRole("form", { name: "Review row 3", exact: true }).waitFor();
          await page.getByRole("button", { name: "Cancel row review", exact: true }).click();
          await page.getByRole("button", { name: "Save reviewed rows", exact: true }).click();
          await page.getByText("1 of 2 rows resolved", { exact: true }).waitFor();
          await go("page=overview");
          await page.goBack();
          await page.getByRole("button", { name: "Show all rows", exact: true }).waitFor();
          await shot("review-import");
          await go("page=imports&view=bank&account=household.bank&record=long-statement");
          await page.getByRole("button", { name: "Next rows", exact: true }).click();
          await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
          await page.getByRole("button", { name: "Previous rows", exact: true }).click();
          await page.getByRole("button", { name: "Next unresolved row:", exact: false }).click();
          await page
            .getByRole("form", { name: /Review row / })
            .filter({ hasText: "Synthetic long 1" })
            .waitFor();
          await page.getByRole("button", { name: "Cancel row review", exact: true }).click();
          await page.waitForFunction(() =>
            document.activeElement?.closest("tr")?.textContent.includes("Synthetic long 1"),
          );
          await page.getByRole("button", { name: "Next unresolved row:", exact: false }).click();
          await page
            .getByRole("form", { name: /Review row / })
            .filter({ hasText: "Synthetic long 26" })
            .waitFor();
          await page.getByRole("button", { name: "Cancel row review", exact: true }).click();
          await page.waitForFunction(() => {
            const row = document.activeElement?.closest("tr");
            if (!row?.textContent.includes("Synthetic long 26")) return false;
            const box = row.getBoundingClientRect();
            return box.top >= 0 && box.bottom <= innerHeight;
          });
          await page.getByText("Page 2 of 2", { exact: true }).waitFor();
          await go("page=overview");
          await page.goBack();
          await page.getByText("Page 2 of 2", { exact: true }).waitFor();
          await go("page=expense&book=household");
          await page.getByLabel("Total amount (USD)", { exact: true }).fill("77.77");
          await page.getByLabel("Payee", { exact: true }).fill("Isolated unfinished expense");
          await savedDraft();
          if (mode === "service") {
            const current = await store.load();
            await store.restore(current.state, current.slotId, current.state.revision);
          } else {
            await page.evaluate(async () => {
              const db = await new Promise((resolve, reject) => {
                const r = indexedDB.open("tillpool-v1", 1);
                r.onsuccess = () => resolve(r.result);
                r.onerror = () => reject(r.error);
              });
              await new Promise((resolve, reject) => {
                const t = db.transaction(["datasets", "meta"], "readwrite");
                const active = t.objectStore("meta").get("active");
                active.onsuccess = () => {
                  const r = t.objectStore("datasets").get(active.result);
                  r.onsuccess = () => {
                    const value = { ...r.result, slotId: "synthetic-restored-everyday-slot" };
                    t.objectStore("datasets").put(value);
                    t.objectStore("meta").put(value.slotId, "active");
                  };
                };
                t.oncomplete = resolve;
                t.onabort = () => reject(t.error);
              });
              db.close();
            });
          }
          await page.reload();
          await page.getByLabel("Total amount (USD)", { exact: true }).waitFor();
          await page.waitForFunction(() => !document.querySelector("fieldset")?.disabled);
          assert.equal(
            await page.getByRole("button", { name: "Resume draft", exact: true }).count(),
            0,
          );
          assert.equal(
            await page.getByLabel("Total amount (USD)", { exact: true }).inputValue(),
            "",
          );
          await page.addInitScript(() => {
            const open = indexedDB.open.bind(indexedDB);
            indexedDB.open = (name, ...args) => {
              if (name === "tillpool-secretary-drafts-v1")
                throw Error("Synthetic unavailable draft storage");
              return open(name, ...args);
            };
          });
          await page.reload();
          await page
            .getByRole("button", { name: "Keep draft only in this tab", exact: true })
            .click();
          await page.getByLabel("Total amount (USD)", { exact: true }).fill("1.23");
          await page.getByLabel("Payee", { exact: true }).fill("Memory-only synthetic expense");
          await page.getByLabel("Category", { exact: true }).selectOption("Groceries");
          await page.getByRole("button", { name: "Save expense", exact: true }).click();
          await feedback.getByRole("link", { name: "View entry", exact: true }).waitFor();
          assert.deepEqual(errors, []);
          console.log(
            `${engine} ${browser.version()} ${mode}: Today, quick entry, draft navigation/reload/conflict attachment clearing, repeat/correction, save feedback, literal search, review progress/filters and 1280/320px passed`,
          );
        } catch (error) {
          await page.screenshot({
            path: join(evidence, `${engine}-${mode}-failure.png`),
            fullPage: true,
          });
          console.error((await page.locator("body").innerText()).slice(-6000));
          throw error;
        } finally {
          await context.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
  console.log(`Everyday evidence: ${evidence}`);
} finally {
  server.close();
  await once(server, "close");
  store.close();
  await rm(directory, { recursive: true, force: true });
}

async function checkFinder(page, shot, snapshot) {
  const before = await snapshot();
  const finder = page.getByRole("dialog", { name: "All tools", exact: true });
  const input = finder.getByRole("textbox");
  const records = finder.locator(".record-search-result");
  const next = finder.getByRole("button", { name: "Next records" });
  const previous = finder.getByRole("button", { name: "Previous records" });
  await page.keyboard.press("Control+k");
  await input.fill("finder fixture");
  assert.equal(await records.count(), 20);
  assert.equal(await previous.isDisabled(), true);
  await shot("finder-pages");
  for (const viewport of [
    { width: 320, height: 568 },
    { width: 640, height: 320 },
  ]) {
    await page.setViewportSize(viewport);
    assert(await finder.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth));
    assert((await finder.locator(".page-finder-results").boundingBox()).height >= 100);
    await finder.getByLabel("Filter tools by group").selectOption("Planning");
    await next.click();
    assert.match(await finder.getByRole("status").innerText(), /21–22 of 22/);
    assert.equal(await records.count(), 2);
    assert.equal(await next.isDisabled(), true);
    assert.match(await records.first().innerText(), /\$21\.25 total/);
    await page.keyboard.press("ArrowDown");
    assert(await records.first().evaluate((link) => document.activeElement === link));
    await page.keyboard.press("ArrowUp");
    assert(await input.evaluate((field) => document.activeElement === field));
    await previous.click();
    assert.equal(await records.count(), 20);
    await finder.getByLabel("Filter tools by group").selectOption("");
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await next.click();
  await input.fill("unmatched finder phrase");
  assert.equal(await records.count(), 0);
  await finder.getByText(/No matching saved records/).waitFor();
  await finder.getByRole("button", { name: "Clear page search" }).click();
  assert(await input.evaluate((field) => document.activeElement === field));
  await input.fill("finder fixture");
  assert.equal(await previous.isDisabled(), true);
  await next.click();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  const selected = page.getByText("Showing selected invoice #archive-21.", { exact: true });
  await selected.waitFor();
  await page.goBack();
  await page.locator(".today-summary").waitFor();
  await page.goForward();
  await selected.waitFor();
  await page.reload();
  await selected.waitFor();
  await page.keyboard.press("Control+k");
  assert.equal(await input.inputValue(), "");
  assert.equal(await records.count(), 0);
  await input.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.locator(".today-summary").waitFor();
  assert.deepEqual(await snapshot(), before);
}

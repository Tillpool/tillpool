// Disposable synthetic records on loopback. Browser clocks never change the host clock.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, firefox } from "playwright";
import { appServer } from "../build/src/server/http.js";
import { SQLiteStore } from "../build/src/server/store.js";
import { applyCommand, createState } from "../build/src/shared/domain.js";
import { localWorkspace, seedBrowser } from "./browser-test-utils.mjs";

const cases = [
  {
    name: "utc",
    timezoneId: "UTC",
    start: "2026-11-01T23:59:59Z",
    day: "2026-11-01",
    next: "2026-11-02",
    advance: 2_000,
  },
  {
    name: "fall-back",
    timezoneId: "America/Chicago",
    start: "2026-11-01T00:00:00-05:00",
    day: "2026-11-01",
    next: "2026-11-02",
    before: 24 * 60 * 60 * 1_000,
    advance: 60 * 60 * 1_000 + 1_000,
  },
  {
    name: "spring-forward",
    timezoneId: "America/Chicago",
    start: "2026-03-08T00:00:00-06:00",
    day: "2026-03-08",
    next: "2026-03-09",
    advance: 23 * 60 * 60 * 1_000 + 1_000,
  },
];
function fixture({ day, next }) {
  let state = createState(
    {
      name: "Synthetic overnight check-in",
      openingDate: "2026-01-01",
      mainBalance: "100",
      mainCardBalance: "0",
      people: ["Alex"],
      businesses: [{ name: "Studio", owner: "Alex", balance: "0", cardBalance: "0" }],
    },
    "today-clock-fixture",
    "2026-01-01T00:00:00.000Z",
  );
  function add(kind, value) {
    state = applyCommand(state, {
      id: "add-" + value.id,
      expectedRevision: state.revision,
      type: kind === "recurring" ? "workspace-change" : "portfolio-change",
      payload: { kind, value },
    });
  }
  add("invoice", {
    id: "overnight-invoice",
    bookId: "business-a",
    payer: "Synthetic client",
    reference: "OVERNIGHT",
    issuedDate: "2026-01-01",
    dueDate: day,
    amount: "25.01",
    status: "open",
    notes: "",
  });
  add("recurring", {
    id: "overnight-bill",
    bookId: "household",
    personId: "",
    name: "Synthetic bill",
    payee: "Utility",
    amount: "1",
    frequency: "monthly",
    nextDate: next,
    category: "Utilities",
    accountId: "household.bank",
    kind: "utilities",
    status: "active",
    notes: "",
  });
  add("owner", { id: "owner", name: "Test owner", personId: "", archived: false });
  add("ownership", {
    id: "ownership",
    bookId: "business-a",
    effectiveDate: next,
    shares: [{ ownerId: "owner", percent: "100" }],
    taxClassification: "Synthetic",
    notes: "",
  });
  return applyCommand(state, {
    id: "next-day-purchase",
    expectedRevision: state.revision,
    type: "personal-expense",
    payload: {
      date: next,
      amount: "25.01",
      category: "Groceries",
      payee: "Synthetic next-day purchase",
      fundingAccountId: "household.bank",
      memo: "",
    },
  });
}
async function checkDeadlines(page, prefix, { start, day, next, advance }, label) {
  const open = async (route) => {
    await page.clock.setSystemTime(new Date(start));
    await page.goto(prefix + "?page=" + route);
  };
  const button = (name) => page.getByRole("button", { name, exact: true });
  await open("receivables&book=business-a");
  const invoices = page.locator(".invoice-table");
  await invoices.getByText("Due today", { exact: true }).waitFor();
  await button("Print / reminder OVERNIGHT").click();
  await button("Prepare reminder draft").click();
  const text = page.getByLabel("Reminder text", { exact: true });
  const review = page.getByRole("checkbox", { name: /I reviewed the customer/ });
  const copy = button("Copy reviewed reminder");
  const download = button("Download reviewed reminder");
  assert((await text.inputValue()).includes("Prepared " + day));
  await text.fill("");
  assert(await review.isDisabled());
  await text.fill("Keep my edits");
  await review.check();
  assert(await download.isEnabled());
  await page.clock.fastForward(advance);
  await invoices.getByText("1 day past due").waitFor();
  await invoices.getByText("Overdue", { exact: true }).waitFor();
  await page.getByText(/The date changed after this draft/).waitFor();
  await page
    .frameLocator('iframe[title="Printable invoice OVERNIGHT"]')
    .getByText(next, { exact: true })
    .waitFor();
  assert.equal(await text.inputValue(), "Keep my edits");
  assert(!(await review.isChecked()));
  assert(await review.isDisabled());
  assert(await copy.isDisabled());
  assert(await download.isDisabled());
  await page.setViewportSize({ width: 320, height: 900 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: join(evidence, label + "-reminder.png"), fullPage: true });
  await button("Replace draft with current reminder").click();
  assert((await text.inputValue()).includes("Prepared " + next));
  assert(await copy.isDisabled());
  await review.check();
  assert(await copy.isEnabled());
  await page.setViewportSize({ width: 1280, height: 900 });

  await open("recurring&filter=due");
  await page
    .locator(".recurring-results")
    .getByText(/0 of 1 item ·/)
    .waitFor();
  await page.clock.fastForward(advance);
  await page.locator(".recurring-list").getByText("Due today").waitFor();
  await page.clock.fastForward(86400000);
  await page.locator(".recurring-list").getByText("Scheduled date passed").waitFor();

  await open("ownership");
  await page.getByText(/No ownership snapshot for the selected book today/).waitFor();
  await page.clock.fastForward(advance);
  await page.getByText("Effective " + next, { exact: true }).waitFor();

  await open("attention");
  const date = page.getByLabel("Review date", { exact: true });
  const book = page.getByLabel("Book", { exact: true });
  await book.selectOption("business-a");
  assert.equal(await date.inputValue(), day);
  assert(!new URL(page.url()).searchParams.has("from"));
  const queue = page.locator(".attention-list");
  assert.equal(await queue.getByText(/OVERNIGHT/).count(), 0);
  await page.clock.fastForward(advance);
  await queue.getByText(/OVERNIGHT/).waitFor();
  assert.equal(await date.inputValue(), next);
  await date.fill(day);
  await button("Use today").waitFor();
  await book.selectOption("household");
  await page.clock.fastForward(86400000);
  assert.equal(await date.inputValue(), day);
  assert.equal(new URL(page.url()).searchParams.get("from"), day);
  await button("Use today").click();
  await queue.getByText(/Synthetic bill/).waitFor();
  assert.equal(
    await date.inputValue(),
    await page.evaluate(() => new Date().toLocaleDateString("sv-SE")),
  );
  assert(!new URL(page.url()).searchParams.has("from"));
  console.log(
    label +
      ": invoice rollover and reminder review, recurring filter, ownership and pinned review dates passed",
  );
}
const directory = await mkdtemp(join(tmpdir(), "tillpool-today-clock-fixture-"));
const evidence = await mkdtemp(join(tmpdir(), "tillpool-today-clock-evidence-"));
const store = new SQLiteStore(join(directory, "ledger.sqlite"));
await store.restore(fixture(cases[0]), null, null);
const server = appServer(
  store,
  "synthetic-date-key",
  resolve("dist/web"),
  undefined,
  "tillpool_today_clock_check",
);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
try {
  for (const [engine, type] of Object.entries({ chromium, firefox })) {
    const browser = await type.launch({ headless: true });
    try {
      for (const mode of ["service", "browser"]) {
        for (const scenario of cases) {
          const state = fixture(scenario);
          const context = await browser.newContext({
            timezoneId: scenario.timezoneId,
            viewport: { width: 1280, height: 900 },
          });
          const page = await context.newPage();
          page.setDefaultTimeout(8_000);
          const errors = [];
          page.on("pageerror", (error) => errors.push(error.message));
          try {
            await page.clock.install({ time: new Date(Date.parse(scenario.start) - 60_000) });
            await page.clock.pauseAt(new Date(scenario.start));
            if (mode === "service") {
              const current = await store.load();
              await store.restore(state, current.slotId, current.state.revision);
              const response = await context.request.post(base + "/api/login", {
                headers: { Origin: base, "X-Tillpool-Request": "1" },
                data: { key: "synthetic-date-key" },
              });
              assert.equal(response.status(), 200);
            }
            const prefix = base + (mode === "browser" ? "/local/" : "/");
            await page.goto(prefix);
            if (mode === "browser") {
              await seedBrowser(page, state);
            }
            const route = "?page=overview&book=household&from=2026-01-01&through=2026-01-31";
            await page.goto(prefix + route);
            const summary = page.locator(".today-summary");
            const heading = (date) =>
              summary.getByRole("heading", {
                name: `Bank cash · recorded through ${date}`,
                exact: true,
              });
            const cash = summary.locator(".today-account-heading strong");
            await heading(scenario.day).waitFor();
            assert.equal(await cash.innerText(), "$100.00");
            const capture = page.getByLabel("Notes or pasted text", { exact: true });
            await capture.fill("Synthetic unfinished overnight note");
            if (scenario.before) {
              await page.clock.fastForward(scenario.before);
              await heading(scenario.day).waitFor();
              assert.equal(await cash.innerText(), "$100.00");
            }
            await page.clock.fastForward(scenario.advance);
            await heading(scenario.next).waitFor();
            assert.equal(await cash.innerText(), "$74.99");
            const evidenceLink = summary.locator(".today-account-heading a");
            assert.equal(
              new URL(await evidenceLink.getAttribute("href"), page.url()).searchParams.get(
                "through",
              ),
              scenario.next,
            );

            // Simulate a sleeping tab waking after its timer was suspended, then a clock correction.
            for (const [date, event] of [
              ["2026-12-03", "focus"],
              ["2026-12-04", "visibilitychange"],
              [scenario.next, "focus"],
            ]) {
              await page.clock.setSystemTime(new Date(`${date}T12:00:00Z`));
              await page.evaluate((name) => {
                (name === "focus" ? window : document).dispatchEvent(new Event(name));
              }, event);
              await heading(date).waitFor();
            }
            assert.equal(await capture.inputValue(), "Synthetic unfinished overnight note");
            assert.equal(new URL(page.url()).search, route);
            if (scenario.name === "fall-back") {
              for (const width of [1280, 320]) {
                await page.setViewportSize({ width, height: 900 });
                assert(
                  await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
                );
                await page.screenshot({
                  path: join(evidence, `${engine}-${mode}-${width}.png`),
                  fullPage: true,
                });
              }
            }
            if (scenario.name === "utc") {
              await checkDeadlines(page, prefix, scenario, engine + "-" + mode);
            }
            const final =
              mode === "service"
                ? (await store.load()).state
                : (await page.evaluate(localWorkspace)).state;
            assert.deepEqual(final, state);
            assert.deepEqual(errors, []);
            console.log(
              `${engine} ${browser.version()} ${mode} ${scenario.name}: local midnight, cash/evidence refresh, wake/visibility, clock correction and retained report/input passed`,
            );
          } catch (error) {
            await page
              .screenshot({
                path: join(evidence, `${engine}-${mode}-${scenario.name}-failure.png`),
                fullPage: true,
              })
              .catch(() => {});
            throw error;
          } finally {
            await context.close();
          }
        }
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  server.close();
  await once(server, "close");
  store.close();
  await rm(directory, { recursive: true, force: true });
  console.log(`Today clock evidence: ${evidence}`);
}

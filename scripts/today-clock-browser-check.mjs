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
function fixture(next) {
  const state = createState(
    {
      name: "Synthetic overnight check-in",
      openingDate: "2026-01-01",
      mainBalance: "100",
      mainCardBalance: "0",
      people: ["Alex"],
      businesses: [],
    },
    "today-clock-fixture",
    "2026-01-01T00:00:00.000Z",
  );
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
const directory = await mkdtemp(join(tmpdir(), "tillpool-today-clock-fixture-"));
const evidence = await mkdtemp(join(tmpdir(), "tillpool-today-clock-evidence-"));
const store = new SQLiteStore(join(directory, "ledger.sqlite"));
await store.restore(fixture(cases[0].next), null, null);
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
          const state = fixture(scenario.next);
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

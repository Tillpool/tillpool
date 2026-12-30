// Household planning uses disposable records in each browser and edition.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, firefox } from "playwright";
import { createState, applyCommand } from "../build/src/shared/domain.js";
import { SQLiteStore } from "../build/src/server/store.js";
import { startService } from "../build/src/server/runtime.js";
import { MemorySessions } from "../build/src/server/sessions.js";
import { downloadBytes, localWorkspace, seedBrowser } from "./browser-test-utils.mjs";

const evidence = await mkdtemp(join(tmpdir(), "tillpool-household-plan-evidence-"));
console.log(`Evidence ${evidence}`);
let fixture = createState(
  {
    name: "Synthetic planner",
    people: ["Alex"],
    businesses: [],
    mainBalance: "1000",
    mainCardBalance: "0",
  },
  "household-plans",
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
for (const [engine, type] of Object.entries({ chromium, firefox })) {
  const browser = await type.launch({ headless: true });
  try {
    for (const local of [false, true]) {
      const mode = local ? "browser" : "service";
      const directory = await mkdtemp(join(tmpdir(), "tillpool-household-plan-store-"));
      const store = new SQLiteStore(join(directory, "ledger.sqlite"));
      await store.restore(fixture, null, null);
      const runtime = await startService({
        data: directory,
        webRoot: resolve("dist/web"),
        accessKey: "synthetic-planner-key",
        cookieName: "tillpool_planner",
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
                data: { key: "synthetic-planner-key" },
              })
            ).status(),
            200,
          );
        await page.goto(root);
        if (local) {
          await seedBrowser(page, fixture);
          await page.reload();
        }
        await page.goto(root + "?page=household-plan&year=2026");
        const panel = page.locator(".hp");
        const control = (name) => panel.getByLabel(name, { exact: true });
        const click = (name) => panel.getByRole("button", { name, exact: true }).click();
        const tab = (name) => panel.getByRole("link", { name, exact: true }).click();
        const refresh = () => page.getByRole("button", { name: "Refresh records" }).click();
        async function loseReply(button, after) {
          // Hold the background revision poll at its last value so each ordering
          // of refresh, retry and further edits is tested deterministically.
          const poll = "**/api/secretary/status";
          const status = await context.request.get(base + "/api/secretary/status");
          assert.equal(status.status(), 200);
          await page.route(poll, (route) => route.fulfill({ response: status }));
          try {
            await page.route(
              "**/api/command",
              async (route) => {
                assert.equal((await route.fetch()).status(), 200);
                await route.abort();
              },
              { times: 1 },
            );
            await click(button);
            await panel.getByText(/Could not save/).waitFor();
            await after();
          } finally {
            await page.unroute(poll);
          }
        }
        const snapshot = async () =>
          local ? (await page.evaluate(localWorkspace)).state : (await store.load()).state;
        const screen = async (name) => {
          if (engine === "chromium" && !local)
            await page.screenshot({ path: join(evidence, name + ".png") });
        };
        const narrow = async () => {
          await page.setViewportSize({ width: 320, height: 740 });
          assert.ok(
            await page.evaluate(() => document.documentElement.scrollWidth <= 320),
            "No horizontal overflow",
          );
        };
        await control("Income method").waitFor();
        assert.equal(await control("Estimated annual AGI").inputValue(), "");
        await control("Tax filers").selectOption("1");
        await control("Estimated annual AGI").fill("60000");
        await control("Filer additions").fill("0");
        await panel.getByText("$498.00", { exact: true }).waitFor();
        await screen("income");
        await control("Income method").selectOption("sources");
        await control("Actuals through").selectOption("4");
        await click("+ Add income source");
        await control("Actual to date").fill("16000");
        await control("Rest of year").fill("44000");
        await panel.getByText("$498.00", { exact: true }).waitFor();
        await tab("Dependents");
        await click("+ Add dependent");
        await click("Save plan");
        await panel.getByRole("alert").filter({ hasText: "Nickname" }).waitFor();
        await control("Nickname").fill("Sample");
        await control("Relationship").selectOption("relative");
        await control("Year-end age").fill("43");
        await control("Plan to claim this year?").selectOption("yes");
        await panel.locator("summary").filter({ hasText: "Annual support" }).click();
        for (const [name, value] of Object.entries({
          "Other support you paid": "2",
          "Lodging you provided": "0",
          "Other reimbursements received": "0",
          "Their income spent": "10",
          "Their savings spent": "0",
          "Other support": "0",
        }))
          await control(name).fill(value);
        await control("Household transaction").selectOption("original-expense");
        await control("Amount to allocate").fill("8.25");
        await click("Link amount");
        await click("Edit amount");
        await control("Amount to allocate").fill("18.01");
        await panel.getByText(/Only \$18.00 is available/).waitFor();
        assert.ok(await panel.getByRole("button", { name: "Update amount" }).isDisabled());
        assert.ok(await panel.getByRole("button", { name: "Save plan" }).isDisabled());
        await narrow();
        await control("Amount to allocate").fill("8");
        await tab("View source");
        await page.getByRole("heading", { name: "Synthetic Corner Store", exact: true }).waitFor();
        await page.goBack();
        assert.equal(await control("Nickname").inputValue(), "Sample");
        assert.equal(await control("Other support you paid").inputValue(), "2");
        assert.equal(await control("Amount to allocate").inputValue(), "8");
        assert.ok(await control("Amount to allocate").isVisible());
        await tab("Coverage");
        await tab("Return to dependents");
        await click("Update amount");
        await panel.getByText(/\$10.00 left of \$18.00/).waitFor();
        await panel.locator(".hp-totals").getByText("Half or less", { exact: true }).waitFor();

        await click("+ Add dependent");
        const other = panel.locator(".hp-person").first();
        await other.locator("summary").filter({ hasText: "Annual support" }).click();
        await other.getByLabel("Household transaction").selectOption("original-expense");
        assert.equal(await other.getByLabel("Amount to allocate").inputValue(), "10.00");
        await other.getByRole("button", { name: "Link amount" }).click();
        const first = panel.locator(".hp-person").last();
        await first.getByRole("button", { name: "Edit amount" }).click();
        await first.getByLabel("Amount to allocate").fill("8.01");
        await first.getByText(/Only \$8.00 is available/).waitFor();
        await click("Cancel split");
        await other.getByRole("button", { name: "Remove draft" }).click();
        await panel.getByText(/\$10.00 left of \$18.00/).waitFor();
        await panel.locator("summary").filter({ hasText: "Tax and filing" }).click();
        await control("Income requires a return?").selectOption("no");
        await narrow();
        await screen("support");
        await control("Workspace link").selectOption("person-1");
        await tab("Coverage");
        for (const label of ["Alex", "Sample"]) {
          await click("+ Add coverage");
          await control("Coverage label").first().fill("Private option");
          await control("Coverage type").first().selectOption("individual");
          await control("Enrollment").first().selectOption("enrolled");
          await control("Applies to").first().selectOption({ label });
          await control("Paid per month").first().fill("125.25");
        }
        const warning = panel
          .getByRole("alert")
          .filter({ hasText: "same person has overlapping periods" });
        await warning.waitFor();
        await narrow();
        await control("Coverage label").first().fill("Separate dental policy");
        await warning.waitFor({ state: "hidden" });
        for (let i = 0; i < 2; i++)
          await panel.getByRole("button", { name: "Remove coverage", exact: true }).first().click();
        await tab("Dependents");
        await control("Workspace link").selectOption("");
        await tab("Coverage");
        await click("+ Add coverage");
        await control("Coverage label").fill("Synthetic option");
        await control("Employee only").fill("498");
        await control("Whole family").fill("498.01");
        await control("Meets minimum value?").selectOption("yes");
        await panel
          .locator(".hp-notes")
          .getByText(/Within limit/)
          .waitFor();
        await panel
          .locator(".hp-notes")
          .getByText(/Above limit/)
          .waitFor();
        await narrow();
        await page.goBack();
        assert.equal(await control("Nickname").inputValue(), "Sample");
        await page.goForward();
        assert.equal(await control("Whole family").inputValue(), "498.01");
        if (!local) {
          await page.route("**/api/command", (route) => route.abort(), { times: 1 });
          await click("Save plan");
          await panel.getByText(/Could not save/).waitFor();
          assert.equal(await control("Whole family").inputValue(), "498.01");
        }
        await click("Save plan");
        await panel.getByText("Saved plan · 2026").waitFor();
        await page.reload();
        assert.equal(await control("Whole family").inputValue(), "498.01");
        await control("Whole family").fill("700");
        await tab("Forecast care costs and benefits");
        await panel.getByText("New forecast", { exact: true }).waitFor();
        await page.goBack();
        assert.equal(await control("Whole family").inputValue(), "700");
        await page.reload();
        assert.equal(await control("Whole family").inputValue(), "498.01");
        await page.setViewportSize({ width: 1280, height: 800 });
        await screen("coverage");
        await click("+ Add coverage");
        await control("Coverage label").first().fill("Renewal");
        await control("Coverage type").first().selectOption("marketplace");
        await control("Enrollment").first().selectOption("enrolled");
        await control("Last month").first().selectOption("3");
        await control("C · Advance credit").fill("160");
        await control("Reviewed allowed credit").fill("120");
        await control("Paid per month").first().fill("25.55");
        await control("Coverage type").first().selectOption("individual");
        const retained = panel.getByRole("alert").filter({ hasText: "Marketplace amounts remain" });
        await retained.waitFor();
        await panel.getByText(/Advance \$160.00 · Reviewed credit \$120.00/).waitFor();
        await narrow();
        await control("Coverage type").first().selectOption("marketplace");
        assert.equal(await control("C · Advance credit").inputValue(), "160");
        await control("Coverage type").first().selectOption("individual");
        await click("Clear Marketplace amounts");
        await retained.waitFor({ state: "hidden" });
        assert.equal(await control("Paid per month").first().inputValue(), "25.55");
        await control("Coverage type").first().selectOption("marketplace");
        assert.equal(await control("C · Advance credit").inputValue(), "");
        assert.equal(await control("Reviewed allowed credit").inputValue(), "");
        await control("C · Advance credit").fill("160");
        await control("Reviewed allowed credit").fill("120");
        await page.setViewportSize({ width: 1280, height: 800 });
        await panel.locator(".hp-help").getByText("$120.00", { exact: true }).waitFor();
        const scenario = control("Credit scenario · Renewal · months 1–3");
        await scenario.selectOption("eligible");
        await panel.getByText(/Check Form 1095-A columns/).waitFor();
        await control("A · Enrollment premium").fill("510");
        await control("B · Silver benchmark").fill("600");
        await panel.getByText("$96.00", { exact: true }).waitFor();
        await control("Last month").first().selectOption("2");
        assert.equal(await control("Credit scenario · Renewal · months 1–2").inputValue(), "");
        await control("Last month").first().selectOption("3");
        assert.equal(await scenario.inputValue(), "");
        await scenario.selectOption("eligible");
        await control("Enrollment").first().selectOption("declined");
        await panel.getByText(/Resolve the advance payment on declined/).waitFor();
        await panel.getByText(/Check the flagged coverage/).waitFor();
        assert.equal(await scenario.count(), 0);
        await control("Enrollment").first().selectOption("enrolled");
        assert.equal(await scenario.inputValue(), "");
        await panel.getByText(/Check the flagged coverage/).waitFor({ state: "hidden" });
        await scenario.selectOption("ineligible");
        await panel
          .locator(".hp-help .hp-metrics")
          .getByText("$480.00", { exact: true })
          .last()
          .waitFor();
        await scenario.selectOption("eligible");
        assert.equal(await control("Reviewed allowed credit").inputValue(), "120");
        await panel.locator("summary").filter({ hasText: "Form 8962" }).click();
        await panel
          .locator(".hp-help")
          .getByText(/283% of poverty/)
          .scrollIntoViewIfNeeded();
        await screen("credit");
        await panel.locator("summary").filter({ hasText: "Coverage by month" }).click();
        const calendar = panel.locator(".hp-calendar");
        assert.equal(await calendar.count(), 12);
        assert.match(await calendar.nth(2).innerText(), /25.55/);
        assert.doesNotMatch(await calendar.nth(3).innerText(), /25.55/);
        await narrow();
        await tab("Compare");
        await panel
          .locator("summary")
          .filter({ hasText: "Compare 2026 Marketplace credits" })
          .click();
        await scenario.selectOption("eligible");
        await control("Claim Sample?").selectOption("no");
        const table = panel.getByRole("table", { name: "Marketplace credit comparison" });
        const review = panel.getByRole("status").filter({ hasText: "Tax family estimates" });
        await review.filter({ hasText: "Plan ·" }).waitFor();
        const creditNotice = table.locator("..").getByText(/Tax family estimates/);
        await creditNotice.filter({ hasText: "Plan ·" }).waitFor();
        await table.getByText("$96.00", { exact: true }).waitFor();
        await table.getByText("$174.00", { exact: true }).waitFor();
        await narrow();
        const openCompare = async (text) =>
          panel.locator("summary").filter({ hasText: text }).click();
        const metric = (name) =>
          panel
            .locator(".hp-metric")
            .filter({ has: page.getByText(name, { exact: true }) })
            .locator("strong");
        const mo = panel.getByRole("table", { name: "MO HealthNet income comparison" });
        await openCompare("Compare MO HealthNet");
        assert.equal(await mo.count(), 0);
        await control("Coverage month in 2026").selectOption("2");
        await control("Countable monthly income").fill("1860.01");
        await mo.getByText("$572.99 below", { exact: true }).waitFor();
        const sizeNotice = mo.locator("..").getByText(/Tax family estimates/);
        await sizeNotice.waitFor();
        await mo.getByText("$60.01 over", { exact: true }).waitFor();
        await panel.getByText(/in entered advances across 2 enrolled months/).waitFor();
        await panel.getByText("$320.00", { exact: true }).waitFor();
        await control("Trial monthly income").selectOption("change");
        await control("Trial countable monthly income").fill("1800");
        await mo.getByText("At limit").waitFor();
        await narrow();
        await mo.evaluate((el) => el.scrollIntoView({ block: "center" }));
        await screen("monthly-limits-mobile");
        await page.setViewportSize({ width: 1280, height: 880 });
        await mo.evaluate((el) => el.scrollIntoView({ block: "center" }));
        await screen("monthly-limits");
        await control("Household sizes").selectOption("custom");
        assert.equal(await sizeNotice.count(), 0);
        await control("Plan household size").fill("23");
        await control("Trial household size").fill("3");
        await panel.getByText(/covers 1–22 people/).waitFor();
        await mo.getByText("$1,265.00 below", { exact: true }).waitFor();
        await control("Household sizes").selectOption("plan");
        await control("Coverage month in 2026").selectOption("4");
        await mo.getByText("$36.00 below", { exact: true }).waitFor();
        await panel.getByText(/No enrolled Marketplace months/).waitFor();
        await openCompare("Try monthly support");
        await click("Try changes for Sample");
        await panel.getByText(/Complete each trial’s first month/).waitFor();
        await control("First month of support").selectOption("11");
        for (const [label, value] of Object.entries({
          "Your added cash cost": "35.50",
          "Their share of lodging": "50",
          "Their spending from income": "5",
          "Their spending from savings": "10",
          "Other payers’ contributions": "0",
        }))
          await control(label).fill(value);
        const support = panel.getByRole("region", { name: "Trial support for Sample" });
        await support.getByText("$141.00 more").waitFor();
        await control("Change in trial").selectOption("both");
        await control("Trial gross income").fill("5300");
        await control("Trial income requires a return?").selectOption("yes");
        await control("Claim Sample?").selectOption("yes");
        await review.filter({ hasText: "Both cases ·" }).waitFor();
        await panel.getByText(/Trial · Complete filer count, AGI/).waitFor();
        assert.equal(await table.count(), 0);
        await control("Trial Marketplace MAGI").fill("745.19");
        await creditNotice.filter({ hasText: "Both cases ·" }).waitFor();
        assert.equal(await metric("Marketplace income").last().innerText(), "$60,745.19");
        await table.getByRole("cell", { name: "$60,745.19", exact: true }).waitFor();
        await openCompare("Preview a summary");
        assert.doesNotMatch(await panel.locator("pre").first().innerText(), /745\.19|Trial/);
        await openCompare("Preview a summary");
        await support.getByText("This income test is unmet.").waitFor();
        await control("Trial gross income").fill("5299.99");
        await support.getByText("$0.01 below").waitFor();
        await control("Change in trial").selectOption("income");
        assert.equal(await control("Your added cash cost").count(), 0);
        await control("Change in trial").selectOption("support");
        assert.equal(await panel.getByText("$60,745.19", { exact: true }).count(), 0);
        await control("Claim Sample?").selectOption("no");
        await support.evaluate((el) => el.scrollIntoView({ block: "center" }));
        await screen("trial-support");
        await narrow();
        await click("No other cash changes");
        await control("Available savings").fill("96.50");
        await control("Reserve target").selectOption("6");
        assert.equal(await metric("Monthly change").innerText(), "−$35.50");
        assert.equal(await metric("Through December").innerText(), "−$71.00");
        assert.equal(await metric("Full months covered").innerText(), "2");
        assert.equal(await metric("Still needed").innerText(), "$116.50");
        await control("Monthly draw").fill("11");
        assert.equal(await metric("Still needed").innerText(), "$0.00");
        assert.equal(await metric("Starting cash needed").innerText(), "$71.00");
        await control("Monthly draw").fill("");
        await control("Starting month").selectOption("12");
        await control("Contributions received").fill("80");
        await control("Available savings").fill("35.49");
        assert.equal(await metric("Through December").innerText(), "$9.00");
        assert.equal(await metric("Draw used").innerText(), "$0.00");
        assert.equal(await metric("Starting cash needed").innerText(), "$35.50");
        assert.equal(await metric("Savings shortfall").innerText(), "$0.01");
        await panel.getByText("First short in Nov").waitFor();
        await openCompare("Cash changes by month");
        const cashTable = panel.getByRole("table", { name: "Cash changes by month" });
        assert.equal(await cashTable.locator("tbody tr").count(), 12);
        await cashTable.getByRole("row", { name: /Nov.*−\$0.01/ }).waitFor();
        await cashTable.getByRole("row", { name: /Dec.*\$44.49/ }).waitFor();
        await narrow();
        await cashTable.evaluate((el) => el.scrollIntoView({ block: "center" }));
        await screen("cash-timing-mobile");
        await control("Available savings").fill("999999999.99");
        await narrow();
        await control("Available savings").fill("35.49");
        await page.setViewportSize({ width: 1280, height: 880 });
        await cashTable.evaluate((el) => el.scrollIntoView({ block: "center" }));
        await screen("cash-timing");
        await control("Contributions received").fill("0");
        await control("Your added cash cost").fill("bad");
        assert.equal(await metric("Draw used").innerText(), "—");
        assert.equal(await cashTable.count(), 0);
        await click("Remove trial for Sample");
        assert.equal(await metric("Monthly change").innerText(), "$0.00");
        await click("Try changes for Sample");
        await panel
          .locator("summary")
          .filter({ hasText: "Estimate 2026 earned income credits" })
          .click();
        await control("Qualifying children for EIC").selectOption("3");
        await control("Annual EIC earnings").fill("60000");
        await control("EIC investment income").fill("0");
        await control("Remaining Missouri tax").fill("90");
        await panel.getByText("$621.00", { exact: true }).waitFor();
        await panel.getByText("$90.00", { exact: true }).waitFor();
        await control("EIC investment income").fill("4500");
        await panel.getByText(/Missouri guidance differs/).waitFor();
        await control("Investment income method").selectOption("worksheet");
        assert.equal(await metric("Federal EIC").innerText(), "—");
        await control("Passive income").fill("6710");
        await control("Allowed passive losses").fill("2310");
        await control("Other investment income").fill("100.01");
        await panel.getByText(/Working Family credit .*0.01 over/).waitFor();
        assert.equal(await metric("Working Family credit").innerText(), "$0.00");
        assert.equal(await metric("Federal EIC").innerText(), "$621.00");
        await control("Allowed passive losses").fill("9000");
        assert.equal(await metric("Investment income total").innerText(), "$100.01");
        await control("Investment income method").selectOption("total");
        assert.equal(await control("EIC investment income").inputValue(), "4500");
        await narrow();
        await click("Reset comparison");
        assert.equal(await scenario.inputValue(), "");
        assert.equal(await control("Annual EIC earnings").inputValue(), "");
        assert.equal(await control("Coverage month in 2026").inputValue(), "");
        assert.equal(await control("Available savings").inputValue(), "");
        assert.equal(
          await panel.getByRole("region", { name: "Trial support for Sample" }).count(),
          0,
        );
        // The draft and saved plan share the same beforeVersion. A comparison
        // must not carry its assumptions over to the restored people or policies.
        await control("Claim Sample?").selectOption("no");
        await openCompare("Try monthly support");
        await click("Try changes for Sample");
        await control("Available savings").fill("18");
        await click("Discard draft");
        assert.equal(await control("Claim Sample?").inputValue(), "yes");
        assert.equal(await control("Available savings").inputValue(), "");
        assert.equal(await control("Your added cash cost").count(), 0);
        assert.equal(await scenario.count(), 0);
        await control("Claim Sample?").selectOption("no");
        await control("Added costs").fill("400");
        await control("Contributions received").fill("120");
        await control("Lost pay").fill("10");
        assert.equal(await metric("Monthly change").innerText(), "−$290.00");
        await panel.locator("summary").filter({ hasText: "Preview a summary" }).click();
        assert.doesNotMatch(
          await panel.locator("pre").first().innerText(),
          /Sample|Synthetic option|original-expense/,
        );
        await narrow();
        await tab("Dependents");
        await click("Archive");
        await click("Show archived (1)");
        await click("Restore");
        await click("Discard draft");
        await control("Plan year").selectOption("2027");
        await click("Copy prior people only");
        assert.equal(await control("Nickname").inputValue(), "Sample");
        assert.equal(await control("Year-end age").inputValue(), "");
        assert.equal(await control("Plan to claim this year?").inputValue(), "unknown");
        await control("Plan to claim this year?").selectOption("no");
        await openCompare("Annual support worksheet");
        for (const label of [
          "Other support you paid",
          "Lodging you provided",
          "Other reimbursements received",
          "Their savings spent",
          "Other support",
        ])
          await control(label).fill("0");
        await control("Their income spent").fill("200");
        await openCompare("Tax and filing checks");
        await control("General requirements met?").selectOption("yes");
        await control("Competing claim or release?").selectOption("no");
        await control("Qualifying child of any taxpayer?").selectOption("no");
        await control("Their gross income").fill("5400");
        await tab("Income");
        await control("Tax filers").selectOption("1");
        await control("Estimated annual AGI").fill("31000");
        await tab("Compare");
        await control("Claim Sample?").selectOption("yes");
        await openCompare("Compare 2027 dependent credits");
        await control("Tax available for credits").fill("1500");
        await panel.getByText(/must provide more than half/).waitFor();
        await openCompare("Try monthly support");
        await click("Try changes for Sample");
        await control("First month of support").selectOption("12");
        for (const label of [
          "Your added cash cost",
          "Their spending from income",
          "Their spending from savings",
          "Other payers’ contributions",
        ])
          await control(label).fill("0");
        await control("Their share of lodging").fill("200");
        await panel.getByText("Exactly half").waitFor();
        await review.filter({ hasText: "Trial ·" }).waitFor();
        await control("Their share of lodging").fill("200.01");
        await panel.getByText("Change in credits · +$500.00").waitFor();
        assert.equal(await review.count(), 0);
        await openCompare("Compare MO HealthNet");
        await control("Coverage month in 2027").selectOption("4");
        await panel.getByText(/No reviewed limit after March/).waitFor();
        assert.equal(await mo.count(), 0);
        await openCompare("Check 2027 EIC investment income");
        await control("EIC investment income").fill("-10");
        await panel.getByText(/Check investment amounts/).waitFor();
        await control("EIC investment income").fill("12600.01");
        assert.equal(await panel.getByText(/Check investment amounts/).count(), 0);
        await panel.getByText(/Federal EIC .*0.01 over/).waitFor();
        await narrow();
        const saved = await snapshot();
        assert.deepEqual(saved.entries, fixture.entries);
        assert.equal(saved.financeEvents.length, 1);
        assert.equal(saved.financeEvents[0].value.people[0].claim, "yes");
        await click("Discard draft");
        await control("Plan year").selectOption("2026");
        await tab("Coverage");
        await control("Enrollment").selectOption("enrolled");
        await control("Paid per month").fill("20");
        if (local) await click("Save plan");
        else {
          await loseReply("Save plan", async () => {
            await control("Paid per month").fill("35");
            await tab("Forecast care costs and benefits");
            await page.goBack();
            await refresh();
            await panel.getByText(/A newer plan was saved/).waitFor();
            assert.equal(await control("Paid per month").inputValue(), "35");
            assert.ok(await panel.getByRole("button", { name: "Save plan" }).isDisabled());
            await click("Discard draft");
          });
          assert.equal(await control("Paid per month").inputValue(), "20");
        }
        await panel.getByText("Saved plan · 2026").waitFor();
        await page.setViewportSize({ width: 1280, height: 880 });
        await tab("Forecast care costs and benefits");
        const summary = (name) =>
          panel.locator("summary").filter({ hasText: name }).first().click();
        const ending = async (value) =>
          panel.locator(".sf-stats .hp-metric").first().getByText(value, { exact: true }).waitFor();
        await panel.getByText("New forecast", { exact: true }).waitFor();
        await screen("start");
        await summary("Base cash and timing");
        await control("Balances through").fill("2026-11-30");
        await control("Minimum available cash").fill("200");
        await control("Check a funding bank").selectOption("household.bank");
        await summary("Base cash and timing");
        await ending("$982.00");
        await tab("Cash changes");
        await panel.getByText(/First payment 2026-12-01/).waitFor();
        await click("Include premium");
        await panel.getByText("Once on 2026-12-01").waitFor();
        await tab("Outlook");
        await summary("Base cash and timing");
        await control("Balances through").fill("2026-12-01");
        await tab("Check cash changes");
        await panel.getByText(/No premium payments in this forecast/).waitFor();
        await control("Monthly due day").fill("31");
        await panel.getByText("Once on 2026-12-31").waitFor();
        await tab("Review 2027 coverage");
        assert.equal(await control("Plan year").inputValue(), "2027");
        await page.goBack();
        assert.equal(await control("Monthly due day").inputValue(), "31");
        await tab("Outlook");
        await summary("Base cash and timing");
        await control("Balances through").fill("2026-11-30");
        await tab("Cash changes");
        await control("Monthly due day").fill("1");
        await ending("$962.00");
        await click("+ Add change");
        assert.equal(await panel.getByRole("button", { name: "Save forecast" }).isDisabled(), true);
        await control("Short label").fill("Synthetic cost");
        await control("For whom").selectOption({ label: "Sample" });
        await control("Amount each time").fill("125");
        await panel.getByText("$1,500.00 scheduled", { exact: true }).waitFor();
        await control("First date").fill("2028-01-01");
        await panel.getByText(/No dates in this forecast/).waitFor();
        await control("First date").fill("2026-12-01");
        await ending("−$538.00");
        await tab("Benefits");
        await click("+ Add benefit");
        await control("Program").selectOption("respite");
        await control("Recipient").selectOption({ label: "Sample" });
        await control("Application status").selectOption("applied");
        await control("Effect on cash").selectOption("offset");
        await control("Cost to reduce").selectOption({ index: 1 });
        await control("Monthly reduction limit").fill("50");
        await control("Effective from").fill("2026-12-01");
        await control("Review or renewal").fill("2027-01-02");
        await ending("−$538.00");
        // A changed recipient must not make the old target silently disappear.
        const originalCost = await control("Cost to reduce").inputValue();
        await tab("Cash changes");
        await control("For whom").selectOption("");
        await tab("Benefits");
        assert.equal(await control("Cost to reduce").inputValue(), originalCost);
        await panel.getByText(/Review the linked cost · Synthetic cost/).waitFor();
        await tab("Check cash changes");
        await control("For whom").selectOption({ label: "Sample" });
        await ending("−$538.00");
        await tab("Benefits");
        await tab("Savings");
        await click("+ Add savings");
        await control("Costs covered").selectOption({ label: "Sample" });
        await control("Savings balance").fill("225");
        await control("Protected amount").fill("25");
        await control("Monthly spending limit").fill("80");
        await ending("−$338.00");
        await control("Protected amount").fill("225");
        await panel.getByText("At start", { exact: true }).waitFor();
        await ending("−$538.00");
        await control("Protected amount").fill("25");
        await page.goBack();
        assert.equal(await control("Application status").inputValue(), "applied");
        await page.goForward();
        assert.equal(await control("Savings balance").inputValue(), "225");
        await tab("Outlook");
        await summary("What if");
        await control("Benefit scenario").selectOption("pending");
        await control("Assume approval from").fill("2027-03-01");
        await panel
          .locator(".sf-settings .hp-metric")
          .filter({ hasText: "What if · ending" })
          .getByText("$112.00", { exact: true })
          .waitFor();
        await tab("Benefits");
        await panel.getByText("What if · $450.00 toward bills").waitFor();
        await panel.getByText("9 bills · 2027-03-01 to 2027-11-01").waitFor();
        await tab("Outlook");
        await summary("What if");
        await control("Assume approval from").fill("");
        await panel
          .locator(".sf-settings .hp-metric")
          .filter({ hasText: "What if · ending" })
          .getByText("$262.00", { exact: true })
          .waitFor();
        await summary("What if");
        await page.evaluate(() => window.scrollTo(0, 0));
        await screen("trial");
        await control("Inspect month").press("Home");
        assert.match(await control("Inspect month").getAttribute("aria-valuetext"), /982.00/);
        await control("Inspect month").press("End");
        await narrow();
        await panel.locator(".sf-chart").scrollIntoViewIfNeeded();
        await screen("narrow");
        await tab("Monthly detail");
        assert.equal(await panel.locator(".sf-period").count(), 12);
        await summary("Dec 2026");
        await narrow();
        const downloaded = page.waitForEvent("download");
        await click("Download monthly CSV");
        const csv = (await downloadBytes(await downloaded)).toString();
        assert.equal(csv.trim().split("\r\n").length, 13);
        assert.match(csv.trim().split("\r\n").at(-1), /,-338.00,/);
        assert.doesNotMatch(csv, /Sample|Synthetic|respite|262.00/);
        if (local) await click("Save forecast");
        else
          await loseReply("Save forecast", async () => {
            await tab("Household planner");
            await page.goBack();
            await refresh();
          });
        await panel.getByText("Forecast saved", { exact: true }).waitFor();
        await page.reload();
        await ending("−$338.00");
        await tab("Outlook");
        await summary("What if");
        assert.equal(await control("Benefit scenario").inputValue(), "approved");
        await summary("What if");
        await tab("Benefits");
        await narrow();
        await control("Application status").selectOption("approved");
        await ending("$262.00");
        await panel.getByText("Plan · $600.00 toward bills").waitFor();
        if (local) await click("Save forecast");
        else
          await loseReply("Save forecast", async () => {
            await tab("Household planner");
            await page.goBack();
            await click("Save forecast");
          });
        await panel.getByText("Forecast saved", { exact: true }).waitFor();
        await tab("Monthly detail");
        await summary("Dec 2026");
        await panel
          .locator(".sf-period[open]")
          .getByText(/Sample · Bill \$125.00 · Assistance \$50.00 · Savings \$75.00/)
          .waitFor();
        await narrow();
        await tab("Benefits");
        // A deposit after the horizon and competing reductions must never
        // overstate the amount the household can spend.
        await click("+ Add benefit");
        await control("Application status").first().selectOption("approved");
        await control("Effect on cash").first().selectOption("cash");
        await control("Monthly benefit").fill("22.75");
        await control("First deposit").fill("2027-11-30");
        await ending("$284.75");
        await panel.getByText("Plan · $22.75 in deposits").waitFor();
        await control("First deposit").fill("2027-12-01");
        await panel.getByText(/No deposits in this forecast/).waitFor();
        await ending("$262.00");
        await control("Application status").first().selectOption("applied");
        await control("Effect on cash").first().selectOption("offset");
        await control("Recipient").first().selectOption({ label: "Sample" });
        await control("Cost to reduce").first().selectOption(originalCost);
        await control("Monthly reduction limit").first().fill("125");
        await control("Effective from").first().fill("2026-12-01");
        await tab("Outlook");
        await summary("What if");
        await control("Benefit scenario").selectOption("pending");
        await tab("Benefits");
        await panel.getByText("What if · $1,500.00 toward bills").waitFor();
        await panel.getByText("Plan · $600.00 toward bills").waitFor();
        await panel.getByText(/What if · No cost left to reduce/).waitFor();
        await ending("$262.00");
        await click("Discard draft");
        await page.goto(root + "?page=attention&from=2027-01-02");
        const row = page.locator(".attention-list li").filter({ hasText: "Review household plan" });
        await row.getByRole("link", { name: "Review", exact: true }).click();
        assert.equal(await control("Application status").inputValue(), "approved");
        await narrow();
        // A contradictory statement must still reach the forecast when there
        // are no enrolled Marketplace rows, including after a save and reload.
        await page.goto(root + "?page=household-plan&year=2026&planSection=coverage");
        await click("+ Add coverage");
        await control("Coverage label").first().fill("Review option");
        await control("Coverage type").first().selectOption("marketplace");
        await control("Enrollment").first().selectOption("declined");
        await control("C · Advance credit").fill("12");
        await click("Save plan");
        await panel.getByText("Saved plan · 2026").waitFor();
        await page.reload();
        await tab("Forecast care costs and benefits");
        await tab("Cash changes");
        await panel
          .getByText(/2026 Marketplace review · Resolve the advance payment on declined/)
          .waitFor();
        await panel.getByText("Household pays $700.00").waitFor();
        await panel.getByText("Outside savings $200.00").waitFor();
        await control("Monthly due day").fill("31");
        await click("+ Add change");
        await control("Type of change").first().selectOption("premium");
        await control("Amount each time").first().fill("20.00");
        await control("First date").first().fill("2026-12-31");
        await control("Repeat").first().selectOption("once");
        await summary("Check possible duplicates (1)");
        await panel.getByText(/Health premium matches linked premium · Synthetic option/).waitFor();
        await ending("$242.00");
        await click("Remove change 1");
        await ending("$262.00");
        await tab("Benefits");
        await click("+ Add benefit");
        await control("Application status").first().selectOption("approved");
        await control("Effect on cash").first().selectOption("offset");
        const cost = control("Cost to reduce").first();
        await cost.selectOption({ index: 1 });
        const premium = await cost.inputValue();
        assert.match(
          await cost.locator("option:checked").innerText(),
          /Synthetic option · Jan–Dec 2026 .*20.00/,
        );
        await control("Monthly reduction limit").first().fill("10");
        await control("Effective from").first().fill("2027-01-01");
        await panel.getByText(/No matching bills/).waitFor();
        await tab("Outlook");
        await tab("Check benefit dates and costs");
        await control("Effective from").first().fill("2026-12-31");
        await panel.getByText("Plan · $10.00 toward bills").waitFor();
        await ending("$272.00");
        await click("Save forecast");
        await panel.getByText("Forecast saved", { exact: true }).waitFor();
        // Correcting the same policy should retain its due day and the award
        // only after review. Discard must leave the original link untouched.
        const openCoverage = async () => {
          await page.goto(root + "?page=household-plan&year=2026&planSection=coverage");
          await control("Coverage label").last().waitFor();
          assert.equal(await control("Coverage label").last().inputValue(), "Synthetic option");
        };
        const reviewChange = async () => {
          await click("Save plan");
          await panel.getByText("Saved plan · 2026").waitFor();
          await tab("Forecast care costs and benefits");
          await tab("Review linked premiums");
          assert.equal(await control("Monthly due day").inputValue(), "31");
          assert.ok(await panel.getByRole("button", { name: "Unlink premium" }).isDisabled());
        };
        await openCoverage();
        await control("First month").last().selectOption("12");
        await control("Paid per month").last().fill("35");
        await reviewChange();
        await panel.getByText("Linked · Jan–Dec 2026").waitFor();
        await panel.getByText("Now saved · Dec 2026").waitFor();
        await narrow();
        await panel.locator(".sf-premium").evaluate((el) => el.scrollIntoView({ block: "start" }));
        await screen("premium-review");
        await click("Use updated premium");
        await ending("$257.00");
        await click("Discard draft");
        await panel.getByText("Forecast paused").waitFor();
        await click("Use updated premium");
        await click("Save forecast");
        await panel.getByText("Forecast saved", { exact: true }).waitFor();
        await page.reload();
        await ending("$257.00");
        assert.equal(await control("Monthly due day").inputValue(), "31");
        await tab("Linked benefits");
        assert.equal(await cost.inputValue(), premium);
        await panel.getByText("Plan · $10.00 toward bills").waitFor();

        // Moving the policy to someone else requires a deliberate relink.
        await openCoverage();
        await control("Applies to").last().selectOption({ label: "Sample" });
        await reviewChange();
        await panel.getByText(/person on this policy changed/).waitFor();
        assert.equal(await panel.getByRole("button", { name: "Use updated premium" }).count(), 0);
        await tab("Linked benefits");
        await panel.getByText(/Review the linked cost · Synthetic option/).waitFor();
        assert.equal(await cost.inputValue(), premium);
        await narrow();
        await control("Effect on cash").first().selectOption("track");
        await tab("Review linked premiums");
        await click("Unlink premium");
        await ending("$282.00");
        await click("Include premium");
        await ending("$247.00");
        await click("Save forecast");
        await panel.getByText("Forecast saved", { exact: true }).waitFor();
        await page.reload();
        await ending("$247.00");
        const final = await snapshot();
        assert.deepEqual(final.entries, fixture.entries);
        const forecasts = final.financeEvents.filter((e) => e.type === "support-forecast");
        assert.equal(forecasts.length, 5);
        assert.equal(forecasts[3].value.awards[0].target, premium);
        assert.equal(forecasts[4].value.awards[0].target, "");
        assert.notEqual(forecasts[4].value.premiums[0].key, premium);
        assert.deepEqual(errors, []);
        console.log(engine, mode, "household planner and support forecast passed");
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

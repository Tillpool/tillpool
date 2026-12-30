// Isolated synthetic installations only; no live URL/data-directory argument.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, firefox } from "playwright";
import { appServer } from "../build/src/server/http.js";
import { SQLiteStore } from "../build/src/server/store.js";
import { applyCommand, createState } from "../build/src/shared/domain.js";
import { blankPlan, newCoverage, newDependent } from "../build/src/shared/household-plan.js";
import { WAGE_BOXES, taxWageContext } from "../build/src/shared/tax-wages.js";
import { taxContextVersion } from "../build/src/shared/tax-finance.js";
import { PROJECTION_CHECKS } from "../build/src/shared/tax-projection.js";
import { downloadBytes, localWorkspace, readTar, seedBrowser } from "./browser-test-utils.mjs";
const directory = await mkdtemp(join(tmpdir(), "tillpool-projection-check-"));
const evidence = await mkdtemp(join(tmpdir(), "tillpool-projection-evidence-"));
async function checkDependentCredits(page, panel, engine, mode) {
  const planner = page.locator(".hp");
  const tab = (name) => planner.getByRole("link", { name, exact: true }).click();
  const button = (name) => panel.getByRole("button", { name, exact: true }).click();
  const field = (name) => planner.getByLabel(name, { exact: true }).first();
  const narrow = async () => {
    await page.setViewportSize({ width: 320, height: 800 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  };
  await panel.getByRole("link", { name: "Review dependent claims" }).click();
  await tab("Income");
  await field("Tax filers").selectOption("1");
  await field("Estimated annual AGI").fill("92000");
  await tab("Dependents");
  for (const [alias, relation, age] of [
    ["Example Adult", "relative", "39"],
    ["Example Student", "child", "16"],
  ]) {
    await planner.getByRole("button", { name: "+ Add dependent", exact: true }).click();
    await field("Nickname").fill(alias);
    await field("Relationship").selectOption(relation);
    await field("Year-end age").fill(age);
    await field("Plan to claim this year?").selectOption("yes");
    await field("Time living together").selectOption(relation === "child" ? "full" : "short");
    const card = planner.locator(".hp-person").first();
    await card.locator("summary").filter({ hasText: "Annual support" }).click();
    for (const label of [
      "Lodging you provided",
      "Other reimbursements received",
      "Their income spent",
      "Their savings spent",
      "Other support",
    ])
      await field(label).fill("0");
    await field("Other support you paid").fill("1200.25");
    await card.locator("summary").filter({ hasText: "Tax and filing" }).click();
    await field("General requirements met?").selectOption("yes");
    await field("Competing claim or release?").selectOption("no");
    if (relation === "relative") {
      await field("Qualifying child of any taxpayer?").selectOption("no");
      await field("Their gross income").fill("80");
    }
  }
  await planner.getByRole("button", { name: "Save plan", exact: true }).click();
  await planner.getByText("Saved plan · 2026").waitFor();
  await tab("Open tax projection");
  await page.getByRole("button", { name: "Jump to federal & Missouri projection" }).click();
  assert.ok(await panel.evaluate((el) => el === document.activeElement));
  await panel.getByText(/Projection input sources changed/).waitFor();
  assert.equal(await panel.locator(".tax-totals").count(), 0);
  await panel.getByRole("link", { name: "Compare credit scenarios" }).click();
  await field("Claim Example Adult?").selectOption("no");
  await planner.locator("summary").filter({ hasText: "Compare 2026 dependent credits" }).click();
  await field("Credit ID check · Example Student").selectOption("ctc");
  await field("Tax available for credits").fill("400");
  await field("Earned income for ACTC").fill("30000");
  await planner.getByText("Change in credits · $0.00").waitFor();
  await field("Tax available for credits").fill("1500");
  await planner.getByText("Change in credits · −$500.00").waitFor();
  assert.deepEqual(
    await planner
      .getByRole("row", { name: /Possible ACTC/ })
      .locator("td")
      .allTextContents(),
    ["$1,200.00", "$700.00"],
  );
  await narrow();
  await planner
    .getByRole("table", { name: "Dependent credit comparison" })
    .evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: join(evidence, engine + "-" + mode + "-mobile-trial.png") });
  await planner
    .locator("details")
    .filter({ has: page.getByRole("table", { name: "Dependent credit comparison" }) })
    .screenshot({ path: join(evidence, engine + "-" + mode + "-comparison.png") });
  await planner.getByRole("button", { name: "Reset comparison" }).click();
  assert.equal(await field("Tax available for credits").inputValue(), "");
  assert.equal(await field("Claim Example Adult?").inputValue(), "yes");
  await page.goBack();
  await button("Review projection inputs");
  const id = panel.getByLabel("Credit ID check · Example Student", { exact: true });
  assert.equal(await id.inputValue(), "");
  for (const check of await panel.locator(".tax-projection-checks input").all())
    await check.check();
  await button("Save projection review");
  await panel.getByText(/Confirm identification for each child/).waitFor();
  await button("Review projection inputs");
  await id.selectOption("ctc");
  for (const check of await panel.locator(".tax-projection-checks input").all())
    await check.check();
  await narrow();
  await button("Save projection review");
  const result = panel.getByRole("heading", { name: /\$2,681\.00 combined tax reduction/ });
  await result.waitFor();
  await narrow();
  await panel.screenshot({ path: join(evidence, engine + "-" + mode + "-credits.png") });
  await page.setViewportSize({ width: 1100, height: 850 });
  await page.reload();
  await result.waitFor();
  await panel.screenshot({ path: join(evidence, engine + "-" + mode + "-credits-wide.png") });
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download annual tax archive", exact: true }).click();
  const files = readTar(await downloadBytes(await pending));
  const projection = JSON.parse(files.get("projection.json"));
  assert.equal(projection.totals.federalTaxCents, "1966455");
  assert.equal(projection.totals.missouriTaxCents, "245200");
  assert.equal(projection.dependentCredits.combinedReductionCents, "268100");
  for (const text of files.values())
    assert.doesNotMatch(String(text), /Example Student|Example Adult|1200\.25/);
}

const store = new SQLiteStore(join(directory, "ledger.sqlite"));
const at = "2026-10-30T12:00:00.000Z";
let state = createState(
  {
    name: "Synthetic projection household",
    people: ["Alex", "Sam"],
    businesses: Array.from({ length: 4 }, (_, i) => ({
      name: `Studio ${i}`,
      owner: "Alex",
      balance: "0",
      cardBalance: "0",
    })),
    mainBalance: "0",
    mainCardBalance: "0",
    openingDate: "2026-01-01",
  },
  "projection-browser",
  at,
);
function post(kind, value) {
  state = applyCommand(state, {
    id: `fixture-${state.revision}`,
    expectedRevision: state.revision,
    type: "finance-change",
    payload: { kind, value },
  });
}
post("tax-year", {
  id: "year",
  beforeVersion: null,
  year: 2026,
  personIds: ["person-1"],
  filingStatus: "single",
  residency: "full-year-mo",
  notes: "Synthetic profile",
  sourceItemId: "",
});
const originalYear = state;
post("tax-wage", {
  ...Object.fromEntries(WAGE_BOXES.map((b) => [b.key, "0"])),
  id: "annual-wage",
  beforeVersion: null,
  yearId: "year",
  personId: "person-1",
  employer: "Example employer",
  statementReference: "Example",
  statementKind: "original",
  status: "reviewed",
  federalWagesCents: "3172500",
  missouriWagesCents: "3172500",
  socialSecurityWagesCents: "3172500",
  medicareWagesCents: "3172500",
  federalWithholdingCents: "35000",
  contextVersion: taxWageContext(state, "year"),
  sourceItemId: "",
  sourceFingerprint: "",
  notes: "Reviewed synthetic form",
});
post("household-plan", {
  ...blankPlan(2026),
  filers: "1",
  agi: "84000",
  additions: "0",
  people: [
    {
      ...newDependent("private-id"),
      name: "Hidden Student",
      relation: "child",
      age: "9",
      stay: "full",
      claim: "yes",
      otherClaim: "no",
      general: "yes",
      files: "no",
      paid: "100",
      reimbursed: "0",
      lodging: "0",
      own: "0",
      savings: "0",
      others: "0",
    },
  ],
  coverage: [
    {
      ...newCoverage("private-policy"),
      label: "Hidden Silver",
      kind: "marketplace",
      status: "enrolled",
      person: "person-1",
      premium: "410",
      benchmark: "400",
      advance: "325",
      paid: "85",
    },
  ],
});
const creditCase = state;
state = originalYear;

async function checkAnnualCredits(page, panel, engine, mode) {
  if (mode === "browser") await seedBrowser(page, creditCase);
  else {
    const current = await store.load();
    await store.restore(creditCase, current.slotId, current.state.revision);
  }
  await page.goto(base + (mode === "browser" ? "/local/" : "/") + "?page=taxes&year=2026");
  await panel.getByRole("button", { name: "Set up projection review", exact: true }).click();
  const field = (name) => panel.getByLabel(name, { exact: true });
  for (const check of await panel.locator(".tax-projection-checks input").all())
    await check.check();
  await field("Credit ID check · Hidden Student").selectOption("ctc");
  await field("Period 1 · Hidden Silver · months 1–12").selectOption("ptc-eligible-1");
  await field("Filer eligibility for EIC").selectOption("eic-eligible");
  await field("EIC child 1 · Hidden Student").selectOption("eic-count-1");
  await field("Schedule 3-A outcome").selectOption("refund-receive");
  await field("Qualified premiums · Alex (USD)").fill("1020");
  await field("Projection review and source notes").fill(
    "Reviewed synthetic premiums and eligibility",
  );
  await page.setViewportSize({ width: 320, height: 800 });
  const narrow = async () =>
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await narrow();
  await panel.getByRole("button", { name: "Save projection review", exact: true }).click();
  await panel.getByText("−$3,669.00", { exact: true }).waitFor();
  await panel.locator("summary").filter({ hasText: "Form 8962" }).click();
  await panel.getByText(/150% of poverty/).waitFor();
  await panel
    .getByText(/Federal EIC .*12,200.00 below.*Missouri Working Family credit .*4,500.00 below/)
    .waitFor();
  await narrow();
  await panel.screenshot({ path: join(evidence, engine + "-" + mode + "-annual-mobile.png") });
  await page.setViewportSize({ width: 1100, height: 850 });
  await page.reload();
  await panel.getByText("−$3,669.00", { exact: true }).waitFor();
  await panel.screenshot({ path: join(evidence, engine + "-" + mode + "-annual.png") });
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download annual tax archive", exact: true }).click();
  const files = readTar(await downloadBytes(await pending));
  const r = JSON.parse(files.get("projection.json"));
  assert.equal(r.totals.additionalChildCreditCents, "14400");
  assert.equal(r.totals.earnedIncomeCreditCents, "317500");
  assert.equal(r.totals.missouriPremiumSubtractionCents, "102000");
  assert.equal(r.totals.workingFamilyCreditCents, "50600");
  assert.equal(r.marketplace.repaymentCents, "42900");
  for (const text of files.values())
    assert.doesNotMatch(String(text), /Hidden Student|Hidden Silver|private-policy|private-id/);
  await panel.getByRole("button", { name: "Review projection inputs", exact: true }).click();
  assert.equal(await field("Schedule 3-A outcome").inputValue(), "");
  assert.equal(await field("Qualified premiums · Alex (USD)").inputValue(), "1020.00");
}

function addActivities() {
  for (const kind of ["business", "rental"]) {
    post("tax-activity", {
      id: kind,
      beforeVersion: null,
      yearId: "year",
      kind,
      name: kind === "business" ? "Studio projection" : "Oak rental",
      personId: "person-1",
      bookId: kind === "business" ? "business-a" : "",
      classification: kind === "business" ? "sole-proprietor" : "direct-property",
      location: "Missouri",
      ownership: "Individual 100%",
      availableDate: "2026-01-01",
      rentalDays: 365,
      personalDays: 0,
      priorDepreciationCents: "0",
      suspendedLossCents: "0",
      archived: false,
      notes: "Reviewed activity",
      sourceItemId: "",
    });
    const value = {
      id: `line-${kind}`,
      beforeVersion: null,
      activityId: kind,
      contextVersion: "",
      line: kind === "business" ? "receipts" : "rent",
      amountCents: kind === "business" ? "10000000" : "1200000",
      transactionId: "",
      sourceBookId: "",
      sourceFingerprint: "",
      status: "reviewed",
      sourceItemId: "",
      notes: "Synthetic annual summary",
    };
    post("tax-workpaper", { ...value, contextVersion: taxContextVersion(state, value) });
  }
}
addActivities();
const regularCase = state;
state = originalYear;
const profile = state.financeEvents.find((e) => e.type === "tax-year");
post("tax-year", {
  ...profile.value,
  beforeVersion: profile.id,
  filingStatus: "joint",
  personIds: ["person-1", "person-2"],
});
addActivities();
post("household-plan", {
  ...blankPlan(2026),
  filers: "2",
  additions: "0",
  people: [
    {
      ...newDependent("trial-person"),
      name: "Trial relative",
      age: "46",
      relation: "relative",
      stay: "short",
      qualifyingChild: "no",
      general: "yes",
      otherClaim: "no",
      claim: "no",
      gross: "1900",
      paid: "3400",
      own: "1800",
      savings: "500",
      others: "0",
      lodging: "0",
      reimbursed: "0",
      files: "no",
    },
  ],
  coverage: [
    {
      ...newCoverage("hidden-period"),
      person: "person-1",
      kind: "marketplace",
      label: "Private enrollment",
      status: "enrolled",
      paid: "310",
      premium: "410",
      benchmark: "400",
      advance: "100",
    },
    {
      ...newCoverage("hidden-employer"),
      person: "person-1",
      label: "Private employer",
      subsidized: "yes",
      status: "declined",
      through: "3",
      decision: "yes",
    },
  ],
});
const deductionCase = state;
state = regularCase;

async function checkDeductions(page, panel, engine, mode) {
  if (mode === "browser") await seedBrowser(page, deductionCase);
  else {
    const current = await store.load();
    await store.restore(deductionCase, current.slotId, current.state.revision);
  }
  await page.goto(base + (mode === "browser" ? "/local/" : "/") + "?page=taxes&year=2026");
  const click = (name) => page.getByRole("button", { name, exact: true }).click();
  const field = (name) => page.getByLabel(name, { exact: true });
  const narrow = async () =>
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.locator(".tax-activities button").filter({ hasText: "Oak rental" }).click();
  await click("Edit activity");
  await field("Ownership / tax classification").selectOption("trust-property");
  await field("Trust reporting method").selectOption("grantor");
  await field("Trust statement reviewed").selectOption("owner");
  await click("Use full tax year");
  await field("Ownership and reporting treatment").fill("Synthetic full grantor statement");
  await field("Reporting member’s share (%)").fill("150");
  await click("Save activity");
  await page.getByRole("alert").filter({ hasText: "grantor share" }).waitFor();
  await field("Reporting member’s share (%)").fill("37.5");
  await field("Reporting household member").selectOption("person-2");
  assert.equal(await field("Reporting member’s share (%)").inputValue(), "");
  assert.equal(await field("Trust statement reviewed").inputValue(), "unknown");
  await field("Trust statement reviewed").selectOption("owner");
  await field("Reporting member’s share (%)").fill("37.5");
  await page.getByText(/Alex reports the remaining 62.50%/).waitFor();
  await page.setViewportSize({ width: 320, height: 800 });
  await narrow();
  await page.setViewportSize({ width: 320, height: 1300 });
  await page
    .locator("section.tax-source")
    .filter({ hasText: "Trust reporting method" })
    .screenshot({ path: join(evidence, engine + "-" + mode + "-trust.png") });
  await page.setViewportSize({ width: 320, height: 800 });
  await click("Save activity");
  await page
    .getByRole("row")
    .filter({ hasText: "Source or profile changed" })
    .getByRole("button", { name: "Edit", exact: true })
    .click();
  await field("Review status").selectOption("reviewed");
  await click("Save tax entry");
  await click("Set up projection review");
  await field("Period 1 · Private enrollment · months 1–12").selectOption("ptc-eligible-1");
  await field("Business for health period 1").selectOption("business");
  await field("Other subsidized offers · period 1").selectOption("none");
  await panel.getByText(/Excluded for employer eligibility · Jan, Feb, Mar/).waitFor();
  await narrow();
  const section = panel.getByRole("group", { name: /Self-employed health insurance/ });
  await page.setViewportSize({ width: 320, height: 1300 });
  await section.screenshot({ path: join(evidence, engine + "-" + mode + "-coverage.png") });
  await page.setViewportSize({ width: 320, height: 800 });
  for (const check of await panel.locator(".tax-projection-checks input").all())
    await check.check();
  for (const name of ["Studio projection", "Oak rental"])
    await field("Treatment and source worksheet · " + name).fill("Reviewed full-year activity");
  await field("Allowed rental income or loss · Oak rental (USD)").fill("12000");
  await field("Eligible rental QBI · Oak rental (USD)").fill("0");
  await field("Projection review and source notes").fill("Synthetic premiums and ownership");
  await click("Save projection review");
  await panel
    .getByRole("heading", { name: /Self-employed health insurance · \$3,690.00 deducted/ })
    .waitFor();
  await narrow();
  await page.reload();
  await panel.getByRole("heading", { name: "Trust rental allocations" }).waitFor();
  await page.setViewportSize({ width: 1100, height: 850 });
  await panel
    .locator(".tax-claims")
    .filter({ hasText: "Form 7206 deduction" })
    .screenshot({ path: join(evidence, engine + "-" + mode + "-deduction.png") });
  const snapshot = async () =>
    (mode === "service" ? await store.load() : await page.evaluate(localWorkspace)).state;
  const beforeTrial = await snapshot();
  const trial = panel.getByRole("region", { name: "Annual scenario comparison" });
  const compare = trial.getByRole("button", { name: "Calculate comparison" });
  const confirmation = trial.getByRole("checkbox", {
    name: /I checked the projection assumptions/,
  });
  const newClaim = trial.getByRole("checkbox", { name: /I checked each new claim/ });
  const unchanged = trial.getByRole("checkbox", { name: "Show unchanged details" });
  const annual = trial.getByRole("table", { name: "Annual projection comparison" });
  const profit = field("Annual profit · Studio projection · Alex");
  const adult = field("Dependent 1 · Trial relative");
  await click("Compare annual scenarios");
  assert.equal(await profit.inputValue(), "100000.00");
  assert.equal(await adult.inputValue(), "no");
  assert.ok(await compare.isDisabled());
  await profit.fill("");
  await confirmation.check();
  await compare.click();
  await trial.getByText(/nonnegative annual net profit/).waitFor();
  assert.equal(await annual.count(), 0);
  await profit.fill("40000");
  await adult.selectOption("yes");
  assert.equal(await newClaim.isChecked(), false);
  await newClaim.check();
  assert.ok(await compare.isDisabled());
  await confirmation.check();
  await compare.click();
  await annual.waitFor();
  const trialCell = (label) =>
    annual.locator("tbody tr").filter({ hasText: label }).locator("td").nth(1);
  assert.match(await trialCell("Net business profit").textContent(), /\$40,000.00/);
  assert.match(await trialCell("Marketplace tax family").textContent(), /3$/);
  await trial.getByText(/Trial income is back within/).waitFor();
  await trial.getByText(/42,062.14 less after tax/).waitFor();
  assert.match(await trialCell("Advance to repay").textContent(), /\$0.00/);
  await trial.screenshot({ path: join(evidence, engine + "-" + mode + "-trial-wide.png") });
  await page.setViewportSize({ width: 320, height: 800 });
  await narrow();
  await trial.screenshot({ path: join(evidence, engine + "-" + mode + "-trial-phone.png") });
  await trial.locator("summary").filter({ hasText: "Review trial coverage" }).click();
  const eligibility = field("Period 1 · Private enrollment · months 1–12");
  await eligibility.selectOption("ptc-ineligible-1");
  assert.equal(await annual.count(), 0);
  assert.equal(await confirmation.isChecked(), false);
  await narrow();
  await confirmation.check();
  await compare.click();
  await annual.waitFor();
  assert.equal(await trialCell("Advance to repay").count(), 0);
  await unchanged.check();
  assert.match(await trialCell("Advance to repay").textContent(), /\$1,200.00/);
  await narrow();
  await click("Reset comparison");
  assert.equal(await annual.count(), 0);
  assert.equal(await profit.inputValue(), "100000.00");
  assert.equal(await adult.inputValue(), "no");
  assert.equal(await eligibility.inputValue(), "ptc-eligible-1");
  await click("Close comparison");
  await click("Compare annual scenarios");
  await profit.fill("48000.25");
  await adult.selectOption("yes");
  assert.equal(await newClaim.isChecked(), false);
  await newClaim.check();
  await confirmation.check();
  await compare.click();
  await annual.waitFor();
  assert.deepEqual(await snapshot(), beforeTrial);
  await page.setViewportSize({ width: 1100, height: 850 });
  const pending = page.waitForEvent("download");
  await click("Download annual tax archive");
  const files = readTar(await downloadBytes(await pending));
  const result = JSON.parse(files.get("projection.json"));
  assert.deepEqual(
    result.trustAllocations.map((r) => [r.personId, r.allowedRentalCents]),
    [
      ["person-2", "450000"],
      ["person-1", "750000"],
    ],
  );
  assert.equal(result.healthInsurance.trades[0].deductionCents, "369000");
  assert.equal(result.marketplace.repaymentCents, "120000");
  assert.equal(result.marketplace.size, 2);
  assert.equal(result.members[0].businessProfitCents, "10000000");
  assert.equal(result.dependentCredits, null);
  await page.reload();
  await trial.getByRole("button", { name: "Compare annual scenarios" }).waitFor();
  assert.equal(await annual.count(), 0);
  for (const text of files.values())
    assert.doesNotMatch(
      String(text),
      /hidden-period|hidden-employer|Private enrollment|Private employer|trial-person|Trial relative|48000\.25/,
    );
  await click("Review projection inputs");
  assert.equal(await field("Business for health period 1").inputValue(), "business");
  assert.equal(await field("Other subsidized offers · period 1").inputValue(), "none");
  assert.equal(await panel.locator(".tax-projection-checks input:checked").count(), 0);
  const rent = "Allowed rental income or loss · Oak rental (USD)";
  assert.equal(await field(rent).inputValue(), "12000.00");
  await click("Cancel projection review");
  await page.locator(".tax-activities button").filter({ hasText: "Oak rental" }).click();
  await page
    .getByRole("row")
    .filter({ hasText: "Rent received" })
    .getByRole("button", { name: "Edit", exact: true })
    .click();
  await field("Amount to include (USD)").fill("13850");
  await click("Save tax entry");
  await click("Review projection inputs");
  await panel.getByText(/This rental changed since the last review/).waitFor();
  await panel.getByText(/Previous business assignments were cleared/).waitFor();
  assert.equal(await field(rent).inputValue(), "");
  assert.equal(await field("Eligible rental QBI · Oak rental (USD)").inputValue(), "");
  assert.equal(
    await field("Treatment and source worksheet · Oak rental").inputValue(),
    "Reviewed full-year activity",
  );
  await click("Cancel projection review");
  await click("Add rental property");
  await field("Property name").fill("Synthetic beneficiary item");
  await field("Ownership / tax classification").selectOption("trust-property");
  await field("Trust reporting method").selectOption("beneficiary");
  await field("Trust statement reviewed").selectOption("k1");
  await click("Use full tax year");
  await field("Ownership and reporting treatment").fill("Synthetic Form 1041 statement");
  await click("Save activity");
  await click("Add K-1 rental item");
  assert.equal(await field("Preparation category").inputValue(), "trust-k1-rent");
  assert.equal(await field("Preparation category").locator("option").count(), 1);
  await field("Amount to include (USD)").fill("-112.04");
  await field("Review status").selectOption("reviewed");
  await field("Evidence, explanation and review notes").fill("Synthetic box 7 statement");
  await click("Save tax entry");
  await page
    .getByRole("row")
    .filter({ hasText: "box 7" })
    .filter({ hasText: "−$112.04" })
    .waitFor();
  await panel.getByRole("heading", { name: "Projection needs review" }).waitFor();
  await click("Review projection inputs");
  assert.equal(await field("Business for health period 1").inputValue(), "");
}

await store.restore(state, null, null);
const server = appServer(
  store,
  "synthetic-projection-key",
  resolve("dist/web"),
  undefined,
  "tillpool_projection_check",
);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
try {
  for (const [engine, browserType] of Object.entries({ chromium, firefox })) {
    const browser = await browserType.launch({ headless: true });
    try {
      for (const mode of ["service", "browser"]) {
        const context = await browser.newContext({
          viewport: { width: 1100, height: 850 },
          acceptDownloads: true,
        });
        try {
          const page = await context.newPage();
          page.setDefaultTimeout(15000);
          const errors = [];
          page.on("pageerror", (e) => errors.push(e.message));
          const prefix = mode === "browser" ? "/local/" : "/";
          if (mode === "service") {
            const current = await store.load();
            await store.restore(state, current.slotId, current.state.revision);
            const login = await context.request.post(`${base}/api/login`, {
              headers: { Origin: base, "X-Tillpool-Request": "1" },
              data: { key: "synthetic-projection-key" },
            });
            assert.equal(login.status(), 200);
          }
          await page.goto(base + prefix);
          if (mode === "browser") await seedBrowser(page, state);
          await page.goto(`${base}${prefix}?page=taxes&year=2026`);
          const panel = page.getByRole("region", { name: "Annual tax projection", exact: true });
          await panel
            .getByRole("heading", { name: "Projection needs review", exact: true })
            .waitFor();
          const archive = page.getByRole("button", {
            name: "Download annual tax archive",
            exact: true,
          });
          const wage = page.getByRole("button", { name: "Add annual wage statement", exact: true });
          const setup = panel.getByRole("button", {
            name: "Set up projection review",
            exact: true,
          });
          await wage.click();
          assert.ok(await archive.isDisabled());
          assert.ok(await setup.isDisabled());
          await page.getByRole("button", { name: "Cancel wage entry", exact: true }).click();
          assert.ok(await archive.isEnabled());
          await setup.click();
          assert.ok(await archive.isDisabled());
          assert.ok(await wage.isDisabled());
          for (const check of PROJECTION_CHECKS)
            assert.equal(await panel.getByLabel(check.label, { exact: true }).isChecked(), false);
          await panel
            .getByLabel("Projection review and source notes", { exact: true })
            .fill("Synthetic full-year sources and external rental worksheet reviewed");
          await panel
            .getByLabel("Treatment and source worksheet · Studio projection", { exact: true })
            .fill("Reviewed Schedule C and material participation");
          await panel
            .getByLabel("Treatment and source worksheet · Oak rental", { exact: true })
            .fill("Reviewed allowed rental 0 after documented deductions, no services, not QBI");
          await panel.getByRole("button", { name: "Save projection review", exact: true }).click();
          await panel.getByRole("alert").filter({ hasText: "unknown is not zero" }).waitFor();
          await panel
            .getByLabel("Allowed rental income or loss · Oak rental (USD)", { exact: true })
            .fill("0");
          await panel
            .getByLabel("Eligible rental QBI · Oak rental (USD)", { exact: true })
            .fill("0");
          await panel.getByRole("button", { name: "Save projection review", exact: true }).click();
          await panel
            .getByRole("button", { name: "Save projection review", exact: true })
            .waitFor({ state: "hidden" });
          await panel
            .getByRole("heading", { name: "Projection needs review", exact: true })
            .waitFor();
          assert.equal(await panel.locator(".tax-totals").count(), 0);
          await panel
            .getByRole("button", { name: "Review projection inputs", exact: true })
            .click();
          for (const check of PROJECTION_CHECKS)
            await panel.getByLabel(check.label, { exact: true }).check();
          await panel
            .getByLabel(
              "Material participation under section 469(h) confirmed · Studio projection",
              { exact: true },
            )
            .check();
          await page.setViewportSize({ width: 320, height: 800 });
          assert.equal(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            true,
          );
          await panel.screenshot({ path: join(evidence, `${engine}-${mode}-review.png`) });
          await panel.getByRole("button", { name: "Save projection review", exact: true }).click();
          await panel
            .getByRole("button", { name: "Save projection review", exact: true })
            .waitFor({ state: "hidden" });
          await panel.getByRole("status").filter({ hasText: "Annual planning estimate" }).waitFor();
          assert.match(await panel.innerText(), /\$22,364\.55/);
          assert.match(await panel.innerText(), /\$2,433\.00/);
          await panel.screenshot({ path: join(evidence, `${engine}-${mode}-estimate.png`) });
          await panel
            .getByRole("heading", { name: "2026 federal & Missouri projection", exact: true })
            .scrollIntoViewIfNeeded();
          await page.screenshot({ path: join(evidence, `${engine}-${mode}-phone-viewport.png`) });
          await page.setViewportSize({ width: 1100, height: 850 });
          await panel
            .getByRole("heading", { name: "2026 federal & Missouri projection", exact: true })
            .scrollIntoViewIfNeeded();
          await page.screenshot({ path: join(evidence, `${engine}-${mode}-desktop-viewport.png`) });
          let pending = page.waitForEvent("download");
          await panel
            .getByRole("button", { name: "Download projection checkpoint", exact: true })
            .click();
          const checkpoint = JSON.parse(await downloadBytes(await pending));
          assert.equal(checkpoint.format, "FINTAXPROJ01");
          assert.equal(checkpoint.status, "estimate");
          assert.equal(checkpoint.totals.federalTaxCents, "2236455");
          assert.equal(checkpoint.totals.missouriTaxCents, "243300");
          assert.equal(checkpoint.inputs.lines.length, 2);
          assert.equal(checkpoint.review.checks.length, PROJECTION_CHECKS.length);
          await page.reload();
          await panel.getByRole("status").filter({ hasText: "Annual planning estimate" }).waitFor();
          pending = page.waitForEvent("download");
          await page
            .getByRole("button", { name: "Download annual tax archive", exact: true })
            .click();
          const files = readTar(await downloadBytes(await pending));
          const manifest = JSON.parse(files.get("manifest.json"));
          assert.equal(JSON.parse(files.get("projection.json")).totals.federalTaxCents, "2236455");
          for (const file of manifest.files)
            assert.equal(
              createHash("sha256").update(files.get(file.name)).digest("hex"),
              file.sha256,
            );
          await checkDependentCredits(page, panel, engine, mode);
          await panel
            .getByRole("button", { name: "Review projection inputs", exact: true })
            .click();
          await panel
            .getByLabel("Projection review and source notes", { exact: true })
            .fill("Retained draft after independently changed source");
          const current =
            mode === "service" ? await store.load() : await page.evaluate(localWorkspace);
          const profile = current.state.financeEvents.find((e) => e.type === "tax-year");
          const command = {
            id: `independent-${current.state.revision}`,
            expectedRevision: current.state.revision,
            type: "finance-change",
            payload: {
              kind: "tax-year",
              value: {
                ...profile.value,
                beforeVersion: profile.id,
                notes: "Independently updated annual source scope",
              },
            },
          };
          if (mode === "service") await store.execute(current.slotId, command);
          else {
            const changed = { ...current, state: applyCommand(current.state, command) };
            await page.evaluate(async (value) => {
              const db = await new Promise((resolve, reject) => {
                const r = indexedDB.open("tillpool-v1", 1);
                r.onsuccess = () => resolve(r.result);
                r.onerror = () => reject(r.error);
              });
              await new Promise((resolve, reject) => {
                const t = db.transaction(["datasets"], "readwrite");
                t.objectStore("datasets").put(value);
                t.oncomplete = resolve;
                t.onabort = () => reject(t.error);
              });
              db.close();
            }, changed);
          }
          await page.getByRole("button", { name: "Refresh records", exact: true }).click();
          await panel
            .getByRole("alert")
            .filter({ hasText: "Sources changed while this review was open" })
            .waitFor();
          assert.equal(
            await panel
              .getByRole("button", { name: "Save projection review", exact: true })
              .isDisabled(),
            true,
          );
          assert.equal(
            await panel
              .getByLabel("Projection review and source notes", { exact: true })
              .inputValue(),
            "Retained draft after independently changed source",
          );
          await panel
            .getByRole("button", { name: "Cancel projection review", exact: true })
            .click();
          await panel
            .getByRole("heading", { name: "Projection needs review", exact: true })
            .waitFor();
          assert.equal(await panel.locator(".tax-totals").count(), 0);
          assert.equal(
            await panel
              .getByRole("button", { name: "Review projection inputs", exact: true })
              .evaluate((el) => el === document.activeElement),
            true,
          );
          pending = page.waitForEvent("download");
          await panel
            .getByRole("button", { name: "Download projection checkpoint", exact: true })
            .click();
          const blocked = JSON.parse(await downloadBytes(await pending));
          assert.equal(blocked.totals, null);
          assert.ok(blocked.issues.some((i) => i.includes("sources changed")));
          assert.equal(checkpoint.totals.federalTaxCents, "2236455"); // prior download immutable
          await page.setViewportSize({ width: 1100, height: 850 });
          await panel.screenshot({ path: join(evidence, `${engine}-${mode}-blocked.png`) });
          // Browser history can leave an editor even when in-app tabs are disabled.
          for (const editorName of ["Review projection inputs", "Add annual wage statement"]) {
            await page.getByRole("button", { name: "Guides & references", exact: true }).click();
            await page.getByRole("button", { name: "Businesses & rentals", exact: true }).click();
            await page.getByRole("button", { name: editorName, exact: true }).click();
            if (editorName === "Add annual wage statement") {
              await page.getByRole("button", { name: "Cancel wage entry", exact: true }).click();
              assert.equal(
                await page
                  .getByRole("button", { name: editorName, exact: true })
                  .evaluate((el) => el === document.activeElement),
                true,
              );
              await page.getByRole("button", { name: editorName, exact: true }).click();
            }
            await page.goBack();
            await page.getByRole("button", { name: "Businesses & rentals", exact: true }).waitFor();
            assert.equal(
              await page
                .getByRole("button", { name: "Businesses & rentals", exact: true })
                .isDisabled(),
              false,
            );
            await page.goForward();
            await panel
              .getByRole("button", { name: "Review projection inputs", exact: true })
              .waitFor();
            assert.equal(
              await page
                .getByRole("button", { name: "Guides & references", exact: true })
                .isDisabled(),
              false,
            );
          }
          await checkAnnualCredits(page, panel, engine, mode);
          await checkDeductions(page, panel, engine, mode);
          assert.deepEqual(errors, []);
          console.log(
            `${engine} ${browser.version()} ${mode}: projection scope, exact estimate, dependent review, credit comparison, Form 8962, EIC, ACTC, Missouri credits, trust rent, Form 7206, annual scenarios, exports, reload, narrow layout and stale draft passed`,
          );
        } finally {
          await context.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
  console.log(`Projection browser evidence: ${evidence}`);
} finally {
  await new Promise((resolve) => server.close(resolve));
  store.close();
  await rm(directory, { recursive: true, force: true });
}

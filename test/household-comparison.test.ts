import { test } from "node:test";
import assert from "node:assert/strict";
import {
  expansionIncome,
  newSupportChange,
  relativeMargins,
  remainingAdvances,
  supportBudget,
  supportTrial,
} from "../src/shared/household-comparison.js";
import {
  blankPlan,
  householdEstimate,
  monthlyScenario,
  newCoverage,
  newDependent,
  reconciliation,
  supportEstimate,
  type Dependent,
  type SupportSources,
} from "../src/shared/household-plan.js";
import { creditIllustration } from "../src/shared/dependent-credits.js";
import { investmentWorksheet } from "../src/shared/earned-income.js";

test("Missouri expansion uses the published month, household and inclusive dollar maximum", () => {
  assert.equal(expansionIncome(2026, "3", 3, "3065").difference, 0n);
  assert.equal(expansionIncome(2026, "4", 3, "3065").difference, 7700n);
  assert.equal(expansionIncome(2026, "12", 3, "3142.01").difference, -1n);
  assert.equal(expansionIncome(2027, "1", 3, "3141.99").difference, 1n);
  assert.equal(expansionIncome(2027, "3", 22, "0").limit, 1555300n);
  assert.equal(expansionIncome(2026, "1", 22, "0").limit, 1508300n);
  for (const month of ["4", "12"]) {
    const future = expansionIncome(2027, month, 1, "20");
    assert.equal(future.limit, null);
    assert.equal(future.unavailable, true);
    assert.equal(future.difference, null);
  }
  for (const size of [null, 0, 23, 2.5]) {
    assert.equal(expansionIncome(2026, "6", size, "900").limit, null);
  }
  for (const month of ["", "13", "0", "6.0"]) {
    assert.equal(expansionIncome(2026, month, 1, "0").limit, null);
  }
  for (const income of ["", "-1", "100.001", "TBD"]) {
    const result = expansionIncome(2026, "7", 2, income);
    assert.equal(result.limit, 248900n);
    assert.equal(result.difference, null);
  }
});

test("advance exposure counts enrolled months from a change and blocks ambiguous amounts", () => {
  const p = blankPlan(2027);
  const first = {
    ...newCoverage("first"),
    kind: "marketplace" as const,
    status: "enrolled" as const,
    through: "6",
    advance: "190.01",
    premium: "210",
    allowed: "175",
  };
  const second = { ...first, key: "other", from: "8", through: "10", advance: "194.22" };
  p.coverage = [first, second];
  assert.deepEqual(remainingAdvances(p, "5"), { months: 5, advanced: 96268n });
  assert.deepEqual(remainingAdvances(p, "11"), { months: 0, advanced: 0n });
  assert.equal(remainingAdvances(p, ""), null);
  for (const override of [
    { advance: "" },
    { advance: "210.01" },
    { advance: "oops" },
    { premium: "oops" },
    { premium: "0" },
    { status: "unknown" as const },
    { status: "pending" as const },
    { status: "declined" as const },
    { kind: "other" as const },
    { through: "8" },
  ]) {
    p.coverage = [{ ...first, ...override }, second];
    assert.equal(remainingAdvances(p, "6"), null);
    assert.equal(reconciliation(p).advance, null);
    assert.equal(reconciliation(p).excess, null);
    assert.ok(reconciliation(p).review || reconciliation(p).overlap);
    assert.deepEqual(remainingAdvances(p, "9"), { months: 2, advanced: 38844n });
  }
  p.coverage = [{ ...first, status: "declined" }];
  assert.equal(reconciliation(p).count, 0);
  assert.match(reconciliation(p).review!, /declined/);
  p.coverage = [{ ...first, from: "8" }];
  assert.equal(remainingAdvances(p, "1"), null);
  assert.equal(reconciliation(p).advance, null);
  p.coverage = [
    { ...first, status: "declined", advance: "" },
    { ...second, advance: "0" },
  ];
  assert.deepEqual(remainingAdvances(p, "1"), { months: 3, advanced: 0n });
});

const relative: Dependent = {
  ...newDependent("d"),
  relation: "relative",
  claim: "no",
  stay: "short",
  general: "yes",
  otherClaim: "no",
  qualifyingChild: "no",
  files: "no",
  gross: "5499.99",
  paid: "32",
  lodging: "0",
  reimbursed: "7",
  pending: "50",
  own: "45",
  savings: "275",
  others: "20",
  costs: [
    { source: "bill", amount: "19" },
    { source: "refund", amount: "4" },
  ],
};
const sources: SupportSources = new Map([
  ["bill", { description: "Bill", date: "2027-02-18", amount: 2100n }],
  ["refund", { description: "Refund", date: "2027-02-19", amount: -400n }],
]);
const change = {
  ...newSupportChange(),
  start: "10",
  paid: "80",
  lodging: "60",
  own: "10",
  savings: "25",
  others: "5",
};

test("trial support preserves links, prior support, archived people and strict tests to a cent", () => {
  const p = blankPlan(2027);
  p.filers = "1";
  p.agi = "36000";
  p.additions = "0";
  p.people = [relative, { ...relative, key: "old", archived: true }];
  const before = structuredClone(p);
  const trial = (paid: string) =>
    supportTrial(
      p,
      new Map([
        ["d", "yes"],
        ["old", "yes"],
      ]),
      new Map([
        ["d", { ...change, paid }],
        ["old", newSupportChange()],
      ]),
    );
  const tie = trial("80");
  assert.equal(tie.cash?.monthly, 8000n);
  assert.equal(tie.cash?.throughDecember, 24000n);
  const person = tie.plan.people[0]!;
  const result = supportEstimate(person, sources);
  assert.equal(result.net, 28000n);
  assert.equal(result.household, 46000n);
  assert.equal(result.total, 92000n);
  assert.equal(result.majority, false);
  assert.deepEqual(relativeMargins(2027, person, sources), { support: 0n, income: 1n });
  assert.equal(relativeMargins(2027, { ...person, gross: "5500" }, sources).income, 0n);
  assert.equal(relativeMargins(2026, person, sources).income, -19999n);
  assert.equal(relativeMargins(2027, person, new Map()).support, null);
  assert.equal(householdEstimate(p).size, 1);
  assert.equal(householdEstimate(tie.plan).size, 2);
  assert.equal(tie.plan.people[1]!.claim, "no");
  const illustrate = (paid: string) =>
    creditIllustration(trial(paid).plan, sources, [], "1400", "23000", "");
  assert.equal(illustrate("80"), null);
  assert.equal(illustrate("80.01")?.combined, 50000n);
  assert.equal(illustrate("79.99"), null);
  assert.equal(illustrate(""), null);
  assert.deepEqual(p, before);
});

test("staggered changes use only out-of-pocket amounts for the reserve and calendar-year impact", () => {
  const p = blankPlan(2026);
  p.people = [relative, { ...newDependent("new"), claim: "no" }];
  const trial = (paid: string, start = "12") =>
    supportTrial(
      p,
      new Map(),
      new Map([
        ["d", change],
        ["new", { ...change, start, paid }],
      ]),
    );
  const { cash, plan } = trial("13.02");
  assert.equal(cash?.monthly, 9302n);
  assert.equal(cash?.throughDecember, 25302n);
  assert.deepEqual(cash?.byMonth.slice(8), [0n, 8000n, 8000n, 9302n]);
  assert.equal(supportEstimate(plan.people[1]!, sources).majority, null);
  for (const input of [trial("", "12"), trial("9", ""), trial("0", "0"), trial("-2")])
    assert.equal(input.cash, null);
  const extra = monthlyScenario("45", "20", "5", "11");
  const { calendar, ...r } = supportBudget(cash, extra, "300", "", "6");
  assert.equal(calendar?.needed, 31302n);
  assert.equal(calendar?.shortfall, 1302n);
  assert.equal(calendar?.firstShortfall, 12);
  assert.equal(calendar?.peakMonth, 12);
  assert.equal(calendar?.rows[11]?.cumulative, r.yearChange);
  assert.equal(calendar?.rows[11]?.change, r.change);
  assert.equal(calendar?.rows[11]?.left, -1302n);
  assert.deepEqual(r, {
    change: -12302n,
    yearChange: -31302n,
    draw: 12302n,
    covered: 2n,
    target: 73812n,
    gap: 43812n,
  });
  assert.equal(supportBudget(cash, null, "300", "", "6").target, null);
  assert.equal(supportBudget(cash, null, "300", "", "6").calendar, null);
  assert.equal(supportBudget(null, extra, "300", "", "6").yearChange, null);
  assert.equal(supportBudget(null, extra, "300", "35", "6").calendar, null);
  assert.equal(supportBudget(cash, extra, "300", "bad", "6").draw, null);
  assert.equal(supportBudget(null, null, "300", "25", "6").gap, 0n);
  assert.equal(supportBudget(cash, extra, "", "", "6").gap, null);
  assert.equal(supportBudget(cash, monthlyScenario("0", "300", "0", "1"), "0", "", "1").draw, 0n);
});

test("a later surplus or a zero December draw cannot hide an earlier month-end cash gap", () => {
  const p = blankPlan(2026);
  p.people = [relative];
  const { cash } = supportTrial(p, new Map(), new Map([["d", change]]));
  const run = (help: string, savings: string, override = "") =>
    supportBudget(cash, monthlyScenario("0", help, "0", "12"), savings, override, "3");
  const zeroDraw = run("80", "159.99");
  assert.equal(zeroDraw.draw, 0n);
  assert.equal(zeroDraw.yearChange, -16000n);
  assert.equal(zeroDraw.calendar?.needed, 16000n);
  assert.equal(zeroDraw.calendar?.peakMonth, 11);
  assert.equal(zeroDraw.calendar?.firstShortfall, 11);
  assert.equal(zeroDraw.calendar?.shortfall, 1n);
  const surplus = run("300", "0", "15");
  assert.equal(surplus.target, 4500n);
  assert.equal(surplus.yearChange, 6000n);
  assert.equal(surplus.calendar?.shortfall, 16000n);
  assert.equal(surplus.calendar?.firstShortfall, 10);
  assert.equal(surplus.calendar?.rows.length, 12);
  assert.deepEqual(
    surplus.calendar?.rows.slice(9).map((r) => r.left),
    [-8000n, -16000n, 6000n],
  );
  assert.equal(run("300", "160").calendar?.firstShortfall, null);
  assert.equal(run("300", "160").calendar?.shortfall, 0n);
  for (const savings of ["", "-3", "1.001"]) {
    const calendar = run("300", savings).calendar;
    assert.equal(calendar?.needed, 16000n);
    assert.equal(calendar?.shortfall, null);
    assert.equal(calendar?.rows[11]?.left, null);
  }
  const earlyHelp = supportBudget(cash, monthlyScenario("0", "30", "0", "1"), "0", "", "3");
  assert.equal(earlyHelp.calendar?.needed, 0n);
  assert.equal(earlyHelp.calendar?.peakMonth, null);
  assert.equal(earlyHelp.calendar?.firstShortfall, null);
  assert.equal(earlyHelp.draw, 5000n);
});

test("2027 illustration applies published child limits without carrying forward earlier relative rules", () => {
  const plan = blankPlan(2027);
  plan.filers = "1";
  plan.agi = "28000";
  plan.people = [
    {
      ...relative,
      key: "kid",
      costs: [],
      relation: "child",
      age: "14",
      claim: "yes",
      stay: "full",
      paid: "800",
    },
    { ...relative, claim: "yes", paid: "800" },
  ];
  const run = () => creditIllustration(plan, sources, ["ctc-1"], "600", "25000", "");
  assert.equal(run()?.available, 280000n);
  assert.equal(run()?.additional, 180000n);
  assert.equal(run()?.combined, 240000n);
  plan.people[1]!.gross = "5500";
  assert.equal(run(), null);
  plan.year = 2026;
  plan.people[1]!.gross = "5300";
  assert.equal(run(), null);
  plan.people[1]!.gross = "5299.99";
  assert.equal(run()?.available, 270000n);
  assert.equal(run()?.additional, 170000n);
});

test("Worksheet 1 passive losses never erase other investment income", () => {
  assert.deepEqual(investmentWorksheet(422001n, 9300n, 7200n), {
    passive: 412701n,
    total: 419901n,
  });
  assert.deepEqual(investmentWorksheet(50n, 51n, 10n), { passive: 0n, total: 10n });
  assert.deepEqual(investmentWorksheet(0n, 0n, null), { passive: 0n, total: null });
  assert.equal(investmentWorksheet(100n, null, 0n).total, null);
  assert.equal(investmentWorksheet(null, 0n, 0n).total, null);
});

test("income-only trial replaces annual gross income and filing facts without changing support or filer AGI", () => {
  const p = blankPlan(2027);
  p.filers = "1";
  p.agi = "27000";
  p.additions = "75.15";
  p.people = [{ ...relative, paid: "420" }];
  const assume = (files: Dependent["files"], gross: string, claim: Dependent["claim"] = "yes") =>
    supportTrial(
      p,
      new Map([["d", claim]]),
      new Map([
        [
          "d",
          {
            ...change,
            scope: "income",
            files,
            gross,
            magi: "3876.25",
          },
        ],
      ]),
    );
  const r = assume("yes", "4800");
  assert.deepEqual(r.cash?.byMonth, Array(12).fill(0n));
  assert.deepEqual(
    supportEstimate(r.plan.people[0]!, sources),
    supportEstimate(p.people[0]!, sources),
  );
  assert.equal(householdEstimate(r.plan).agi, 2700000n);
  assert.equal(householdEstimate(r.plan).magi, 3095140n);
  assert.equal(householdEstimate(assume("unknown", "4800").plan).magi, null);
  assert.equal(householdEstimate(assume("no", "100").plan).magi, 2707515n);
  assert.equal(householdEstimate(assume("yes", "4800", "no").plan).magi, 2707515n);
  const credit = (gross: string) =>
    creditIllustration(assume("yes", gross).plan, sources, [], "700", "25000", "");
  assert.equal(credit(""), null);
  assert.equal(credit("5499.99")?.combined, 50000n);
  assert.equal(credit("5500"), null);
  assert.equal(p.people[0]!.gross, "5499.99");
  assert.equal(p.people[0]!.files, "no");
});

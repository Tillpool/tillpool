import { test } from "node:test";
import assert from "node:assert/strict";
import { applyCommand, createState, validateState, type State } from "../src/shared/domain.js";
import { encryptBackup, decryptBackup } from "../src/shared/backup.js";
import {
  blankPlan,
  coverageCalendar,
  coverageEstimate,
  currentPlan,
  dependentReview,
  householdEstimate,
  incomeTotal,
  monthlyScenario,
  newCoverage,
  newDependent,
  newIncome,
  planHistory,
  reconciliation,
  supportEstimate,
  supportSources,
  validatePlan,
  type HouseholdPlan,
} from "../src/shared/household-plan.js";
const now = "2026-09-03T12:00:00.000Z";
function fixture() {
  return createState(
    {
      name: "Synthetic planner",
      people: ["Robin"],
      businesses: [],
      mainBalance: "900",
      mainCardBalance: "0",
      openingDate: "2026-01-01",
    },
    "synthetic-plan",
    now,
  );
}
function save(s: State, p: HouseholdPlan) {
  return applyCommand(s, {
    id: "save-" + s.revision,
    expectedRevision: s.revision,
    type: "finance-change",
    payload: { kind: "household-plan", value: { ...p } },
  });
}
test("annual plans preserve missing values, signed actuals and forecasts, and separate dependent filing thresholds", () => {
  const p = blankPlan(2026);
  assert.equal(householdEstimate(p).magi, null);
  p.filers = "1";
  p.method = "sources";
  p.additions = "40";
  p.agi = "999";
  p.sources = [
    { ...newIncome("w"), actual: "20000.01", remaining: "15000" },
    { ...newIncome("r"), kind: "rental", actual: "-400", remaining: "0" },
    { ...newIncome("a"), kind: "adjustment", actual: "50", remaining: "25" },
  ];
  assert.equal(incomeTotal(p), null);
  p.asOf = "8";
  assert.equal(incomeTotal(p), 3452501n);
  const d = newDependent("dep");
  p.people = [d];
  assert.equal(householdEstimate(p).size, null);
  d.claim = "yes";
  d.magi = "80";
  assert.equal(householdEstimate(p).magi, null);
  d.files = "no";
  assert.equal(householdEstimate(p).magi, 3456501n);
  d.files = "yes";
  assert.equal(householdEstimate(p).magi, 3464501n);
  assert.equal(householdEstimate(p).poverty, 2115000n);
  d.archived = true;
  assert.equal(householdEstimate(p).size, 1);
  p.sources[0]!.remaining = "";
  assert.equal(incomeTotal(p), null);
  p.method = "total";
  assert.equal(incomeTotal(p), 99900n);
  p.additions = "-20";
  assert.equal(householdEstimate(p).magi, null);
});
test("age, income and support comparisons stay independent and strict at the boundaries", () => {
  const d = newDependent("sample");
  const sources = new Map();
  Object.assign(d, {
    relation: "relative",
    general: "yes",
    qualifyingChild: "no",
    otherClaim: "no",
    claim: "no",
    gross: "5300",
    paid: "300",
    reimbursed: "0",
    pending: "100",
    lodging: "100",
    own: "0",
    savings: "400",
    others: "0",
  });
  assert.equal(supportEstimate(d, sources).majority, false);
  assert.equal(supportEstimate(d, sources).selfSupports, false);
  d.paid = "300.01";
  assert.equal(supportEstimate(d, sources).majority, true);
  assert.match(dependentReview(2026, d, sources).join(), /At or above/);
  assert.match(dependentReview(2027, d, sources).join(), /Potential qualifying/);
  d.relation = "other";
  d.stay = "majority";
  assert.match(dependentReview(2027, d, sources).join(), /all-year/);
  d.relation = "child";
  d.age = "16";
  assert.match(dependentReview(2026, d, sources).join(), /Child Tax Credit/);
  d.age = "17";
  assert.match(dependentReview(2026, d, sources).join(), /Other Dependents/);
  d.savings = "";
  assert.equal(supportEstimate(d, sources).majority, null);
  assert.equal(supportEstimate(d, sources).net, 30001n);
});
test("lodging can offset excess cash reimbursements without hiding the need to review them", () => {
  const d = {
    ...newDependent("sample"),
    relation: "relative" as const,
    paid: "70",
    reimbursed: "70.01",
    lodging: "110",
    own: "0",
    savings: "0",
    others: "70.01",
    general: "yes" as const,
    qualifyingChild: "no" as const,
    otherClaim: "no" as const,
    gross: "0",
  };
  assert.equal(supportEstimate(d, new Map()).majority, true);
  const notes = dependentReview(2026, d, new Map()).join();
  assert.match(notes, /reimbursements exceed/);
  assert.doesNotMatch(notes, /Potential qualifying/);
  d.reimbursed = "70";
  assert.equal(supportEstimate(d, new Map()).review, null);
  assert.match(dependentReview(2026, d, new Map()).join(), /Potential qualifying/);
});
test("only the household portion can be allocated once across people, with real reimbursements and visible voids", () => {
  let s = fixture();
  s = applyCommand(s, {
    id: "food",
    type: "personal-expense",
    expectedRevision: s.revision,
    payload: {
      date: "2026-03-03",
      amount: "75.05",
      fundingAccountId: "household.bank",
      memo: "",
      category: "Groceries",
      payee: "Market",
    },
  });
  s = applyCommand(s, {
    id: "help",
    type: "household-income",
    expectedRevision: s.revision,
    payload: {
      date: "2026-04-01",
      payer: "Contributor",
      amount: "5.01",
      category: "Take-home pay",
      recipient: "person-1",
      reference: "",
      memo: "",
      destinationAccountId: "household.bank",
    },
  });
  const p = blankPlan(2026);
  const a = {
    ...newDependent("a"),
    name: "A",
    costs: [
      { source: "food", amount: "50.05" },
      { source: "help", amount: "5.01" },
    ],
    paid: "0",
    reimbursed: "0",
  };
  const b = { ...newDependent("b"), name: "B", costs: [{ source: "food", amount: "25.01" }] };
  p.people = [a, b];
  const sources = supportSources(s, 2026);
  assert.equal(supportSources(s, 2027).size, 0);
  assert.equal(supportEstimate(a, sources).net, 4504n);
  assert.throws(() => save(s, p), /household share/);
  b.costs[0]!.amount = "25";
  const snapshot = save(s, p);
  assert.deepEqual(snapshot.entries, s.entries);
  s = applyCommand(snapshot, {
    id: "void-food",
    type: "void",
    expectedRevision: snapshot.revision,
    payload: { targetId: "food", reason: "Incorrect date", recordedAt: now },
  });
  assert.equal(supportEstimate(a, supportSources(s, 2026)).net, null);
  validateState(s);
  assert.throws(
    () => save(s, { ...p, beforeVersion: currentPlan(s, 2026)!.version }),
    /unavailable/,
  );
});
test("employer affordability uses exact annual costs, plan year, missing minimum value and partial periods", () => {
  const p = blankPlan(2026);
  p.agi = "60000";
  p.additions = "0";
  p.filers = "1";
  const c = newCoverage("offer");
  c.self = "498";
  c.family = "498.01";
  assert.match(coverageEstimate(c, p).self, /Review required/);
  c.minimum = "yes";
  assert.match(coverageEstimate(c, p).self, /Within/);
  assert.match(coverageEstimate(c, p).family, /Above/);
  c.frequency = "semimonthly";
  c.family = "249";
  assert.match(coverageEstimate(c, p).family, /Within/);
  c.from = "2";
  assert.match(coverageEstimate(c, p).family, /Review required/);
  const next = householdEstimate({ ...p, year: 2027 });
  assert.equal(next.limit, 51100n);
  assert.equal(next.poverty, 1596000n);
});
test("reviewed Marketplace amounts require distinct enrolled periods, with no invented credit or repayment cap", () => {
  const p = blankPlan(2027);
  const row = newCoverage("one");
  row.kind = "marketplace";
  row.label = "sample";
  row.status = "enrolled";
  row.advance = "750.50";
  row.paid = "11.19";
  row.through = "6";
  p.coverage = [row];
  assert.equal(coverageCalendar(p)[5]!.paid, 1119n);
  assert.equal(coverageCalendar(p)[6]!.paid, null);
  assert.equal(reconciliation(p).excess, null);
  row.allowed = "0";
  p.coverage.push({ ...row, key: "two", from: "7", through: "12", allowed: "800" });
  assert.equal(reconciliation(p).excess, 420600n);
  p.coverage[1]!.from = "6";
  assert.throws(() => validatePlan(fixture(), p), /Overlapping/);
  p.coverage[1]!.label = "Second";
  assert.equal(reconciliation(p).excess, null);
  p.coverage[1]!.status = "declined";
  assert.match(reconciliation(p).review!, /declined/);
  assert.equal(reconciliation(p).excess, null);
  p.coverage[1]!.advance = "0";
  assert.equal(reconciliation(p).excess, 450300n);
  assert.equal(coverageEstimate(p.coverage[1]!, p).excess, null);
  row.premium = "800";
  row.allowed = "800.01";
  assert.equal(reconciliation(p).advance, 450300n);
  assert.equal(reconciliation(p).excess, null);
  assert.match(reconciliation(p).review!, /Reviewed credit exceeds/);
  row.allowed = "800";
  assert.equal(reconciliation(p).excess, -29700n);
});
test("monthly cash includes the first month and requires complete amounts", () => {
  assert.deepEqual(monthlyScenario("450.20", "110", "0", "10"), {
    start: 10,
    change: -34020n,
    yearChange: -102060n,
  });
  assert.equal(monthlyScenario("450", "", "0", "10"), null);
  assert.equal(monthlyScenario("450", "2", "0", "0"), null);
});
test("strict annual snapshots survive encrypted restore and reject stale, malformed and tampered history", async () => {
  const p = blankPlan(2027);
  p.people = [{ ...newDependent("sample"), name: "River", member: "person-1" }];
  const start = fixture(),
    first = save(start, p);
  assert.throws(() => save(first, p), /changed/);
  assert.throws(() => save(start, { ...p, year: 2026 }), /year/);
  assert.throws(() => save(start, { ...p, people: [...p.people, ...p.people] }), /Duplicate/);
  assert.throws(() => save(start, { ...p, people: [{ ...p.people[0]!, age: "1.3" }] }), /age/);
  const saved = save(first, {
    ...p,
    beforeVersion: currentPlan(first, 2027)!.version,
    people: [{ ...p.people[0]!, archived: true }],
  });
  assert.equal(planHistory(saved, 2027).length, 2);
  assert.equal(currentPlan(saved, 2026), undefined);
  const pass = "Synthetic planner sample key";
  assert.deepEqual(await decryptBackup(await encryptBackup(saved, pass), pass), saved);
  const changed = structuredClone(saved);
  changed.financeEvents[0]!.value.agi = "1";
  assert.throws(() => validateState(changed), /identity/);
  changed.financeEvents[0]!.value.extra = true;
  assert.throws(() => validateState(changed), /fields/);
});

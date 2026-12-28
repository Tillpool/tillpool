import { test } from "node:test";
import assert from "node:assert/strict";
import { blankPlan, newDependent, type Dependent } from "../src/shared/household-plan.js";
import { creditIllustration, dependentCredits } from "../src/shared/dependent-credits.js";

test("Schedule 8812 uses one phaseout in $1,000 steps for both credits and caps at the tax limit", () => {
  for (const joint of [true, false]) {
    const limit = joint ? 40000000n : 20000000n;
    const run = (extra: bigint, capacity: bigint | null = 500000n) =>
      dependentCredits({ children: 1, others: 1 }, joint, limit + extra, capacity);
    assert.equal(run(0n).used, 270000n);
    assert.equal(run(1n).used, 265000n);
    assert.equal(run(100000n).used, 265000n);
    assert.equal(run(100001n).used, 260000n);
    assert.equal(run(5300001n).available, 0n);
    assert.equal(run(9000000n).used, 0n);
    assert.equal(run(1n, null).used, null);
    assert.equal(run(0n, 0n).possibleAdditional, 170000n);
    assert.equal(run(0n, 220000n).possibleAdditional, 50000n);
    assert.equal(run(0n, 270000n).possibleAdditional, 0n);
  }
});

const person = (key: string): Dependent => ({
  ...newDependent(key),
  name: key,
  relation: "child",
  age: "10",
  claim: "yes",
  stay: "majority",
  paid: "100",
  lodging: "0",
  reimbursed: "0",
  own: "0",
  savings: "0",
  others: "0",
  otherClaim: "no",
  general: "yes",
});
test("temporary credit comparison separates missing tax limits, earnings, household AGI and refundable caps", () => {
  const plan = blankPlan(2026);
  plan.people = [person("one")];
  plan.filers = "1";
  const trial = (cap: string, earn: string, ids: string[] = ["ctc-1"]) =>
    creditIllustration(plan, new Map(), ids, cap, earn, "");
  assert.equal(trial("0", "0"), null);
  plan.agi = "46000";
  plan.additions = "200000";
  assert.equal(trial("0", "0", []), null);
  assert.equal(trial("", "10000")?.available, 220000n);
  assert.equal(trial("bogus", "10000")?.combined, null);
  assert.equal(trial("400", "")?.additional, null);
  assert.equal(trial("400", "2500")?.additional, 0n);
  assert.equal(trial("400", "2500.10")?.additional, 2n);
  assert.equal(trial("400", "10000")?.combined, 152500n);
  assert.equal(trial("400", "40000")?.combined, 210000n);
  assert.equal(trial("1500", "40000")?.additional, 70000n);
  assert.equal(trial("2600", "")?.combined, 220000n);
  assert.equal(trial("400", "", ["odc-1"])?.combined, 40000n);
  plan.people.push({ ...person("older"), age: "18" });
  assert.equal(trial("400", "40000")?.combined, 210000n);
  assert.equal(trial("1500", "40000")?.combined, 270000n);
  plan.people[1]!.claim = "unknown";
  assert.equal(trial("400", "40000"), null);
  plan.year = 2027;
  plan.people = [];
  assert.equal(trial("400", "40000"), null);
});
test("three-child illustration requires the payroll branch only when line 20 is insufficient", () => {
  const plan = blankPlan(2026);
  plan.people = ["one", "two", "three"].map(person);
  plan.filers = "2";
  plan.agi = "39000";
  const trial = (payroll: string, earned = "12500") =>
    creditIllustration(plan, new Map(), ["ctc-1", "ctc-2", "ctc-3"], "1000", earned, payroll);
  assert.equal(trial("")?.needsPayroll, true);
  assert.equal(trial("")?.combined, null);
  assert.equal(trial("500")?.additional, 150000n);
  assert.equal(trial("2000")?.additional, 200000n);
  assert.equal(trial("7500")?.additional, 510000n);
  assert.equal(trial("", "36500")?.needsPayroll, false);
  assert.equal(trial("", "36500")?.combined, 610000n);
});

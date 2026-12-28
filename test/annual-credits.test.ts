import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { additionalChildCredit } from "../src/shared/dependent-credits.js";
import {
  earnedIncomeCredit,
  eicTable,
  refundablePortion,
  workingFamilyCredit,
} from "../src/shared/earned-income.js";
import { blankPlan, newCoverage, newDependent } from "../src/shared/household-plan.js";
import {
  applicableBasisPoints,
  marketplaceReconciliation,
  type PremiumEligibility,
} from "../src/shared/marketplace.js";

const digest = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
test("all 11,240 published 2026 EIC table entries, including eight footnotes", () => {
  // Independent digest of Publication 596 rows, ascending $50 bands. Each row
  // contains four non-joint, then four joint whole-dollar amounts in child order.
  const rows = Array.from({ length: 1405 }, (_, i) =>
    Array.from({ length: 8 }, (_, j) =>
      Number(eicTable(j >= 4, j % 4, BigInt(i * 50 || 1) * 100n) / 100n),
    ),
  );
  assert.equal(digest(rows), "057996700c8819c3a7d3aa116babd839043a4d7d83635efd56f9bb6833cee685");
  assert.equal(eicTable(false, 0, 0n), 0n);
  for (const [i, end] of [19540, 51593, 58629, 62974, 26820, 58863, 65899, 70244].entries()) {
    const last = BigInt(end) * 100n;
    assert.ok(eicTable(i >= 4, i % 4, last - 1n) > 0n);
    assert.equal(eicTable(i >= 4, i % 4, last), 0n);
  }
});
test("Publication 596 joint example, earned income floor, AGI phaseout and investment cutoffs", () => {
  assert.equal(eicTable(true, 2, 3303000n), 692300n);
  assert.equal(earnedIncomeCredit(true, 2, 3303000n, 3355500n, 52500n), 680700n);
  assert.equal(earnedIncomeCredit(true, 2, 3303000n, 2800000n, 0n), 692300n);
  assert.equal(earnedIncomeCredit(false, 5, 1825000n, 1650000n, 1220000n), 823100n);
  assert.equal(earnedIncomeCredit(false, 3, 1825000n, 1825000n, 1220001n), 0n);
  assert.equal(earnedIncomeCredit(false, 1, 500000n, 2200000n, 0n), 170900n);
  assert.equal(workingFamilyCredit(680700n, 449999n, 200000n), 136100n);
  assert.equal(workingFamilyCredit(680700n, 0n, 12500n), 12500n);
  assert.equal(workingFamilyCredit(680700n, 450000n, 12500n), null);
  assert.equal(workingFamilyCredit(680700n, 450001n, 12500n), 0n);
});
test("Schedule 8812 applies the larger payroll route only from child three and limits both routes", () => {
  assert.equal(additionalChildCredit(2, 340000n, 250000n, 80000n).additional, 0n);
  assert.equal(additionalChildCredit(3, 510000n, 350000n, 80000n).additional, 80000n);
  assert.equal(additionalChildCredit(3, 510000n, 350000n, 200n).additional, 15000n);
  assert.equal(additionalChildCredit(3, 20000n, 350000n, 80000n).additional, 20000n);
  assert.equal(additionalChildCredit(3, 10000n, 350000n, null).needsPayroll, false);
  assert.equal(refundablePortion(72000n, 34000n, 80000n), 26000n);
  assert.equal(refundablePortion(12000n, 34000n, 80000n), 0n);
});
test("Form 8962 Table 2 agrees at every interpolated percentage", () => {
  // Independent digest of ascending four-place decimals as integer basis points.
  assert.equal(
    digest(Array.from({ length: 167 }, (_, i) => applicableBasisPoints(i + 133))),
    "9709b5ebf7d6a71588dd78b9e88e629f35907c7008cc4eed4cbd9fb00d845a3b",
  );
  assert.deepEqual([99, 100, 132, 133, 150, 200, 250, 300, 400, 401].map(applicableBasisPoints), [
    null,
    210,
    210,
    314,
    419,
    660,
    844,
    996,
    996,
    null,
  ]);
});
function policy() {
  const p = blankPlan(2026);
  p.filers = "1";
  p.agi = "90000";
  p.additions = "0";
  p.coverage = [
    {
      ...newCoverage("plan"),
      label: "Hidden alias",
      kind: "marketplace",
      status: "enrolled",
      premium: "500",
      benchmark: "550",
      advance: "400",
      paid: "80",
      allowed: "1",
    },
  ];
  return p;
}
test("Form 8962 annual contribution and exact cliff use projected AGI, never manual or paid amounts", () => {
  const p = policy();
  const run = (agi: bigint) => marketplaceReconciliation(p, agi, ["eligible"]).detail!;
  const r = run(3130000n);
  assert.equal(r.annual, true);
  assert.equal(r.percent, 200);
  assert.equal(r.annualContributionCents, "206600");
  assert.equal(r.monthlyContributionCents, "17200");
  assert.equal(r.allowedCents, "453400");
  assert.equal(r.repaymentCents, "26600");
  assert.equal(r.netCreditCents, "0");
  assert.equal(run(1565000n).allowedCents, "600000");
  assert.equal(run(1565000n).netCreditCents, "120000");
  assert.equal(run(6259999n).percent, 399);
  assert.equal(run(6260000n).percent, 400);
  assert.equal(run(6260000n).allowedCents, "36500");
  assert.equal(run(6260001n).percent, 401);
  assert.equal(run(6260001n).repaymentCents, "480000");
  assert.equal(run(6260001n).annualContributionCents, null);
  assert.doesNotMatch(JSON.stringify(r), /Hidden alias/);
});
test("month changes use the monthly contribution once and include every ineligible advance", () => {
  const p = policy(),
    c = p.coverage[0]!;
  c.through = "3";
  p.coverage.push({ ...c, from: "5", through: "9", advance: "25", benchmark: "650" });
  const run = (choices: PremiumEligibility[]) => marketplaceReconciliation(p, 3130000n, choices);
  const mixed = run(["eligible", "ineligible"]).detail!;
  assert.equal(mixed.annual, false);
  assert.equal(mixed.allowedCents, "113400");
  assert.equal(mixed.advanceCents, "132500");
  assert.equal(mixed.repaymentCents, "19100");
  assert.equal(run(["eligible", "eligible"]).detail!.netCreditCents, "219900");
  assert.equal(run(["eligible"]).detail, null);
  p.coverage[1]!.from = "3";
  assert.match(run(["eligible", "eligible"]).issues.join(), /Overlapping/);
});
test("required-filer dependent income and addbacks change Form 8962, missing facts block it", () => {
  const p = policy(),
    c = p.coverage[0]!;
  p.people = [
    { ...newDependent("one"), claim: "yes", files: "yes", magi: "2000" },
    { ...newDependent("two"), claim: "yes", files: "no", magi: "7000" },
  ];
  p.additions = "100";
  const run = () => marketplaceReconciliation(p, 2455000n, ["eligible"]);
  assert.equal(run().detail!.magiCents, "2665000");
  assert.equal(run().detail!.percent, 100);
  p.people[0]!.magi = "1999.99";
  assert.match(run().issues.join(), /below 100/);
  p.people[0]!.magi = "";
  assert.equal(run().detail, null);
  p.people = [];
  for (const change of [
    { advance: "" },
    { advance: "501" },
    { benchmark: "0" },
    { premium: "" },
    { status: "pending" as const },
  ]) {
    p.coverage = [{ ...c, ...change }];
    assert.ok(run().issues.length);
  }
  p.coverage = [c];
  p.additions = "";
  assert.equal(run().detail, null);
  p.additions = "0";
  p.year = 2027;
  assert.equal(run().detail, null);
});

test("a linked person cannot be counted twice or moved outside the tax family by a trial claim", () => {
  const p = policy(),
    c = p.coverage[0]!;
  p.people = [{ ...newDependent("dependent"), member: "person-3", claim: "yes", files: "no" }];
  c.person = "person-3";
  const run = () => marketplaceReconciliation(p, 3130000n, ["eligible"]);
  assert.equal(run().detail?.incomeCeilingCents, "8460000");
  assert.equal(run().detail?.roomToCeilingCents, "5330000");
  p.coverage.push({
    ...newCoverage("other"),
    person: "dependent",
    kind: "medicaid",
    status: "enrolled",
  });
  assert.match(run().issues.join(), /overlaps/);
  p.coverage[1]!.status = "declined";
  p.people[0]!.claim = "no";
  assert.match(run().issues.join(), /outside this tax family/);
  c.status = "declined";
  assert.match(run().issues.join(), /declined/);
});

import {
  blankPlan,
  newDependent,
  newCoverage,
  currentPlan,
  type Dependent,
  type HouseholdPlan,
} from "../src/shared/household-plan.js";
import { taxPreparationSnapshot } from "../src/shared/tax-finance.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyCommand, createState, validateState, type State } from "../src/shared/domain.js";
import {
  PROJECTION_RULES,
  federalRateTax,
  missouriRateTax,
  selfEmploymentTax,
  qbiDeduction,
  missouriFederalDeduction,
} from "../src/shared/tax-projection-rules.js";
import {
  PROJECTION_CHECKS,
  module as projectionModule,
  projectionContext,
  projectionHousehold,
  projectionReviews,
  projectionVersion,
  taxProjection,
  type TaxProjectionReview,
} from "../src/shared/tax-projection.js";
import { taxContextVersion, taxRows, taxSourceFingerprint } from "../src/shared/tax-finance.js";
import { taxWageContext, type TaxWage, WAGE_BOXES } from "../src/shared/tax-wages.js";
import { encryptBackup, decryptBackup } from "../src/shared/backup.js";
import { canonical } from "../src/shared/validation.js";
const now = "2026-10-30T12:00:00.000Z";
function post(s: State, kind: string, value: unknown) {
  return applyCommand(s, {
    id: `op-${s.revision}`,
    expectedRevision: s.revision,
    type: "finance-change",
    payload: { kind, value: value as Record<string, unknown> },
  });
}
function fixture(joint = false, year = 2026) {
  const s = createState(
    {
      name: "Synthetic projection",
      people: ["Alex", "Sam"],
      businesses: [{ name: "Studio", owner: "Alex", balance: "0", cardBalance: "0" }],
      mainBalance: "0",
      mainCardBalance: "0",
      openingDate: "2026-01-01",
    },
    "projection-fixture",
    now,
  );
  return post(s, "tax-year", {
    id: "year",
    beforeVersion: null,
    year,
    personIds: joint ? ["person-1", "person-2"] : ["person-1"],
    filingStatus: joint ? "joint" : "single",
    residency: "full-year-mo",
    notes: "Synthetic profile",
    sourceItemId: "",
  });
}
function wage(s: State, amount: string, personId = "person-1", patch: Partial<TaxWage> = {}) {
  return post(s, "tax-wage", {
    ...Object.fromEntries(WAGE_BOXES.map((b) => [b.key, "0"])),
    id: `wage-${personId}`,
    beforeVersion: null,
    yearId: "year",
    personId,
    employer: "Example employer",
    statementReference: personId,
    statementKind: "original",
    status: "reviewed",
    federalWagesCents: amount,
    missouriWagesCents: amount,
    socialSecurityWagesCents: amount,
    medicareWagesCents: amount,
    contextVersion: taxWageContext(s, "year"),
    sourceItemId: "",
    sourceFingerprint: "",
    notes: "Reviewed synthetic annual form",
    ...patch,
  });
}
function activity(s: State, kind: "business" | "rental", amount: string) {
  s = post(s, "tax-activity", {
    id: kind,
    beforeVersion: null,
    yearId: "year",
    kind,
    name: `Example ${kind}`,
    personId: "person-1",
    bookId: kind === "business" ? s.books.find((b) => b.kind === "business")!.id : "",
    classification: kind === "business" ? "sole-proprietor" : "direct-property",
    location: "Missouri",
    ownership: "Individually owned 100%",
    availableDate: "2026-01-01",
    rentalDays: 365,
    personalDays: 0,
    priorDepreciationCents: "0",
    suspendedLossCents: "0",
    archived: false,
    notes: "Reviewed annual activity",
    sourceItemId: "",
  });
  const line = {
    id: `line-${kind}`,
    beforeVersion: null,
    activityId: kind,
    contextVersion: "",
    line: kind === "business" ? "receipts" : "rent",
    amountCents: amount,
    transactionId: "",
    sourceBookId: "",
    sourceFingerprint: "",
    status: "reviewed",
    sourceItemId: "",
    notes: "Reviewed synthetic annual summary",
  } as const;
  return post(s, "tax-workpaper", { ...line, contextVersion: taxContextVersion(s, line) });
}
function review(s: State, patch: Partial<TaxProjectionReview> = {}) {
  const old = projectionReviews(s)[0];
  return {
    id: "review",
    beforeVersion: projectionVersion(s, "review"),
    yearId: "year",
    ruleVersion: PROJECTION_RULES.id,
    contextVersion: projectionContext(s, "year"),
    recordedAt: now,
    checks: PROJECTION_CHECKS.map((c) => c.id),
    activities: taxRows(s, "tax-activity").map((a) => ({
      activityId: a.id,
      materiallyParticipates: a.kind === "business",
      allowedRentalCents: a.kind === "rental" ? "100000" : null,
      rentalQbiCents: a.kind === "rental" ? "0" : null,
      notes:
        "Reviewed source worksheet; rental is not QBI; no substantial services or personal use",
    })),
    notes: "Synthetic full-year scope and source review",
    ...old,
    ...patch,
  };
}
function ready(s: State, patch: Partial<TaxProjectionReview> = {}) {
  return post(s, "tax-projection-review", review(s, patch));
}

test("2026 independent rate schedule and official Missouri chart examples", () => {
  // IRS RP 2025-32 Tables 1/3: printed bracket base amounts, independent of our integration loop.
  assert.equal(federalRateTax(5040000n, false), 580000n);
  assert.equal(federalRateTax(10570000n, false), 1796600n);
  assert.equal(federalRateTax(10080000n, true), 1160000n);
  assert.equal(federalRateTax(21140000n, true), 3593200n);
  // MO-1040ES 2026's printed worked examples, $4,000 -> $60 and $12,300 -> $398.
  assert.equal(missouriRateTax(400000n), 6000n);
  assert.equal(missouriRateTax(1230000n), 39800n);
  for (const [income, tax] of [
    [1348, 0],
    [2696, 27],
    [4044, 61],
    [5392, 101],
    [6740, 148],
    [8088, 202],
    [9436, 263],
  ])
    assert.equal(missouriRateTax(BigInt(income!) * 100n), BigInt(tax!) * 100n);
  assert.equal(missouriRateTax(134849n), 0n);
  assert.equal(missouriRateTax(-10000n), 0n);
});
test("SE floor, individual wage cap, Medicare and statutory active QBI minimum", () => {
  assert.equal(selfEmploymentTax(43312n, 0n).total, 0n); // .9235 * 433.12 = 399.99
  assert.equal(selfEmploymentTax(43314n, 0n).total, 6120n); // net $400.00
  assert.deepEqual(selfEmploymentTax(10000000n, 18450000n), {
    earnings: 9235000n,
    socialSecurity: 0n,
    medicare: 267815n,
    total: 267815n,
    deduction: 133908n,
  });
  // PL119-21 §70105: minimum overrides regular income cap; passive QBI has no minimum.
  assert.equal(qbiDeduction(100000n, 100000n, 10000n), 40000n);
  assert.equal(qbiDeduction(100000n, 0n, 10000n), 2000n);
  assert.equal(qbiDeduction(99999n, 99999n, 500000n), 20000n);
  assert.equal(missouriFederalDeduction(2500000n, 1000000n, false), 350000n);
  assert.equal(missouriFederalDeduction(2500100n, 1000000n, false), 250000n);
  assert.equal(missouriFederalDeduction(12500000n, 1000000n, true), 50000n);
  assert.equal(missouriFederalDeduction(12500100n, 1000000n, true), 0n);
});
test("single wage and joint split worksheet results are independently reproducible", () => {
  const single = taxProjection(
    ready(
      wage(fixture(), "6000000", "person-1", {
        federalWithholdingCents: "600000",
        missouriWithholdingCents: "200000",
      }),
    ),
    "year",
    now,
  );
  assert.equal(single.status, "estimate", single.issues.join("\n"));
  assert.equal(single.totals?.federalIncomeTaxCents, "502000"); // 1,240 + .12*(43,900 - 12,400)
  assert.equal(single.totals?.missouriFederalDeductionCents, "75300"); // 15% * 5,020
  assert.equal(single.totals?.missouriTaxCents, "184700"); // round(263 + .047*(43,147 - 9,436))
  assert.equal(single.totals?.federalBalanceCents, "-98000");
  assert.equal(single.totals?.missouriBalanceCents, "-15300");
  const joint = taxProjection(
    ready(wage(wage(fixture(true), "6000000"), "4000000", "person-2")),
    "year",
    now,
  );
  assert.equal(joint.status, "estimate", joint.issues.join("\n"));
  assert.equal(joint.totals?.federalTaxCents, "764000"); // 2,480 + .12*(67,800 - 24,800)
  assert.equal(joint.totals?.missouriFederalDeductionCents, "114600");
  assert.deepEqual(
    joint.missouriMembers.map((m) => [m.percent, m.taxableCents, m.taxCents]),
    [
      ["60", "3999200", "169900"],
      ["40", "2666200", "107300"],
    ],
  );
  assert.equal(joint.totals?.missouriTaxCents, "277200");
});
test("Schedule C, half-SE, QBI cap and Missouri business subtraction use separate bases", () => {
  const result = taxProjection(ready(activity(fixture(), "business", "10000000")), "year", now);
  assert.equal(result.status, "estimate", result.issues.join("\n"));
  assert.equal(result.totals?.selfEmploymentTaxCents, "1412955"); // 92,350 * (12.4% + 2.9%)
  assert.equal(result.totals?.halfSeDeductionCents, "706478");
  assert.equal(result.totals?.agiCents, "9293522");
  assert.equal(result.totals?.qbiDeductionCents, "1536704"); // 20% of 76,835.22 taxable cap
  assert.equal(result.totals?.federalTaxCents, "2236455");
  assert.equal(result.totals?.missouriBusinessSubtractionCents, "2000000"); // Sch C net, not federal QBI
  assert.equal(result.totals?.missouriTaxCents, "243300");
});
test("rental allowed income is reviewed separately; no automatic rental SE or Missouri business subtraction", () => {
  let s = activity(wage(fixture(), "6000000"), "rental", "1200000");
  s = ready(s, {
    activities: [
      {
        activityId: "rental",
        materiallyParticipates: false,
        allowedRentalCents: "-200000",
        rentalQbiCents: "0",
        notes:
          "External allowed loss worksheet includes carryforward and depreciation; not a section 162 rental trade",
      },
    ],
  });
  const result = taxProjection(s, "year", now);
  assert.equal(result.status, "estimate", result.issues.join("\n"));
  assert.equal(result.totals?.agiCents, "5800000");
  assert.equal(result.totals?.selfEmploymentTaxCents, "0");
  assert.equal(result.totals?.missouriBusinessSubtractionCents, "0");
  assert.equal(result.inputs.lines[0]?.amountCents, "1200000"); // before-limit entered rent is not treated as allowed income
});
test("every unsupported/unreviewed scope withholds all monetary results", () => {
  const base = wage(fixture(), "6000000");
  const absent = taxProjection(base, "year", now);
  assert.equal(absent.totals, null);
  const missing = taxProjection(ready(base, { checks: [] }), "year", now);
  assert.equal(
    missing.issues.filter((i) => i.startsWith("Scope not confirmed")).length,
    PROJECTION_CHECKS.length,
  );
  assert.equal(missing.totals, null);
  assert.deepEqual(missing.members, []);
  for (const [amount, message] of [
    ["1000000", "earned-income credit"],
    ["22000000", "Additional Medicare"],
    ["30000000", "QBI threshold"],
  ]) {
    const result = taxProjection(ready(wage(fixture(), amount!)), "year", now);
    assert.equal(result.totals, null);
    assert.ok(result.issues.some((i) => i.includes(message!)));
  }
  const different = taxProjection(
    ready(wage(fixture(), "6000000", "person-1", { missouriWagesCents: "0" })),
    "year",
    now,
  );
  assert.ok(different.issues.some((i) => i.includes("differing Missouri")));
  assert.equal(different.totals, null);
});
test("reviews preserve audit and exact backup state, reject unknown fields and stale writes/replay", async () => {
  let s = wage(fixture(), "6000000");
  const original = s;
  const first = review(s);
  s = post(s, "tax-projection-review", first);
  assert.equal(projectionContext(s, "year"), first.contextVersion);
  assert.deepEqual(s.entries, original.entries);
  validateState(s);
  const restored = await decryptBackup(
    await encryptBackup(s, "synthetic projection passphrase"),
    "synthetic projection passphrase",
  );
  assert.deepEqual(restored, s);
  assert.equal(taxProjection(restored, "year", now).status, "estimate");
  assert.throws(() => post(s, "tax-projection-review", first), /review changed/);
  assert.throws(
    () =>
      post(s, "tax-projection-review", {
        ...review(s),
        beforeVersion: projectionVersion(s, "review"),
        extra: true,
      }),
    /Invalid projection review fields/,
  );
  assert.throws(
    () => post(original, "tax-projection-review", { ...first, checks: ["invented"] }),
    /scope confirmations/,
  );
  assert.throws(
    () => post(original, "tax-projection-review", { ...first, ruleVersion: "2025" }),
    /installed projection rules/,
  );
  assert.throws(
    () => post(original, "tax-projection-review", { ...first, activities: [{}] }),
    /each annual activity/,
  );
  // Annual wage correction makes the reviewed checkpoint stale, including after normal validation.
  const w = taxProjection(s, "year", now).inputs.wages[0]!;
  const { sourceChanged: _changed, ...value } = w;
  s = post(s, "tax-wage", {
    ...value,
    beforeVersion: original.financeEvents.at(-1)!.id,
    federalWagesCents: "6100000",
    missouriWagesCents: "6100000",
  });
  validateState(s);
  assert.equal(taxProjection(s, "year", now).totals, null);
  assert.throws(
    () =>
      post(s, "tax-projection-review", { ...first, beforeVersion: projectionVersion(s, "review") }),
    /sources changed/,
  );
  const changed = structuredClone(restored);
  const e = changed.financeEvents.at(-1)!;
  e.value.contextVersion = "forged";
  changed.operations.at(-1)!.fingerprint = canonical({
    type: "finance-change",
    payload: { kind: e.type, value: e.value },
  });
  assert.throws(() => validateState(changed), /sources changed/);
  // Old releases have no handler; unknown kind fails closed rather than dropping the review.
  assert.deepEqual(projectionModule.financialKinds, []);
});

test("zero income, confirmed payments, exclusions and unsupported payment kinds remain distinct", () => {
  const empty = taxProjection(ready(fixture()), "year", now);
  assert.equal(empty.status, "estimate", empty.issues.join("\n"));
  assert.equal(empty.totals?.federalTaxCents, "0");
  assert.equal(empty.totals?.missouriTaxCents, "0");
  let s = wage(fixture(), "6000000", "person-1", { federalWithholdingCents: "500000" });
  function payment(
    kind: string,
    amountCents: string,
    jurisdiction = "federal",
    status = "reviewed",
  ) {
    const value = {
      id: `payment-${s.revision}`,
      beforeVersion: null,
      yearId: "year",
      contextVersion: "",
      jurisdiction,
      kind,
      date: "2026-06-15",
      amountCents,
      period: "Annual 2026",
      confirmation: "Synthetic payment",
      transactionId: "",
      sourceBookId: "",
      sourceFingerprint: "",
      status,
      sourceItemId: "",
      notes: "Confirmed synthetic payment record",
    };
    s = post(s, "tax-payment", {
      ...value,
      contextVersion: taxContextVersion(
        s,
        value as unknown as import("../src/shared/tax-finance.js").TaxPayment,
      ),
    });
  }
  payment("estimated", "12345");
  payment("credit", "3456");
  payment("extension", "789", "missouri");
  payment("estimated", "999999", "federal", "excluded");
  const result = taxProjection(ready(s), "year", now);
  assert.equal(result.status, "estimate", result.issues.join("\n"));
  assert.equal(result.totals?.federalPaidCents, "515801");
  assert.equal(result.totals?.federalBalanceCents, "-13801");
  assert.equal(result.totals?.missouriPaidCents, "789");
  payment("refund", "100");
  const blocked = taxProjection(ready(s), "year", now);
  assert.equal(blocked.totals, null);
  assert.ok(blocked.issues.some((i) => i.includes("return balance/refund")));
});

test("losses, stale workpapers and incomplete annual wages cannot produce partial estimates", () => {
  const negative = taxProjection(ready(activity(fixture(), "business", "-10000")), "year", now);
  assert.equal(negative.totals, null);
  assert.ok(negative.issues.some((i) => i.includes("business losses")));
  const draft = taxProjection(
    ready(
      wage(fixture(), "6000000", "person-1", { status: "draft", federalWithholdingCents: null }),
    ),
    "year",
    now,
  );
  assert.equal(draft.totals, null);
  assert.ok(draft.issues.some((i) => i.includes("incomplete boxes")));
  const s = ready(wage(fixture(false, 2027), "6000000"));
  const unsupported = taxProjection(s, "year", now);
  assert.equal(unsupported.totals, null);
  assert.ok(unsupported.issues.some((i) => i.includes("Only rule year")));
  validateState(s);
});

test("rental MAGI triggers NIIT guard independently of Medicare wages and QBI limits", () => {
  for (const joint of [false, true]) {
    let base = wage(fixture(joint), joint ? "12000000" : "19000000");
    if (joint) base = wage(base, "12000000", "person-2");
    base = activity(base, "rental", "1000100");
    const evaluate = (allowedRentalCents: string) =>
      taxProjection(
        ready(base, {
          activities: [
            {
              activityId: "rental",
              materiallyParticipates: true,
              allowedRentalCents,
              rentalQbiCents: "0",
              notes:
                "External ordinary rental worksheet; participation alone does not establish an NIIT exception",
            },
          ],
        }),
        "year",
        now,
      );
    const boundary = evaluate("1000000");
    assert.equal(boundary.status, "estimate", boundary.issues.join("\n"));
    const above = evaluate("1000001");
    assert.equal(above.totals, null);
    assert.deepEqual(above.members, []);
    assert.ok(above.issues.some((i) => i.includes("Net Investment Income Tax")));
    assert.ok(
      !above.issues.some((i) => i.includes("Additional Medicare") || i.includes("QBI threshold")),
    );
  }
});

test("historical rule reviews remain restorable but require the corrected rule edition", async () => {
  const s = ready(wage(fixture(), "6000000"), { ruleVersion: "US-MO-2026.1" });
  validateState(s);
  const restored = await decryptBackup(
    await encryptBackup(s, "synthetic historical review secret"),
    "synthetic historical review secret",
  );
  assert.deepEqual(restored, s);
  assert.equal(taxProjection(restored, "year", now).totals, null);
  assert.ok(taxProjection(restored, "year", now).issues.some((i) => i.includes("rules changed")));
  const updated = ready(restored, {
    beforeVersion: projectionVersion(restored, "review"),
    ruleVersion: PROJECTION_RULES.id,
  });
  validateState(updated);
  assert.equal(taxProjection(updated, "year", now).status, "estimate");
  assert.equal(taxProjection(updated, "year", now).reviewHistory.length, 2);
});

test("renaming an account linked to a tax workpaper keeps prior projection reviews valid on replay", () => {
  let s = fixture();
  s = applyCommand(s, {
    id: "tx-studio-exp",
    expectedRevision: s.revision,
    type: "purchase",
    payload: {
      bookId: "business-a",
      date: "2026-03-10",
      payee: "Studio Supplier",
      category: "Supplies",
      memo: "Paper",
      total: "250.00",
      businessPercent: "100",
      fundingAccountId: "business-a.bank",
    },
  });
  s = post(s, "tax-activity", {
    id: "act-1",
    beforeVersion: null,
    yearId: "year",
    personId: "person-1",
    kind: "business",
    name: "Studio",
    bookId: "business-a",
    classification: "sole-proprietor",
    ownership: "100% Alex",
    location: "",
    availableDate: "",
    rentalDays: null,
    personalDays: null,
    priorDepreciationCents: null,
    suspendedLossCents: null,
    notes: "",
    archived: false,
    sourceItemId: "",
  });
  const workpaper = {
    id: "wp-1",
    beforeVersion: null,
    activityId: "act-1",
    line: "c-supplies" as const,
    amountCents: "25000",
    transactionId: "tx-studio-exp",
    sourceBookId: "business-a",
    sourceFingerprint: taxSourceFingerprint(s, "tx-studio-exp"),
    contextVersion: "",
    status: "reviewed" as const,
    sourceItemId: "",
    notes: "Reviewed studio supply purchase",
  };
  workpaper.contextVersion = taxContextVersion(s, workpaper);
  s = post(s, "tax-workpaper", workpaper);
  s = ready(s);
  s = applyCommand(s, {
    id: "rename-bank",
    expectedRevision: s.revision,
    type: "account-rename",
    payload: {
      accountId: "business-a.bank",
      name: "Studio Operating Checking",
      recordedAt: now,
    },
  });
  assert.doesNotThrow(() => validateState(s));
  assert.equal(
    s.accounts.find((a) => a.id === "business-a.bank")?.name,
    "Studio Operating Checking",
  );
});
test("planner changes invalidate a prior review without putting private people in the handoff", () => {
  const s = ready(wage(fixture(), "6000000"));
  const original = projectionContext(s, "year");
  const p = blankPlan(2026);
  p.people = [{ ...newDependent("sample"), name: "Private alias", member: "person-1" }];
  assert.throws(() => post(s, "household-plan", p), /filer cannot/);
  p.people[0]!.member = "person-2";
  p.coverage = [{ ...newCoverage("sample"), kind: "marketplace", label: "Private policy" }];
  const next = post(s, "household-plan", p);
  assert.notEqual(projectionContext(next, "year"), original);
  assert.doesNotMatch(
    JSON.stringify(taxPreparationSnapshot(next, "year", now)),
    /Private alias|Private policy/,
  );
  const r = taxProjection(next, "year", now);
  assert.equal(r.totals, null);
  assert.match(r.issues.join(), /Dependent/);
  assert.match(r.issues.join(), /Marketplace/);
  const y = taxRows(next, "tax-year")[0]!;
  assert.throws(
    () =>
      post(next, "tax-year", {
        ...y,
        beforeVersion: next.financeEvents[0]!.id,
        personIds: ["person-2"],
      }),
    /dependent link/,
  );
  validateState(next);
});

function dependent(key: string, patch: Partial<Dependent> = {}): Dependent {
  return {
    ...newDependent(key),
    name: "Private " + key,
    claim: "yes",
    relation: "child",
    age: "8",
    stay: "majority",
    general: "yes",
    otherClaim: "no",
    paid: "800",
    reimbursed: "0",
    lodging: "0",
    own: "800",
    savings: "0",
    others: "0",
    ...patch,
  };
}
function relative() {
  return dependent("listed", {
    relation: "relative",
    age: "54",
    stay: "short",
    qualifyingChild: "no",
    gross: "5299.99",
    paid: "800.01",
  });
}
function planned(s: State, people: Dependent[], patch: Partial<HouseholdPlan> = {}) {
  return post(s, "household-plan", {
    ...blankPlan(2026),
    beforeVersion: currentPlan(s, 2026)?.version ?? null,
    filers: String(taxRows(s, "tax-year")[0]!.personIds.length),
    people,
    ...patch,
  });
}
function confirmed(s: State, ids: string[] = []) {
  const { checks } = projectionHousehold(s, taxRows(s, "tax-year")[0]!);
  return ready(s, {
    beforeVersion: projectionVersion(s, "review"),
    contextVersion: projectionContext(s, "year"),
    ruleVersion: PROJECTION_RULES.id,
    checks: [...checks.map((c) => c.id), ...ids],
  });
}
test("joint child and parent worksheet changes federal tax by $2,700, Missouri by $19 and combined tax by $2,681", () => {
  const base = wage(
    wage(fixture(true), "6000000", "person-1", { federalWithholdingCents: "500000" }),
    "4000000",
    "person-2",
    { missouriWithholdingCents: "250000" },
  );
  const s = planned(base, [dependent("minor"), relative()], { agi: "12345", additions: "888" });
  const result = taxProjection(confirmed(s, ["ctc-1"]), "year", now);
  assert.equal(result.status, "estimate", result.issues.join());
  const t = result.totals!;
  assert.equal(t.agiCents, "10000000");
  assert.equal(t.federalIncomeTaxBeforeCreditsCents, "764000");
  assert.equal(t.dependentCreditCents, "270000");
  assert.equal(t.federalTaxCents, "494000");
  assert.equal(t.federalBalanceCents, "-6000");
  assert.equal(t.missouriFederalDeductionCents, "74100");
  assert.equal(t.missouriTaxableCents, "6705900");
  assert.deepEqual(
    result.missouriMembers.map((m) => [m.percent, m.taxableCents, m.taxCents]),
    [
      ["60", "4023500", "171100"],
      ["40", "2682400", "108000"],
    ],
  );
  assert.equal(t.missouriTaxCents, "279100");
  assert.equal(t.missouriBalanceCents, "29100");
  assert.deepEqual(result.dependentCredits, {
    children: 1,
    others: 1,
    childMaximumCents: "220000",
    otherMaximumCents: "50000",
    phaseoutCents: "0",
    afterPhaseoutCents: "270000",
    unusedCents: "0",
    missouriTaxChangeCents: "1900",
    combinedReductionCents: "268100",
  });
  assert.doesNotMatch(
    JSON.stringify(result),
    /Private minor|Private listed|5299\.99|800\.01|household-plan\.2026/,
  );
});

test("identification, age, support and income limits are separate from intent and filer income", () => {
  const base = wage(fixture(), "6000000");
  const run = (d: Dependent, ids: string[] = []) =>
    taxProjection(confirmed(planned(base, [d]), ids), "year", now);
  const minor = dependent("minor", { age: "16", gross: "18000", files: "yes", magi: "19000" });
  const child = run(minor, ["ctc-1"]);
  assert.equal(child.totals?.federalTaxCents, "282000");
  assert.equal(child.totals?.missouriTaxCents, "186300");
  assert.equal(run(minor).totals, null);
  assert.equal(run(minor, ["odc-1"]).totals?.federalTaxCents, "452000");
  for (const d of [
    { ...minor, age: "17" },
    { ...minor, age: "23", student: "yes" as const },
    { ...minor, age: "30", disability: "yes" as const },
    relative(),
    { ...relative(), relation: "other" as const, stay: "full" as const },
  ]) {
    const r = run(d);
    assert.equal(r.totals?.dependentCreditCents, "50000", r.issues.join());
    assert.equal(r.totals?.missouriTaxCents, "185100");
  }
  for (const patch of [
    { claim: "unknown" },
    { age: "" },
    { age: "19", student: "no" },
    { age: "24", student: "yes" },
    { stay: "short" },
    { savings: "0.01" },
    { general: "unknown" },
    { otherClaim: "yes" },
    { relation: "unknown" },
  ] as const) {
    const d = dependent("invalid", patch);
    const r = run(d, d.age === "8" && d.claim === "yes" && d.relation === "child" ? ["ctc-1"] : []);
    assert.equal(r.totals, null, JSON.stringify(patch));
    assert.match(r.issues.join(), /Dependent claims/);
    assert.equal(r.dependentCredits, null);
    assert.deepEqual(r.missouriMembers, []);
  }
  for (const patch of [
    { paid: "800" },
    { gross: "5300" },
    { gross: "" },
    { reimbursed: "" },
    { others: "" },
    { qualifyingChild: "unknown" },
    { qualifyingChild: "yes" },
    { relation: "other", stay: "majority" },
    { savings: "0.01" },
  ] as const)
    assert.equal(run({ ...relative(), ...patch }).totals, null);
  assert.equal(run({ ...relative(), claim: "no", gross: "" }).totals?.federalTaxCents, "502000");
  assert.equal(run({ ...minor, archived: true }).dependentCredits, null);
});

test("head of household needs a qualifying person and explicit separate home review, including a parent elsewhere", () => {
  const initial = fixture();
  const head = wage(
    post(initial, "tax-year", {
      ...taxRows(initial, "tax-year")[0]!,
      beforeVersion: initial.financeEvents[0]!.id,
      filingStatus: "head-of-household",
    }),
    "6000000",
  );
  assert.equal(federalRateTax(6745000n, false, true), 774000n);
  assert.equal(federalRateTax(10570000n, false, true), 1615500n);
  const people = [dependent("one")];
  const base = planned(head, people);
  const result = taxProjection(confirmed(base, ["ctc-1"]), "year", now);
  assert.equal(result.totals?.standardDeductionCents, "2415000");
  assert.equal(result.totals?.federalTaxCents, "174800");
  assert.equal(result.totals?.missouriAdditionalExemptionCents, "140000");
  assert.equal(result.totals?.missouriTaxCents, "142600");
  const parent = planned(head, [relative()]);
  assert.equal(taxProjection(confirmed(parent), "year", now).totals?.missouriTaxCents, "141400");
  for (const missing of ["home-person", "home-upkeep", "dependent-ids", "dependent-tests"]) {
    const checks = projectionReviews(confirmed(parent))[0]!.checks.filter((c) => c !== missing);
    assert.equal(taxProjection(ready(parent, { checks }), "year", now).totals, null);
  }
  const other = planned(head, [{ ...relative(), relation: "other", stay: "full" }]);
  for (const bad of [other, head])
    assert.match(taxProjection(confirmed(bad), "year", now).issues.join(), /qualifying person/);
});

test("nonrefundable credit cannot offset SE tax and refundable interactions withhold balances", () => {
  const business = activity(fixture(), "business", "10000000");
  const r = taxProjection(confirmed(planned(business, [dependent("one")]), ["ctc-1"]), "year", now);
  assert.equal(r.totals?.selfEmploymentTaxCents, "1412955");
  assert.equal(r.totals?.federalTaxCents, "2016455");
  assert.equal(r.totals?.missouriTaxCents, "244800");
  const rental = activity(business, "rental", "900000");
  const mixed = taxProjection(
    confirmed(planned(rental, [dependent("one")]), ["ctc-1"]),
    "year",
    now,
  );
  assert.equal(mixed.totals?.federalTaxCents, "2034055");
  assert.equal(mixed.totals?.missouriTaxCents, "249400");
  const low = planned(activity(fixture(), "business", "2200000"), [relative()]);
  const limited = taxProjection(confirmed(low), "year", now);
  assert.equal(limited.totals?.federalTaxCents, limited.totals?.selfEmploymentTaxCents);
  assert.equal(limited.totals?.dependentCreditCents, "34766");
  assert.equal(limited.dependentCredits?.unusedCents, "15234");
  const three = planned(
    wage(fixture(true), "7500000"),
    ["a", "b", "c"].map((k) => dependent(k)),
  );
  const blocked = taxProjection(confirmed(three, ["ctc-1", "ctc-2", "ctc-3"]), "year", now);
  assert.match(blocked.issues.join(), /Additional Child Tax Credit/);
  assert.doesNotMatch(blocked.issues.join(), /earned-income credit/);
  assert.equal(blocked.totals, null);
  assert.equal(blocked.dependentCredits, null);
  const coverage = planned(wage(fixture(), "6000000"), [relative()], {
    coverage: [{ ...newCoverage("sample"), kind: "marketplace", label: "Private coverage" }],
  });
  assert.equal(taxProjection(confirmed(coverage), "year", now).totals, null);
});

test("earned income screen includes unclaimed children independently of dependency, from zero through three-plus", () => {
  for (const joint of [true, false]) {
    const thresholds = joint
      ? [26820, 58863, 65899, 70244, 70244]
      : [19540, 51593, 58629, 62974, 62974];
    for (const [count, threshold] of thresholds.entries()) {
      const cases = Array.from({ length: count }, (_, i) =>
        dependent("p" + i, { claim: "no", own: "2000" }),
      );
      const run = (amount: number) =>
        taxProjection(confirmed(planned(wage(fixture(joint), String(amount)), cases)), "year", now);
      const below = run(threshold * 100 - 1);
      assert.equal(below.totals, null);
      assert.match(below.issues.join(), /earned-income credit/);
      assert.equal(run(threshold * 100).status, "estimate");
    }
  }
  const low = planned(wage(fixture(true), "4000000"), [dependent("one")]);
  const result = taxProjection(confirmed(low, ["ctc-1"]), "year", now);
  assert.match(result.issues.join(), /Working Family/);
  assert.match(result.issues.join(), /Additional Child Tax Credit/);
});

test("claim confirmations are tied to the saved plan, strictly replayed and restorable without postings", async () => {
  const original = wage(fixture(), "6000000");
  const start = planned(original, [dependent("private"), relative()]);
  const reviewed = confirmed(start, ["ctc-1"]);
  const first = projectionReviews(reviewed)[0]!;
  assert.deepEqual(reviewed.entries, original.entries);
  for (const ids of [
    ["ctc-1", "odc-1"],
    ["ctc-2"],
    ["odc-01"],
    ["odc-1", "odc-1"],
    ["ctc-private"],
    ["home-person"],
  ])
    assert.throws(() => confirmed(start, ids), /scope confirmations/);
  assert.throws(
    () => ready(start, { ...first, ruleVersion: "US-MO-2026.2" }),
    /scope confirmations/,
  );
  const historical = ready(start, { ruleVersion: "US-MO-2026.2" });
  validateState(historical);
  assert.equal(taxProjection(historical, "year", now).totals, null);
  const updated = planned(reviewed, [relative(), dependent("private")]);
  assert.equal(taxProjection(updated, "year", now).totals, null);
  assert.throws(
    () => ready(updated, { ...first, beforeVersion: projectionVersion(updated, "review") }),
    /sources changed/,
  );
  assert.throws(() => confirmed(updated, ["ctc-1"]), /scope confirmations/);
  const second = confirmed(updated, ["odc-2"]);
  const restored = await decryptBackup(
    await encryptBackup(second, "synthetic credit tests"),
    "synthetic credit tests",
  );
  assert.deepEqual(restored, second);
  const current = taxProjection(restored, "year", now);
  assert.equal(current.reviewHistory.length, 2);
  assert.equal(current.totals?.dependentCreditCents, "100000");
  const changed = structuredClone(restored);
  const e = changed.financeEvents.at(-1)!;
  e.value.checks = [...(e.value.checks as string[]), "ctc-2"];
  changed.operations.at(-1)!.fingerprint = canonical({
    type: "finance-change",
    payload: { kind: e.type, value: e.value },
  });
  assert.throws(() => validateState(changed), /scope confirmations/);
});

test("a voided support allocation blocks the claim even after a new scope review", () => {
  const base = wage(fixture(), "6000000");
  const paid = applyCommand(base, {
    id: "care",
    expectedRevision: base.revision,
    type: "personal-expense",
    payload: {
      date: "2026-03-16",
      amount: "1.00",
      fundingAccountId: "household.bank",
      memo: "",
      category: "Groceries",
      payee: "Market",
    },
  });
  const person = { ...relative(), paid: "800", costs: [{ source: "care", amount: "0.01" }] };
  const start = confirmed(planned(paid, [person]));
  assert.equal(taxProjection(start, "year", now).totals?.dependentCreditCents, "50000");
  const after = applyCommand(start, {
    id: "void",
    expectedRevision: start.revision,
    type: "void",
    payload: { targetId: "care", reason: "Correction", recordedAt: now },
  });
  const renewed = confirmed(after);
  validateState(renewed);
  assert.equal(taxProjection(renewed, "year", now).totals, null);
  assert.match(
    projectionHousehold(renewed, taxRows(renewed, "tax-year")[0]!).rows[0]!.problems.join(),
    /unavailable/,
  );
});

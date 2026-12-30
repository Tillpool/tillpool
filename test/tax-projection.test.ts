import { compareProjection, newProjectionTrial } from "../src/shared/projection-trial.js";
import {
  blankPlan,
  newDependent,
  newCoverage,
  currentPlan,
  type Dependent,
  type HouseholdPlan,
} from "../src/shared/household-plan.js";
import { taxPreparationSnapshot, type TaxActivity } from "../src/shared/tax-finance.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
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
function activity(
  s: State,
  kind: "business" | "rental",
  amount: string,
  patch: Partial<TaxActivity> = {},
) {
  const activityId = patch.id ?? kind;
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
    ...patch,
  });
  const line = {
    id: `line-${activityId}`,
    beforeVersion: null,
    activityId,
    contextVersion: "",
    line:
      kind === "business"
        ? "receipts"
        : patch.trust?.method === "beneficiary"
          ? "trust-k1-rent"
          : "rent",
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
test("saved scope confirmations keep the exact wording a household agreed to", () => {
  // Saved reviews store these IDs. Changing an ID rejects existing ledgers, and changing
  // wording changes what was confirmed. Publish a new rule version for either.
  assert.equal(PROJECTION_RULES.id, "US-MO-2026.6");
  assert.deepEqual(
    PROJECTION_CHECKS.map((c) => c.id),
    [
      "annual-coverage",
      "ordinary-wages",
      "standard-deduction",
      "ordinary-tax",
      "business-scope",
      "missouri-scope",
    ],
  );
  assert.equal(
    createHash("sha256").update(JSON.stringify(PROJECTION_CHECKS)).digest("hex"),
    "4b61cb7b54331e8eeceef622a2cc1eca0c801a75e1e8f11c7a1738dfc8847947",
  );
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
function confirmed(s: State, ids: string[] = [], patch: Partial<TaxProjectionReview> = {}) {
  const { checks } = projectionHousehold(s, taxRows(s, "tax-year")[0]!);
  return ready(s, {
    beforeVersion: projectionVersion(s, "review"),
    contextVersion: projectionContext(s, "year"),
    ruleVersion: PROJECTION_RULES.id,
    checks: [...checks.map((c) => c.id), ...ids],
    ...patch,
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
  const fixed = confirmed(parent);
  const attempt = trialInputs(fixed);
  assert.equal(attempt.claims.length, 0);
  attempt.claims.push({ position: 1, claim: "no" });
  assert.equal(compareProjection(fixed, "year", now, attempt).comparison, null);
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

const marketplace = {
  ...newCoverage("annual-policy"),
  kind: "marketplace" as const,
  status: "enrolled" as const,
  label: "Private plan alias",
  person: "person-1",
  premium: "410",
  benchmark: "400",
  advance: "325",
  paid: "85",
  allowed: "89",
};
const credited = ["ctc-1", "eic-eligible", "eic-count-1", "ptc-eligible-1", "refund-receive"];
function annualCase(advance = "325") {
  return planned(
    wage(fixture(), "3172500", "person-1", {
      federalWithholdingCents: "35000",
      missouriWithholdingCents: "11000",
    }),
    [dependent("hidden-nickname", { files: "no" })],
    { agi: "84000", additions: "0", coverage: [{ ...marketplace, advance }] },
  );
}
test("annual workpaper income reconciles advances before Schedule 8812 and keeps payments separate", async () => {
  const base = annualCase();
  const s = confirmed(base, credited);
  const result = taxProjection(s, "year", now);
  assert.equal(result.status, "estimate", result.issues.join());
  const t = result.totals!;
  assert.equal(result.marketplace?.magiCents, "3172500");
  assert.equal(result.marketplace?.percent, 150);
  assert.equal(result.marketplace?.allowedCents, "347100");
  assert.equal(t.excessAdvanceCents, "42900");
  assert.equal(t.netPremiumCreditCents, "0");
  assert.equal(t.federalIncomeTaxBeforeCreditsCents, "162700");
  assert.equal(t.dependentCreditCents, "205600");
  assert.equal(t.federalTaxCents, "0");
  assert.equal(t.additionalChildCreditCents, "14400");
  assert.equal(t.earnedIncomeCreditCents, "317500");
  assert.equal(t.refundableCreditsCents, "331900");
  assert.equal(t.federalPaidCents, "35000");
  assert.equal(t.federalBalanceCents, "-366900");
  assert.equal(t.missouriTaxBeforeCreditsCents, "55400");
  assert.equal(t.workingFamilyCreditCents, "55400");
  assert.equal(t.missouriTaxCents, "0");
  assert.equal(t.missouriBalanceCents, "-11000");
  assert.equal(result.dependentCredits?.combinedReductionCents, "220000");
  assert.equal(result.dependentCredits?.unusedCents, "0");
  assert.doesNotMatch(JSON.stringify(result), /hidden-nickname|Private plan alias|annual-policy/);
  assert.deepEqual(s.entries, base.entries);
  const restored = await decryptBackup(
    await encryptBackup(s, "review-credit-recovery"),
    "review-credit-recovery",
  );
  assert.deepEqual(taxProjection(restored, "year", now), result);
});
test("net PTC survives the Schedule 3-A exclusion and never changes withholding or the Part I limit", () => {
  const base = annualCase("200");
  const run = (outcome: string) =>
    taxProjection(confirmed(base, [...credited.slice(0, -1), outcome]), "year", now);
  const result = run("refund-exclude"),
    t = result.totals!;
  assert.equal(t.netPremiumCreditCents, "107100");
  assert.equal(t.excessAdvanceCents, "0");
  assert.equal(t.dependentCreditCents, "162700");
  assert.equal(t.additionalChildCreditCents, "57300");
  assert.equal(t.schedule3aExclusionCents, "374800");
  assert.equal(t.refundableCreditsCents, "107100");
  assert.equal(t.federalBalanceCents, "-142100");
  assert.equal(result.dependentCredits?.combinedReductionCents, "0");
  const full = run("refund-receive").totals!;
  assert.equal(full.federalBalanceCents, "-516900");
  assert.equal(full.workingFamilyCreditCents, t.workingFamilyCreditCents);
  const ineligible = taxProjection(
    confirmed(
      base,
      credited.map((c) => (c === "ptc-eligible-1" ? "ptc-ineligible-1" : c)),
    ),
    "year",
    now,
  );
  assert.equal(ineligible.marketplace?.allowedCents, "0");
  assert.equal(ineligible.totals?.excessAdvanceCents, "240000");
  assert.equal(ineligible.totals?.additionalChildCreditCents, "0");
  assert.equal(ineligible.totals?.federalTaxCents, "182700");
});
test("reviewed unclaimed EIC child, passive rent, federal and state limits remain independent", () => {
  const base = planned(activity(wage(fixture(), "3172500"), "rental", "2000000"), [
    dependent("not-claimed", { claim: "no", own: "80000", age: "21", student: "yes" }),
  ]);
  function run(allowed: string, choice = "passive-1") {
    const first = review(
      confirmed(base, ["eic-eligible", "eic-count-1", "refund-receive", choice]),
    );
    first.activities[0]!.allowedRentalCents = allowed;
    return taxProjection(ready(base, { ...first, beforeVersion: null }), "year", now);
  }
  const r = run("100000");
  assert.equal(r.refundable?.eicChildren, 1);
  assert.equal(r.refundable?.investmentCents, "100000");
  assert.equal(r.refundable?.earnedCents, "3172500");
  assert.equal(r.dependentCredits, null);
  assert.equal(r.totals?.earnedIncomeCreditCents, "301500");
  assert.equal(r.totals?.missouriFederalDeductionCents, "0");
  assert.equal(r.totals?.workingFamilyCreditCents, "60100");
  assert.equal(run("450000").totals, null);
  assert.match(run("450000").issues.join(), /\$4,500/);
  assert.equal(run("450001").totals?.workingFamilyCreditCents, "0");
  assert.equal(run("450001", "nonpassive-1").refundable?.investmentCents, "0");
  assert.ok(Number(run("1220000").totals?.earnedIncomeCreditCents) > 0);
  assert.equal(run("1220001").totals?.earnedIncomeCreditCents, "0");
  assert.equal(run("1220001").totals?.workingFamilyCreditCents, "0");
  assert.equal(run("-100000").totals?.earnedIncomeCreditCents, "317500");
  assert.equal(run("-100000").refundable?.investmentCents, "0");
  assert.equal(
    taxProjection(confirmed(base, ["eic-eligible", "eic-count-1", "refund-receive"]), "year", now)
      .totals,
    null,
  );
});
test("sufficient total tax leaves no 3-A adjustment, and the Missouri federal deduction subtracts only EIC and net PTC", () => {
  const base = planned(wage(fixture(), "4200000"), [dependent("unclaimed", { claim: "no" })], {
    additions: "0",
    coverage: [{ ...marketplace, advance: "50" }],
  });
  const r = taxProjection(
    confirmed(base, ["eic-eligible", "eic-count-1", "ptc-eligible-1"]),
    "year",
    now,
  );
  assert.equal(r.status, "estimate", r.issues.join());
  assert.equal(r.totals?.earnedIncomeCreditCents, "152900");
  assert.equal(r.totals?.federalTaxCents, "286000");
  assert.equal(r.totals?.netPremiumCreditCents, "42400");
  assert.equal(r.totals?.missouriFederalDeductionCents, "22700");
  assert.equal(r.refundable?.refundedPortionCents, "0");
});
test("earnings omit rentals, include ordinary business income after half SE and support childless EIC", () => {
  const s = activity(wage(fixture(), "1000000"), "business", "200000");
  const r = taxProjection(confirmed(s, ["eic-eligible", "refund-receive"]), "year", now);
  assert.equal(r.refundable?.earnedCents, "1185870");
  assert.equal(r.totals?.earnedIncomeCreditCents, "58600");
  assert.equal(r.totals?.selfEmploymentTaxCents, "28259");
  assert.equal(r.totals?.federalBalanceCents, "-30341");
  assert.equal(
    taxProjection(confirmed(s, ["eic-ineligible"]), "year", now).totals?.earnedIncomeCreditCents,
    "0",
  );
});
test("three-child payroll alternative combines both filers and subtracts EIC before the limit", () => {
  const s = planned(
    wage(
      wage(fixture(true), "150000", "person-1", {
        socialSecurityWithholdingCents: "9300",
        medicareWithholdingCents: "2175",
      }),
      "100000",
      "person-2",
      { socialSecurityWithholdingCents: "6200", medicareWithholdingCents: "1450" },
    ),
    ["one", "two", "three"].map((k) => dependent(k)),
  );
  const common = ["ctc-1", "ctc-2", "ctc-3", "refund-receive"];
  const run = (options: string[]) =>
    taxProjection(confirmed(s, [...common, ...options]), "year", now);
  const r = run(["eic-ineligible"]);
  assert.equal(r.refundable?.payrollAlternativeCents, "19125");
  assert.equal(r.totals?.additionalChildCreditCents, "19125");
  assert.equal(r.dependentCredits?.unusedCents, "640875");
  const withEic = run(["eic-eligible", "eic-count-1", "eic-count-2", "eic-count-3"]);
  assert.equal(withEic.refundable?.payrollAlternativeCents, "0");
  assert.equal(withEic.totals?.additionalChildCreditCents, "0");
});
test("Form 5695 caps reviewed premiums at taxable income and allocates across joint filers", () => {
  const s = wage(wage(fixture(true), "1800000"), "1800000", "person-2");
  const r = taxProjection(ready(s, { moPremiumsCents: ["300000", "100000"] }), "year", now);
  assert.equal(r.totals?.missouriPremiumSubtractionCents, "380000");
  assert.equal(r.totals?.missouriAgiCents, "3220000");
  assert.deepEqual(
    r.missouriMembers.map((m) => m.agiCents),
    ["1515000", "1705000"],
  );
  for (const moPremiumsCents of [[], ["0"], ["-1", "0"], ["", "0"], ["2.50", "0"]])
    assert.throws(() => ready(s, { moPremiumsCents }));
});
test("missing credit and coverage reviews, known conflicts and source corrections withhold all new results", () => {
  const s = annualCase();
  const blocked = (state: State) => {
    const r = taxProjection(state, "year", now);
    assert.equal(r.status, "blocked");
    for (const part of [r.totals, r.marketplace, r.refundable, r.dependentCredits])
      assert.equal(part, null);
    assert.deepEqual(r.members, []);
    assert.deepEqual(r.missouriMembers, []);
    return r.issues.join();
  };
  for (const key of credited)
    blocked(
      confirmed(
        s,
        credited.filter((c) => c !== key),
      ),
    );
  blocked(confirmed(s, ["odc-1", ...credited.slice(1)]));
  const reviewed = confirmed(s, credited);
  const p = currentPlan(s, 2026)!.plan;
  const ambiguous = planned(s, p.people, { coverage: p.coverage, additions: "55" });
  assert.match(blocked(confirmed(ambiguous, credited)), /filer Marketplace additions/);
  const changed = planned(reviewed, p.people, {
    additions: "0",
    coverage: [{ ...marketplace, advance: "9" }],
  });
  assert.match(blocked(changed), /sources changed/);
  for (const coverage of [
    [{ ...marketplace, person: "person-2" }],
    [
      marketplace,
      { ...newCoverage("offer"), label: "Offer", person: "person-1", status: "enrolled" as const },
    ],
    [{ ...marketplace, benchmark: "" }],
  ])
    blocked(confirmed(planned(s, p.people, { coverage, additions: "0" }), credited));
  for (const invalid of [
    "passive-1",
    "ptc-eligible-2",
    "ptc-ineligible-1",
    "eic-ineligible",
    "eic-omit-1",
    "refund-exclude",
    "eic-count-2",
    "eic-count-01",
  ])
    assert.throws(() => confirmed(s, [...credited, invalid]), /scope confirmations/);
  const old = planned(wage(fixture(), "7000000"), [dependent("history")]);
  const historical = ready(old, {
    ...review(confirmed(old, ["ctc-1"])),
    beforeVersion: null,
    ruleVersion: "US-MO-2026.3",
  });
  validateState(historical);
  assert.match(blocked(historical), /rules changed/);
  assert.equal(taxProjection(confirmed(historical, ["ctc-1"]), "year", now).status, "estimate");
  assert.throws(() => ready(old, { ruleVersion: "US-MO-2026.3", moPremiumsCents: ["0"] }));
  assert.throws(() => ready(old, { ruleVersion: "US-MO-2026.3", checks: ["eic-eligible"] }));
});

const grantor = {
  method: "grantor",
  statement: "owner",
  share: "37.5",
  secondId: "person-2",
  from: "2026-01-01",
  through: "2026-12-31",
} as const;
test("joint owners split reviewed trust rent and QBI once, preserving signed cents and Missouri shares", async () => {
  const start = wage(wage(fixture(true), "4500000"), "2600000", "person-2");
  const s = activity(start, "rental", "1500000", {
    classification: "trust-property",
    trust: grantor,
  });
  assert.match(taxProjection(ready(s), "year", now).issues.join(), /confirmed domestic trust/);
  const inputs = review(s).activities.map((r) => ({
    ...r,
    materiallyParticipates: true,
    allowedRentalCents: "800003",
    rentalQbiCents: "600002",
  }));
  const saved = confirmed(s, [], { activities: inputs });
  const projected = taxProjection(saved, "year", now);
  assert.equal(projected.status, "estimate", projected.issues.join());
  assert.deepEqual(
    projected.trustAllocations.map((r) => [r.personId, r.allowedRentalCents, r.rentalQbiCents]),
    [
      ["person-1", "300001", "225001"],
      ["person-2", "500002", "375001"],
    ],
  );
  assert.deepEqual(
    projected.members.map((m) => m.agiCents),
    ["4800001", "3100002"],
  );
  assert.deepEqual(
    projected.missouriMembers.map((m) => m.agiCents),
    ["4800000", "3100000"],
  );
  assert.equal(projected.totals?.activeQbiCents, "600002");
  assert.equal(projected.totals?.agiCents, "7900003");
  assert.equal(projected.totals?.selfEmploymentTaxCents, "0");
  assert.deepEqual(
    projected,
    taxProjection(
      await decryptBackup(await encryptBackup(saved, "synthetic ownership"), "synthetic ownership"),
      "year",
      now,
    ),
  );
  const losses = taxProjection(
    confirmed(s, [], {
      activities: inputs.map((r) => ({ ...r, allowedRentalCents: "-10004", rentalQbiCents: "0" })),
    }),
    "year",
    now,
  );
  assert.deepEqual(
    losses.trustAllocations.map((a) => a.allowedRentalCents),
    ["-3752", "-6252"],
  );
});
test("beneficiary rental is already allocated, unsupported trust statements and reporting changes withhold estimates", () => {
  const start = wage(fixture(true), "4200000");
  const beneficiary = {
    ...grantor,
    method: "beneficiary",
    statement: "k1",
    share: "",
    secondId: "",
  } as const;
  const report = (trust: NonNullable<TaxActivity["trust"]>, amount = "100000") => {
    const s = activity(start, "rental", amount, {
      classification: "trust-property",
      trust,
      personId: "person-2",
      ...(trust.method === "beneficiary"
        ? {
            availableDate: "",
            location: "",
            rentalDays: null,
            personalDays: null,
            priorDepreciationCents: null,
            suspendedLossCents: null,
          }
        : {}),
    });
    return taxProjection(confirmed(s), "year", now);
  };
  const r = report(beneficiary);
  assert.equal(r.status, "estimate", r.issues.join());
  assert.deepEqual(
    r.members.map((m) => m.allowedRentalCents),
    ["0", "100000"],
  );
  assert.equal(r.totals?.agiCents, "4300000");
  assert.match(report(beneficiary, "90000").issues.join(), /box 7/);
  for (const trust of [
    { ...beneficiary, statement: "unknown" },
    { ...beneficiary, method: "partial" },
    { ...beneficiary, method: "fiduciary" },
    { ...beneficiary, method: "unknown" },
    { ...grantor, secondId: "person-1", statement: "k1" },
    { ...grantor, secondId: "person-1", through: "2026-09-30" },
  ] as const) {
    assert.equal(report(trust).totals, null);
    assert.deepEqual(report(trust).trustAllocations, []);
  }
});

const privateMedical = {
  ...newCoverage("alias-one"),
  kind: "individual",
  label: "Private alias",
  status: "enrolled",
  paid: "216.75",
} as const;
const offer = {
  ...newCoverage("offer"),
  person: "person-1",
  label: "Synthetic offer",
  status: "declined",
  subsidized: "yes",
  decision: "yes",
  from: "3",
  through: "5",
} as const;
const selectPlan = { period: 1, activityId: "business", offer: "none" } as const;
const healthReview = { health: [selectPlan] };
test("Form 7206 excludes declined subsidized offers and preserves payroll, SE and earned income", async () => {
  const base = planned(
    activity(wage(fixture(true), "4900000", "person-2"), "business", "3900000"),
    [],
    { coverage: [offer, privateMedical] },
  );
  const before = taxProjection(confirmed(base), "year", now);
  const saved = confirmed(base, [], healthReview);
  const result = taxProjection(saved, "year", now);
  assert.equal(result.status, "estimate", result.issues.join());
  assert.equal(before.totals?.healthDeductionCents, "0");
  assert.deepEqual(result.healthInsurance?.periods[0]?.excluded, [3, 4, 5]);
  assert.deepEqual(
    result.members.map((m) => m.healthDeductionCents),
    ["195075", "0"],
  );
  assert.equal(result.totals?.agiCents, "8329398");
  assert.equal(result.totals?.activeQbiCents, "3429398");
  assert.equal(result.totals?.qbiCents, "3429398");
  assert.equal(result.totals?.missouriAgiCents, "7549400");
  assert.equal(result.totals?.missouriBusinessSubtractionCents, "780000");
  assert.equal(result.totals?.missouriPremiumSubtractionCents, "0");
  assert.equal(result.totals?.selfEmploymentTaxCents, before.totals?.selfEmploymentTaxCents);
  assert.equal(result.refundable?.earnedCents, before.refundable?.earnedCents);
  assert.deepEqual(saved.entries, base.entries);
  assert.doesNotMatch(JSON.stringify(result), /alias-one|Private alias|Synthetic offer/);
  assert.deepEqual(
    taxProjection(
      await decryptBackup(await encryptBackup(saved, "private plan backup"), "private plan backup"),
      "year",
      now,
    ),
    result,
  );
  const all = taxProjection(
    confirmed(base, [], { health: [{ ...selectPlan, offer: "eligible" }] }),
    "year",
    now,
  );
  assert.equal(all.totals?.healthDeductionCents, "0");
  assert.deepEqual(all.totals, before.totals);
});
test("Form 7206 caps premiums once per business, allocates half SE per filer and reduces only attributable QBI", () => {
  const first = activity(fixture(true), "business", "1000000");
  const second = activity(first, "business", "3000000", { id: "second", name: "Other trade" });
  const third = activity(second, "business", "2500000", {
    id: "third",
    personId: "person-2",
    name: "Separate trade",
  });
  const s = planned(third, [], {
    coverage: [
      { ...privateMedical, paid: "600" },
      { ...privateMedical, key: "second", label: "Dental alias", paid: "250" },
    ],
  });
  const activities = review(s).activities.map((a) => ({
    ...a,
    materiallyParticipates: a.activityId !== "business",
  }));
  const r = taxProjection(
    confirmed(s, [], { activities, health: [selectPlan, { ...selectPlan, period: 2 }] }),
    "year",
    now,
  );
  assert.equal(r.status, "estimate", r.issues.join());
  const trade = r.healthInsurance!.trades[0]!;
  assert.equal(trade.halfSeCents, "70648");
  assert.equal(trade.premiumCents, "1020000");
  assert.equal(trade.limitCents, "929352");
  assert.equal(trade.deductionCents, "929352");
  assert.equal(r.healthInsurance!.trades.length, 1);
  assert.equal(r.totals?.qbiCents, r.totals?.activeQbiCents);
  assert.equal(r.members[1]?.healthDeductionCents, "0");
});
test("coordinated Form 7206 uses final allowed credit, with advances affecting only settlement", () => {
  function run(advance: string, paid: string) {
    const base = planned(activity(fixture(), "business", "3900000"), [], {
      additions: "0",
      coverage: [{ ...marketplace, advance, paid }],
    });
    return taxProjection(confirmed(base, ["ptc-eligible-1"], healthReview), "year", now);
  }
  const r = run("325", "85");
  assert.equal(r.status, "estimate", r.issues.join());
  // Gross 4,920, benchmark 4,800. MAGI 33,713.73 at 215% uses 7.15%, or 2,411.
  assert.equal(r.healthInsurance?.method, "Iterative");
  assert.equal(r.marketplace?.magiCents, "3371373");
  assert.equal(r.marketplace?.allowedCents, "238900");
  assert.equal(r.totals?.healthDeductionCents, "253100");
  assert.equal(r.totals?.excessAdvanceCents, "151100");
  assert.equal(r.totals?.qbiCents, "3371373");
  assert.equal(r.refundable?.earnedCents, "3624473");
  const less = run("0", "410");
  assert.equal(less.totals?.netPremiumCreditCents, "238900");
  assert.equal(less.totals?.healthDeductionCents, "253100");
  assert.equal(run("50", "410").totals, null);
});
test("income crossing the 400% cutoff uses the IRS alternative, never a last unstable iterate", () => {
  const base = planned(activity(fixture(), "business", "7500000"), [], {
    additions: "0",
    coverage: [{ ...marketplace, premium: "900", benchmark: "900", paid: "575" }],
  });
  const r = taxProjection(confirmed(base, ["ptc-eligible-1"], healthReview), "year", now);
  assert.equal(r.status, "estimate", r.issues.join());
  // Initial 58,901.42 * 9.96% rounds to 5,867. The final income is above 400%.
  assert.equal(r.healthInsurance?.method, "Alternative");
  assert.equal(r.healthInsurance?.trades[0]?.creditUsedCents, "493300");
  assert.equal(r.totals?.healthDeductionCents, "586700");
  assert.equal(r.marketplace?.allowedCents, "0");
  assert.equal(r.totals?.excessAdvanceCents, "390000");
  assert.equal(r.totals?.agiCents, "6383442");
});

test("multiple businesses share annual Marketplace credit only for months with eligible premiums", () => {
  const first = activity(fixture(), "business", "1900000");
  const second = activity(first, "business", "2000000", { id: "second", name: "Other trade" });
  const split = [
    { ...marketplace, through: "6" },
    { ...marketplace, key: "rest", from: "7" },
  ];
  const health = [selectPlan, { ...selectPlan, period: 2, activityId: "second" }];
  function run(coverage: HouseholdPlan["coverage"]) {
    const s = planned(second, [], { additions: "0", coverage });
    return taxProjection(
      confirmed(s, ["ptc-eligible-1", "ptc-eligible-2"], { health }),
      "year",
      now,
    );
  }
  const r = run([...split, { ...offer, from: "1", through: "3", person: "" }]);
  assert.equal(r.status, "estimate", r.issues.join());
  assert.ok(r.marketplace?.annual);
  const [one, two] = r.healthInsurance!.trades;
  assert.equal(one?.premiumCents, "123000");
  assert.equal(two?.premiumCents, "246000");
  assert.equal(BigInt(two!.finalCreditCents), BigInt(r.marketplace.allowedCents) / 2n);
  assert.equal(BigInt(one!.finalCreditCents), BigInt(r.marketplace.allowedCents) / 4n);
  const monthly = run([
    split[0]!,
    { ...split[1]!, benchmark: "600" },
    { ...offer, from: "1", through: "6" },
  ]);
  assert.equal(monthly.status, "estimate", monthly.issues.join());
  assert.equal(monthly.marketplace?.annual, false);
  assert.equal(monthly.healthInsurance?.trades[0]?.creditUsedCents, "0");
  assert.equal(
    monthly.healthInsurance?.trades[1]?.creditUsedCents,
    monthly.marketplace?.periods[1]?.allowedCents,
  );
  assert.equal(monthly.healthInsurance?.trades[0]?.deductionCents, "0");
});

test("health review rejects missing payments, uncertain offers, incompatible coverage and malformed replay", () => {
  const start = activity(fixture(), "business", "3900000");
  const base = planned(start, [], {
    coverage: [privateMedical, { ...privateMedical, key: "policy-2", label: "Other" }],
  });
  for (const health of [
    [],
    [selectPlan, selectPlan],
    [{ ...selectPlan, activityId: "rental" }],
    [{ ...selectPlan, period: 3 }],
    [{ ...selectPlan, offer: "bypass" }],
    [{ ...selectPlan, extra: "alias" }],
    null,
  ])
    assert.throws(
      () => confirmed(base, [], { health } as unknown as Partial<TaxProjectionReview>),
      /period|business/,
    );
  const valid = confirmed(base, [], healthReview);
  const stale = planned(valid, [], { coverage: [privateMedical] });
  assert.equal(taxProjection(stale, "year", now).healthInsurance, null);
  assert.throws(
    () => ready(stale, { beforeVersion: projectionVersion(stale, "review") }),
    /sources changed/,
  );
  const invalid = structuredClone(valid);
  invalid.financeEvents.at(-1)!.value.health = [{ ...selectPlan, period: 0 }];
  assert.throws(() => validateState(invalid), /period/);
  const unresolved = confirmed(base, [], { health: [{ ...selectPlan, offer: "unknown" }] });
  assert.match(taxProjection(unresolved, "year", now).issues.join(), /employer eligibility/);
  for (const coverage of [
    [{ ...privateMedical, paid: "" }],
    [privateMedical, { ...offer, subsidized: "unknown" as const }],
    [{ ...privateMedical, person: "person-2" }],
  ]) {
    const s = planned(start, [], { coverage });
    const result = taxProjection(confirmed(s, [], healthReview), "year", now);
    assert.equal(result.totals, null);
    assert.equal(result.healthInsurance, null);
    assert.deepEqual(result.members, []);
  }
  const other = planned(start, [], { coverage: [{ ...privateMedical, kind: "other" }] });
  assert.throws(() => confirmed(other, [], healthReview), /health deduction/);
  const noProfit = planned(activity(wage(fixture(), "4100000"), "business", "0"), [], {
    coverage: [{ ...privateMedical, kind: "medicare" }],
  });
  const capped = taxProjection(confirmed(noProfit, [], healthReview), "year", now);
  assert.equal(capped.healthInsurance?.trades[0]?.limitCents, "0");
  assert.equal(capped.totals?.healthDeductionCents, "0");
});

test("edition .4 Marketplace decisions and state premiums replay, with a fresh review required for Form 7206", () => {
  const base = annualCase();
  const old = confirmed(base, credited, {
    ruleVersion: "US-MO-2026.4",
    moPremiumsCents: ["102000"],
  });
  validateState(old);
  const r = taxProjection(old, "year", now);
  assert.equal(r.totals, null);
  assert.match(r.issues.join(), /rules changed/);
  assert.equal(
    taxProjection(confirmed(old, credited), "year", now).totals?.missouriPremiumSubtractionCents,
    "102000",
  );
  assert.throws(
    () => confirmed(base, credited, { ruleVersion: "US-MO-2026.4", ...healthReview }),
    /current projection rules/,
  );
  assert.throws(
    () => confirmed(base, [...credited, "health-scope"], { ruleVersion: "US-MO-2026.4" }),
    /scope confirmations/,
  );
});

test("the same policy under a linked child and household member cannot earn two deductions", async () => {
  const child = dependent("linked-child", { member: "person-2" });
  const first = { ...privateMedical, person: child.key, paid: "120" };
  const second = { ...first, person: "person-2", key: "another-row", label: " PRIVATE ALIAS " };
  const s = activity(fixture(), "business", "9400000");
  const both = { health: [selectPlan, { ...selectPlan, period: 2 }] };
  function run(coverage: HouseholdPlan["coverage"]) {
    return confirmed(planned(s, [child], { coverage }), ["ctc-1"], both);
  }
  const duplicate = run([first, second]);
  const r = taxProjection(duplicate, "year", now);
  assert.match(r.issues.join(), /Overlapping coverage for the same person/);
  assert.equal(r.totals, null);
  assert.equal(r.healthInsurance, null);
  assert.doesNotMatch(JSON.stringify(r), /linked-child|PRIVATE ALIAS/);
  assert.equal(
    taxProjection(run([first, { ...second, label: "Dental plan" }]), "year", now).totals
      ?.healthDeductionCents,
    "288000",
  );
  assert.equal(
    taxProjection(
      run([
        { ...first, through: "7" },
        { ...second, from: "8" },
      ]),
      "year",
      now,
    ).totals?.healthDeductionCents,
    "144000",
  );
  assert.equal(
    taxProjection(run([first, { ...second, person: "person-1" }]), "year", now).totals
      ?.healthDeductionCents,
    "288000",
  );
  const old = confirmed(planned(s, [child], { coverage: [first, second] }), ["ctc-1"], {
    ...both,
    ruleVersion: "US-MO-2026.5",
  });
  const restored = await decryptBackup(
    await encryptBackup(old, "synthetic fifth edition"),
    "synthetic fifth edition",
  );
  const stale = taxProjection(restored, "year", now);
  assert.match(stale.issues.join(), /rules changed/);
  assert.equal(stale.healthInsurance, null);
  assert.equal(taxProjection(confirmed(restored, ["ctc-1"]), "year", now).totals, null);
});

test("all Form 7206 caps conserve the owner's half SE adjustment and active QBI to the cent", () => {
  let s = wage(fixture(), "6400000");
  const ids = ["a", "b", "c"];
  for (const id of ids) s = activity(s, "business", "90000", { id, name: "Trade " + id });
  s = planned(s, [], {
    coverage: ids.map((id) => ({ ...privateMedical, label: "Policy " + id, key: id })),
  });
  const health = ids.map((activityId, i) => ({ ...selectPlan, activityId, period: i + 1 }));
  const activities = review(s).activities.map((a) => ({
    ...a,
    materiallyParticipates: a.activityId !== "b",
  }));
  const run = (choices: typeof health) =>
    taxProjection(confirmed(s, [], { health: choices, activities }), "year", now);
  const all = run(health);
  assert.equal(all.status, "estimate", all.issues.join());
  // $190.75 divided across three equal trades. The active pair receives
  // $127.17 and the inactive business receives the remaining $63.58.
  assert.equal(all.totals?.halfSeDeductionCents, "19075");
  assert.deepEqual(
    all.healthInsurance?.trades.map((t) => t.halfSeCents),
    ["6358", "6358", "6359"],
  );
  assert.equal(all.totals?.healthDeductionCents, "250925");
  assert.equal(all.totals?.qbiCents, "0");
  assert.equal(all.totals?.activeQbiCents, "0");
  assert.equal(run([health[2]!, health[0]!]).totals?.activeQbiCents, "0");
  assert.equal(run([health[2]!]).totals?.healthDeductionCents, "83641");
  assert.equal(run([health[1]!]).totals?.activeQbiCents, "167283");
});

test("changing a Marketplace policy to private coverage cannot hide unreconciled amounts", () => {
  const s = activity(fixture(), "business", "9400000");
  const changed = { ...marketplace, kind: "individual" as const };
  const base = planned(s, [], { coverage: [changed], additions: "0" });
  for (const patch of [{}, healthReview]) {
    const blocked = taxProjection(confirmed(base, [], patch), "year", now);
    assert.match(blocked.issues.join(), /Marketplace amounts on a different coverage type/);
    assert.equal(blocked.totals, null);
    assert.equal(blocked.healthInsurance, null);
    assert.doesNotMatch(JSON.stringify(blocked), /Private plan alias/);
  }
  const restored = planned(base, [], { coverage: [marketplace], additions: "0" });
  const market = taxProjection(confirmed(restored, ["ptc-eligible-1"], healthReview), "year", now);
  assert.equal(market.totals?.excessAdvanceCents, "390000");
  const corrected = planned(base, [], {
    coverage: [{ ...changed, premium: "", advance: "", benchmark: "", allowed: "" }],
  });
  const privatePlan = taxProjection(confirmed(corrected, [], healthReview), "year", now);
  assert.equal(privatePlan.totals?.healthDeductionCents, "102000");
  assert.equal(privatePlan.totals?.excessAdvanceCents, "0");
});

function trialInputs(s: State) {
  const base = taxProjection(s, "year", now);
  assert.ok(base.totals, base.issues.join());
  const draft = newProjectionTrial(base, projectionHousehold(s, base.inputs.year));
  return { ...draft, confirmed: true };
}

test("a temporary adult claim recomputes family income, advance repayment, Schedule 8812 and Missouri tax together", () => {
  const person = { ...relative(), claim: "no" as const, files: "yes" as const, magi: "100" };
  const s = confirmed(
    planned(wage(fixture(), "4500000"), [person], {
      additions: "0",
      coverage: [marketplace],
    }),
    ["ptc-eligible-1"],
  );
  const original = structuredClone(s);
  const checkpoint = taxProjection(s, "year", now);
  const draft = trialInputs(s);
  draft.claims[0]!.claim = "yes";
  assert.match(compareProjection(s, "year", now, draft).issues.join(), /each new dependent/);
  draft.newClaimsReviewed = true;
  const { comparison: c, issues } = compareProjection(s, "year", now, draft);
  assert.ok(c, issues.join());
  // $45,000 at 287% × 9.56% = $4,302. $45,100 at 213% × 7.08% rounds to $3,193.
  assert.deepEqual([c.saved.familySize, c.proposed.familySize], [1, 2]);
  assert.equal(c.proposed.marketplaceIncomeCents, "4510000");
  assert.equal(c.proposed.agiCents, "4500000");
  assert.deepEqual(
    [c.saved.premiumCreditCents, c.proposed.premiumCreditCents],
    ["49800", "160700"],
  );
  assert.deepEqual(
    [c.saved.excessAdvanceCents, c.proposed.excessAdvanceCents],
    ["340200", "229300"],
  );
  assert.equal(c.proposed.dependentCreditCents, "50000");
  assert.deepEqual(
    [c.saved.federalBalanceCents, c.proposed.federalBalanceCents],
    ["662200", "501300"],
  );
  assert.deepEqual(
    [c.saved.missouriBalanceCents, c.proposed.missouriBalanceCents],
    ["110000", "111900"],
  );
  assert.equal(c.balanceChangeCents, "-159000");
  assert.equal(c.afterTaxChangeCents, "159000");
  assert.doesNotMatch(
    JSON.stringify(c),
    /Private|listed|annual-policy|5299\.99|fixture|sourceItemId/,
  );
  assert.deepEqual(s, original);
  assert.deepEqual(taxProjection(s, "year", now), checkpoint);
});

test("annual profit scenarios rerun the earned income limit, Form 7206 and the premium credit cutoff", () => {
  const prepare = (profit: string) =>
    confirmed(
      planned(activity(fixture(), "business", profit), [], {
        additions: "0",
        coverage: [marketplace],
      }),
      ["ptc-eligible-1"],
      healthReview,
    );
  const low = prepare("3900000");
  const draft = trialInputs(low);
  assert.equal(compareProjection(low, "year", now, draft).comparison?.afterTaxChangeCents, "0");
  draft.profits[0]!.amount = "80000";
  const high = prepare("8000000");
  const { comparison: c, issues } = compareProjection(low, "year", now, draft);
  assert.ok(c, issues.join());
  assert.equal(c.saved.healthDeductionCents, "253100");
  assert.equal(c.proposed.selfEmploymentTaxCents, "1130364");
  assert.equal(c.proposed.healthDeductionCents, "492000");
  assert.equal(c.proposed.agiCents, "6942818");
  assert.equal(c.proposed.roomToCeilingCents, "-682818");
  assert.equal(c.proposed.premiumCreditCents, "0");
  assert.equal(c.proposed.excessAdvanceCents, "390000");
  assert.equal(c.profitChangeCents, "4100000");
  assert.equal(BigInt(c.afterTaxChangeCents) + BigInt(c.balanceChangeCents), 4100000n);
  const back = trialInputs(high);
  back.profits[0]!.amount = "39000";
  const reverse = compareProjection(high, "year", now, back).comparison!;
  assert.deepEqual(reverse.proposed, c.saved);
  assert.deepEqual(reverse.saved, c.proposed);
  assert.equal(BigInt(reverse.balanceChangeCents), -BigInt(c.balanceChangeCents));
});

test("trial recomputes refundable credits and separate filers, withholds unresolved eligibility and preserves child choices", () => {
  let s = activity(fixture(true), "business", "5400000");
  s = activity(s, "business", "4500000", { id: "second", personId: "person-2" });
  const saved = confirmed(planned(s, [dependent("junior")]), ["ctc-1"]);
  const draft = trialInputs(saved);
  assert.deepEqual(draft.claims, []);
  draft.profits[0]!.amount = "20000.25";
  draft.profits[1]!.amount = "0";
  const run = () => compareProjection(saved, "year", now, draft);
  assert.match(run().issues.join(), /earned-income credit/);
  assert.equal(run().comparison, null);
  draft.choices = ["eic-eligible", "eic-count-1"];
  assert.match(run().issues.join(), /Schedule 3-A/);
  draft.choices.push("refund-receive");
  const c = run().comparison!;
  assert.equal(c.proposed.profitCents, "2000025");
  assert.equal(c.proposed.additionalChildCreditCents, "170000");
  assert.ok(BigInt(c.proposed.earnedIncomeCreditCents) > 0n);
  assert.equal(c.proposed.workingFamilyCreditCents, "0");
  assert.ok(BigInt(c.proposed.federalBalanceCents) < 0n);
  draft.choices.push("odc-1");
  assert.equal(run().comparison, null);
  draft.choices.pop();
  draft.premiums = ["500", ""];
  assert.equal(run().comparison, null);
  draft.premiums = ["0", "0"];
  assert.ok(run().comparison);
  draft.profits[1]!.activityId = draft.profits[0]!.activityId;
  assert.equal(run().comparison, null);
});

test("trial never bypasses support, tax family, source review, profit or scope checks", () => {
  const unclaimed = { ...relative(), claim: "no" as const };
  for (const person of [
    { ...unclaimed, paid: "800" },
    { ...unclaimed, gross: "5300" },
    { ...unclaimed, general: "unknown" as const },
  ]) {
    const s = confirmed(planned(wage(fixture(), "4500000"), [person]));
    const draft = trialInputs(s);
    draft.claims[0]!.claim = "yes";
    const result = compareProjection(s, "year", now, draft);
    assert.equal(result.comparison, null);
    assert.match(result.issues.join(), /Dependent 1/);
  }
  const base = activity(fixture(), "business", "9600000");
  const s = confirmed(
    planned(base, [{ ...relative(), files: "no" }], {
      coverage: [{ ...marketplace, person: "listed" }],
      additions: "0",
    }),
    ["ptc-eligible-1"],
  );
  const draft = trialInputs(s);
  const run = () => compareProjection(s, "year", now, draft);
  draft.claims[0]!.claim = "no";
  assert.match(run().issues.join(), /outside this tax family/);
  draft.claims[0]!.claim = "yes";
  assert.ok(run().comparison);
  for (const amount of ["", "-1", "2.113", "900000"]) {
    draft.profits[0]!.amount = amount;
    assert.equal(run().comparison, null);
  }
  draft.profits[0]!.amount = "123456";
  assert.ok(run().comparison);
  assert.equal(compareProjection(base, "year", now, draft).comparison, null);
  assert.equal(
    compareProjection(confirmed(s, ["ptc-eligible-1"]), "year", now, draft).comparison,
    null,
  );
  assert.equal(compareProjection(planned(s, []), "year", now, draft).comparison, null);
  draft.confirmed = false;
  assert.equal(run().comparison, null);
});

test("trials keep active positions across archives and check each proposed adult's filing requirement", () => {
  const source = wage(fixture(true), "7625000");
  const adults = [
    { ...relative(), key: "inactive", name: "Inactive", archived: true },
    {
      ...relative(),
      key: "first",
      name: "First person",
      claim: "no" as const,
      files: "no" as const,
    },
    dependent("child", { files: "no" }),
    {
      ...relative(),
      key: "second",
      name: "Second person",
      claim: "no" as const,
      files: "yes" as const,
    },
  ];
  const prepare = (magi: string) =>
    confirmed(
      planned(
        source,
        adults.map((p) => (p.key === "second" ? { ...p, magi } : p)),
        { additions: "0", coverage: [marketplace] },
      ),
      ["ctc-2", "ptc-eligible-1"],
    );
  const testTrial = (s: State) => {
    const trial = trialInputs(s);
    assert.deepEqual(
      trial.claims.map((p) => p.position),
      [1, 3],
    );
    trial.newClaimsReviewed = true;
    for (const row of trial.claims) row.claim = "yes";
    return trial;
  };
  const incomplete = prepare("");
  const blocked = compareProjection(incomplete, "year", now, testTrial(incomplete));
  assert.match(blocked.issues.join(), /required-filer dependent income/);
  assert.equal(blocked.comparison, null);
  const complete = prepare("150.75");
  const draft = testTrial(complete);
  const run = () => compareProjection(complete, "year", now, draft);
  const result = run().comparison!;
  assert.deepEqual([result.saved.familySize, result.proposed.familySize], [3, 5]);
  assert.equal(result.proposed.marketplaceIncomeCents, "7640075");
  assert.equal(result.proposed.dependentCreditCents, "320000");
  draft.claims[1]!.position = 2;
  assert.equal(run().comparison, null);
  draft.claims.pop();
  assert.equal(run().comparison, null);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createState,
  applyCommand,
  accountBalance,
  validateState,
  type State,
} from "../src/shared/domain.js";
import { portfolioData, type PortfolioCommand, type Paycheck } from "../src/shared/portfolio.js";
import {
  workspaceData,
  benefitTotals,
  intakeSource,
  type IntakeItem,
  type WorkspaceCommand,
} from "../src/shared/workspace.js";
import { revisionTarget } from "../src/shared/document-transactions.js";
import { intakeDraft } from "../src/shared/secretary.js";
import { canonical } from "../src/shared/validation.js";
function config(s: State, kind: WorkspaceCommand["payload"]["kind"], value: unknown): State {
  return applyCommand(s, {
    id: `op-${s.revision}`,
    expectedRevision: s.revision,
    type: "workspace-change",
    payload: { kind, value },
  } as WorkspaceCommand);
}
function initial() {
  let s = createState(
    {
      name: "Home",

      mainBalance: "0",
      mainCardBalance: "0",
      people: ["Alex", "Sam"],
      businesses: [],
    },
    "test",
    "2026-01-01T00:00:00.000Z",
  );
  s = config(s, "employment", {
    id: "job",
    personId: "person-1",
    employer: "Employer",
    title: "Engineer",
    startDate: "2026-01-01",
    endDate: "",
    annualGross: "100000",
    frequency: "biweekly",
    notes: "",
  });
  s = config(s, "benefit", {
    id: "plan",
    personId: "person-1",
    employmentId: "job",
    name: "401k",
    kind: "401k",
    year: 2026,
    employeeGoal: "10000",
    combinedLimit: "",
    annualEligiblePay: "100000",
    matchPercent: "50",
    matchCapPercent: "6",
    notes: "",
  });
  return s;
}
const pay: Paycheck = {
  id: "pay",
  employmentId: "job",
  date: "2026-01-15",
  gross: "4000",
  withholding: "800",
  deductions: "100",
  net: "2700",
  contributions: [{ benefitId: "plan", employee: "400", employer: "200" }],
  transactionId: "",
  notes: "",
  voided: false,
};
function paycheck(s: State, value: Paycheck) {
  return applyCommand(s, {
    id: `pay-op-${s.revision}`,
    expectedRevision: s.revision,
    type: "portfolio-change",
    payload: { kind: "paycheck", value },
  } as PortfolioCommand);
}
test("paycheck deductions reconcile exactly, match totals include employer separately, and saving never creates a deposit", () => {
  const s = paycheck(initial(), pay);
  assert.equal(accountBalance(s, "household.bank"), 0n);
  const data = workspaceData(s);
  assert.deepEqual(benefitTotals(data, data.benefits[0]!, portfolioData(s).paychecks), {
    employee: 40000n,
    employer: 20000n,
    match: 20000n,
    goal: 1000000n,
    limit: null,
  });
  assert.throws(() => paycheck(s, { ...pay, id: "bad", net: "2900" }), /Gross pay/);
  const voided = paycheck(s, { ...pay, voided: true });
  assert.equal(
    benefitTotals(workspaceData(voided), data.benefits[0]!, portfolioData(voided).paychecks)
      .employee,
    0n,
  );
  assert.throws(
    () => config(voided, "benefit", { ...data.benefits[0]!, year: 2027 }),
    /tracking year/,
  );
  assert.deepEqual(validateState(voided), voided);
});
test("paycheck links a matching existing deposit, rejects a second link, and preserves cash on edits", () => {
  let s = initial();
  s = applyCommand(s, {
    id: "deposit",
    expectedRevision: s.revision,
    type: "household-income",
    payload: {
      date: pay.date,
      amount: pay.net,
      payer: "Employer",
      category: "Take-home pay",
      recipient: "person-1",
      reference: "",
      memo: "",
      destinationAccountId: "household.bank",
    },
  });
  s = paycheck(s, { ...pay, transactionId: "deposit" });
  assert.equal(accountBalance(s, "household.bank"), 270000n);
  assert.throws(
    () => paycheck(s, { ...pay, id: "duplicate", transactionId: "deposit" }),
    /already linked/,
  );
  assert.throws(
    () =>
      paycheck(s, {
        ...pay,
        id: "wrong",
        net: "2600",
        deductions: "200",
        transactionId: "deposit",
      }),
    /matching take-home/,
  );
  s = paycheck(s, { ...pay, transactionId: "deposit", notes: "Checked" });
  assert.equal(accountBalance(s, "household.bank"), 270000n);
  const target = revisionTarget(s, "deposit")!;
  const item: IntakeItem = {
    id: "new-pay-advice",
    title: "New pay advice",
    text: "Updated net pay: $2800.00",
    kind: "income",
    bookId: "household",
    personId: "person-1",
    documents: [],
    status: "new",
    transactionIds: [],
    recordedAt: "2026-10-19T12:00:00.000Z",
  };
  const proposal = {
    ...intakeDraft(item, s),
    ...target,
    sourceItemId: item.id,
    draftId: "correction",
    amount: "2800.00",
    revision: {
      targetId: target.id,
      expectedRecord: target.expectedRecord,
      reason: "Updated advice",
    },
  };
  item.drafts = [{ id: "correction", proposal, transactionId: "" }];
  s = config(s, "intake", item);
  assert.throws(
    () =>
      applyCommand(s, {
        id: "correct-pay",
        expectedRevision: s.revision,
        type: "document-entry",
        payload: {
          itemId: item.id,
          source: intakeSource(item),
          draftId: "correction",
          actor: "user",
          proposal,
          recordedAt: "2026-10-19T12:00:00.000Z",
        },
      }),
    /linked to an invoice payment or paycheck/,
  );
  assert.equal(accountBalance(s, "household.bank"), 270000n);
});
test("review rules persist as audited user guidance and do not post transactions", () => {
  let s = initial();
  s = config(s, "review-rule", {
    id: "rule",
    enabled: true,
    match: "acme",
    kind: "expense",
    payee: "Acme Services",
    category: "Supplies",
  });
  assert.equal(workspaceData(s).reviewRules[0]?.match, "acme");
  assert.equal(s.entries.length, 0);
  const changed = structuredClone(s);
  changed.workspaceChanges.at(-1)!.value.id = "tampered";
  assert.throws(() => validateState(changed), /history/);
});

test("final pay after employment ends can be recorded, edited and voided without changing its deposit", () => {
  let s = initial();
  const job = workspaceData(s).employments[0]!;
  s = config(s, "employment", { ...job, endDate: "2026-06-30" });
  const finalPay = { ...pay, date: "2026-07-10", transactionId: "final-deposit" };
  s = applyCommand(s, {
    id: "final-deposit",
    expectedRevision: s.revision,
    type: "household-income",
    payload: {
      date: finalPay.date,
      amount: finalPay.net,
      payer: job.employer,
      category: "Take-home pay",
      recipient: job.personId,
      reference: "",
      memo: "",
      destinationAccountId: "household.bank",
    },
  });
  const entries = structuredClone(s.entries);
  s = paycheck(s, finalPay);
  s = paycheck(s, { ...finalPay, notes: "Final pay received after leaving" });
  assert.equal(portfolioData(s).paychecks[0]!.notes, "Final pay received after leaving");
  const benefit = workspaceData(s).benefits[0]!;
  assert.equal(
    benefitTotals(workspaceData(s), benefit, portfolioData(s).paychecks).employee,
    40000n,
  );
  assert.throws(() => paycheck(s, { ...finalPay, net: "2700.01" }), /Gross pay/);
  assert.throws(
    () => paycheck(s, { ...finalPay, net: "2699.99", deductions: "100.01" }),
    /matching take-home/,
  );
  assert.throws(() => paycheck(s, { ...finalPay, id: "duplicate-final" }), /already linked/);
  assert.throws(
    () => paycheck(s, { ...finalPay, date: "2027-01-10", transactionId: "" }),
    /benefit plan for the paycheck year/,
  );
  assert.throws(
    () => paycheck(s, { ...finalPay, date: "2025-12-31", transactionId: "" }),
    /employment.*start/,
  );
  s = paycheck(s, { ...finalPay, notes: "Duplicate advice", voided: true });
  assert.equal(portfolioData(s).paychecks[0]!.voided, true);
  assert.equal(benefitTotals(workspaceData(s), benefit, portfolioData(s).paychecks).employee, 0n);
  assert.equal(accountBalance(s, "household.bank"), 270000n);
  assert.deepEqual(s.entries, entries);
  assert.deepEqual(validateState(JSON.parse(JSON.stringify(s))), s);
});

test("ending employment before an existing pay date retains paycheck editing and start-date protection", () => {
  let s = paycheck(initial(), { ...pay, date: "2026-07-10" });
  const entries = structuredClone(s.entries);
  const job = workspaceData(s).employments[0]!;
  s = config(s, "employment", { ...job, endDate: "2026-06-30" });
  s = config(s, "employment", { ...job, startDate: "2026-01-02", endDate: "2026-06-30" });
  s = paycheck(s, { ...pay, date: "2026-07-10", notes: "Final pay" });
  assert.throws(
    () => config(s, "employment", { ...job, startDate: "2026-07-11" }),
    /start.*paycheck history/,
  );
  assert.throws(
    () => config(s, "employment", { ...job, endDate: "2025-12-31" }),
    /end precedes its start/,
  );
  s = paycheck(s, { ...pay, date: "2026-07-15", notes: "Corrected pay date" });
  assert.throws(
    () => config(s, "employment", { ...job, startDate: "2026-07-11" }),
    /start.*paycheck history/,
  );
  s = paycheck(s, { ...pay, date: "2026-07-15", voided: true });
  s = config(s, "employment", { ...job, endDate: "2026-06-29", notes: "Corrected last day" });
  assert.throws(
    () => config(s, "employment", { ...job, startDate: "2026-07-11" }),
    /start.*paycheck history/,
  );
  assert.deepEqual(s.entries, entries);
  assert.deepEqual(validateState(s), s);
});

test("paycheck contribution history protects its plan's employer and year while planning terms stay editable", () => {
  let s = initial();
  const job = workspaceData(s).employments[0]!;
  const benefit = workspaceData(s).benefits[0]!;
  s = config(s, "employment", { ...job, id: "job-b", employer: "Employer B" });
  // Employer associations can be corrected before any contributions are recorded.
  s = config(s, "benefit", { ...benefit, employmentId: "job-b" });
  s = config(s, "benefit", benefit);
  s = paycheck(s, pay);
  const entries = structuredClone(s.entries);
  for (const employmentId of ["job-b", ""]) {
    assert.throws(
      () => config(s, "benefit", { ...benefit, employmentId }),
      /employer.*contribution history.*Create a new plan/,
    );
  }
  assert.throws(() => config(s, "benefit", { ...benefit, year: 2027 }), /tracking year/);
  assert.throws(() => paycheck(s, { ...pay, employmentId: "job-b" }), /employee's benefit plan/);
  const editedBenefit = {
    ...benefit,
    employeeGoal: "12000",
    combinedLimit: "18000",
    annualEligiblePay: "110000",
    matchPercent: "75",
    matchCapPercent: "5",
    notes: "Updated targets and match terms",
  };
  s = config(s, "benefit", editedBenefit);
  assert.deepEqual(workspaceData(s).benefits[0], editedBenefit);
  s = paycheck(s, { ...pay, notes: "Reviewed after plan edit" });
  s = paycheck(s, { ...pay, voided: true });
  // Removing the contribution from the current paycheck must retain its audit history guard.
  s = paycheck(s, { ...pay, contributions: [], net: "3100", voided: true });
  assert.throws(
    () => config(s, "benefit", { ...editedBenefit, employmentId: "job-b" }),
    /employer.*contribution history.*Create a new plan/,
  );
  assert.throws(() => config(s, "benefit", { ...editedBenefit, year: 2027 }), /tracking year/);
  assert.deepEqual(s.entries, entries);
  assert.deepEqual(validateState(s), s);
});

test("manual contribution history keeps its plan with the household member, including voided history and recovery", () => {
  let s = initial();
  const benefit = { ...workspaceData(s).benefits[0]!, employmentId: "" };
  s = config(s, "benefit", { ...benefit, personId: "person-2" });
  s = config(s, "benefit", benefit);
  const contribution = {
    id: "manual",
    benefitId: benefit.id,
    date: "2026-01-15",
    employee: "25",
    employer: "0",
    notes: "Personal savings",
    voided: false,
  };
  s = config(s, "contribution", contribution);
  const reassigned = { ...benefit, personId: "person-2" };
  assert.throws(
    () => config(s, "benefit", reassigned),
    /household member.*contribution history.*Create a new plan/,
  );
  s = config(s, "contribution", { ...contribution, voided: true });
  assert.throws(() => config(s, "benefit", reassigned), /household member.*contribution history/);
  const corrupt = structuredClone(s);
  corrupt.workspaceChanges.push({ id: "reassign", type: "benefit", value: reassigned });
  corrupt.operations.push({
    id: "reassign",
    fingerprint: canonical({
      type: "workspace-change",
      payload: { kind: "benefit", value: reassigned },
    }),
  });
  corrupt.revision++;
  assert.throws(() => validateState(corrupt), /household member.*contribution history/);
  assert.deepEqual(validateState(JSON.parse(JSON.stringify(s))), s);
});

test("paycheck contributions retain the member association after corrections and leave plan terms editable", () => {
  let s = initial();
  const benefit = { ...workspaceData(s).benefits[0]!, employmentId: "" };
  s = config(s, "benefit", benefit);
  s = paycheck(s, pay);
  assert.throws(
    () => config(s, "benefit", { ...benefit, personId: "person-2" }),
    /household member.*contribution history/,
  );
  s = config(s, "benefit", { ...benefit, employeeGoal: "12000", notes: "Reviewed goal" });
  s = paycheck(s, { ...pay, notes: "Corrected advice" });
  s = paycheck(s, { ...pay, voided: true });
  s = paycheck(s, { ...pay, contributions: [], net: "3100", voided: true });
  assert.throws(
    () => config(s, "benefit", { ...benefit, personId: "person-2" }),
    /household member.*contribution history/,
  );
  assert.equal(workspaceData(s).benefits[0]!.personId, "person-1");
  assert.equal(workspaceData(s).benefits[0]!.employeeGoal, "12000");
  assert.deepEqual(validateState(JSON.parse(JSON.stringify(s))), s);
});

test("jobs with benefit plans cannot move to another household member and orphan the employer association", () => {
  let s = initial();
  const job = workspaceData(s).employments[0]!;
  const benefit = workspaceData(s).benefits[0]!;
  const moved = { ...job, personId: "person-2" };
  assert.throws(() => config(s, "employment", moved), /benefit plans.*another person/);
  // A plan without history can be detached before reassigning its job.
  let detached = config(s, "benefit", { ...benefit, employmentId: "" });
  detached = config(detached, "employment", moved);
  assert.equal(workspaceData(detached).employments[0]!.personId, "person-2");
  assert.deepEqual(validateState(detached), detached);

  s = config(s, "contribution", {
    id: "manual",
    benefitId: benefit.id,
    date: "2026-01-15",
    employee: "25",
    employer: "10",
    notes: "",
    voided: false,
  });
  assert.throws(() => config(s, "employment", moved), /benefit plans.*another person/);
  s = config(s, "employment", { ...job, employer: "Updated employer name", annualGross: "110000" });
  s = config(s, "benefit", { ...benefit, notes: "Plan still editable" });
  const corrupt = structuredClone(s);
  corrupt.workspaceChanges.push({ id: "move-job", type: "employment", value: moved });
  corrupt.operations.push({
    id: "move-job",
    fingerprint: canonical({
      type: "workspace-change",
      payload: { kind: "employment", value: moved },
    }),
  });
  corrupt.revision++;
  assert.throws(() => validateState(corrupt), /benefit plans.*another person/);
  assert.deepEqual(validateState(JSON.parse(JSON.stringify(s))), s);
});

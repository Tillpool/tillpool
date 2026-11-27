import { test } from "node:test";
import assert from "node:assert/strict";
import { decryptBackup, encryptBackup } from "../src/shared/backup.js";
import { canonical } from "../src/shared/validation.js";
import {
  applyCommand,
  createState,
  validateState,
  accountBalance,
  type State,
} from "../src/shared/domain.js";
import {
  workspaceData,
  categoryNames,
  benefitTotals,
  nextOccurrence,
  type WorkspaceCommand,
} from "../src/shared/workspace.js";
const initial = () =>
  createState(
    {
      name: "Home",

      mainBalance: "0",
      mainCardBalance: "0",
      people: ["Alex"],
      businesses: [],
    },
    "test",
    "2026-01-01T00:00:00.000Z",
  );
function change(s: State, kind: WorkspaceCommand["payload"]["kind"], value: unknown): State {
  return applyCommand(s, {
    id: `op-${s.revision}`,
    expectedRevision: s.revision,
    type: "workspace-change",
    payload: { kind, value },
  } as WorkspaceCommand);
}
test("household-only workspaces add any number of businesses with independent balanced postings", () => {
  let s = initial();
  assert.equal(s.books.length, 1);
  assert.equal(s.accounts.length, 5);
  for (let i = 1; i <= 4; i++)
    s = change(s, "book", {
      id: `business-test-${i}`,
      name: `Studio ${i}`,
      owner: "Alex",
    });
  s = applyCommand(s, {
    id: "purchase",
    expectedRevision: s.revision,
    type: "purchase",
    payload: {
      bookId: "business-test-4",
      date: "2026-01-02",
      payee: "Vendor",
      category: "Supplies",
      total: "25",
      businessPercent: "100",
      fundingAccountId: "household.bank",
      memo: "",
    },
  });
  assert.equal(accountBalance(s, "business-test-4.expense"), 2500n);
  assert.equal(accountBalance(s, "household.due.business-test-4"), 2500n);
  assert.equal(accountBalance(s, "business-test-1.expense"), 0n);
  assert.deepEqual(validateState(s), s);
});
test("custom categories archive without losing history; people receive pay without owning a business", () => {
  let s = change(initial(), "category", {
    id: "cat",
    scope: "personal-expense",
    name: "Pet care",
    archived: false,
  });
  s = applyCommand(s, {
    id: "pet",
    expectedRevision: s.revision,
    type: "personal-expense",
    payload: {
      date: "2026-01-02",
      amount: "10",
      payee: "Vet",
      category: "Pet care",
      memo: "",
      fundingAccountId: "household.card",
    },
  });
  s = change(s, "category", {
    id: "cat",
    scope: "personal-expense",
    name: "Pet care",
    archived: true,
  });
  assert.ok(!categoryNames(s, "personal-expense").includes("Pet care"));
  assert.ok(categoryNames(s, "personal-expense", true).includes("Pet care"));
  s = applyCommand(s, {
    id: "pay",
    expectedRevision: s.revision,
    type: "household-income",
    payload: {
      date: "2026-01-03",
      amount: "1000",
      payer: "Employer",
      category: "Take-home pay",
      recipient: "person-1",
      reference: "",
      memo: "",
      destinationAccountId: "household.bank",
    },
  });
  assert.equal(accountBalance(s, "household.bank"), 100000n);
  const corrupt = structuredClone(s);
  corrupt.workspaceChanges[0]!.value.id = "tampered";
  assert.throws(() => validateState(corrupt), /history/);
});
test("employment and contribution tracking separates employee savings and employer matches without posting cash", () => {
  let s = initial();
  const entries = structuredClone(s.entries);
  s = change(s, "employment", {
    id: "job",
    personId: "person-1",
    employer: "Studio",
    title: "Designer",
    startDate: "2026-01-01",
    endDate: "",
    annualGross: "100000",
    frequency: "biweekly",
    notes: "",
  });
  s = change(s, "benefit", {
    id: "plan",
    personId: "person-1",
    employmentId: "job",
    name: "Work retirement",
    kind: "401k",
    year: 2026,
    employeeGoal: "6000",
    combinedLimit: "10000",
    annualEligiblePay: "100000",
    matchPercent: "50",
    matchCapPercent: "6",
    notes: "User supplied targets",
  });
  s = change(s, "contribution", {
    id: "payroll-1",
    benefitId: "plan",
    date: "2026-01-15",
    employee: "500",
    employer: "250",
    notes: "",
    voided: false,
  });
  const data = workspaceData(s),
    totals = benefitTotals(data, data.benefits[0]!);
  assert.equal(totals.employee, 50000n);
  assert.equal(totals.employer, 25000n);
  assert.equal(totals.match, 25000n);
  assert.throws(
    () => change(s, "benefit", { ...data.benefits[0], year: 2027 }),
    /contribution history/,
  );
  const voided = change(s, "contribution", {
    ...data.contributions[0],
    voided: true,
  });
  assert.equal(benefitTotals(workspaceData(voided), data.benefits[0]!).employee, 0n);
  assert.throws(
    () => change(voided, "benefit", { ...data.benefits[0], year: 2027 }),
    /contribution history/,
  );
  assert.deepEqual(s.entries, entries);
  assert.throws(
    () =>
      change(s, "contribution", {
        ...data.contributions[0],
        id: "wrong-year",
        date: "2025-12-31",
      }),
    /tracking year/,
  );
});
test("manual contribution history retains a plan's employer and year even after voiding or correcting its plan", () => {
  let s = initial();
  const entries = structuredClone(s.entries);
  const job = {
    id: "job-a",
    personId: "person-1",
    employer: "Employer A",
    title: "Designer",
    startDate: "2026-01-01",
    endDate: "",
    annualGross: "100000",
    frequency: "biweekly",
    notes: "",
  };
  s = change(s, "employment", job);
  s = change(s, "employment", { ...job, id: "job-b", employer: "Employer B" });
  const benefit = {
    id: "plan-a",
    personId: "person-1",
    employmentId: "job-a",
    name: "Retirement",
    kind: "401k",
    year: 2026,
    employeeGoal: "6000",
    combinedLimit: "10000",
    annualEligiblePay: "100000",
    matchPercent: "50",
    matchCapPercent: "6",
    notes: "",
  };
  s = change(s, "benefit", benefit);
  s = change(s, "benefit", { ...benefit, id: "plan-b", employmentId: "job-b" });
  const contribution = {
    id: "contribution",
    benefitId: "plan-a",
    date: "2026-01-15",
    employee: "500",
    employer: "250",
    notes: "",
    voided: false,
  };
  s = change(s, "contribution", contribution);
  for (const history of ["active", "voided", "corrected"] as const) {
    if (history !== "active")
      s = change(s, "contribution", {
        ...contribution,
        benefitId: history === "corrected" ? "plan-b" : "plan-a",
        voided: true,
      });
    assert.throws(
      () => change(s, "benefit", { ...benefit, employmentId: "job-b" }),
      /employer.*contribution history.*Create a new plan/,
    );
    assert.throws(
      () => change(s, "benefit", { ...benefit, year: 2027 }),
      /tracking year.*contribution history/,
    );
  }
  const editedBenefit = {
    ...benefit,
    employeeGoal: "7000",
    matchPercent: "100",
    notes: "Updated goals",
  };
  s = change(s, "benefit", editedBenefit);
  assert.deepEqual(workspaceData(s).benefits[0], editedBenefit);
  assert.deepEqual(s.entries, entries);
  assert.deepEqual(validateState(s), s);
});
test("inbox accepts text alone and multiple external documents without requiring financial details", () => {
  let s = change(initial(), "intake", {
    id: "note",
    title: "Insurance renewal",
    text: "Review the new premium",
    kind: "insurance",
    bookId: "",
    personId: "",
    documents: [],
    status: "new",
    recordedAt: "2026-01-01T00:00:00.000Z",
    transactionIds: [],
  });
  const item = workspaceData(s).inbox[0]!;
  s = change(s, "intake", { ...item, status: "reviewed" });
  assert.equal(workspaceData(s).inbox[0]!.status, "reviewed");
  assert.equal(s.entries.length, 0);
  assert.throws(() => change(s, "intake", { ...item, id: "empty", text: "" }), /note or attach/);
});
test("recurring dates clamp month ends and follow twice-monthly boundaries", () => {
  assert.equal(nextOccurrence("2026-01-31", "monthly"), "2026-02-28");
  assert.equal(nextOccurrence("2028-02-29", "yearly"), "2029-02-28");
  assert.equal(nextOccurrence("2026-01-15", "semimonthly"), "2026-02-01");
  assert.equal(nextOccurrence("2026-01-01", "biweekly"), "2026-01-15");
});
test("browser inbox edits retain their audit history through JSON and encrypted backups", async () => {
  let s = change(initial(), "intake", {
    id: "note",
    title: "Receipt",
    text: "Merchant: Shop\nTotal: $15.00",
    kind: "expense",
    bookId: "household",
    personId: "",
    documents: [],
    status: "new",
    recordedAt: "2026-01-01T00:00:00.000Z",
    transactionIds: [],
  });
  s = change(s, "intake", {
    ...workspaceData(s).inbox[0],
    drafts: [],
    draftControl: { version: "user-reset", owner: "user" },
    preparation: undefined,
    review: undefined,
  });
  assert.equal(Object.hasOwn(workspaceData(s).inbox[0]!, "preparation"), false);
  assert.deepEqual(validateState(JSON.parse(JSON.stringify(s))), s);
  const restored = await decryptBackup(
    await encryptBackup(s, "browser backup passphrase"),
    "browser backup passphrase",
  );
  assert.deepEqual(restored, s);
  const next = change(restored, "intake", {
    ...workspaceData(restored).inbox[0],
    status: "reviewed",
  });
  assert.equal(workspaceData(next).inbox[0]!.status, "reviewed");
});
test("workspace history rejects obsolete null fingerprints and singular transaction links", () => {
  const state = change(initial(), "intake", {
    id: "current-note",
    title: "Current note",
    text: "Original notes",
    kind: "other",
    bookId: "",
    personId: "",
    documents: [],
    status: "new",
    transactionIds: [],
    recordedAt: "2026-01-02T00:00:00.000Z",
  });
  const withOldFingerprint = structuredClone(state);
  withOldFingerprint.operations[0]!.fingerprint = canonical({
    type: "workspace-change",
    payload: {
      kind: "intake",
      value: { ...withOldFingerprint.workspaceChanges[0]!.value, review: null },
    },
  });
  assert.throws(() => validateState(withOldFingerprint), /does not match its history/);
  const withOldLink = structuredClone(state);
  const value = withOldLink.workspaceChanges[0]!.value as unknown as Record<string, unknown>;
  delete value.transactionIds;
  value.transactionId = "";
  withOldLink.operations[0]!.fingerprint = canonical({
    type: "workspace-change",
    payload: { kind: "intake", value },
  });
  assert.throws(() => validateState(withOldLink), /transaction links collection/);
  assert.deepEqual(validateState(state), state);
});

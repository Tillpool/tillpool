import { canonical } from "../src/shared/validation.js";
import test from "node:test";
import assert from "node:assert/strict";
import {
  createState,
  applyCommand,
  validateState,
  accountBalance,
  purchaseOutstanding,
  type State,
  type Command,
} from "../src/shared/domain.js";
import { refundOwed, returnedAmount } from "../src/shared/returns-finance.js";
import { sharedOutstanding } from "../src/shared/portfolio.js";
import { REVIEW_CHECKS, periodClosures } from "../src/shared/period-close.js";
import { transactionRecords } from "../src/shared/transactions.js";
import { encryptBackup, decryptBackup } from "../src/shared/backup.js";
const initial = () =>
  createState(
    {
      name: "Synthetic household",

      people: ["Alex", "Sam"],
      businesses: Array.from({ length: 4 }, (_, i) => ({
        name: `Business ${i + 1}`,
        owner: "Alex",
        balance: "1000",
        cardBalance: "0",
      })),
      mainBalance: "2000",
      mainCardBalance: "0",
      openingDate: "2026-01-01",
    },
    "financial-workflows",
    "2026-01-01T12:00:00.000Z",
  );
function post(s: State, id: string, type: Command["type"], payload: unknown) {
  return applyCommand(s, { id, expectedRevision: s.revision, type, payload } as Command);
}
function finance(s: State, id: string, kind: string, value: Record<string, unknown>) {
  return post(s, id, "finance-change", { kind, value: { id, ...value } });
}
function expense(s: State, amount = "100.01", account = "household.bank") {
  return post(s, "expense", "personal-expense", {
    date: "2026-01-10",
    amount,
    payee: "Shop",
    category: "Groceries",
    memo: "",
    fundingAccountId: account,
  });
}
function refund(
  s: State,
  id: string,
  amount: string,
  targetId = "expense",
  accountId = "household.bank",
) {
  return finance(s, id, "refund", {
    targetId,
    date: "2026-02-01",
    amount,
    accountId,
    reason: "Partial return",
  });
}
function voided(s: State, targetId: string) {
  return post(s, `void-${targetId}`, "void", {
    targetId,
    reason: "Entry correction",
    recordedAt: "2026-03-01T12:00:00.000Z",
  });
}
function householdPurchase(s: State, id: string, date = "2026-01-05") {
  return post(s, id, "purchase", {
    bookId: "business-a",
    date,
    payee: "Supplier",
    memo: "",
    category: "Supplies",
    total: "100",
    businessPercent: "100",
    fundingAccountId: "household.bank",
  });
}
function repayPurchase(s: State, purchaseId: string, date = "2026-02-02") {
  return post(s, "repay", "repayment", {
    purchaseId,
    date,
    amount: "100",
    destinationAccountId: "household.bank",
    sourceAccountId: "business-a.bank",
  });
}
test("recovery keeps refund-adjusted purchase obligations separate at every operation prefix", () => {
  let s = householdPurchase(householdPurchase(initial(), "a"), "b");
  s = refund(s, "return-a", "100", "a");
  assert.throws(() => repayPurchase(s, "a"), /outstanding/);
  s = repayPurchase(s, "b");
  assert.equal(purchaseOutstanding(s, s.purchases[0]!), 0n);
  assert.equal(purchaseOutstanding(s, s.purchases[1]!), 0n);
  assert.deepEqual(validateState(s), s);

  // Same book, amount, payee and postings; only the source link is forged.
  const bad = structuredClone(s);
  bad.repayments[0]!.purchaseId = "a";
  bad.purchases[0]!.repaidCents = "10000";
  bad.purchases[1]!.repaidCents = "0";
  bad.operations.find((o) => o.id === "repay")!.fingerprint = canonical({
    type: "repayment",
    payload: {
      purchaseId: "a",
      date: "2026-02-02",
      amount: "100",
      destinationAccountId: "household.bank",
      sourceAccountId: "business-a.bank",
    },
  });
  assert.equal(accountBalance(bad, "household.due.business-a"), 0n);
  assert.equal(purchaseOutstanding(bad, bad.purchases[0]!), -10000n);
  assert.throws(() => validateState(bad), /dated obligation/);
  // A later void must not hide the invalid repayment prefix.
  const hidden = voided(s, "repay");
  hidden.repayments[0]!.purchaseId = "a";
  hidden.operations.find((o) => o.id === "repay")!.fingerprint = bad.operations.find(
    (o) => o.id === "repay",
  )!.fingerprint;
  assert.throws(() => validateState(hidden), /dated obligation/);

  s = voided(s, "repay");
  s = voided(s, "return-a");
  s = voided(s, "a");
  s = voided(s, "b");
  assert.deepEqual(validateState(s), s);
});
test("repayment recovery cannot borrow dated funding from an earlier purchase", () => {
  let s = householdPurchase(householdPurchase(initial(), "a", "2026-01-20"), "b");
  assert.throws(() => repayPurchase(s, "a", "2026-01-10"), /before its purchase/);
  s = repayPurchase(s, "a", "2026-01-25");
  s = refund(s, "return-a", "100", "a");
  assert.equal(refundOwed(s, "return-a", "business-a"), 10000n);
  const bad = structuredClone(s);
  bad.repayments[0]!.date = "2026-01-10";
  for (const e of bad.entries.filter((e) => e.linkId === "repay")) e.date = "2026-01-10";
  bad.operations.find((o) => o.id === "repay")!.fingerprint = canonical({
    type: "repayment",
    payload: {
      purchaseId: "a",
      date: "2026-01-10",
      amount: "100",
      destinationAccountId: "household.bank",
      sourceAccountId: "business-a.bank",
    },
  });
  assert.throws(() => validateState(bad), /before its purchase/);
  // Keep valid histories where reversing a repayment leaves opposing obligations.
  s = voided(s, "repay");
  assert.equal(purchaseOutstanding(s, s.purchases[0]!), 10000n);
  assert.equal(refundOwed(s, "return-a", "business-a"), 10000n);
  assert.deepEqual(validateState(s), s);
});
test("partial refunds retain originals, reduce real spending and preserve idempotency and recovery", async () => {
  let s = expense(initial());
  s = refund(s, "return-1", "20.02");
  s = refund(s, "return-2", "79.99");
  assert.equal(accountBalance(s, "household.bank"), 200000n);
  assert.equal(accountBalance(s, "household.expense"), 0n);
  assert.equal(returnedAmount(s, "expense"), 10001n);
  assert.equal(s.purchases.length, 0);
  assert.equal(s.householdTransactions.length, 1);
  assert.equal(transactionRecords(s).find((r) => r.id === "return-1")!.cents, "-2002");
  assert.throws(() => refund(s, "too-much", "0.01"), /unreturned/);
  const command = {
    id: "return-2",
    expectedRevision: 1,
    type: "finance-change",
    payload: {
      kind: "refund",
      value: {
        id: "return-2",
        targetId: "expense",
        date: "2026-02-01",
        amount: "79.99",
        accountId: "household.bank",
        reason: "Partial return",
      },
    },
  } satisfies Command;
  assert.equal(applyCommand(s, command).revision, s.revision);
  assert.throws(() => voided(s, "expense"), /linked returns/);
  const restored = await decryptBackup(
    await encryptBackup(s, "synthetic-secret-12345"),
    "synthetic-secret-12345",
  );
  assert.deepEqual(restored, s);
  const bad = structuredClone(s);
  bad.entries.find((e) => e.linkId === "return-1")!.postings[0]!.cents = "2003";
  assert.throws(() => validateState(bad));
});
test("card returns reduce card debt and income chargebacks retain original fees", () => {
  let s = expense(initial(), "50.05", "household.card");
  s = refund(s, "card-return", "12.02", "expense", "household.card");
  assert.equal(accountBalance(s, "household.card"), 3803n);
  s = post(s, "receipt", "income", {
    bookId: "business-4",
    date: "2026-01-01",
    payer: "Customer",
    category: "Services",
    channel: "Client invoice",
    reference: "",
    memo: "",
    gross: "100",
    fees: "3",
    destinationAccountId: "business-4.bank",
  });
  s = refund(s, "chargeback", "40", "receipt", "business-4.bank");
  assert.equal(accountBalance(s, "business-4.income"), 6000n);
  assert.equal(accountBalance(s, "business-4.expense"), 300n);
  assert.equal(accountBalance(s, "business-4.bank"), 105700n);
});
test("household funded mixed purchases return remaining obligations or create a returned-share payable", () => {
  let s = post(initial(), "purchase", "purchase", {
    bookId: "business-4",
    date: "2026-01-05",
    payee: "Supplier",
    memo: "",
    category: "Supplies",
    total: "100",
    businessPercent: "80",
    fundingAccountId: "household.bank",
  });
  s = post(s, "repay", "repayment", {
    purchaseId: "purchase",
    date: "2026-01-10",
    amount: "60",
    destinationAccountId: "household.bank",
    sourceAccountId: "business-4.bank",
  });
  s = refund(s, "mixed-return", "50", "purchase");
  assert.equal(purchaseOutstanding(s, s.purchases[0]!), 0n);
  assert.equal(refundOwed(s, "mixed-return", "business-4"), 2000n);
  assert.equal(accountBalance(s, "business-4.expense"), 4000n);
  assert.equal(accountBalance(s, "household.expense"), 1000n);
  assert.throws(
    () =>
      post(s, "extra-repay", "repayment", {
        purchaseId: "purchase",
        date: "2026-02-02",
        amount: "0.01",
        destinationAccountId: "household.bank",
        sourceAccountId: "business-4.bank",
      }),
    /outstanding/,
  );
  s = finance(s, "return-share", "refund-payment", {
    refundId: "mixed-return",
    bookId: "business-4",
    date: "2026-02-02",
    amount: "20",
    fromAccountId: "household.bank",
    toAccountId: "business-4.bank",
    memo: "Return business share",
  });
  assert.equal(refundOwed(s, "mixed-return", "business-4"), 0n);
  assert.throws(() => voided(s, "mixed-return"), /returned-share payments/);
  s = voided(s, "return-share");
  s = voided(s, "mixed-return");
  assert.equal(purchaseOutstanding(s, s.purchases[0]!), 2000n);
  assert.equal(accountBalance(s, "business-4.expense"), 8000n);
});
test("shared returns allocate every cent and prevent further reimbursements of returned shares", () => {
  let s = post(initial(), "shared", "portfolio-change", {
    kind: "shared-expense",
    value: {
      id: "shared",
      date: "2026-01-10",
      payee: "Shared supplier",
      fundingAccountId: "household.bank",
      total: "100.03",
      memo: "",
      allocations: [
        { bookId: "business-a", amount: "33.34", category: "Supplies" },
        { bookId: "business-b", amount: "33.34", category: "Advertising" },
        { bookId: "business-4", amount: "33.35", category: "Supplies" },
      ],
    },
  });
  for (const [id, amount] of [
    ["r1", "0.01"],
    ["r2", "0.02"],
    ["r3", "100.00"],
  ])
    s = refund(s, id!, amount!, "shared");
  for (const b of ["business-a", "business-b", "business-4"]) {
    assert.equal(sharedOutstanding(s, "shared", b), 0n);
    assert.equal(accountBalance(s, `${b}.expense`), 0n);
  }
  assert.equal(accountBalance(s, "household.bank"), 200000n);
  assert.deepEqual(validateState(s), s);
});
function close(s: State, id = "close", action = "close", bookId = "household") {
  return finance(s, id, "period-close", {
    bookId,
    month: "2026-01",
    checks: [...REVIEW_CHECKS],
    note: action === "reopen" ? "Correct January" : "Reviewed",
    recordedAt: "2026-02-01T12:00:00.000Z",
    action,
  });
}
test("opening corrections protect old and new months even when either balance is zero", () => {
  for (const [beforeDate, date, beforeBalance, balance] of [
    ["2026-01-01", "2026-01-15", "0", "0"],
    ["2026-01-01", "2026-02-15", "0", "0"],
    ["2026-02-01", "2026-01-15", "0", "0"],
    ["2026-01-01", "2026-02-15", "0", "1"],
    ["2026-02-01", "2026-01-15", "1", "0"],
  ]) {
    const base = post(initial(), "zero-account", "account-create", {
      bookId: "household",
      name: "Zero balance",
      paymentType: "bank",
      openingDate: beforeDate,
      openingBalance: beforeBalance,
      recordedAt: "2026-02-01T12:00:00.000Z",
    });
    const correct = (state: State) =>
      post(state, "zero-correction", "account-opening", {
        accountId: "household.account.zero-account",
        date,
        balance,
        reason: "Correct the opening date",
        recordedAt: "2026-02-02T12:00:00.000Z",
      });
    assert.throws(() => correct(close(base)), /month is closed/);
    const bad = close(correct(base));
    if (beforeBalance === "0" && balance === "0")
      assert.equal(
        bad.entries.some((e) => e.linkId === "zero-correction"),
        false,
      );
    const n = bad.operations.length;
    [bad.operations[n - 2], bad.operations[n - 1]] = [
      bad.operations[n - 1]!,
      bad.operations[n - 2]!,
    ];
    assert.throws(() => validateState(bad), /month is closed/);
    const reopened = correct(close(close(base), "reopen-zero", "reopen"));
    assert.deepEqual(validateState(reopened), reopened);
    const otherBook = correct(close(base, "other-book", "close", "business-a"));
    assert.deepEqual(validateState(otherBook), otherBook);
  }
});
test("monthly close protects postings and reversals until explicitly reopened without blocking other books", () => {
  let s = expense(initial());
  s = close(s);
  assert.equal(periodClosures(s).get("household/2026-01")!.action, "close");
  assert.throws(() => voided(s, "expense"), /month is closed/);
  assert.throws(
    () =>
      post(s, "backdated", "personal-expense", {
        date: "2026-01-20",
        amount: "1",
        payee: "Late",
        category: "Groceries",
        memo: "",
        fundingAccountId: "household.bank",
      }),
    /month is closed/,
  );
  assert.throws(
    () =>
      post(s, "opening-fix", "account-opening", {
        accountId: "household.bank",
        date: "2026-01-01",
        balance: "3000",
        reason: "Fix opening",
        recordedAt: "2026-02-02T00:00:00.000Z",
      }),
    /month is closed/,
  );
  s = refund(s, "february-return", "1");
  s = close(s, "reopen", "reopen");
  s = voided(s, "february-return");
  s = voided(s, "expense");
  assert.equal(accountBalance(s, "household.bank"), 200000n);
  assert.deepEqual(validateState(s), s);
});
test("current financial workflows require their collection and reject older schema stamps", () => {
  const current = initial();
  assert.deepEqual(current.financeEvents, []);
  const incomplete = { ...current } as Record<string, unknown>;
  delete incomplete.financeEvents;
  assert.throws(() => validateState(incomplete), /Invalid financeEvents collection/);
  for (const schemaVersion of [12, 13, 14])
    assert.throws(() => validateState({ ...current, schemaVersion }), /Unsupported/);
});

test("real mixed-use returns feed per-book category budgets and filtered CSV with signed cents", async () => {
  const { categorySpend } = await import("../src/shared/planning-finance.js");
  const { exportCsv } = await import("../src/shared/exports.js");
  let s = post(initial(), "mixed", "purchase", {
    bookId: "business-a",
    date: "2026-01-10",
    payee: "Supplier",
    memo: "",
    category: "Supplies",
    total: "100.01",
    businessPercent: "60",
    fundingAccountId: "business-a.bank",
  });
  assert.equal(categorySpend(s, "business-a", "Supplies", "2026-01"), 6001n);
  assert.equal(categorySpend(s, "household", "Other personal expense", "2026-01"), 4000n);
  s = refund(s, "mixed-refund", "50.01", "mixed", "business-a.bank");
  assert.equal(categorySpend(s, "business-a", "Supplies", "2026-02"), -3001n);
  assert.equal(categorySpend(s, "household", "Other personal expense", "2026-02"), -2000n);
  assert.match(exportCsv(s, "transactions", "household"), /mixed-refund/);
  assert.match(exportCsv(s, "transactions", "household"), /"-20.00"/);
});

test("returned receipt capacity constrains later invoice allocation and replays prior unlinking", () => {
  let s = post(initial(), "receipt", "income", {
    bookId: "business-a",
    date: "2026-01-10",
    payer: "Client",
    category: "Services",
    channel: "Client invoice",
    reference: "",
    memo: "",
    gross: "100",
    fees: "0",
    destinationAccountId: "business-a.bank",
  });
  s = post(s, "invoice-definition", "portfolio-change", {
    kind: "invoice",
    value: {
      id: "invoice",
      bookId: "business-a",
      payer: "Client",
      reference: "INV-1",
      issuedDate: "2026-01-01",
      dueDate: "2026-01-31",
      amount: "100",
      status: "open",
      notes: "",
    },
  });
  const link = (s: State, id: string, amount: string) =>
    post(s, id, "portfolio-change", {
      kind: "invoice-payment",
      value: { id, invoiceId: "invoice", transactionId: "receipt", amount },
    });
  s = link(s, "allocation", "100");
  s = voided(s, "allocation");
  s = refund(s, "receipt-return", "40", "receipt", "business-a.bank");
  assert.throws(() => link(s, "over-allocation", "100"), /allocation exceeds/);
  s = link(s, "remaining-allocation", "60");
  assert.deepEqual(validateState(s), s);
  const bad = structuredClone(s),
    value = bad.portfolioEvents.find((e) => e.id === "remaining-allocation")!.value as {
      amount: string;
    };
  value.amount = "100";
  bad.operations.find((o) => o.id === "remaining-allocation")!.fingerprint = canonical({
    type: "portfolio-change",
    payload: { kind: "invoice-payment", value },
  });
  assert.throws(() => validateState(bad), /allocation exceeds/);
});
test("refund and review operation identities cannot collide with editable financial definitions", () => {
  let s = expense(initial());
  s = finance(s, "asset-definition", "wealth-asset", {
    id: "collision",
    beforeVersion: null,
    name: "Property",
    kind: "property",
    acquiredDate: "2026-01-01",
    includeInNetWorth: true,
    notes: "",
    archived: false,
  });
  assert.throws(() => refund(s, "collision", "1"), /already in use/);
  s = finance(s, "edit-asset", "wealth-asset", {
    id: "collision",
    beforeVersion: "asset-definition",
    name: "Renamed property",
    kind: "property",
    acquiredDate: "2026-01-01",
    includeInNetWorth: true,
    notes: "",
    archived: false,
  });
  assert.deepEqual(validateState(s), s);
});

test("mixed purchases and full or partial returns preserve category rollover on both funding routes", async () => {
  const { categorySpend, budgetMonth } = await import("../src/shared/planning-finance.js");
  for (const fundingAccountId of ["household.bank", "business-a.bank"]) {
    let state = post(initial(), "mixed", "purchase", {
      bookId: "business-a",
      date: "2026-01-10",
      payee: "Supplier",
      memo: "",
      category: "Supplies",
      total: "100",
      businessPercent: "60",
      fundingAccountId,
    });
    const budget = {
      id: "personal-budget",
      bookId: "household",
      category: "Other personal expense",
      startMonth: "2026-01",
      monthlyCents: "10000",
      rollover: "signed" as const,
      archived: false,
      notes: "",
    };
    assert.equal(categorySpend(state, "household", budget.category, "2026-01"), 4000n);
    state = refund(state, "partial", "25", "mixed", fundingAccountId);
    assert.equal(categorySpend(state, "household", budget.category, "2026-02"), -1000n);
    assert.equal(budgetMonth(state, budget, "2026-03").carry, 17000n);
    state = refund(state, "remainder", "75", "mixed", fundingAccountId);
    assert.equal(categorySpend(state, "household", budget.category, "2026-02"), -4000n);
    assert.equal(categorySpend(state, "business-a", "Supplies", "2026-02"), -6000n);
    assert.equal(budgetMonth(state, budget, "2026-03").carry, 20000n);
    assert.deepEqual(validateState(state), state);
    state = voided(state, "remainder");
    assert.equal(categorySpend(state, "household", budget.category, "2026-02"), -1000n);
    assert.equal(budgetMonth(state, budget, "2026-03").carry, 17000n);
    assert.deepEqual(validateState(state), state);
  }
});

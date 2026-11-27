import { test } from "node:test";
import assert from "node:assert/strict";
import { applyCommand, createState, type State } from "../src/shared/domain.js";
import {
  debtPayoffComparison,
  payoffDate,
  simulateDebtPayoff,
  type PayoffDebt,
} from "../src/shared/debt-payoff.js";
import { module, type WealthKind, type WealthValues } from "../src/shared/wealth-finance.js";

const debt = (overrides: Partial<PayoffDebt> = {}): PayoffDebt => ({
  id: "synthetic",
  name: "Synthetic loan",
  balance: 10000n,
  ratePercent: "0",
  plannedPayment: "30",
  ...overrides,
});
const run = (debts: PayoffDebt[], extra = "0", strategy: "snowball" | "avalanche" = "snowball") =>
  simulateDebtPayoff(debts, "2028-01-31", extra, strategy);

test("zero rate, final payment caps, cent conservation and month-end anniversaries", () => {
  const input = [debt()];
  const before = structuredClone(input);
  const result = run(input);
  assert.equal(result.months, 4);
  assert.equal(result.payoffDate, "2028-05-31");
  assert.equal(result.totalPaid, 10000n);
  assert.equal(result.interest, 0n);
  assert.equal(result.debts[0]!.payoffDate, result.payoffDate);
  assert.deepEqual(input, before);
  assert.equal(payoffDate("2028-01-31", 1), "2028-02-29");
  assert.equal(payoffDate("2027-01-31", 1), "2027-02-28");
  assert.equal(payoffDate("2028-01-31", 2), "2028-03-31");
  assert.equal(payoffDate("0099-12-31", 2), "0100-02-28");
});

test("monthly interest rounds half up in cents with four-decimal rates", () => {
  assert.equal(run([debt({ balance: 100n, ratePercent: "6", plannedPayment: "2" })]).interest, 1n);
  assert.equal(
    run([debt({ balance: 100n, ratePercent: "5.9999", plannedPayment: "2" })]).interest,
    0n,
  );
  const result = run(
    [debt({ balance: 99999999999999n, ratePercent: "4.125", plannedPayment: "999999999999.99" })],
    "999999999999.99",
  );
  assert.equal(result.interest, (99999999999999n * 41250n + 6000000n) / 12000000n);
  assert.equal(result.totalPaid, 99999999999999n + result.interest);
});

test("snowball and avalanche direct extras differently and roll freed payments forward", () => {
  const debts = [
    debt({ id: "small", balance: 10000n, plannedPayment: "20" }),
    debt({ id: "high", balance: 20000n, ratePercent: "24", plannedPayment: "20" }),
  ];
  const snowball = run(debts, "40");
  const avalanche = run(debts, "40", "avalanche");
  assert.ok(avalanche.interest < snowball.interest);
  assert.ok(snowball.debts[0]!.payoffDate < snowball.debts[1]!.payoffDate);
  assert.ok(snowball.debts[0]!.payoffDate < avalanche.debts[0]!.payoffDate);
  assert.equal(snowball.interest, 1204n);
  assert.equal(avalanche.interest, 919n);
  for (const plan of [snowball, avalanche]) assert.equal(plan.totalPaid, 30000n + plan.interest);
  const freed = run([
    debt({ id: "a", balance: 100n, plannedPayment: "10" }),
    debt({ id: "b", balance: 2900n, plannedPayment: "10" }),
  ]);
  assert.equal(freed.months, 2);
  assert.equal(freed.debts[0]!.payoffDate, "2028-02-29");
  const tied = run([debt({ id: "first" }), debt({ id: "second" })], "100");
  assert.equal(tied.debts[0]!.payoffDate, "2028-02-29");
  assert.equal(tied.debts[1]!.payoffDate, "2028-03-31");
});

test("incomplete, invalid and non-amortizing terms fail explicitly", () => {
  for (const ratePercent of ["", "-1", "101", "4.12345", "NaN"]) {
    assert.throws(() => run([debt({ ratePercent })]), /annual rate/);
  }
  assert.throws(() => run([debt({ plannedPayment: "" })]), /enter a planned monthly payment/);
  assert.throws(() => run([debt({ plannedPayment: "0" })]), /greater than zero/);
  assert.throws(() => run([debt({ balance: -1n })]), /negative/);
  for (const plannedPayment of ["0.99", "1"]) {
    assert.throws(
      () => run([debt({ ratePercent: "12", plannedPayment })], "100"),
      /does not reduce principal/,
    );
  }
  for (const extra of ["", "-1", "0.001", "Infinity"]) assert.throws(() => run([debt()], extra));
  assert.throws(() => run([debt(), debt()]), /unique/);
});

test("empty and paid-off sets and bounded horizons", () => {
  assert.equal(run([]).months, 0);
  assert.equal(run([debt({ balance: 0n, ratePercent: "", plannedPayment: "" })]).totalPaid, 0n);
  assert.equal(run([debt({ balance: 1200n, plannedPayment: "0.01" })]).months, 1200);
  assert.throws(() => run([debt({ balance: 1201n, plannedPayment: "0.01" })]), /1,200-month limit/);
  assert.throws(() => payoffDate("2028-02-30", 1), /valid date/);
  assert.throws(() => payoffDate("9999-12-01", 1), /year 9999/);
  assert.throws(() => payoffDate("2028-01-01", -1));
  assert.throws(() => payoffDate("2028-01-01", 1.5));
  assert.throws(() => simulateDebtPayoff([debt()], "9999-12-31", "0", "snowball"), /year 9999/);
});

function initial() {
  return createState(
    {
      name: "Synthetic payoff household",
      people: ["Alex"],
      businesses: [],
      mainBalance: "10000",
      mainCardBalance: "0",
      openingDate: "2028-01-01",
    },
    "payoff-fixture",
    "2028-01-01T00:00:00.000Z",
  );
}
function change<K extends WealthKind>(state: State, kind: K, value: WealthValues[K]) {
  return applyCommand(state, {
    id: module.financialKinds.includes(kind) ? value.id : `edit-${state.revision}`,
    expectedRevision: state.revision,
    type: "finance-change",
    payload: { kind, value: { ...value } },
  });
}
function define(state: State, id: string, overrides: Partial<WealthValues["wealth-debt"]> = {}) {
  return change(state, "wealth-debt", {
    id,
    beforeVersion: null,
    name: id,
    lender: "Synthetic lender",
    kind: "other",
    openingDate: "2028-01-01",
    openingPrincipal: "100",
    ratePercent: "0",
    plannedPayment: "25",
    termMonths: "12",
    archived: false,
    notes: "",
    ...overrides,
  });
}
function open(state: State, debtId: string) {
  return change(state, "debt-opening", {
    id: `open-${debtId}`,
    debtId,
    date: "2028-01-01",
    principal: "100",
    memo: "Synthetic opening",
  });
}

test("wealth adapter uses recorded principal, voids, exclusions and date boundaries without writes", () => {
  let state = define(initial(), "active");
  assert.throws(() => debtPayoffComparison(state, "2028-01-31", "0"), /record an opening/);
  state = open(state, "active");
  state = change(state, "debt-draw", {
    id: "draw",
    debtId: "active",
    date: "2028-01-15",
    amount: "50",
    accountId: "household.bank",
    memo: "Synthetic draw",
  });
  state = define(state, "archived", { archived: true });
  state = define(state, "future", { openingDate: "2028-03-01" });
  const before = structuredClone(state);
  assert.equal(debtPayoffComparison(state, "2028-01-01", "0").principal, 10000n);
  const comparison = debtPayoffComparison(state, "2028-01-31", "5");
  assert.equal(comparison.principal, 15000n);
  assert.equal(comparison.monthlyBudget, 3000n);
  assert.equal(comparison.excluded.length, 2);
  assert.deepEqual(state, before);
  assert.throws(() => debtPayoffComparison(state, "2027-12-31", "0"), /household opening/);
  assert.throws(() => debtPayoffComparison(state, "2028-03-01", "0"), /record an opening/);
  state = applyCommand(state, {
    id: "void-draw",
    expectedRevision: state.revision,
    type: "void",
    payload: {
      targetId: "draw",
      reason: "Synthetic reversal",
      recordedAt: "2028-02-01T00:00:00.000Z",
    },
  });
  assert.equal(debtPayoffComparison(state, "2028-01-31", "0").principal, 10000n);
});

test("recorded principal payments affect only their snapshot and future payments are not replayed", () => {
  let state = open(define(initial(), "loan"), "loan");
  state = change(state, "debt-payment", {
    id: "payment",
    debtId: "loan",
    date: "2028-02-01",
    principal: "25",
    interest: "1.23",
    fees: "0.01",
    total: "26.24",
    accountId: "household.bank",
    memo: "Synthetic payment",
  });
  assert.equal(debtPayoffComparison(state, "2028-01-31", "0").principal, 10000n);
  assert.equal(debtPayoffComparison(state, "2028-01-31", "0").snowball.months, 4);
  const after = debtPayoffComparison(state, "2028-02-01", "0");
  assert.equal(after.principal, 7500n);
  assert.equal(after.snowball.totalPaid, 7500n);
  assert.equal(after.snowball.months, 3);
  state = applyCommand(state, {
    id: "void-payment",
    expectedRevision: state.revision,
    type: "void",
    payload: {
      targetId: "payment",
      reason: "Synthetic reversal",
      recordedAt: "2028-03-01T00:00:00.000Z",
    },
  });
  assert.equal(debtPayoffComparison(state, "2028-02-01", "0").principal, 10000n);
  state = applyCommand(state, {
    id: "void-opening",
    expectedRevision: state.revision,
    type: "void",
    payload: {
      targetId: "open-loan",
      reason: "Synthetic reversal",
      recordedAt: "2028-03-01T00:00:00.000Z",
    },
  });
  assert.throws(() => debtPayoffComparison(state, "2028-02-01", "0"), /record an opening/);
});

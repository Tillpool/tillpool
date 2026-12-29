import { test } from "node:test";
import assert from "node:assert/strict";
import {
  accountBalance,
  applyCommand,
  createState,
  validateState,
  type State,
} from "../src/shared/domain.js";
import type { FinanceCommand } from "../src/shared/finance-types.js";
import { canonical } from "../src/shared/validation.js";
import {
  contributionBalance,
  debtBalance,
  debtPaymentPreview,
  module,
  netWorth,
  valuationAt,
  wealthData,
  wealthVersion,
  type WealthKind,
  type WealthValues,
} from "../src/shared/wealth-finance.js";
import { statementEntries } from "../src/shared/reconciliation.js";
import { transactionRecords } from "../src/shared/transactions.js";
import { recurringCandidates, recurringMatches } from "../src/shared/planning-finance.js";
import { financialCalendar } from "../src/shared/attention.js";
import { forecast } from "../src/shared/forecast.js";
import { supportBaseline } from "../src/shared/support-forecast.js";
import type { RecurringPayment } from "../src/shared/workspace.js";

function initial(businesses = 0) {
  return createState(
    {
      name: "Synthetic household",

      people: ["Alex"],
      businesses: Array.from({ length: businesses }, (_, i) => ({
        name: `Business ${i}`,
        owner: "Alex",
        balance: "5000",
        cardBalance: "20",
      })),
      mainBalance: "1000.01",
      mainCardBalance: "30.02",
      openingDate: "2025-01-01",
    },
    "wealth-test",
    "2025-01-01T00:00:00.000Z",
  );
}
function change<K extends WealthKind>(s: State, kind: K, value: WealthValues[K]) {
  return applyCommand(s, {
    id: module.financialKinds.includes(kind) ? value.id : `edit-${s.revision}`,
    expectedRevision: s.revision,
    type: "finance-change",
    payload: { kind, value: { ...value } },
  } satisfies FinanceCommand);
}
const definition: WealthValues["wealth-debt"] = {
  id: "mortgage",
  beforeVersion: null,
  name: "Home mortgage",
  kind: "mortgage",
  lender: "Synthetic lender",
  openingDate: "2025-12-31",
  openingPrincipal: "100.01",
  ratePercent: "4.125",
  termMonths: "120",
  plannedPayment: "25.03",
  notes: "",
  archived: false,
};
const asset: WealthValues["wealth-asset"] = {
  id: "ira",
  beforeVersion: null,
  name: "Retirement estimate",
  kind: "retirement",
  acquiredDate: "2025-01-01",
  includeInNetWorth: true,
  archived: false,
  notes: "",
};
function opened(s = initial()) {
  s = change(s, "wealth-debt", definition);
  return change(s, "debt-opening", {
    id: "opening-debt",
    debtId: definition.id,
    date: definition.openingDate,
    principal: definition.openingPrincipal,
    memo: "",
  });
}
function pay(s: State, id = "payment", date = "2026-01-01", principal = "25.01") {
  return change(s, "debt-payment", {
    id,
    debtId: definition.id,
    date,
    principal,
    interest: "0.01",
    fees: "0.01",
    total: principal === "25.01" ? "25.03" : "100.03",
    accountId: "household.bank",
    memo: "",
  });
}
function voidRecord(s: State, targetId: string) {
  return applyCommand(s, {
    id: `void-${s.revision}`,
    expectedRevision: s.revision,
    type: "void",
    payload: { targetId, reason: "Synthetic correction", recordedAt: "2026-06-01T00:00:00.000Z" },
  });
}

test("debt opening changes liability and equity without cash; payment reconciles exact pennies once", () => {
  let s = opened();
  assert.equal(accountBalance(s, "household.bank"), 100001n);
  assert.equal(accountBalance(s, "household.debt.mortgage"), 10001n);
  s = pay(s);
  assert.equal(debtBalance(s, "mortgage", "2025-12-31"), 10001n);
  assert.equal(debtBalance(s, "mortgage", "2026-01-01"), 7500n);
  assert.equal(accountBalance(s, "household.debt.mortgage"), 7500n);
  assert.equal(accountBalance(s, "household.bank"), 97498n);
  assert.equal(accountBalance(s, "household.expense"), 2n);
  const entries = statementEntries(s, "household.bank", "2026-01-31");
  assert.equal(entries.length, 1);
  s = applyCommand(s, {
    id: "reconcile",
    expectedRevision: s.revision,
    type: "reconcile",
    payload: {
      accountId: "household.bank",
      through: "2026-01-31",
      endingBalance: "974.98",
      entryIds: entries.map((e) => e.id),
      recordedAt: "2026-02-01T00:00:00.000Z",
    },
  });
  assert.throws(() => voidRecord(s, "payment"), /Reopen the reconciled/);
  assert.equal(transactionRecords(s).filter((r) => r.id === "payment").length, 1);
  assert.deepEqual(validateState(s), s);
});

test("debt previews retain exact bank discrepancies and dated principal without filling blanks", () => {
  const s = pay(opened(), "later", "2026-02-01");
  const draft = {
    debtId: "mortgage",
    date: "2026-01-03",
    accountId: "household.bank",
    principal: "9.78",
    interest: "0.22",
    fees: "0.03",
    total: "10.04",
  };
  const preview = (patch: Partial<typeof draft>) => debtPaymentPreview(s, { ...draft, ...patch });
  assert.deepEqual(preview({}), {
    before: 10001n,
    available: 7500n,
    limitDate: "2026-02-01",
    dateError: "",
    overLimit: false,
    after: 9023n,
    split: 1003n,
    difference: 1n,
  });
  assert.deepEqual(preview({ date: "2026-02-01", total: "10.02" }), {
    before: 7500n,
    available: 7500n,
    limitDate: "",
    dateError: "",
    overLimit: false,
    after: 6522n,
    split: 1003n,
    difference: -1n,
  });
  assert.equal(preview({ principal: "0", total: "0.25" }).after, 10001n);
  assert.equal(preview({ total: "10.03" }).difference, 0n);
  assert.equal(preview({ date: "" }).after, null);
  assert.match(preview({ date: "2025-12-30" }).dateError, /debt opening on 2025-12-31/);
  assert.match(preview({ date: "2024-12-30" }).dateError, /bank opening on 2025-01-01/);
  assert.equal(preview({ accountId: "household.card" }).available, null);
  assert.equal(preview({ interest: "" }).split, null);
  assert.equal(preview({ fees: "0.004" }).difference, null);
  assert.equal(preview({ total: "" }).difference, null);
  assert.equal(preview({ principal: "100.02" }).after, -1n);
});

test("backdated payments respect each later principal balance including a draw after a payment on the same day", () => {
  let s = pay(opened(), "later", "2026-02-01");
  s = change(s, "debt-draw", {
    id: "borrow-again",
    debtId: "mortgage",
    accountId: "household.bank",
    date: "2026-02-01",
    amount: "50",
    memo: "",
  });
  const payment = {
    id: "backdated",
    debtId: "mortgage",
    accountId: "household.bank",
    date: "2026-01-10",
    principal: "75.01",
    total: "75.01",
    interest: "0",
    fees: "0",
    memo: "",
  };
  const risky = debtPaymentPreview(s, payment);
  assert.equal(risky.after, 2500n);
  assert.equal(risky.available, 7500n);
  assert.equal(risky.overLimit, true);
  assert.throws(() => change(s, "debt-payment", payment), /overpaid/);
  const exact = { ...payment, principal: "75", total: "75" };
  assert.equal(debtPaymentPreview(s, exact).overLimit, false);
  assert.equal(debtBalance(change(s, "debt-payment", exact), "mortgage", "2026-02-01"), 5000n);
  assert.equal(debtPaymentPreview(s, { ...payment, date: "2026-02-01" }).available, 12500n);
  assert.equal(debtPaymentPreview(voidRecord(s, "later"), payment).available, 10001n);
  assert.equal(debtPaymentPreview(voidRecord(opened(), "opening-debt"), payment).available, null);
});

test("a confirmed scheduled debt payment uses the full bank amount once and preserves future installments", () => {
  const bill: RecurringPayment = {
    id: "home-bill",
    bookId: "household",
    personId: "",
    kind: "other",
    status: "active",
    frequency: "monthly",
    nextDate: "2026-01-10",
    payee: "SYNTHETIC  lender",
    name: "Home",
    accountId: "household.bank",
    amount: "25",
    category: "Housing",
    notes: "",
  };
  const schedule = (state: State, value: RecurringPayment) =>
    applyCommand(state, {
      id: "bill-" + state.revision,
      expectedRevision: state.revision,
      type: "workspace-change",
      payload: { kind: "recurring", value },
    });
  const match = (state: State, transactionId: string, templateId = bill.id) =>
    applyCommand(state, {
      id: "link-" + state.revision,
      expectedRevision: state.revision,
      type: "finance-change",
      payload: {
        kind: "recurring-link",
        value: {
          id: "occurrence-" + templateId,
          templateId,
          dueDate: bill.nextDate,
          transactionId,
          expectedCents: "2500",
        },
      },
    });
  let s = schedule(pay(opened()), bill);
  const candidates = (changes: Partial<RecurringPayment>, date = bill.nextDate) =>
    recurringCandidates(s, { ...bill, ...changes }, date).map((r) => r.id);
  assert.deepEqual(candidates({}), ["payment"]);
  assert.deepEqual(candidates({ payee: "Home mortgage" }, "2026-01-15"), ["payment"]);
  assert.deepEqual(candidates({}, "2026-01-16"), []);
  for (const changes of [
    { payee: "Another lender" },
    { kind: "income" },
    { kind: "utilities" },
    { accountId: "household.card" },
    { bookId: "business-a" },
  ] as const)
    assert.deepEqual(candidates(changes), []);
  assert.throws(() => match(s, "opening-debt"), /unallocated/);
  const before = structuredClone(s.entries);
  s = match(s, "payment");
  assert.deepEqual(s.entries, before);
  assert.equal(recurringMatches(s)[0]?.actual, 2503n);
  assert.equal(recurringMatches(s)[0]?.difference, 3n);
  assert.equal(accountBalance(s, "household.expense"), 2n);
  assert.deepEqual(candidates({}), []);
  s = schedule(s, { ...bill, id: "duplicate" });
  assert.throws(() => match(s, "payment", "duplicate"), /unallocated/);
  s = schedule(s, { ...bill, id: "duplicate", status: "cancelled" });
  const from = (asOf: string) => forecast(s, { asOf, days: 60, scenario: "base" });
  assert.deepEqual(
    from("2025-12-31").events.map((e) => [e.date, e.cents]),
    [
      ["2026-01-01", -2503n],
      ["2026-02-10", -2500n],
    ],
  );
  assert.deepEqual(
    from("2026-01-10").events.map((e) => e.date),
    ["2026-02-10", "2026-03-10"],
  );
  assert.equal(from("2026-01-10").household.end, 92498n);
  assert.deepEqual(
    supportBaseline(s, "2026-01-11", "1", "base").events.map((e) => e.date),
    ["2026-02-10"],
  );
  assert.deepEqual(
    financialCalendar(s, "2026-01-11", "2026-02-28").map((e) => e.date),
    ["2026-02-10"],
  );
  assert.equal(from("2026-02-10").overdue[0]?.date, "2026-02-10");
  assert.equal(from("2026-02-10").events.length, 0);
  assert.equal(financialCalendar(s, "2026-02-11", "2026-03-31").length, 0);
  s = match(s, "");
  assert.equal(from("2026-01-10").overdue[0]?.date, bill.nextDate);
  s = match(s, "payment");
  s = change(s, "wealth-debt", {
    ...definition,
    lender: "New servicer",
    beforeVersion: wealthVersion(s, "wealth-debt", definition.id),
  });
  assert.equal(recurringMatches(s)[0]?.actual, 2503n);
  assert.deepEqual(validateState(structuredClone(s)), s);
  s = voidRecord(s, "payment");
  assert.equal(recurringMatches(s)[0]?.source, undefined);
  assert.equal(from("2026-01-10").overdue[0]?.date, bill.nextDate);
  assert.deepEqual(validateState(structuredClone(s)), s);
});

test("draw adds bank cash and liability once; overpayment, total mismatch and wrong bank rejected", () => {
  let s = opened(initial(4));
  s = change(s, "debt-draw", {
    id: "draw",
    debtId: "mortgage",
    date: "2026-01-02",
    amount: "0.02",
    accountId: "household.bank",
    memo: "",
  });
  assert.equal(accountBalance(s, "household.bank"), 100003n);
  assert.equal(debtBalance(s, "mortgage", "2026-01-02"), 10003n);
  const payment = {
    id: "bad",
    debtId: "mortgage",
    date: "2026-01-03",
    principal: "100.04",
    interest: "0",
    fees: "0",
    total: "100.04",
    accountId: "household.bank",
    memo: "",
  };
  assert.throws(() => change(s, "debt-payment", payment), /overpaid/);
  assert.throws(
    () => change(s, "debt-payment", { ...payment, principal: "10.01", total: "10.02" }),
    /exactly/,
  );
  assert.throws(
    () =>
      change(s, "debt-payment", {
        ...payment,
        principal: "10.01",
        total: "10.01",
        accountId: "business-4.bank",
      }),
    /bank\/card/,
  );
  assert.throws(
    () =>
      change(s, "debt-payment", {
        ...payment,
        principal: "10.01",
        total: "10.01",
        accountId: "household.card",
      }),
    /bank\/card/,
  );
  assert.deepEqual(validateState(s), s);
});

test("voids preserve dated funding dependencies even when later funding would cover final balance", () => {
  let s = opened();
  s = change(s, "debt-draw", {
    id: "early",
    debtId: "mortgage",
    date: "2026-01-01",
    amount: "10",
    accountId: "household.bank",
    memo: "",
  });
  s = change(s, "debt-draw", {
    id: "later",
    debtId: "mortgage",
    date: "2026-03-01",
    amount: "10",
    accountId: "household.bank",
    memo: "",
  });
  s = change(s, "debt-payment", {
    id: "paid",
    debtId: "mortgage",
    date: "2026-02-01",
    principal: "110.01",
    interest: "0",
    fees: "0",
    total: "110.01",
    accountId: "household.bank",
    memo: "",
  });
  assert.throws(() => voidRecord(s, "early"), /dependent payments/);
  assert.throws(() => voidRecord(s, "opening-debt"), /dependent payments|overpaid/);
  s = voidRecord(s, "paid");
  s = voidRecord(s, "early");
  assert.deepEqual(validateState(s), s);
  const bad = structuredClone(s),
    n = bad.operations.length;
  [bad.operations[n - 2], bad.operations[n - 1]] = [bad.operations[n - 1]!, bad.operations[n - 2]!];
  assert.throws(() => validateState(bad), /dependent payments/);
});

test("zero debt opening remains required for interest-only payments and invalid void dependencies", () => {
  let s = change(initial(), "wealth-debt", { ...definition, openingPrincipal: "0" });
  s = change(s, "debt-opening", {
    id: "zero",
    debtId: "mortgage",
    date: definition.openingDate,
    principal: "0",
    memo: "",
  });
  s = change(s, "debt-payment", {
    id: "interest-only",
    debtId: "mortgage",
    date: "2026-01-01",
    principal: "0",
    interest: "0.01",
    fees: "0",
    total: "0.01",
    accountId: "household.bank",
    memo: "",
  });
  assert.throws(() => voidRecord(s, "zero"), /dependent payments/);
  s = voidRecord(voidRecord(s, "interest-only"), "zero");
  assert.equal(accountBalance(s, "household.bank"), 100001n);
  assert.deepEqual(validateState(s), s);
});

test("dated net worth selects estimates across the year boundary, excludes missing estimates and business cash", () => {
  let s = opened(initial(5));
  s = change(s, "wealth-asset", asset);
  s = change(s, "wealth-asset", {
    ...asset,
    id: "unvalued",
    name: "Unvalued property",
    kind: "property",
  });
  const before = structuredClone(s.entries);
  s = change(s, "asset-valuation", {
    id: "dec",
    beforeVersion: null,
    assetId: "ira",
    date: "2025-12-31",
    amount: "200.01",
    notes: "Estimate",
    excluded: false,
  });
  s = change(s, "asset-valuation", {
    id: "jan",
    beforeVersion: null,
    assetId: "ira",
    date: "2026-01-01",
    amount: "300.02",
    notes: "Estimate",
    excluded: false,
  });
  s = change(s, "asset-contribution", {
    id: "contribution",
    beforeVersion: null,
    assetId: "ira",
    date: "2025-12-31",
    employee: "5.01",
    employer: "2.02",
    notes: "Metadata only",
    excluded: false,
  });
  assert.deepEqual(s.entries, before);
  assert.deepEqual(contributionBalance(s, "ira", "2025-12-31"), { employee: 501n, employer: 202n });
  assert.equal(netWorth(s, "2025-12-30").assetTotal, 0n);
  assert.equal(netWorth(s, "2025-12-31").total, 106999n);
  assert.equal(netWorth(s, "2026-01-01").total, 117000n);
  assert.equal(netWorth(s, "2026-01-01").omittedAssets.length, 1);
  assert.equal(
    netWorth(s, "2026-01-01").excludedAccounts.filter(
      (a) => a.bookId !== "household" && a.paymentType === "bank",
    ).length,
    5,
  );
  assert.equal(module.records(s).length, 1);
  assert.deepEqual(validateState(s), s);
});

test("definition baseline protects concurrent edits, archives retain balances and snapshots can be excluded", () => {
  let s = change(opened(), "wealth-asset", asset);
  s = change(s, "asset-valuation", {
    id: "valuation",
    beforeVersion: null,
    assetId: "ira",
    date: "2025-12-31",
    amount: "20",
    notes: "",
    excluded: false,
  });
  const stale = { ...definition, beforeVersion: wealthVersion(s, "wealth-debt", "mortgage") };
  s = change(s, "wealth-debt", { ...stale, name: "Renamed mortgage", archived: true });
  assert.throws(() => change(s, "wealth-debt", { ...stale, name: "Stale" }), /changed/);
  assert.equal(netWorth(s, "2026-01-01").debtTotal, 10001n);
  assert.throws(() => pay(s), /active household debt/);
  s = change(s, "asset-valuation", {
    ...wealthData(s).valuations[0]!,
    beforeVersion: wealthVersion(s, "asset-valuation", "valuation"),
    excluded: true,
  });
  assert.equal(valuationAt(s, "ira", "2026-01-01"), undefined);
  s = change(s, "wealth-asset", {
    ...asset,
    beforeVersion: wealthVersion(s, "wealth-asset", "ira"),
    archived: true,
  });
  assert.deepEqual(validateState(s), s);
});

test("recovery rejects invalid fields, mutated references, identity, chronology and stale baselines", () => {
  const s = pay(opened());
  for (const mutate of [
    (p: Record<string, unknown>) => {
      p.total = "25.04";
    },
    (p: Record<string, unknown>) => {
      p.date = "2025-12-30";
    },
    (p: Record<string, unknown>) => {
      p.accountId = "household.card";
    },
    (p: Record<string, unknown>) => {
      p.id = "other";
    },
    (p: Record<string, unknown>) => {
      p.extra = true;
    },
    (p: Record<string, unknown>) => {
      p.interest = 0.01;
    },
  ]) {
    const bad = structuredClone(s),
      e = bad.financeEvents.at(-1)!;
    mutate(e.value);
    bad.operations.at(-1)!.fingerprint = canonical({
      type: "finance-change",
      payload: { kind: e.type, value: e.value },
    });
    assert.throws(() => validateState(bad));
  }
  let edited = change(s, "wealth-debt", {
    ...definition,
    beforeVersion: wealthVersion(s, "wealth-debt", "mortgage"),
    lender: "Changed",
  });
  const bad = structuredClone(edited),
    e = bad.financeEvents.at(-1)!;
  e.value.beforeVersion = null;
  bad.operations.at(-1)!.fingerprint = canonical({
    type: "finance-change",
    payload: { kind: e.type, value: e.value },
  });
  assert.throws(() => validateState(bad), /changed/);
  assert.throws(
    () =>
      change(edited, "wealth-debt", {
        ...definition,
        beforeVersion: wealthVersion(edited, "wealth-debt", "mortgage"),
        openingPrincipal: "101",
      }),
    /locked/,
  );
  edited = change(edited, "wealth-asset", asset);
  assert.throws(
    () =>
      change(edited, "asset-valuation", {
        id: "bad-date",
        beforeVersion: null,
        assetId: "ira",
        date: "2025-02-30",
        amount: "1",
        notes: "",
        excluded: false,
      }),
    /valid date/,
  );
  assert.deepEqual(validateState(edited), edited);
});

test("snapshot correction, zero estimates, inclusion and contribution exclusions preserve full nonledger history", () => {
  let s = change(initial(), "wealth-asset", asset);
  const dec: WealthValues["asset-valuation"] = {
    id: "dec",
    beforeVersion: null,
    assetId: "ira",
    date: "2025-12-31",
    amount: "10.01",
    notes: "",
    excluded: false,
  };
  s = change(s, "asset-valuation", dec);
  assert.throws(() => change(s, "asset-valuation", { ...dec, id: "duplicate" }), /already exists/);
  s = change(s, "asset-valuation", { ...dec, id: "jan", date: "2026-01-01", amount: "0" });
  assert.equal(valuationAt(s, "ira", "2026-01-01")?.amount, "0");
  assert.equal(netWorth(s, "2026-01-01").omittedAssets.length, 0);
  const contribution: WealthValues["asset-contribution"] = {
    id: "contribution",
    beforeVersion: null,
    assetId: "ira",
    date: "2025-12-31",
    employee: "0.01",
    employer: "0.02",
    notes: "",
    excluded: false,
  };
  s = change(s, "asset-contribution", contribution);
  const before = structuredClone(s.entries),
    baseline = wealthVersion(s, "asset-valuation", "jan");
  s = change(s, "asset-valuation", {
    ...wealthData(s).valuations.find((v) => v.id === "jan")!,
    beforeVersion: baseline,
    excluded: true,
  });
  assert.equal(netWorth(s, "2026-01-01").assetTotal, 1001n);
  assert.throws(
    () =>
      change(s, "asset-valuation", {
        ...dec,
        id: "jan",
        date: "2026-01-01",
        beforeVersion: baseline,
      }),
    /changed/,
  );
  s = change(s, "asset-contribution", {
    ...contribution,
    beforeVersion: wealthVersion(s, "asset-contribution", "contribution"),
    excluded: true,
  });
  assert.deepEqual(contributionBalance(s, "ira", "2026-01-01"), { employee: 0n, employer: 0n });
  s = change(s, "wealth-asset", {
    ...asset,
    beforeVersion: wealthVersion(s, "wealth-asset", "ira"),
    includeInNetWorth: false,
    archived: true,
  });
  assert.equal(netWorth(s, "2026-01-01").assetTotal, 0n);
  assert.equal(netWorth(s, "2026-01-01").omittedAssets.length, 1);
  assert.deepEqual(s.entries, before);
  assert.equal(s.financeEvents.filter((e) => e.value.id === "jan").length, 2);
  assert.deepEqual(validateState(s), s);
});

test("owner loan receivables and business balances are explicitly excluded from household net worth", () => {
  let s = initial(4);
  s = applyCommand(s, {
    id: "owner-create",
    expectedRevision: s.revision,
    type: "portfolio-change",
    payload: {
      kind: "owner",
      value: { id: "alex", name: "Alex", personId: "person-1", archived: false },
    },
  });
  const before = netWorth(s, "2026-01-01").total;
  s = applyCommand(s, {
    id: "owner-funds",
    expectedRevision: s.revision,
    type: "portfolio-change",
    payload: {
      kind: "owner-movement",
      value: {
        id: "owner-funds",
        bookId: "business-4",
        ownerId: "alex",
        date: "2025-12-31",
        kind: "loan-in",
        amount: "10.01",
        accountId: "business-4.bank",
        householdAccountId: "household.bank",
        memo: "",
      },
    },
  });
  const worth = netWorth(s, "2026-01-01");
  assert.equal(accountBalance(s, "household.loan.business-4.alex"), 1001n);
  assert.equal(worth.total, before - 1001n);
  assert.ok(worth.excludedAccounts.some((a) => a.id === "household.loan.business-4.alex"));
  assert.deepEqual(validateState(s), s);
});

test("future funding, uncreated references and future bank accounts cannot rescue backdated debt activity", () => {
  let s = opened();
  assert.throws(
    () =>
      change(s, "debt-draw", {
        id: "missing",
        debtId: "missing",
        date: "2026-01-01",
        amount: "1",
        accountId: "household.bank",
        memo: "",
      }),
    /active household debt/,
  );
  s = change(s, "debt-draw", {
    id: "future-draw",
    debtId: "mortgage",
    date: "2026-02-01",
    amount: "10",
    accountId: "household.bank",
    memo: "",
  });
  assert.throws(
    () =>
      change(s, "debt-payment", {
        id: "early-pay",
        debtId: "mortgage",
        date: "2026-01-01",
        principal: "110.01",
        interest: "0",
        fees: "0",
        total: "110.01",
        accountId: "household.bank",
        memo: "",
      }),
    /overpaid/,
  );
  s = pay(s);
  s = applyCommand(s, {
    id: "new-bank",
    expectedRevision: s.revision,
    type: "account-create",
    payload: {
      bookId: "household",
      name: "Later bank",
      paymentType: "bank",
      openingDate: "2026-03-01",
      openingBalance: "0",
      recordedAt: "2026-03-01T00:00:00.000Z",
    },
  });
  assert.throws(
    () =>
      change(s, "debt-draw", {
        id: "wrong-date",
        debtId: "mortgage",
        date: "2026-01-01",
        amount: "1",
        accountId: "household.account.new-bank",
        memo: "",
      }),
    /bank account opening/,
  );
  const bad = structuredClone(s),
    event = bad.financeEvents.find((e) => e.id === "payment")!;
  event.value.accountId = "household.account.new-bank";
  bad.operations.find((o) => o.id === "payment")!.fingerprint = canonical({
    type: "finance-change",
    payload: { kind: event.type, value: event.value },
  });
  assert.throws(() => validateState(bad), /bank\/card/);
  assert.deepEqual(validateState(s), s);
});

test("definition fields require exact runtime types and complete shapes in live admission and recovery", () => {
  const mutations: Record<string, unknown> = {
    id: 42,
    beforeVersion: false,
    name: null,
    kind: "cash",
    lender: [],
    openingDate: "2025-02-30",
    openingPrincipal: "0.001",
    ratePercent: 4.25,
    termMonths: 12,
    plannedPayment: false,
    notes: null,
    archived: "false",
    extra: true,
  };
  for (const [field, value] of Object.entries(mutations)) {
    const initialState = initial();
    const wrong = { ...definition, [field]: value };
    assert.throws(() =>
      applyCommand(initialState, {
        id: "invalid",
        expectedRevision: initialState.revision,
        type: "finance-change",
        payload: { kind: "wealth-debt", value: wrong },
      }),
    );
    const bad = change(initialState, "wealth-debt", definition),
      event = bad.financeEvents[0]!;
    event.value[field] = value;
    bad.operations[0]!.fingerprint = canonical({
      type: "finance-change",
      payload: { kind: event.type, value: event.value },
    });
    assert.throws(() => validateState(bad));
  }
});

test("long and blank financial memos retain source notes while generating valid short ledger summaries", () => {
  for (const memo of [
    "Ordinary note",
    "x".repeat(194),
    "x".repeat(200),
    "x".repeat(201),
    "   ",
    "x".repeat(2000),
  ]) {
    let s = change(initial(), "wealth-debt", definition);
    s = change(s, "debt-opening", {
      id: "opening-long",
      debtId: definition.id,
      date: definition.openingDate,
      principal: definition.openingPrincipal,
      memo,
    });
    s = change(s, "debt-draw", {
      id: "draw-long",
      debtId: definition.id,
      date: "2026-01-01",
      amount: "1",
      accountId: "household.bank",
      memo,
    });
    s = change(s, "debt-payment", {
      id: "payment-long",
      debtId: definition.id,
      date: "2026-01-02",
      principal: "1",
      interest: "0",
      fees: "0",
      total: "1",
      accountId: "household.bank",
      memo,
    });
    assert.equal(wealthData(s).payments[0]!.memo, memo);
    assert.ok(
      s.entries
        .filter((e) => e.kind === "portfolio")
        .every((e) => e.memo.trim() && e.memo.length <= 200),
    );
    assert.deepEqual(validateState(s), s);
    const originals = s.entries.filter((e) =>
      ["opening-long", "draw-long", "payment-long"].includes(e.linkId),
    );
    for (const target of ["payment-long", "draw-long", "opening-long"]) {
      s = voidRecord(s, target);
      assert.deepEqual(validateState(s), s);
    }
    for (const entry of originals) {
      const reversal = s.entries.find(
        (e) =>
          e.kind === "void" &&
          e.id.startsWith(`${s.voids.find((v) => v.targetId === entry.linkId)!.id}.reversal.`),
      )!;
      assert.equal(reversal.memo, `Void: ${entry.memo}`.slice(0, 200));
    }
    for (const event of s.financeEvents.filter((e) =>
      ["debt-opening", "debt-draw", "debt-payment"].includes(e.type),
    ))
      assert.equal(event.value.memo, memo);
    assert.equal(accountBalance(s, "household.debt.mortgage"), 0n);
    assert.equal(accountBalance(s, "household.bank"), 100001n);
  }
});

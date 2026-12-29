import { test } from "node:test";
import assert from "node:assert/strict";
import { applyCommand, createState, validateState, type State } from "../src/shared/domain.js";
import type { FinanceCommand } from "../src/shared/finance-types.js";
import {
  actualIncome,
  budgetMonth,
  categorySpend,
  followingOccurrence,
  module,
  planningRows,
  planningVersion,
  recurringCandidates,
  recurringDueDates,
  recurringExpected,
  recurringMatches,
  spreadAnnual,
  type CategoryBudget,
  type PlanningKind,
  type PlanningValues,
} from "../src/shared/planning-finance.js";
import { transactionRecords } from "../src/shared/transactions.js";
import { financialCalendar } from "../src/shared/attention.js";
import { forecast } from "../src/shared/forecast.js";
import { canonical } from "../src/shared/validation.js";
import { workspaceData, type RecurringPayment } from "../src/shared/workspace.js";

function initial(businesses = 4) {
  return createState(
    {
      name: "Synthetic home",

      mainBalance: "100",
      mainCardBalance: "0",
      people: ["Alex"],
      businesses: Array.from({ length: businesses }, (_, i) => ({
        name: `Studio ${i + 1}`,
        owner: "Alex",
        balance: "100",
        cardBalance: "0",
      })),
    },
    "planning-test",
    "2026-01-01T00:00:00.000Z",
  );
}
function change<K extends PlanningKind>(state: State, kind: K, value: PlanningValues[K]) {
  return applyCommand(state, {
    id: `plan-${state.revision}`,
    expectedRevision: state.revision,
    type: "finance-change",
    payload: { kind, value },
  } as unknown as FinanceCommand);
}
function expense(state: State, amount: string, date = "2026-01-10", payee = "Utility") {
  return applyCommand(state, {
    id: `expense-${state.revision}`,
    expectedRevision: state.revision,
    type: "personal-expense",
    payload: {
      date,
      amount,
      payee,
      category: "Utilities",
      memo: "",
      fundingAccountId: "household.bank",
    },
  });
}
const budget: CategoryBudget = {
  id: "utilities-budget",
  bookId: "household",
  category: "Utilities",
  startMonth: "2026-01",
  monthlyCents: "100",
  rollover: "signed",
  archived: false,
  notes: "Synthetic",
};
function template(state: State, updates: Partial<RecurringPayment> = {}) {
  return applyCommand(state, {
    id: `template-${state.revision}`,
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: {
      kind: "recurring",
      value: {
        id: "utility",
        bookId: "household",
        personId: "",
        name: "Utilities",
        payee: "Utility",
        amount: "1",
        frequency: "monthly",
        nextDate: "2026-01-10",
        category: "Utilities",
        accountId: "household.bank",
        kind: "utilities",
        status: "active",
        notes: "",
        ...updates,
      },
    },
  });
}
function link(
  state: State,
  transactionId: string,
  updates: Partial<PlanningValues["recurring-link"]> = {},
) {
  return change(state, "recurring-link", {
    id: "match",
    templateId: "utility",
    dueDate: "2026-01-10",
    transactionId,
    expectedCents: "100",
    ...updates,
  });
}
function voidSource(state: State, targetId: string) {
  return applyCommand(state, {
    id: `void-${state.revision}`,
    expectedRevision: state.revision,
    type: "void",
    payload: { targetId, reason: "Synthetic correction", recordedAt: "2026-03-01T00:00:00.000Z" },
  });
}

test("budgets handle signed overspending, surplus-only and reset rollover with exact pennies", () => {
  let s = expense(initial(0), "1.03");
  s = change(s, "category-budget", budget);
  assert.deepEqual(budgetMonth(s, budget, "2026-01"), {
    active: true,
    target: 100n,
    carry: 0n,
    available: 100n,
    spent: 103n,
    remaining: -3n,
  });
  assert.equal(budgetMonth(s, budget, "2026-02").carry, -3n);
  assert.equal(budgetMonth(s, { ...budget, rollover: "positive" }, "2026-02").available, 100n);
  assert.equal(budgetMonth(s, { ...budget, rollover: "none" }, "2026-03").available, 100n);
  assert.equal(budgetMonth(s, budget, "2026-03").available, 197n);
  assert.equal(budgetMonth(s, budget, "2025-12").active, false);
  assert.equal(budgetMonth(s, budget, "2025-12").available, 0n);
  assert.equal(budgetMonth(s, budget, "9999-12").available, 9568697n);
  assert.equal(planningRows(s, "category-budget")[0]?.monthlyCents, "100");
  assert.equal(planningVersion(s, "category-budget", budget.id), `plan-${s.revision - 1}`);
  assert.equal(planningVersion(s, "category-budget", "missing"), null);
  assert.deepEqual(validateState(structuredClone(s)), s);
});

test("category spend follows shared allocation categories in household and four separate businesses", () => {
  let s = initial();
  s = applyCommand(s, {
    id: "shared",
    expectedRevision: s.revision,
    type: "portfolio-change",
    payload: {
      kind: "shared-expense",
      value: {
        id: "shared",
        date: "2026-01-10",
        payee: "Shared utility",
        fundingAccountId: "household.card",
        total: "0.15",
        memo: "",
        allocations: s.books.map((b, i) => ({
          bookId: b.id,
          category: i === 4 ? "Network" : "Utilities",
          amount: `0.0${i + 1}`,
        })),
      },
    },
  });
  assert.equal(categorySpend(s, "household", "Utilities", "2026-01"), 1n);
  assert.equal(categorySpend(s, "business-a", "Utilities", "2026-01"), 2n);
  assert.equal(categorySpend(s, "business-3", "Utilities", "2026-01"), 4n);
  assert.equal(categorySpend(s, "business-4", "Utilities", "2026-01"), 0n);
  assert.equal(categorySpend(s, "business-4", "Network", "2026-01"), 5n);
  assert.equal(categorySpend(s, "household", "Network", "2026-01"), 0n);
  s = voidSource(s, "shared");
  assert.equal(categorySpend(s, "business-4", "Network", "2026-01"), 0n);
});

test("split purchases use actual expense postings instead of full transaction totals", () => {
  const s = applyCommand(initial(), {
    id: "split",
    expectedRevision: 1,
    type: "purchase",
    payload: {
      bookId: "business-4",
      date: "2026-01-10",
      payee: "Supply store",
      memo: "",
      category: "Supplies",
      total: "0.05",
      businessPercent: "60",
      fundingAccountId: "household.bank",
    },
  });
  assert.equal(categorySpend(s, "business-4", "Supplies", "2026-01"), 3n);
  assert.equal(categorySpend(s, "household", "Supplies", "2026-01"), 0n);
  assert.equal(categorySpend(s, "household", "Other personal expense", "2026-01"), 2n);
  assert.equal(categorySpend(s, "business-a", "Supplies", "2026-01"), 0n);
});

test("refund-aware public spend helper uses negative expense ledger impact and later dates", () => {
  const s = expense(initial(0), "1.03");
  // Synthetic extension fixture: parent owns refund event admission. This tests the
  // public helper against the shared transaction-record / posting contract.
  const source = transactionRecords(s)[0]!;
  const refund = {
    ...source,
    id: "refund",
    date: "2026-02-02",
    cents: "-3",
    category: "Utilities",
  };
  s.entries.push({
    id: "refund.household",
    linkId: "refund",
    kind: "portfolio",
    bookId: "household",
    date: refund.date,
    memo: "Synthetic refund",
    postings: [
      { accountId: "household.expense", side: "credit", cents: "3" },
      { accountId: "household.bank", side: "debit", cents: "3" },
    ],
  });
  const records = [source, refund];
  assert.equal(categorySpend(s, "household", "Utilities", "2026-01", records), 103n);
  assert.equal(categorySpend(s, "household", "Utilities", "2026-02", records), -3n);
  assert.equal(
    categorySpend(s, "household", "Utilities", "2026-02", [source, { ...refund, voided: true }]),
    0n,
  );
  // A shared refund keeps the allocation's category instead of its joined display label.
  assert.equal(
    categorySpend(s, "household", "Utilities", "2026-02", [
      source,
      {
        ...refund,
        category: "Utilities · Network",
        categoryAllocations: [
          { bookId: "household", category: "Utilities" },
          { bookId: "business-4", category: "Network" },
        ],
      },
    ]),
    -3n,
  );
});

test("annual funding totals every penny; definitions and smoothing never post or reserve cash", () => {
  let s = initial(0);
  const entries = structuredClone(s.entries),
    months = spreadAnnual("101");
  assert.deepEqual(months.slice(0, 6), ["9", "9", "9", "9", "9", "8"]);
  assert.equal(
    months.reduce((n, v) => n + BigInt(v), 0n),
    101n,
  );
  const target = {
    id: "annual",
    bookId: "household",
    name: "Annual insurance",
    year: 2026,
    annualCents: "101",
    months,
    archived: false,
    notes: "",
  };
  s = change(s, "annual-funding", target);
  s = change(s, "income-smoothing", {
    id: "smooth",
    bookId: "household",
    startMonth: "2026-01",
    monthlyCents: "100",
    bufferCents: "300",
    archived: false,
    notes: "",
  });
  assert.deepEqual(s.entries, entries);
  assert.deepEqual(module.records(s), []);
  assert.equal(actualIncome(s, "household", "2026-01"), 0n);
  assert.throws(
    () => change(s, "annual-funding", { ...target, months: Array(12).fill("8") }),
    /exactly/,
  );
  assert.throws(() => change(s, "annual-funding", { ...target, months: ["101"] }), /twelve/);
  assert.throws(() => change(s, "annual-funding", { ...target, year: 2026.5 }), /number/);
  assert.throws(
    () => change(s, "annual-funding", { ...target, bookId: "missing" }),
    /existing book/,
  );
  assert.throws(
    () => change(s, "annual-funding", { ...target, annualCents: "1.01" }),
    /exact amount/,
  );
});

test("active definitions have book scope, archival and typed projections retain edits", () => {
  let s = change(initial(), "category-budget", budget);
  assert.throws(
    () => change(s, "category-budget", { ...budget, id: "duplicate" }),
    /already exists/,
  );
  s = change(s, "category-budget", { ...budget, id: "business-budget", bookId: "business-4" });
  s = change(s, "category-budget", { ...budget, monthlyCents: "101" });
  assert.equal(planningRows(s, "category-budget").length, 2);
  assert.equal(planningRows(s, "category-budget")[0]?.monthlyCents, "101");
  s = change(s, "category-budget", { ...budget, archived: true });
  s = change(s, "category-budget", { ...budget, id: "replacement" });
  assert.equal(planningRows(s, "category-budget").length, 3);
  assert.throws(
    () =>
      change(s, "category-budget", {
        ...budget,
        rollover: "automatic",
      } as unknown as CategoryBudget),
    /rollover/,
  );
  assert.throws(() => change(s, "category-budget", { ...budget, startMonth: "2026-13" }), /month/);
  assert.throws(
    () =>
      change(s, "category-budget", { ...budget, archived: "false" } as unknown as CategoryBudget),
    /archive/,
  );
  assert.throws(
    () => change(s, "category-budget", { ...budget, unknown: true } as CategoryBudget),
    /fields/,
  );
});

test("smoothing compares gross income for the correct book and excludes voids", () => {
  let s = applyCommand(initial(), {
    id: "gross",
    expectedRevision: 1,
    type: "income",
    payload: {
      bookId: "business-4",
      date: "2026-01-10",
      gross: "1.03",
      fees: "0.02",
      payer: "Customer",
      category: "Services",
      channel: "Client invoice",
      reference: "",
      memo: "",
      destinationAccountId: "business-4.bank",
    },
  });
  assert.equal(actualIncome(s, "business-4", "2026-01"), 103n);
  assert.equal(actualIncome(s, "household", "2026-01"), 0n);
  assert.equal(actualIncome(s, "business-a", "2026-01"), 0n);
  assert.equal(actualIncome(s, "business-4", "2026-02"), 0n);
  s = voidSource(s, "gross");
  assert.equal(actualIncome(s, "business-4", "2026-01"), 0n);
});

test("recurring matching is cash-neutral, unique across templates, and unlinking releases a source", () => {
  let s = template(expense(initial(), "1.03"));
  s = template(s, { id: "second" });
  const entries = structuredClone(s.entries);
  s = link(s, "expense-1");
  assert.deepEqual(s.entries, entries);
  assert.equal(recurringMatches(s)[0]?.actual, 103n);
  assert.equal(recurringMatches(s)[0]?.difference, 3n);
  assert.throws(() => link(s, "expense-1", { id: "other", templateId: "second" }), /unallocated/);
  assert.throws(() => link(s, "expense-1", { id: "duplicate" }), /already has/);
  assert.throws(() => link(s, "expense-1", { dueDate: "2026-02-10" }), /original occurrence/);
  s = link(s, "");
  assert.equal(recurringMatches(s)[0]?.source, undefined);
  assert.equal(recurringCandidates(s, workspaceData(s).recurring[1]!, "2026-01-10").length, 1);
  s = link(s, "expense-1", { id: "other", templateId: "second" });
  assert.equal(recurringMatches(s)[1]?.source?.id, "expense-1");
  assert.deepEqual(validateState(structuredClone(s)), s);
});

test("forecast and calendar skip consecutive matches and stop at the first overdue gap", () => {
  let s = link(template(expense(initial(), "1.03")), "expense-1");
  s = expense(s, "1.20", "2026-02-08");
  s = link(s, s.householdTransactions.at(-1)!.id, { id: "feb", dueDate: "2026-02-10" });
  const projection = () => forecast(s, { asOf: "2026-02-11", days: 30, scenario: "base" });
  const calendar = () => financialCalendar(s, "2026-02-11", "2026-03-13");
  assert.deepEqual(
    projection().events.map((e) => e.date),
    ["2026-03-10"],
  );
  assert.deepEqual(
    calendar().map((e) => e.date),
    ["2026-03-10"],
  );
  s = voidSource(s, "expense-1");
  assert.deepEqual(
    projection().overdue.map((e) => e.date),
    ["2026-01-10"],
  );
  assert.deepEqual(projection().events, []);
  assert.deepEqual(calendar(), []);
});

test("void sources become unmatched; relinking preserves original expected amount after template edits", () => {
  let s = link(template(expense(initial(), "1.03")), "expense-1");
  s = voidSource(s, "expense-1");
  assert.equal(recurringMatches(s)[0]?.source, undefined);
  assert.equal(recurringMatches(s)[0]?.actual, null);
  assert.deepEqual(validateState(structuredClone(s)), s);
  s = template(s, { amount: "2" });
  assert.equal(recurringExpected(s, workspaceData(s).recurring[0]!), "200");
  assert.equal(recurringMatches(s)[0]?.expectedCents, "100");
  s = expense(s, "2.01");
  const newSource = s.householdTransactions.at(-1)!.id;
  s = link(s, newSource);
  assert.equal(recurringMatches(s)[0]?.actual, 201n);
  assert.equal(recurringMatches(s)[0]?.difference, 101n);
  assert.throws(() => link(s, newSource, { expectedCents: "200" }), /original occurrence/);
  assert.equal(recurringCandidates(s, workspaceData(s).recurring[0]!, "2026-01-10").length, 0);
});

test("matching candidates require exact normalized payee, type, book, account and date; amount may differ", () => {
  let s = template(initial());
  s = expense(s, "99", "2026-01-24", "  UTILITY ");
  const good = s.householdTransactions.at(-1)!.id;
  s = expense(s, "1", "2026-01-25");
  s = expense(s, "1", "2026-01-10", "Utility Inc");
  s = applyCommand(s, {
    id: "wrong-account",
    expectedRevision: s.revision,
    type: "personal-expense",
    payload: {
      date: "2026-01-10",
      amount: "1",
      payee: "Utility",
      category: "Utilities",
      memo: "",
      fundingAccountId: "household.card",
    },
  });
  s = applyCommand(s, {
    id: "income",
    expectedRevision: s.revision,
    type: "household-income",
    payload: {
      date: "2026-01-10",
      amount: "1",
      payer: "Utility",
      category: "Interest",
      recipient: "household",
      reference: "",
      memo: "",
      destinationAccountId: "household.bank",
    },
  });
  s = applyCommand(s, {
    id: "wrong-book",
    expectedRevision: s.revision,
    type: "purchase",
    payload: {
      bookId: "business-4",
      date: "2026-01-10",
      payee: "Utility",
      memo: "",
      category: "Supplies",
      total: "1",
      businessPercent: "100",
      fundingAccountId: "business-4.bank",
    },
  });
  const t = workspaceData(s).recurring[0]!;
  assert.deepEqual(
    recurringCandidates(s, t, "2026-01-10").map((r) => r.id),
    [good],
  );
  assert.throws(() => link(s, "income"), /matching book/);
  assert.throws(() => link(s, good, { dueDate: "2026-01-11" }), /schedule/);
  assert.throws(() => link(s, good, { expectedCents: "99" }), /Expected amount changed/);
  s = template(s, { id: "income-template", kind: "income", category: "Interest" });
  assert.deepEqual(
    recurringCandidates(s, workspaceData(s).recurring[1]!, "2026-01-10").map((r) => r.id),
    ["income"],
  );
});

test("renewal metadata is separate, chronology checked, and amount override affects only new matches", () => {
  let s = template(expense(initial(0), "1.03"));
  const original = structuredClone(workspaceData(s).recurring);
  const meta = {
    id: "utility",
    renewalDate: "2026-12-01",
    cancelBy: "2026-11-01",
    expectedCents: "102",
    notes: "Annual review",
  };
  s = change(s, "recurring-metadata", meta);
  assert.deepEqual(workspaceData(s).recurring, original);
  assert.equal(recurringExpected(s, workspaceData(s).recurring[0]!), "102");
  s = link(s, "expense-1", { expectedCents: "102" });
  s = change(s, "recurring-metadata", { ...meta, expectedCents: "200" });
  assert.equal(recurringMatches(s)[0]?.expectedCents, "102");
  assert.equal(recurringMatches(s)[0]?.difference, 1n);
  s = change(s, "recurring-metadata", { ...meta, expectedCents: null });
  assert.equal(recurringExpected(s, workspaceData(s).recurring[0]!), "100");
  assert.throws(
    () => change(s, "recurring-metadata", { ...meta, cancelBy: "2026-12-02" }),
    /before renewal/,
  );
  assert.throws(
    () => change(s, "recurring-metadata", { ...meta, id: "absent" }),
    /no longer exists/,
  );
  assert.throws(
    () => change(s, "recurring-metadata", { ...meta, expectedCents: "0" }),
    /exact amount/,
  );
  assert.throws(
    () => change(s, "recurring-metadata", { ...meta, renewalDate: "2026-02-30" }),
    /valid date/,
  );
});

test("calendar generation and saved historical links survive advanced or paused templates", () => {
  let s = link(template(expense(initial(0), "1")), "expense-1");
  s = template(s, { nextDate: "2026-03-10", status: "paused" });
  s = link(s, "");
  assert.deepEqual(validateState(s), s);
  assert.throws(
    () => link(s, "expense-1", { id: "paused", dueDate: "2026-03-10" }),
    /active templates/,
  );
  const t = {
    ...workspaceData(s).recurring[0]!,
    nextDate: "2026-01-31",
    frequency: "monthly" as const,
  };
  assert.deepEqual(recurringDueDates(t, "2026-01-01", "2026-03-31"), [
    "2026-01-31",
    "2026-02-28",
    "2026-03-28",
  ]);
});

function rewriteEvent(s: State, eventIndex: number, mutate: (v: Record<string, unknown>) => void) {
  const next = structuredClone(s),
    e = next.financeEvents[eventIndex]!;
  mutate(e.value);
  next.operations.find((o) => o.id === e.id)!.fingerprint = canonical({
    type: "finance-change",
    payload: { kind: e.type, value: e.value },
  });
  return next;
}
test("recovery replays strict validation for malformed amounts, references, dates and duplicate allocation", () => {
  let s = change(template(expense(initial(), "1")), "category-budget", budget);
  s = link(s, "expense-1");
  s = template(s, { id: "second" });
  s = expense(s, "1");
  const secondSource = s.householdTransactions.at(-1)!.id;
  s = link(s, secondSource, { id: "second-match", templateId: "second" });
  assert.deepEqual(validateState(structuredClone(s)), s);
  assert.throws(
    () =>
      validateState(
        rewriteEvent(s, 0, (v) => {
          v.monthlyCents = "01";
        }),
      ),
    /exact amount/,
  );
  assert.throws(
    () =>
      validateState(
        rewriteEvent(s, 0, (v) => {
          v.archived = 0;
        }),
      ),
    /archive/,
  );
  assert.throws(
    () =>
      validateState(
        rewriteEvent(s, 0, (v) => {
          v.bookId = "missing";
        }),
      ),
    /existing book/,
  );
  assert.throws(
    () =>
      validateState(
        rewriteEvent(s, 1, (v) => {
          v.transactionId = "absent";
        }),
      ),
    /unallocated/,
  );
  assert.throws(
    () =>
      validateState(
        rewriteEvent(s, 1, (v) => {
          v.dueDate = "2026-01-11";
        }),
      ),
    /schedule/,
  );
  assert.throws(
    () =>
      validateState(
        rewriteEvent(s, 2, (v) => {
          v.transactionId = "expense-1";
        }),
      ),
    /unallocated/,
  );
  // A later actual cannot be linked before it exists, even in a forged but self-consistent snapshot.
  assert.throws(
    () =>
      validateState(
        rewriteEvent(s, 1, (v) => {
          v.transactionId = secondSource;
        }),
      ),
    /unallocated/,
  );
});

test("live and recovery validation reject every malformed planning field", () => {
  let s = template(initial(0));
  const definitions: { kind: PlanningKind; value: PlanningValues[PlanningKind] }[] = [
    { kind: "category-budget", value: budget },
    {
      kind: "annual-funding",
      value: {
        id: "fund",
        bookId: "household",
        name: "Insurance",
        year: 2026,
        annualCents: "101",
        months: spreadAnnual("101"),
        archived: false,
        notes: "",
      },
    },
    {
      kind: "income-smoothing",
      value: {
        id: "smooth",
        bookId: "household",
        startMonth: "2026-01",
        monthlyCents: "100",
        bufferCents: "200",
        archived: false,
        notes: "",
      },
    },
    {
      kind: "recurring-metadata",
      value: { id: "utility", renewalDate: "", cancelBy: "", expectedCents: "101", notes: "" },
    },
  ];
  for (const { kind, value } of definitions) {
    const before = s;
    s = change(s, kind, value);
    const index = s.financeEvents.length - 1;
    for (const key of Object.keys(value)) {
      const malformed = { ...value, [key]: { bad: true } };
      assert.throws(
        () => change(before, kind, malformed as unknown as PlanningValues[PlanningKind]),
        `${kind}.${key} admission`,
      );
      assert.throws(
        () =>
          validateState(
            rewriteEvent(s, index, (v) => {
              v[key] = { bad: true };
            }),
          ),
        `${kind}.${key} recovery`,
      );
    }
  }
  const sparse = Array<string>(12);
  sparse[0] = "101";
  assert.throws(
    () => change(s, "annual-funding", { ...planningRows(s, "annual-funding")[0]!, months: sparse }),
    /Amount/,
  );
  s = expense(s, "1.01");
  const before = s,
    source = s.householdTransactions[0]!.id;
  s = link(s, source, { expectedCents: "101" });
  for (const key of Object.keys(s.financeEvents.at(-1)!.value)) {
    const index = s.financeEvents.length - 1;
    const value = { ...s.financeEvents[index]!.value, [key]: { bad: true } };
    assert.throws(() =>
      change(before, "recurring-link", value as unknown as PlanningValues["recurring-link"]),
    );
    assert.throws(() =>
      validateState(
        rewriteEvent(s, index, (v) => {
          v[key] = { bad: true };
        }),
      ),
    );
  }
});

test("calendar generation stops cleanly at the last supported year", () => {
  const s = template(initial(0));
  const t = {
    ...workspaceData(s).recurring[0]!,
    nextDate: "9999-12-31",
    frequency: "yearly" as const,
  };
  assert.deepEqual(recurringDueDates(t, "9999-12-01", "9999-12-31"), ["9999-12-31"]);
  assert.equal(followingOccurrence(t, t.nextDate), undefined);
  assert.equal(followingOccurrence(t, "9998-12-31"), "9999-12-31");
});

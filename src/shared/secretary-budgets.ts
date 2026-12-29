import type { State } from "./domain.js";
import { planningMonth, type CategoryBudget } from "./planning-finance.js";
import { parseMoney } from "./money.js";
import { check, id, object, text } from "./validation.js";

export interface SecretaryBudget {
  kind: "budget";
  title: string;
  /** Empty for a new budget; edits always identify the existing definition and audit version. */
  targetId: string;
  expectedVersion: string;
  payload: Omit<CategoryBudget, "id" | "monthlyCents"> & { amount: string };
}
export type SecretaryBudgetContext = (CategoryBudget & { version: string })[];
export function secretaryBudgetContext(state: State, bookIds: string[]): SecretaryBudgetContext {
  const bookSet = new Set(bookIds);
  const byId = new Map<string, CategoryBudget & { version: string }>();
  for (const e of state.financeEvents) {
    if (e.type !== "category-budget") continue;
    const budget = e.value as unknown as CategoryBudget;
    byId.set(budget.id, { ...budget, version: e.id });
  }
  const result: SecretaryBudgetContext = [];
  for (const budget of byId.values()) if (bookSet.has(budget.bookId)) result.push(budget);
  return result;
}
export function validateSecretaryBudget(value: unknown): SecretaryBudget {
  const v = object(value),
    p = object(v.payload);
  check(v.kind === "budget", "Choose a budget form.");
  const targetId = v.targetId === "" ? "" : id(v.targetId);
  const expectedVersion = v.expectedVersion === "" ? "" : id(v.expectedVersion);
  check(!!targetId === !!expectedVersion, "An existing budget needs its current audit version.");
  const amount = text(p.amount, "Monthly budget", 30);
  check(parseMoney(amount) >= 0n, "Enter a nonnegative monthly budget.");
  const startMonth = planningMonth(p.startMonth);
  check(["none", "positive", "signed"].includes(String(p.rollover)), "Choose a rollover policy.");
  check(typeof p.archived === "boolean", "Choose whether this budget is archived.");
  return {
    kind: "budget",
    title: text(v.title, "Prepared item title", 140),
    targetId,
    expectedVersion,
    payload: {
      bookId: id(p.bookId),
      category: text(p.category, "Expense category"),
      amount,
      startMonth,
      rollover: p.rollover as CategoryBudget["rollover"],
      archived: p.archived,
      notes: text(p.notes, "Budget notes", 1000, true),
    },
  };
}
export function checkSecretaryBudgetScope(
  prepared: SecretaryBudget,
  context: {
    budgets: SecretaryBudgetContext;
    books: { id: string; expenseCategories: string[] }[];
  },
) {
  const p = prepared.payload,
    book = context.books.find((b) => b.id === p.bookId);
  check(book, "Choose a book in this task's scope.");
  const target = context.budgets.find((b) => b.id === prepared.targetId);
  if (prepared.targetId) {
    check(target && target.bookId === p.bookId, "Choose an existing budget in this book.");
    check(
      target.version === prepared.expectedVersion,
      "This budget changed since preparation. Ask for a refreshed form.",
    );
    // An archived historical category can retain its budget; newly selected categories must be current.
  }
  check(
    target?.category === p.category || book.expenseCategories.includes(p.category),
    "Choose a current expense category for this book.",
  );
  check(
    !context.budgets.some(
      (b) =>
        b.id !== prepared.targetId &&
        b.bookId === p.bookId &&
        b.category === p.category &&
        !b.archived &&
        !p.archived,
    ),
    "An active budget already exists for this book and category. Update that budget instead.",
  );
}
export function secretaryBudgetValue(
  prepared: SecretaryBudget,
  operationId: string,
): CategoryBudget {
  const { amount, ...payload } = prepared.payload;
  return {
    ...payload,
    id: prepared.targetId || operationId,
    monthlyCents: parseMoney(amount).toString(),
  };
}

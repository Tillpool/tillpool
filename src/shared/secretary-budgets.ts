import type { State } from "./domain.js";
import type { CategoryBudget } from "./planning-finance.js";
import { parseMoney } from "./money.js";
import { check } from "./validation.js";

import { validateSecretaryBudget, type SecretaryBudget } from "./secretary-validation.js";
export { validateSecretaryBudget, type SecretaryBudget };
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

import type { State } from "./domain.js";
import { adjacentReviewMonth } from "./monthly-review.js";
import { categoryExpenseMonth } from "./planning-finance.js";
import { monthEnd } from "./period-close.js";
import { financialTotals } from "./reports.js";
import { transactionCategories, transactionRecords } from "./transactions.js";
import { check } from "./validation.js";

/** Explainable actuals, with no anomaly thresholds or inferred accounting changes. */
export function monthlyInsights(state: State, bookId: string, month: string) {
  monthEnd(month);
  check(
    state.books.some((b) => b.id === bookId),
    "Choose an existing book.",
  );
  const previous = adjacentReviewMonth(month, -1);
  const totals = (m: string) =>
    financialTotals(state, { from: `${m}-01`, through: monthEnd(m) }, bookId);
  const current = totals(month),
    prior = previous ? totals(previous) : undefined;
  const allRecords = transactionRecords(state);
  const records = allRecords.filter(
    (r) =>
      !r.voided &&
      r.bookIds.includes(bookId) &&
      (r.date.startsWith(month) || (previous && r.date.startsWith(previous))),
  );
  const categories = [
    ...new Set(
      records.filter((r) => r.type === "expense").flatMap((r) => transactionCategories(r, bookId)),
    ),
  ];
  const changes = categories
    .map((category) => {
      const now = categoryExpenseMonth(state, bookId, category, month, allRecords),
        before = previous
          ? categoryExpenseMonth(state, bookId, category, previous, allRecords)
          : 0n;
      return { category, current: now, previous: before, change: now - before };
    })
    .filter((r) => r.current !== 0n || r.previous !== 0n)
    .sort((a, b) => {
      const abs = (n: bigint) => (n < 0n ? -n : n);
      return abs(a.change) > abs(b.change)
        ? -1
        : abs(a.change) < abs(b.change)
          ? 1
          : a.category.localeCompare(b.category);
    });
  return { month, previous, current, prior, changes };
}

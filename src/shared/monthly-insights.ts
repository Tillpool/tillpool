import type { State } from "./domain.js";
import { adjacentReviewMonth } from "./monthly-review.js";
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
  const purchases = new Map(state.purchases.map((p) => [p.id, p]));
  const categoriesByRecord = new Map<string, string[]>();
  const categories = new Set<string>();
  for (const r of allRecords) {
    if (r.voided || r.type !== "expense") continue;
    const purchase = purchases.get(r.id);
    let cats: string[];
    if (purchase) {
      cats = [];
      if (bookId === "household" && BigInt(purchase.personalCents) > 0n)
        cats.push("Other personal expense");
      if (purchase.bookId === bookId && !cats.includes(purchase.category))
        cats.push(purchase.category);
    } else if (r.categoryAllocations) {
      cats = [
        ...new Set(r.categoryAllocations.filter((a) => a.bookId === bookId).map((a) => a.category)),
      ];
    } else {
      cats = [r.category];
    }
    if (cats.length) categoriesByRecord.set(r.id, cats);
    if (
      r.bookIds.includes(bookId) &&
      (r.date.startsWith(month) || (previous && r.date.startsWith(previous)))
    ) {
      for (const c of transactionCategories(r, bookId)) categories.add(c);
    }
  }
  const expenseAccounts = new Set(
    state.accounts.filter((a) => a.bookId === bookId && a.kind === "expense").map((a) => a.id),
  );
  const currentSpend = new Map<string, bigint>(),
    previousSpend = new Map<string, bigint>();
  const currentPrefix = `${month}-`,
    previousPrefix = previous ? `${previous}-` : "";
  for (const e of state.entries) {
    if (e.kind === "void" || e.bookId !== bookId) continue;
    const target = e.date.startsWith(currentPrefix)
      ? currentSpend
      : previousPrefix && e.date.startsWith(previousPrefix)
        ? previousSpend
        : null;
    if (!target) continue;
    const cats = categoriesByRecord.get(e.linkId);
    if (!cats) continue;
    let delta = 0n;
    for (const p of e.postings)
      if (expenseAccounts.has(p.accountId))
        delta += BigInt(p.cents) * (p.side === "debit" ? 1n : -1n);
    if (delta === 0n) continue;
    for (const c of cats) target.set(c, (target.get(c) ?? 0n) + delta);
  }
  const changes = [...categories]
    .map((category) => {
      const now = currentSpend.get(category) ?? 0n,
        before = previous ? (previousSpend.get(category) ?? 0n) : 0n;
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

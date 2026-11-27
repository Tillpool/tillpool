import type { State } from "./domain.js";
import {
  transactionCategories,
  transactionEffects,
  transactionEffectTotals,
  type TransactionEffect,
  type TransactionRecord,
} from "./transactions.js";

interface ReviewTotals {
  incomeCents: string;
  expenseCents: string;
  incomeLessExpensesCents: string;
  bankChangeCents: string;
}
interface ExpenseContribution {
  transactionId: string;
  date: string;
  netExpenseCents: string;
}
type Contributions = Map<string, { date: string; cents: bigint }>;
function addContribution(rows: Contributions, transactionId: string, date: string, cents: bigint) {
  rows.set(transactionId, { date, cents: (rows.get(transactionId)?.cents ?? 0n) + cents });
}
const contributions = (rows: Contributions): ExpenseContribution[] =>
  [...rows]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([transactionId, row]) => ({
      transactionId,
      date: row.date,
      netExpenseCents: row.cents.toString(),
    }));
export interface SecretaryFinancialReview {
  revision: number;
  currency: "USD";
  scope: {
    bookIds: string[];
    from: string;
    to: string;
    matchText: string;
    selectedRecords: boolean;
    fixedAdmission: boolean;
    transactionCount: number;
    firstDate: string;
    lastDate: string;
  };
  totals: ReviewTotals;
  months: ({ month: string; transactionCount: number } & ReviewTotals)[];
  expenseAccounts: {
    accountId: string;
    bookId: string;
    name: string;
    netExpenseCents: string;
    transactionIds: string[];
  }[];
  expenseCategories: {
    bookId: string;
    category: string;
    netExpenseCents: string;
    contributions: ExpenseContribution[];
    months: { month: string; netExpenseCents: string }[];
  }[];
  expenseOutsideCategories: {
    accountId: string;
    bookId: string;
    name: string;
    netExpenseCents: string;
    contributions: ExpenseContribution[];
  }[];
  /** Expense effects without an expense-operation category, such as receipt processing fees. */
  expenseOutsideCategoriesCents: string;
}
const totals = (effect: TransactionEffect): ReviewTotals => ({
  incomeCents: effect.income.toString(),
  expenseCents: effect.expense.toString(),
  incomeLessExpensesCents: (effect.income - effect.expense).toString(),
  bankChangeCents: effect.bank.toString(),
});

/** Summarize only admitted operations and book postings; never infer balances or complete coverage. */
export function secretaryFinancialReview(
  state: State,
  admitted: TransactionRecord[],
  bookIds: string[],
  filters: Pick<
    SecretaryFinancialReview["scope"],
    "from" | "to" | "matchText" | "selectedRecords" | "fixedAdmission"
  >,
): SecretaryFinancialReview {
  const books = new Set(bookIds);
  const voided = new Set(state.voids.map((v) => v.targetId));
  const rows = admitted.filter(
    (r) => !r.voided && !voided.has(r.id) && r.bookIds.some((id) => books.has(id)),
  );
  const entries = state.entries.filter((e) => books.has(e.bookId));
  const effects = transactionEffects({ ...state, entries }, rows);
  const months = new Map<string, Map<string, TransactionEffect>>();
  for (const row of rows) {
    const month = row.date.slice(0, 7);
    const group = months.get(month) ?? new Map<string, TransactionEffect>();
    group.set(row.id, effects.get(row.id)!);
    months.set(month, group);
  }
  const accounts = new Map(state.accounts.map((a) => [a.id, a]));
  const records = new Map(rows.map((r) => [r.id, r]));
  const expenses = new Map<string, { cents: bigint; ids: Set<string> }>();
  const outsideCategories = new Map<string, { cents: bigint; contributions: Contributions }>();
  const categories = new Map<
    string,
    {
      bookId: string;
      category: string;
      cents: bigint;
      contributions: Contributions;
      months: Map<string, bigint>;
    }
  >();
  for (const entry of entries) {
    const record = records.get(entry.linkId);
    if (entry.kind === "void" || !record) continue;
    const names = record.type === "expense" ? transactionCategories(record, entry.bookId) : [];
    for (const posting of entry.postings) {
      if (accounts.get(posting.accountId)?.kind !== "expense") continue;
      const cents = BigInt(posting.cents) * (posting.side === "debit" ? 1n : -1n);
      const group = expenses.get(posting.accountId) ?? { cents: 0n, ids: new Set<string>() };
      group.cents += cents;
      group.ids.add(entry.linkId);
      expenses.set(posting.accountId, group);
      // Each expense allocates one category per book. Do not split a joined display label,
      // assign a payer's full cost to every book, or treat an income category as a fee category.
      if (names.length !== 1) {
        const other = outsideCategories.get(posting.accountId) ?? {
          cents: 0n,
          contributions: new Map(),
        };
        other.cents += cents;
        addContribution(other.contributions, entry.linkId, entry.date, cents);
        outsideCategories.set(posting.accountId, other);
        continue;
      }
      const category = names[0]!;
      const key = JSON.stringify([entry.bookId, category]);
      const spending = categories.get(key) ?? {
        bookId: entry.bookId,
        category,
        cents: 0n,
        contributions: new Map(),
        months: new Map<string, bigint>(),
      };
      spending.cents += cents;
      addContribution(spending.contributions, entry.linkId, entry.date, cents);
      const month = entry.date.slice(0, 7);
      spending.months.set(month, (spending.months.get(month) ?? 0n) + cents);
      categories.set(key, spending);
    }
  }
  const dates = rows.map((r) => r.date).sort();
  const total = transactionEffectTotals(effects);
  return {
    revision: state.revision,
    currency: "USD",
    scope: {
      ...filters,
      bookIds: [...bookIds],
      transactionCount: rows.length,
      firstDate: dates[0] ?? "",
      lastDate: dates.at(-1) ?? "",
    },
    totals: totals(total),
    months: [...months]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, group]) => ({
        month,
        transactionCount: group.size,
        ...totals(transactionEffectTotals(group)),
      })),
    expenseAccounts: [...expenses]
      .sort(([a, x], [b, y]) =>
        x.cents === y.cents ? a.localeCompare(b) : x.cents > y.cents ? -1 : 1,
      )
      .map(([accountId, group]) => ({
        accountId,
        bookId: accounts.get(accountId)!.bookId,
        name: accounts.get(accountId)!.name,
        netExpenseCents: group.cents.toString(),
        transactionIds: [...group.ids].sort(),
      })),
    expenseCategories: [...categories.values()]
      .sort((a, b) =>
        a.cents === b.cents
          ? a.bookId.localeCompare(b.bookId) || a.category.localeCompare(b.category)
          : a.cents > b.cents
            ? -1
            : 1,
      )
      .map((group) => ({
        bookId: group.bookId,
        category: group.category,
        netExpenseCents: group.cents.toString(),
        contributions: contributions(group.contributions),
        months: [...group.months]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([month, cents]) => ({ month, netExpenseCents: cents.toString() })),
      })),
    expenseOutsideCategories: [...outsideCategories]
      .sort(([a, x], [b, y]) =>
        x.cents === y.cents ? a.localeCompare(b) : x.cents > y.cents ? -1 : 1,
      )
      .map(([accountId, group]) => ({
        accountId,
        bookId: accounts.get(accountId)!.bookId,
        name: accounts.get(accountId)!.name,
        netExpenseCents: group.cents.toString(),
        contributions: contributions(group.contributions),
      })),
    expenseOutsideCategoriesCents: (
      total.expense - [...categories.values()].reduce((sum, group) => sum + group.cents, 0n)
    ).toString(),
  };
}

export const SECRETARY_ADVICE_PROMPT = `For questions, advice and feedback, answer the user's actual question in message.body rather than merely acknowledging the task. Lead with the answer, explain the saved facts supporting it, distinguish possible explanations from established facts, and give a specific next step. Use structured questions only for missing facts that change the answer; a useful partial answer should still be given. Link relevant admitted transactions or tools so the user can inspect the evidence. Respect the user's goals without assuming their priorities.
CONTEXT.financialReview, when present, is an application-calculated snapshot at its saved revision. Every amount ending in Cents is a signed exact integer number of USD cents, not decimal dollars. Its totals, month groups and expense-account breakdown use actual saved ledger effects of ONLY the admitted active transactions and book postings. Use these totals rather than adding transaction.cents: gross receipts, split expenses, repayments and transfers have different effects. Expense-account names describe ledger classification, which may differ from custom transaction categories. For category or budget questions, expenseCategories supplies exact net spending by the saved per-book expense category, with recorded monthly breakdowns and admitted transaction IDs. Shared and mixed expenses use each book's actual allocation; refunds reduce that category on the refund date. Each category's contributions gives the exact expense impact of each admitted transaction; use those amounts to explain splits and refunds instead of reconstructing them from gross payments. expenseOutsideCategories gives the ledger-account name, book and exact source contributions for expense effects outside those categories, including receipt processing fees. Use these references to attribute the remainder to its saved source; a missing expense category does not make the book or source unknown. expenseOutsideCategoriesCents is that remainder's total; do not force it into an income or purchase category. Category totals plus that remainder equal total expenses. Category spending is not a full-month or rollover-adjusted budget remaining amount; do not invent a target or treat a partial selection as a complete budget comparison. Refunds reduce the original income or expense; card repayments and owner funding are not new spending or earned income. Bank change is net movement in bank accounts for the selected operations, NOT a current or opening balance. Income less expenses is NOT available cash, taxable profit, a budget allowance or proof of affordability.
State the selected books, date/record/text limits and saved-record coverage when material. firstDate/lastDate and month groups describe the records present, not proof that the period is complete. Missing months mean no admitted records, not confirmed zero activity. Do not compare partial months as if they were complete or silently use records outside the task's limits. An empty selection gives no financial evidence; do not present its zero totals as the household's actual income, spending or balance. Plans, budgets and expected recurring payments are separate from payments already recorded. Missing or unrecorded obligations, current balances, savings goals and cash timing may change advice; ask for them before asserting that a purchase is affordable. Give options and tradeoffs, label assumptions and estimates, and avoid invented targets, rates, eligibility, market facts or guarantees. Advice and feedback never authorize changes. A question or read-only check-in should not request cleanup permissions or prepare financial forms unless the user actually asks for that work.`;

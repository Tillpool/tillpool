import { ownershipLabel } from "./portfolio.js";
import {
  accountBalance,
  bookPaymentBalance,
  decimal,
  inRange,
  validateRange,
  type BookId,
  type DateRange,
  type State,
} from "./domain.js";

// Neutralize spreadsheet formulas even after a consumer trims leading whitespace.
function cell(value: string, neutralize: boolean): string {
  const safe =
    neutralize && (/^[\s]*[=+@-]/.test(value) || /^[\t\r\n]/.test(value)) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}
/** All income/expense accounts in the selected books, including module postings and reversals. */
export function financialTotals(state: State, range: DateRange, book: BookId | "all") {
  validateRange(range);
  let income = 0n,
    expense = 0n;
  const accounts = new Map(
    state.accounts.filter((a) => book === "all" || a.bookId === book).map((a) => [a.id, a.kind]),
  );
  for (const entry of state.entries) {
    if (!inRange(entry.date, range)) continue;
    for (const posting of entry.postings) {
      const kind = accounts.get(posting.accountId);
      if (kind !== "income" && kind !== "expense") continue;
      const debit = BigInt(posting.cents) * (posting.side === "debit" ? 1n : -1n);
      if (kind === "income") income -= debit;
      else expense += debit;
    }
  }
  return { income, expense };
}
export function summaryCsv(
  state: State,
  range: DateRange,
  book: BookId | "all",
  asOf?: string,
): string {
  validateRange(range);
  if (asOf !== undefined) validateRange({ through: asOf });
  const ownershipDate = range.through ?? asOf ?? new Date().toISOString().slice(0, 10);
  const rows = [
    [
      "Book",
      "Owner",
      "From (inclusive)",
      "Through (inclusive)",
      "Income USD (household: deposited amounts)",
      "Expenses incl. fees / personal spending USD",
      "Income minus expenses USD",
      "Bank accounts through end USD",
      "Card owed through end USD",
      "Owed to household through end USD",
    ],
  ];
  for (const b of state.books.filter((item) => book === "all" || item.id === book)) {
    const { income, expense: expenses } = financialTotals(state, range, b.id);
    const end = { through: range.through };
    rows.push([
      b.name,
      ownershipLabel(state, b.id, ownershipDate),
      range.from || "All dates",
      range.through || "All dates",
      decimal(income),
      decimal(expenses),
      decimal(income - expenses),
      decimal(bookPaymentBalance(state, b.id, "bank", end)),
      decimal(bookPaymentBalance(state, b.id, "card", end)),
      b.kind === "business" ? decimal(accountBalance(state, `${b.id}.owner-due`, end)) : "",
    ]);
  }
  return (
    rows.map((row) => row.map((value, index) => cell(value, index < 2)).join(",")).join("\r\n") +
    "\r\n"
  );
}

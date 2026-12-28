import { ownershipLabel, portfolioData } from "./portfolio.js";
import {
  decimal,
  inRange,
  validateRange,
  type BookId,
  type DateRange,
  type State,
} from "./domain.js";
import { paymentType } from "./accounts.js";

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
  const selectedBooks = state.books.filter((item) => book === "all" || item.id === book);
  const bookSet = new Set(selectedBooks.map((b) => b.id));
  const incomeByBook = new Map<string, bigint>();
  const expenseByBook = new Map<string, bigint>();
  const bankByBook = new Map<string, bigint>();
  const cardByBook = new Map<string, bigint>();
  const dueByBook = new Map<string, bigint>();
  const accountInfo = new Map<
    string,
    { bookId: string; role: "income" | "expense" | "bank" | "card" | "owner-due" }
  >();
  for (const a of state.accounts) {
    if (!bookSet.has(a.bookId)) continue;
    const pt = paymentType(a);
    if (a.kind === "income") accountInfo.set(a.id, { bookId: a.bookId, role: "income" });
    else if (a.kind === "expense") accountInfo.set(a.id, { bookId: a.bookId, role: "expense" });
    else if (pt === "bank") accountInfo.set(a.id, { bookId: a.bookId, role: "bank" });
    else if (pt === "card") accountInfo.set(a.id, { bookId: a.bookId, role: "card" });
    else if (a.id === `${a.bookId}.owner-due`)
      accountInfo.set(a.id, { bookId: a.bookId, role: "owner-due" });
  }
  const endRange: DateRange = { through: range.through };
  for (const entry of state.entries) {
    const inPeriod = inRange(entry.date, range);
    const throughEnd = inRange(entry.date, endRange);
    if (!inPeriod && !throughEnd) continue;
    for (const p of entry.postings) {
      const info = accountInfo.get(p.accountId);
      if (!info) continue;
      const debit = BigInt(p.cents) * (p.side === "debit" ? 1n : -1n);
      if (inPeriod) {
        if (info.role === "income")
          incomeByBook.set(info.bookId, (incomeByBook.get(info.bookId) ?? 0n) - debit);
        else if (info.role === "expense")
          expenseByBook.set(info.bookId, (expenseByBook.get(info.bookId) ?? 0n) + debit);
      }
      if (throughEnd) {
        if (info.role === "bank")
          bankByBook.set(info.bookId, (bankByBook.get(info.bookId) ?? 0n) + debit);
        else if (info.role === "card")
          cardByBook.set(info.bookId, (cardByBook.get(info.bookId) ?? 0n) - debit);
        else if (info.role === "owner-due")
          dueByBook.set(info.bookId, (dueByBook.get(info.bookId) ?? 0n) - debit);
      }
    }
  }
  const pData = portfolioData(state);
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
  for (const b of selectedBooks) {
    const income = incomeByBook.get(b.id) ?? 0n;
    const expenses = expenseByBook.get(b.id) ?? 0n;
    rows.push([
      b.name,
      ownershipLabel(state, b.id, ownershipDate, pData),
      range.from || "All dates",
      range.through || "All dates",
      decimal(income),
      decimal(expenses),
      decimal(income - expenses),
      decimal(bankByBook.get(b.id) ?? 0n),
      decimal(cardByBook.get(b.id) ?? 0n),
      b.kind === "business" ? decimal(dueByBook.get(b.id) ?? 0n) : "",
    ]);
  }
  return (
    rows.map((row) => row.map((value, index) => cell(value, index < 2)).join(",")).join("\r\n") +
    "\r\n"
  );
}

import type { State } from "./domain.js";
import { invoiceBalances } from "./portfolio.js";
import { parseMoney } from "./money.js";
import { transactionRecords } from "./transactions.js";
import { workspaceData, type IntakeItem } from "./workspace.js";

export const RECORD_SEARCH_LIMIT = 20;
export type RecordSearchTarget =
  | { page: "transactions"; record: string; activity: "all" }
  | { page: "receivables"; record: string; filter: "all" }
  | { page: "inbox"; item: string; status: IntakeItem["status"]; inboxDetail: "source" };
export interface RecordSearchResult {
  id: string;
  kind: "transaction" | "invoice" | "inbox";
  type: string;
  title: string;
  excerpt: string;
  date: string;
  books: string[];
  status: string;
  target: RecordSearchTarget;
}
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Local, literal AND terms over an explicit allowlist. Never traverses arbitrary state JSON. */
export function searchRecords(state: State, query: string) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return { total: 0, results: [] as RecordSearchResult[] };
  const matches = (fields: string[]) => {
    const values = fields.map((field) => field.toLowerCase());
    return terms.every((term) => values.some((value) => value.includes(term)));
  };
  const excerpt = (fields: string[]) => {
    const source =
      fields.find((field) => terms.some((term) => field.toLowerCase().includes(term))) ??
      fields[0] ??
      "";
    const first = Math.min(
      ...terms.map((term) => source.toLowerCase().indexOf(term)).filter((index) => index >= 0),
    );
    const start = Number.isFinite(first) ? Math.max(0, first - 45) : 0;
    const text = source.slice(start, start + 160);
    return `${start ? "…" : ""}${text}${start + text.length < source.length ? "…" : ""}`;
  };
  const books = new Map(state.books.map((book) => [book.id, book.name]));
  const bookNames = (ids: string[]) => ids.map((id) => books.get(id) ?? id);
  const results: RecordSearchResult[] = [];
  for (const row of transactionRecords(state)) {
    const fields = [row.description, row.category, row.memo, row.reference];
    if (!matches(fields)) continue;
    results.push({
      id: row.id,
      kind: "transaction",
      type: `Transaction · ${row.label}`,
      title: row.description || row.label,
      excerpt: excerpt([row.memo, row.category, row.reference]),
      date: row.date,
      books: bookNames(row.bookIds),
      status: row.voided ? "Voided" : "Active",
      target: { page: "transactions", record: row.id, activity: "all" },
    });
  }
  const balances = invoiceBalances(state);
  for (const invoice of balances.invoices) {
    if (!matches([invoice.reference, invoice.payer])) continue;
    const outstanding = balances.outstanding(invoice);
    results.push({
      id: invoice.id,
      kind: "invoice",
      type: "Invoice",
      title: invoice.reference || "Invoice",
      excerpt: excerpt([invoice.payer]),
      date: invoice.issuedDate,
      books: bookNames([invoice.bookId]),
      status:
        invoice.status === "cancelled"
          ? "Cancelled"
          : outstanding === 0n
            ? "Paid"
            : outstanding < parseMoney(invoice.amount)
              ? "Part-paid"
              : "Open",
      target: { page: "receivables", record: invoice.id, filter: "all" },
    });
  }
  for (const item of workspaceData(state).inbox) {
    if (!matches([item.title, item.text])) continue;
    results.push({
      id: item.id,
      kind: "inbox",
      type: "Inbox document",
      title: item.title || "Untitled document",
      excerpt: excerpt([item.text]),
      date: item.recordedAt.slice(0, 10),
      books: item.bookId ? bookNames([item.bookId]) : ["Unassigned"],
      status: {
        new: "Needs review",
        reviewed: "Reviewed / filed",
        archived: "Archived",
        trashed: "Trash",
      }[item.status],
      target: { page: "inbox", item: item.id, status: item.status, inboxDetail: "source" },
    });
  }
  results.sort((a, b) => compare(b.date, a.date) || compare(a.kind, b.kind) || compare(a.id, b.id));
  return { total: results.length, results: results.slice(0, RECORD_SEARCH_LIMIT) };
}

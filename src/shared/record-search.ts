import type { State } from "./domain.js";
import { invoiceBalances } from "./portfolio.js";
import { money, parseMoney } from "./money.js";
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
  amount?: string;
  date: string;
  books: string[];
  status: string;
  target: RecordSearchTarget;
}
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

interface SearchEntry {
  record: Omit<RecordSearchResult, "excerpt">;
  fields: string[];
  details: string[];
}

function excerpt(details: string[], terms: string[]) {
  let source = details[0] ?? "";
  let start = 0;
  for (const detail of details) {
    const value = detail.toLowerCase();
    let first = Infinity;
    for (const term of terms) {
      const position = value.indexOf(term);
      if (position >= 0 && position < first) first = position;
    }
    if (first !== Infinity) {
      source = detail;
      start = Math.max(0, first - 45);
      break;
    }
  }
  const text = source.slice(start, start + 160);
  return `${start ? "…" : ""}${text}${start + text.length < source.length ? "…" : ""}`;
}

/** Prepare only the allowed fields, once per open finder and immutable workspace snapshot. */
export function createRecordSearch(state: State) {
  const books = new Map(state.books.map((book) => [book.id, book.name]));
  const bookNames = (ids: string[]) => ids.map((id) => books.get(id) ?? id);
  const entries: SearchEntry[] = [];
  function add(title: string, details: string[], record: SearchEntry["record"]) {
    entries.push({
      record,
      details,
      fields: [title, ...details].map((field) => field.toLowerCase()),
    });
  }
  for (const row of transactionRecords(state)) {
    add(row.description, [row.memo, row.category, row.reference], {
      id: row.id,
      kind: "transaction",
      type: `Transaction · ${row.label}`,
      title: row.description || row.label,
      amount: money(row.cents),
      date: row.date,
      books: bookNames(row.bookIds),
      status: row.voided ? "Voided" : "Active",
      target: { page: "transactions", record: row.id, activity: "all" },
    });
  }
  const balances = invoiceBalances(state);
  for (const invoice of balances.invoices) {
    const outstanding = balances.outstanding(invoice);
    add(invoice.reference, [invoice.payer], {
      id: invoice.id,
      kind: "invoice",
      type: "Invoice",
      title: invoice.reference || "Invoice",
      amount: money(parseMoney(invoice.amount)),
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
    add(item.title, [item.text], {
      id: item.id,
      kind: "inbox",
      type: "Inbox document",
      title: item.title || "Untitled document",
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
  entries.sort(
    ({ record: a }, { record: b }) =>
      compare(b.date, a.date) || compare(a.kind, b.kind) || compare(a.id, b.id),
  );

  return (query: string, requestedPage = 0) => {
    const terms = [...new Set(query.trim().toLowerCase().split(/\s+/).filter(Boolean))];
    const matches = terms.length
      ? entries.filter(({ fields }) =>
          terms.every((term) => fields.some((value) => value.includes(term))),
        )
      : [];
    const lastPage = Math.max(0, Math.ceil(matches.length / RECORD_SEARCH_LIMIT) - 1);
    const page = Number.isSafeInteger(requestedPage)
      ? Math.max(0, Math.min(requestedPage, lastPage))
      : 0;
    const start = page * RECORD_SEARCH_LIMIT;
    const results = matches
      .slice(start, start + RECORD_SEARCH_LIMIT)
      .map(({ record, details }) => ({
        ...record,
        excerpt: excerpt(details, terms),
      }));
    return { total: matches.length, page, results };
  };
}

export function searchRecords(state: State, query: string, page = 0) {
  return createRecordSearch(state)(query, page);
}

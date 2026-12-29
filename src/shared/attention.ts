import { savedSupport } from "./support-plan.js";
import type { State } from "./domain.js";
import { paymentAccounts, openingFor } from "./accounts.js";
import { unresolvedImportCounts } from "./imports.js";
import { invoiceReview } from "./receivables.js";
import {
  firstUnmatchedDate,
  planningRows,
  recurringExpected,
  recurringMatches,
} from "./planning-finance.js";
import { activeReconciliations } from "./reconciliation.js";
import { nextOccurrence, workspaceData } from "./workspace.js";
import { check, validDate, timestamp } from "./validation.js";

export interface AttentionItem {
  id: string;
  kind:
    | "review"
    | "invoice"
    | "recurring"
    | "renewal"
    | "cancellation"
    | "import"
    | "inbox"
    | "reconcile";
  bookId: string;
  sourceId: string;
  accountId?: string;
  title: string;
  detail: string;
  date: string;
  cents?: bigint;
}
export interface CalendarItem {
  id: string;
  kind: "review" | "bill" | "income" | "invoice" | "renewal" | "cancellation";
  bookId: string;
  sourceId: string;
  title: string;
  date: string;
  cents?: bigint;
}
const day = (date: string) => Date.parse(`${validDate(date)}T12:00:00Z`);
export function calendarEnd(from: string, days = 90) {
  check(Number.isInteger(days) && days >= 1 && days <= 366, "Choose 1–366 calendar days.");
  const result = new Date(day(from) + (days - 1) * 86400000).toISOString().slice(0, 10);
  return validDate(result);
}
/** Only explicit review dates leave the planner. Consolidate same-day reminders. */
function planReviews(state: State) {
  const dates = new Set(
    savedSupport(state)
      ?.plan.awards.filter((a) => a.status !== "closed" && a.review)
      .map((a) => a.review),
  );
  return Array.from(dates, (date) => ({
    id: "review:" + date,
    bookId: "household",
    sourceId: "support-forecast",
    title: "Review household plan",
    date,
    kind: "review" as const,
  }));
}
/** Current schedules and outstanding receipts, never a claim that a bill was paid. */
export function financialCalendar(state: State, from: string, through: string, bookId = "") {
  validDate(from);
  validDate(through);
  check(
    from <= through && day(through) - day(from) <= 365 * 86400000,
    "Choose a calendar window of at most 366 days.",
  );
  const data = workspaceData(state),
    metadata = new Map(planningRows(state, "recurring-metadata").map((r) => [r.id, r])),
    matches = new Set(
      recurringMatches(state)
        .filter((r) => r.source)
        .map((r) => `${r.templateId}/${r.dueDate}`),
    ),
    items: CalendarItem[] = [];
  const add = (item: CalendarItem) => {
    if ((!bookId || item.bookId === bookId) && item.date >= from && item.date <= through)
      items.push(item);
  };
  for (const review of planReviews(state)) add(review);
  for (const r of data.recurring.filter(
    (r) => r.status === "active" && (!bookId || r.bookId === bookId),
  )) {
    // Stale schedules are reviewed explicitly; do not invent catch-up occurrences.
    let date = firstUnmatchedDate(r, matches);
    if (date && date >= from) {
      const expectedCents = BigInt(recurringExpected(state, r, metadata));
      for (let count = 0; date <= through && count < 367; count++) {
        if (!matches.has(`${r.id}/${date}`))
          add({
            id: `recurring:${r.id}:${date}`,
            kind: r.kind === "income" ? "income" : "bill",
            bookId: r.bookId,
            sourceId: r.id,
            title: r.name,
            date,
            cents: expectedCents,
          });
        const next = nextOccurrence(date, r.frequency);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(next)) break;
        check(next > date, "Recurring schedule must advance.");
        date = next;
      }
    }
    const meta = metadata.get(r.id);
    if (meta?.renewalDate)
      add({
        id: `renewal:${r.id}:${meta.renewalDate}`,
        kind: "renewal",
        bookId: r.bookId,
        sourceId: r.id,
        title: `${r.name} renewal`,
        date: meta.renewalDate,
      });
    if (meta?.cancelBy)
      add({
        id: `cancellation:${r.id}:${meta.cancelBy}`,
        kind: "cancellation",
        bookId: r.bookId,
        sourceId: r.id,
        title: `${r.name} cancel-by deadline`,
        date: meta.cancelBy,
      });
  }
  for (const r of invoiceReview(state, from, bookId).rows.filter((r) => r.outstanding > 0n))
    add({
      id: `invoice:${r.invoice.id}`,
      kind: "invoice",
      bookId: r.invoice.bookId,
      sourceId: r.invoice.id,
      title: `${r.invoice.reference} · ${r.invoice.payer}`,
      date: r.invoice.dueDate,
      cents: r.outstanding,
    });
  return items.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

/** Derived queue: resolving the underlying record removes the item, without hidden ledger writes. */
export function attentionItems(
  state: State,
  asOf: string,
  bookId = "",
  importCounts = unresolvedImportCounts(state),
): AttentionItem[] {
  validDate(asOf);
  const items: AttentionItem[] = [],
    data = workspaceData(state);
  const scoped = (book: string) => !bookId || bookId === book;
  if (scoped("household"))
    for (const review of planReviews(state)) {
      if (review.date <= asOf)
        items.push({
          ...review,
          detail:
            "Check the saved review date in Support forecast. Clear it or choose the next date.",
        });
    }
  for (const r of invoiceReview(state, asOf, bookId).rows.filter((r) => r.status === "overdue"))
    items.push({
      id: `invoice:${r.invoice.id}`,
      kind: "invoice",
      bookId: r.invoice.bookId,
      sourceId: r.invoice.id,
      title: `${r.invoice.reference} · ${r.invoice.payer}`,
      detail: `${r.daysPastDue} days past due. Review receipts or contact the customer.`,
      date: r.invoice.dueDate,
      cents: r.outstanding,
    });
  const matches = new Set(
    recurringMatches(state)
      .filter((r) => r.source)
      .map((r) => `${r.templateId}/${r.dueDate}`),
  );
  const metadata = new Map(planningRows(state, "recurring-metadata").map((r) => [r.id, r]));
  for (const r of data.recurring.filter((r) => r.status === "active" && scoped(r.bookId))) {
    if (r.nextDate <= asOf)
      items.push({
        id: `recurring:${r.id}`,
        kind: "recurring",
        bookId: r.bookId,
        sourceId: r.id,
        title: r.name,
        detail: matches.has(`${r.id}/${r.nextDate}`)
          ? "Payment matched. Review and advance the next scheduled date."
          : "Review this due occurrence, match its transaction, and advance the schedule. An unmatched occurrence does not prove nonpayment.",
        date: r.nextDate,
        cents: BigInt(recurringExpected(state, r, metadata)),
      });
    const m = metadata.get(r.id);
    for (const [kind, date] of [
      ["cancellation", m?.cancelBy],
      ["renewal", m?.renewalDate],
    ] as const)
      if (date && date <= asOf)
        items.push({
          id: `${kind}:${r.id}`,
          kind,
          bookId: r.bookId,
          sourceId: r.id,
          title: `${r.name} ${kind === "cancellation" ? "cancel-by deadline" : "renewal"}`,
          detail: "Review the subscription and update its renewal details or status.",
          date,
        });
  }
  for (const batch of state.imports) {
    const account = state.accounts.find((a) => a.id === batch.accountId);
    if (!account || !scoped(account.bookId)) continue;
    const pending = importCounts.get(batch.id) ?? 0;
    if (pending)
      items.push({
        id: `import:${batch.id}`,
        kind: "import",
        bookId: account.bookId,
        sourceId: batch.id,
        accountId: batch.accountId,
        title: `${batch.fileName} · ${account.name}`,
        detail: `${pending} unresolved rows. Review categories, duplicates and matches.`,
        date: batch.recordedAt.slice(0, 10),
      });
  }
  for (const item of data.inbox.filter(
    (i) => i.status === "new" && (!bookId || i.bookId === bookId),
  ))
    items.push({
      id: `inbox:${item.id}`,
      kind: "inbox",
      bookId: item.bookId,
      sourceId: item.id,
      title: item.title,
      detail: "Review this document or note and its suggested entries.",
      date: item.recordedAt.slice(0, 10),
    });
  const priorMonth = new Date(day(`${asOf.slice(0, 7)}-01`) - 86400000).toISOString().slice(0, 10);
  for (const a of paymentAccounts(state).filter((a) => scoped(a.bookId))) {
    if (openingFor(state, a).date > priorMonth) continue;
    const latest = activeReconciliations(state, a.id).at(-1);
    if (!latest || latest.through < priorMonth)
      items.push({
        id: `reconcile:${a.id}`,
        kind: "reconcile",
        bookId: a.bookId,
        sourceId: a.id,
        title: a.name,
        detail: latest
          ? `Statement coverage ends ${latest.through}. Review through ${priorMonth}.`
          : `No active statement reconciliation. Review through ${priorMonth}.`,
        date: priorMonth,
      });
  }
  return items.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

const escapeIcs = (value: string) =>
  value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
function foldLine(line: string) {
  const encoder = new TextEncoder();
  let result = "",
    current = "",
    bytes = 0;
  for (const character of line) {
    const size = encoder.encode(character).length;
    if (bytes + size > 75) {
      result += `${current}\r\n`;
      current = " ";
      bytes = 1;
    }
    current += character;
    bytes += size;
  }
  return result + current;
}
/** Download only. Importing this file into another app shares its financial event names. */
export function calendarIcs(
  datasetId: string,
  items: CalendarItem[],
  stamp: string,
  reminders = false,
) {
  timestamp(stamp);
  const uid = (value: string) =>
    Array.from(new TextEncoder().encode(value), (b) => b.toString(16).padStart(2, "0")).join("");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Tillpool//Financial Calendar//EN",
    "CALSCALE:GREGORIAN",
  ];
  for (const item of items) {
    validDate(item.date);
    lines.push(
      "BEGIN:VEVENT",
      `UID:${uid(`${datasetId}/${item.id}`)}@tillpool`,
      `DTSTAMP:${stamp.replace(/[-:]/g, "").replace(/\.\d{3}/, "")}`,
      `DTSTART;VALUE=DATE:${item.date.replace(/-/g, "")}`,
      `SUMMARY:${escapeIcs(item.title)}`,
      `DESCRIPTION:${escapeIcs(`${item.kind} · Planned event; review in Tillpool. No payment is made.`)}`,
      "TRANSP:TRANSPARENT",
    );
    if (reminders)
      lines.push(
        "BEGIN:VALARM",
        "TRIGGER:-P1D",
        "ACTION:DISPLAY",
        `DESCRIPTION:${escapeIcs(item.title)}`,
        "END:VALARM",
      );
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}

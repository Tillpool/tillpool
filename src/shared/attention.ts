import { savedSupport } from "./support-plan.js";
import type { State } from "./domain.js";
import { paymentAccounts } from "./accounts.js";
import { unresolvedImportCounts } from "./imports.js";
import { invoiceReview } from "./receivables.js";
import { followingOccurrence, recurringSchedule } from "./planning-finance.js";
import { activeReconciliations } from "./reconciliation.js";
import { workspaceData, type WorkspaceData } from "./workspace.js";
import { bytesToHex, check, validDate, timestamp, utf8Bytes } from "./validation.js";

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
  recurringAction?: "match" | "advance" | "repair";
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
export interface AttentionSharedData {
  workspace?: WorkspaceData;
  schedule?: ReturnType<typeof recurringSchedule>;
}
/** Current schedules and outstanding receipts, never a claim that a bill was paid. */
export function financialCalendar(
  state: State,
  from: string,
  through: string,
  bookId = "",
  shared?: AttentionSharedData,
) {
  validDate(from);
  validDate(through);
  check(
    from <= through && day(through) - day(from) <= 365 * 86400000,
    "Choose a calendar window of at most 366 days.",
  );
  const data = shared?.workspace ?? workspaceData(state),
    schedule = shared?.schedule ?? recurringSchedule(state),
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
    let date = schedule.firstUnmatched(r);
    if (date && date >= from) {
      for (let count = 0; date <= through && count < 367; count++) {
        if (!schedule.occurrence(r, date)?.source)
          add({
            id: `recurring:${r.id}:${date}`,
            kind: r.kind === "income" ? "income" : "bill",
            bookId: r.bookId,
            sourceId: r.id,
            title: r.name,
            date,
            cents: schedule.expected(r, date),
          });
        const next = followingOccurrence(r, date);
        if (!next) break;
        date = next;
      }
    }
    const meta = schedule.metadata.get(r.id);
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
  shared?: AttentionSharedData,
): AttentionItem[] {
  validDate(asOf);
  const items: AttentionItem[] = [],
    data = shared?.workspace ?? workspaceData(state);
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
  const schedule = shared?.schedule ?? recurringSchedule(state);
  const templates = new Map(data.recurring.filter((r) => scoped(r.bookId)).map((r) => [r.id, r]));
  const pending = new Set<string>();
  const repair =
    "The matched transaction was voided. Review this occurrence and replace or clear the old link.";
  for (const r of templates.values()) {
    if (r.status !== "active") continue;
    const { due, advanceOnly, unmatched } = schedule.review(r, asOf);
    if (due || advanceOnly) {
      const date = due ?? r.nextDate;
      const link = schedule.occurrence(r, date);
      if (link) pending.add(link.id);
      items.push({
        id: `recurring:${r.id}`,
        kind: "recurring",
        recurringAction: due ? "match" : "advance",
        bookId: r.bookId,
        sourceId: r.id,
        title: r.name,
        detail: advanceOnly
          ? unmatched
            ? `Payment matched. Advance the schedule to ${unmatched} in Recurring payments.`
            : "Payment matched. This is the last supported date. Review the schedule in Recurring payments."
          : link?.transactionId
            ? repair
            : "Review this occurrence and match any saved transaction before recording another payment.",
        date,
        ...(!advanceOnly && { cents: schedule.expected(r, date) }),
      });
    }
    const m = schedule.metadata.get(r.id);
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
  // A correction can invalidate a match after the user advanced or paused the schedule.
  // Flag the original due month without putting old payments back into projected cash.
  for (const link of schedule.links) {
    if (!link.transactionId || link.source || link.dueDate > asOf || pending.has(link.id)) continue;
    const template = templates.get(link.templateId);
    if (!template) continue;
    items.push({
      id: `voided-match:${link.id}`,
      kind: "recurring",
      recurringAction: "repair",
      bookId: template.bookId,
      sourceId: template.id,
      title: template.name,
      detail: repair,
      date: link.dueDate,
      cents: BigInt(link.expectedCents),
    });
  }
  const accountsById = new Map(state.accounts.map((a) => [a.id, a]));
  for (const batch of state.imports) {
    const account = accountsById.get(batch.accountId);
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
  const latestRecByAccount = new Map<string, ReturnType<typeof activeReconciliations>[number]>();
  for (const r of activeReconciliations(state)) latestRecByAccount.set(r.accountId, r);
  const openingDateByAccount = new Map<string, string>();
  for (const change of state.accountChanges)
    if (change.type === "opening") openingDateByAccount.set(change.accountId, change.date);
  for (const a of paymentAccounts(state).filter((a) => scoped(a.bookId))) {
    const openDate = openingDateByAccount.get(a.id) ?? a.openingDate!;
    if (openDate > priorMonth) continue;
    const latest = latestRecByAccount.get(a.id);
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
  let result = "",
    current = "",
    bytes = 0;
  for (const character of line) {
    const size = utf8Bytes(character).length;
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
  const uid = (value: string) => bytesToHex(utf8Bytes(value));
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

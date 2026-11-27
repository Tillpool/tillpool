import { intakeTransactionIds, type IntakeItem } from "../shared/workspace.js";

export const INBOX_VIEWS = [
  { id: "new", label: "Needs review" },
  { id: "reviewed", label: "Reviewed / filed" },
  { id: "archived", label: "Archived" },
  { id: "trashed", label: "Trash" },
  { id: "all", label: "All saved" },
] as const;
export type InboxView = (typeof INBOX_VIEWS)[number]["id"];
export const inboxStatusLabel = (status: IntakeItem["status"]) =>
  INBOX_VIEWS.find((v) => v.id === status)!.label;
export const INBOX_KIND_LABELS: Record<IntakeItem["kind"], string> = {
  expense: "Expense",
  income: "Income",
  employment: "Employment & benefits",
  insurance: "Insurance",
  other: "General information",
};
export function inboxItems(
  items: IntakeItem[],
  view: InboxView,
  book: string,
  query: string,
): IntakeItem[] {
  const search = query.trim().toLocaleLowerCase();
  return items
    .filter(
      (item) =>
        (view === "all" ? item.status !== "trashed" : item.status === view) &&
        (!book || (book === "unassigned" ? !item.bookId : item.bookId === book)) &&
        [
          item.title,
          item.text,
          ...item.documents.map((d) => d.name),
          item.instructions?.text,
          ...(item.preparation?.questions ?? []),
          ...(item.replies ?? []).map((reply) => reply.text),
          ...(item.drafts ?? []).flatMap((d) => [
            d.proposal.payee,
            d.proposal.date,
            d.proposal.amount,
            d.proposal.fees,
            d.proposal.net,
            d.proposal.category,
            ...(d.proposal.questions ?? []),
          ]),
          ...intakeTransactionIds(item),
        ]
          .filter(Boolean)
          .join(" ")
          .toLocaleLowerCase()
          .includes(search),
    )
    .reverse();
}
export interface InboxStatusChange {
  id: string;
  title: string;
  from: IntakeItem["status"];
  to: IntakeItem["status"];
  transactionIds: string[];
}
/** Undo only the status, preserving newer notes/preparation and never changing a new record link. */
export function undoInboxStatus(
  item: IntakeItem | undefined,
  change: InboxStatusChange,
): IntakeItem | undefined {
  if (
    !item ||
    item.id !== change.id ||
    item.status !== change.to ||
    JSON.stringify(intakeTransactionIds(item)) !== JSON.stringify(change.transactionIds)
  )
    return;
  return { ...item, status: change.from };
}

export type InboxDetail = "source" | "instructions" | "history" | "prepare";
export function inboxItemSummary(item: IntakeItem) {
  const pending = (item.drafts ?? []).filter((d) => !d.transactionId);
  const question =
    item.status === "new"
      ? item.preparation?.questions?.[0] ||
        pending.flatMap((d) => d.proposal.questions ?? [])[0] ||
        ""
      : "";
  const saved = intakeTransactionIds(item).length;
  return {
    saved,
    question,
    label:
      item.status !== "new"
        ? inboxStatusLabel(item.status)
        : question
          ? "Needs your answer"
          : pending.length
            ? `${pending.length} draft${pending.length === 1 ? "" : "s"} to review`
            : "Needs review",
  };
}

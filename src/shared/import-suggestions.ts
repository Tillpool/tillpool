import { paymentMovement } from "./accounts.js";
import type { CsvRow } from "./csv.js";
import type { Entry, State } from "./domain.js";
import {
  importDecisions,
  importMatchPool,
  rowKey,
  type ImportBatch,
  type ImportReviewAction,
  type rowStatus,
} from "./imports.js";

type ReviewRow = { row: CsvRow; status: ReturnType<typeof rowStatus> };
export type ImportSuggestion = Pick<ReviewRow, "row"> &
  (
    | { action: Extract<ImportReviewAction, { action: "match" }>; entry: Entry }
    | { action: Extract<ImportReviewAction, { action: "skip" }>; duplicate: string }
  );
const calendarTime = (date: string) => Date.parse(`${date}T00:00:00Z`);
const week = 7 * 86400000;

/** Draft suggestions only. Consider competing rows from the whole account, even when the UI is filtered. */
export function suggestImportReview(
  state: State,
  batch: ImportBatch,
  rows: readonly ReviewRow[],
  staged: readonly ImportReviewAction[],
): ImportSuggestion[] {
  const decisions = importDecisions(state);
  const canceled = new Set(state.voids.map((v) => v.targetId));
  const entriesById = new Map(state.entries.map((e) => [e.id, e]));
  const openRows = new Map<string, number[]>();
  const sourceCounts = new Map<string, number>();
  for (const file of state.imports) {
    if (file.accountId !== batch.accountId) continue;
    for (const row of file.rows) {
      if (row.error) continue;
      const decision = decisions.get(rowKey(file, row));
      if (decision?.action === "skip") continue;
      if (decision?.action === "match" || decision?.action === "post") {
        const entry = entriesById.get(decision.entryId);
        if (entry && !canceled.has(entry.linkId)) continue;
      }
      const dates = openRows.get(row.cents) ?? [];
      dates.push(calendarTime(row.date));
      openRows.set(row.cents, dates);
      if (row.sourceId) sourceCounts.set(row.sourceId, (sourceCounts.get(row.sourceId) ?? 0) + 1);
    }
  }
  const { account, entries } = importMatchPool(
    state,
    batch,
    decisions,
    canceled,
    Infinity,
    entriesById,
  );
  const stagedRows = new Set(staged.map((action) => action.rowIndex));
  const reserved = new Set(
    staged.flatMap((action) => (action.action === "match" ? [action.entryId] : [])),
  );
  const movements = new Map<string, Entry[]>();
  for (const entry of entries) {
    const cents = paymentMovement(account, entry).toString();
    const candidates = movements.get(cents) ?? [];
    candidates.push(entry);
    movements.set(cents, candidates);
  }
  const suggestions: ImportSuggestion[] = [];
  for (const { row, status } of rows) {
    if (stagedRows.has(row.index)) continue;
    if (status.kind === "duplicate") {
      suggestions.push({
        row,
        duplicate: status.detail,
        action: {
          rowIndex: row.index,
          action: "skip",
          reason: `Duplicate source ID with the same date and amount. ${status.detail}`,
        },
      });
      continue;
    }
    if (
      status.kind !== "pending" ||
      decisions.has(rowKey(batch, row)) ||
      (row.sourceId && (sourceCounts.get(row.sourceId) ?? 0) > 1)
    )
      continue;
    const date = calendarTime(row.date);
    const candidates = movements
      .get(row.cents)
      ?.filter((entry) => Math.abs(calendarTime(entry.date) - date) <= week);
    const entry = candidates?.length === 1 ? candidates[0] : undefined;
    if (!entry || entry.date !== row.date || reserved.has(entry.id)) continue;
    const competing = openRows
      .get(row.cents)
      ?.filter((other) => other >= date && other <= date + week);
    if (competing?.length !== 1) continue;
    suggestions.push({
      row,
      entry,
      action: { rowIndex: row.index, action: "match", entryId: entry.id },
    });
  }
  return suggestions;
}

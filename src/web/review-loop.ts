/** Only persisted outcomes count as resolved; queued decisions remain drafts. */
export const importRowResolved = (kind: string) => ["linked", "posted", "skipped"].includes(kind);

export function nextUnresolvedRow(
  rows: readonly { row: { index: number }; status: { kind: string } }[],
  staged: readonly number[],
  after: number | null,
): number | undefined {
  const candidates = rows.filter(
    ({ row, status }) => !importRowResolved(status.kind) && !staged.includes(row.index),
  );
  return (candidates.find(({ row }) => after === null || row.index > after) ?? candidates[0])?.row
    .index;
}

export interface ReviewPosition {
  key: string;
  y: number;
  at: number;
}
const MAX_POSITIONS = 24;
const MAX_AGE = 8 * 60 * 60 * 1000;
/** Bounded, short-lived device state. It contains positions, never document drafts. */
export function reviewPositions(value: unknown, now: number): ReviewPosition[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (entry): entry is ReviewPosition =>
        !!entry &&
        typeof entry.key === "string" &&
        entry.key.length <= 4096 &&
        Number.isFinite(entry.y) &&
        entry.y >= 0 &&
        entry.y <= 10_000_000 &&
        Number.isFinite(entry.at) &&
        entry.at <= now &&
        entry.at > now - MAX_AGE,
    )
    .slice(-MAX_POSITIONS);
}

export interface ReviewListState extends ReviewPosition {
  search: string;
  count: number;
}
export function reviewListStates(value: unknown, now: number): ReviewListState[] {
  return reviewPositions(value, now).filter(
    (entry): entry is ReviewListState =>
      "search" in entry &&
      typeof entry.search === "string" &&
      entry.search.length <= 500 &&
      "count" in entry &&
      Number.isInteger(entry.count) &&
      Number(entry.count) >= 25 &&
      Number(entry.count) <= 10000,
  );
}

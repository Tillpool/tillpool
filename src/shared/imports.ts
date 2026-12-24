import {
  inRange,
  type DateRange,
  type Entry,
  type FinancialCommand,
  type State,
} from "./domain.js";
import { paymentAccount, paymentMovement } from "./accounts.js";
import { canonical, check, id, integer, object, text, timestamp } from "./validation.js";
import { normalizeCsv, validateMapping, type CsvMapping, type CsvRow } from "./csv.js";
export const MAX_IMPORT_REVIEW_ROWS = 50;
export type ImportPosting = {
  [K in Exclude<FinancialCommand["type"], "void">]: Pick<
    Extract<FinancialCommand, { type: K }>,
    "type" | "payload"
  >;
}[Exclude<FinancialCommand["type"], "void">];
export interface ImportBatch {
  id: string;
  accountId: string;
  fileName: string;
  sourceText: string;
  sha256: string;
  mapping: CsvMapping;
  headers: string[];
  rows: CsvRow[];
  recordedAt: string;
}
export type ImportDecision =
  | { rowIndex: number; action: "match"; entryId: string }
  | {
      rowIndex: number;
      action: "post";
      posting: ImportPosting;
      entryId: string;
      additionalReason: string;
    }
  | { rowIndex: number; action: "skip"; reason: string }
  | { rowIndex: number; action: "reopen"; reason: string };
export type ImportReviewAction =
  | Exclude<ImportDecision, { action: "post" }>
  | Omit<Extract<ImportDecision, { action: "post" }>, "entryId">;
export interface ImportResolution {
  id: string;
  batchId: string;
  actions: ImportDecision[];
  recordedAt: string;
}
export type ImportCommand =
  | {
      id: string;
      expectedRevision: number;
      type: "import-file";
      payload: {
        accountId: string;
        fileName: string;
        sourceText: string;
        sha256: string;
        mapping: CsvMapping;
        recordedAt: string;
      };
    }
  | {
      id: string;
      expectedRevision: number;
      type: "import-review";
      payload: { batchId: string; actions: ImportReviewAction[]; recordedAt: string };
    };
export type DecisionMap = Map<string, ImportDecision>;
export const rowKey = (batch: ImportBatch, row: CsvRow) => `${batch.id}:${row.index}`;
export function importDecisions(state: State): DecisionMap {
  const result: DecisionMap = new Map();
  for (const review of state.importResolutions)
    for (const a of review.actions) result.set(`${review.batchId}:${a.rowIndex}`, a);
  return result;
}
/** Counts need only saved outcomes; duplicate/conflict classification remains unresolved. */
export function unresolvedImportCounts(state: State, range: DateRange = {}): Map<string, number> {
  const decisions = importDecisions(state);
  const canceled = new Set(state.voids.map((v) => v.targetId));
  const activeEntries = new Set(
    state.entries.filter((entry) => !canceled.has(entry.linkId)).map((entry) => entry.id),
  );
  return new Map(
    state.imports.map((batch) => [
      batch.id,
      batch.rows.filter((row) => {
        if (!importRowInRange(batch, row, range)) return false;
        const own = decisions.get(rowKey(batch, row));
        return !(
          own?.action === "skip" ||
          (own &&
            (own.action === "match" || own.action === "post") &&
            activeEntries.has(own.entryId))
        );
      }).length,
    ]),
  );
}
export function importRowInRange(batch: ImportBatch, row: CsvRow, range: DateRange) {
  return inRange(row.date || batch.recordedAt.slice(0, 10), range);
}
export function queuedMatchDecisions(
  state: State,
  batch: ImportBatch,
  row: CsvRow,
  queued: readonly ImportReviewAction[],
): DecisionMap {
  const decisions = importDecisions(state);
  for (const action of queued)
    if (action.action === "match" && action.rowIndex !== row.index)
      decisions.set(`${batch.id}:${action.rowIndex}`, action);
  return decisions;
}
function movement(e: Entry): boolean {
  return ["income", "purchase", "household", "repayment", "transfer", "portfolio"].includes(e.kind);
}
export function candidateEntries(
  state: State,
  batch: ImportBatch,
  row: CsvRow,
  decisions = importDecisions(state),
  canceled = new Set(state.voids.map((v) => v.targetId)),
  before = Infinity,
  entriesById = new Map(state.entries.map((e) => [e.id, e])),
): Entry[] {
  if (row.error) return [];
  const { account, entries } = importMatchPool(
    state,
    batch,
    decisions,
    canceled,
    before,
    entriesById,
  );
  return entries.filter(
    (entry) =>
      paymentMovement(account, entry).toString() === row.cents &&
      Math.abs(Date.parse(`${entry.date}T00:00:00Z`) - Date.parse(`${row.date}T00:00:00Z`)) <=
        7 * 86400000,
  );
}
/** Candidate movements before row-specific amount and date checks. */
export function importMatchPool(
  state: State,
  batch: ImportBatch,
  decisions = importDecisions(state),
  canceled = new Set(state.voids.map((v) => v.targetId)),
  before = Infinity,
  entriesById = new Map(state.entries.map((e) => [e.id, e])),
) {
  const account = paymentAccount(state, batch.accountId),
    order = new Map(state.operations.map((o, i) => [o.id, i]));
  const claimed = new Set<string>();
  for (const b of state.imports) {
    if (b.accountId !== batch.accountId) continue;
    for (const r of b.rows) {
      const d = decisions.get(rowKey(b, r));
      if (
        d &&
        (d.action === "match" || d.action === "post") &&
        !canceled.has(entriesById.get(d.entryId)?.linkId ?? "")
      )
        claimed.add(d.entryId);
    }
  }
  return {
    account,
    entries: state.entries.filter(
      (e) =>
        movement(e) &&
        !canceled.has(e.linkId) &&
        !claimed.has(e.id) &&
        (order.get(e.linkId) ?? Infinity) < before &&
        e.postings.some((p) => p.accountId === account.id),
    ),
  };
}
export function rowStatus(
  state: State,
  batch: ImportBatch,
  row: CsvRow,
  decisions = importDecisions(state),
  canceled = new Set(state.voids.map((v) => v.targetId)),
  entriesById = new Map(state.entries.map((e) => [e.id, e])),
): {
  kind: "pending" | "linked" | "posted" | "skipped" | "duplicate" | "conflict" | "rejected";
  detail: string;
} {
  const own = decisions.get(rowKey(batch, row));
  if (own?.action === "skip") return { kind: "skipped", detail: own.reason };
  if (own && (own.action === "match" || own.action === "post")) {
    const e = entriesById.get(own.entryId);
    if (e && !canceled.has(e.linkId))
      return { kind: own.action === "post" ? "posted" : "linked", detail: e.memo };
  }
  if (row.error) return { kind: "rejected", detail: row.error };
  if (row.sourceId)
    for (const b of state.imports) {
      if (b.accountId !== batch.accountId) continue;
      for (const other of b.rows) {
        if (rowKey(b, other) === rowKey(batch, row) || other.sourceId !== row.sourceId) continue;
        const d = decisions.get(rowKey(b, other));
        if (
          !d ||
          (d.action !== "match" && d.action !== "post") ||
          canceled.has(entriesById.get(d.entryId)?.linkId ?? "")
        )
          continue;
        return {
          kind: other.date === row.date && other.cents === row.cents ? "duplicate" : "conflict",
          detail: `Source ID already used in ${b.fileName}, row ${other.index + 1}.`,
        };
      }
    }
  return {
    kind: "pending",
    detail:
      own && own.action !== "reopen" ? "Linked record was voided; review again." : "Needs review",
  };
}
export function makeImport(
  state: State,
  operationId: string,
  payload: Record<string, unknown>,
): ImportBatch {
  paymentAccount(state, payload.accountId);
  const sourceText = text(payload.sourceText, "CSV contents", 1024 * 1024);
  const normalized = normalizeCsv(sourceText, payload.mapping);
  const sha256 = text(payload.sha256, "CSV checksum", 64);
  check(/^[a-f0-9]{64}$/.test(sha256), "Invalid CSV checksum.");
  return {
    id: operationId,
    accountId: id(payload.accountId),
    fileName: text(payload.fileName, "CSV filename", 160),
    sourceText,
    sha256,
    ...normalized,
    recordedAt: timestamp(payload.recordedAt),
  };
}
export function sameImport(
  state: State,
  payload: Record<string, unknown>,
): ImportBatch | undefined {
  const mapping = object(payload.mapping);
  return state.imports.find(
    (b) =>
      b.accountId === payload.accountId &&
      b.sha256 === payload.sha256 &&
      b.mapping.delimiter === mapping.delimiter &&
      canonical(b.mapping) === canonical(validateMapping(mapping, b.headers.length)),
  );
}
export function importPostingId(reviewId: string, index: number): string {
  return id(`${reviewId}.record.${index}`);
}
export function validateDecision(raw: unknown): ImportReviewAction {
  const a = object(raw);
  const rowIndex = integer(a.rowIndex, 1, 500);
  if (a.action === "match") return { rowIndex, action: "match", entryId: id(a.entryId) };
  if (a.action === "skip" || a.action === "reopen")
    return { rowIndex, action: a.action, reason: text(a.reason, "Review reason", 500) };
  check(a.action === "post", "Choose a supported import action.");
  const posting = object(a.posting),
    payload = object(posting.payload);
  check(
    [
      "income",
      "purchase",
      "household-income",
      "personal-expense",
      "transfer",
      "repayment",
    ].includes(posting.type as string) && !("receipt" in payload),
    "Use a supported posting; the CSV supplies import evidence.",
  );
  return {
    rowIndex,
    action: "post",
    posting: { type: posting.type, payload } as ImportPosting,
    additionalReason: text(a.additionalReason, "Additional transaction reason", 500, true),
  };
}
export function reviewRow(
  state: State,
  batch: ImportBatch,
  row: CsvRow,
  a: ImportReviewAction,
  decisions: DecisionMap,
): void {
  const status = rowStatus(state, batch, row, decisions),
    previous = decisions.get(rowKey(batch, row));
  if (a.action === "reopen") {
    check(previous && previous.action !== "reopen", "Choose a reviewed row to reopen.");
    return;
  }
  check(
    !["linked", "posted", "skipped"].includes(status.kind),
    "Reopen this reviewed row before changing its decision.",
  );
  if (a.action === "skip") return;
  check(!row.error, "Invalid CSV rows can only be skipped.");
  check(
    status.kind !== "duplicate" && status.kind !== "conflict",
    "This source ID is already linked. Review the original row instead of posting it twice.",
  );
  if (a.action === "match") {
    const candidate = candidateEntries(state, batch, row, decisions).find(
      (e) => e.id === a.entryId,
    );
    check(
      candidate,
      "Choose an unlinked active movement with this amount and a date within seven days.",
    );
    check(
      candidate.date <= row.date,
      `This movement is dated ${candidate.date}, after the statement row (${row.date}). Correct the record date or choose another movement before linking; the later date can prevent statement reconciliation.`,
    );
  } else if (candidateEntries(state, batch, row, decisions).length)
    check(
      a.additionalReason.trim().length > 0,
      "Possible existing movements need a reason before adding another record.",
    );
}
export function postingEntry(
  state: State,
  batch: ImportBatch,
  row: CsvRow,
  recordId: string,
): Entry {
  const account = paymentAccount(state, batch.accountId);
  const entries = state.entries.filter(
    (e) => e.linkId === recordId && e.postings.some((p) => p.accountId === account.id),
  );
  check(
    entries.length === 1 &&
      entries[0]!.date === row.date &&
      paymentMovement(account, entries[0]!).toString() === row.cents,
    "The reviewed posting must match this row's account, date, and exact movement.",
  );
  return entries[0]!;
}
export function validateImports(state: State): void {
  const order = new Map(state.operations.map((o, i) => [o.id, i]));
  check(
    new Set(state.imports.map((b) => `${b.accountId}:${b.sha256}:${canonical(b.mapping)}`)).size ===
      state.imports.length,
    "Duplicate imported files.",
  );
  let last = -1;
  for (const b of state.imports) {
    object(b);
    id(b.id);
    paymentAccount(state, b.accountId);
    timestamp(b.recordedAt);
    const reconstructed = makeImport(state, b.id, b as unknown as Record<string, unknown>);
    check(
      canonical(reconstructed) === canonical(b),
      "Imported source rows or mapping do not match the CSV.",
    );
    check(
      state.operations.find((o) => o.id === b.id)?.fingerprint ===
        canonical({
          type: "import-file",
          payload: {
            accountId: b.accountId,
            fileName: b.fileName,
            sourceText: undefined,
            sha256: b.sha256,
            mapping: b.mapping,
            recordedAt: b.recordedAt,
          },
        }),
      "Import source metadata does not match its operation.",
    );
    check(order.has(b.id) && order.get(b.id)! > last, "Import file history is out of order.");
    last = order.get(b.id)!;
  }
  const decisions: DecisionMap = new Map(),
    canceled = new Set<string>();
  const reviews = new Map(state.importResolutions.map((r) => [r.id, r])),
    voids = new Map(state.voids.map((v) => [v.id, v]));
  last = -1;
  for (const r of state.importResolutions) {
    object(r);
    id(r.id);
    id(r.batchId);
    timestamp(r.recordedAt);
    check(order.has(r.id) && order.get(r.id)! > last, "Import review history is out of order.");
    last = order.get(r.id)!;
  }
  for (let position = 0; position < state.operations.length; position++) {
    const operation = state.operations[position]!;
    const v = voids.get(operation.id);
    if (v) canceled.add(v.targetId);
    const review = reviews.get(operation.id);
    if (!review) continue;
    check(
      Array.isArray(review.actions) &&
        review.actions.length > 0 &&
        review.actions.length <= MAX_IMPORT_REVIEW_ROWS &&
        new Set(review.actions.map((a) => a.rowIndex)).size === review.actions.length,
      "Review at most 50 distinct rows at a time.",
    );
    check(
      operation.fingerprint ===
        canonical({
          type: "import-review",
          payload: {
            batchId: review.batchId,
            actions: review.actions.map(validateDecision),
            recordedAt: review.recordedAt,
          },
        }),
      "Import review metadata does not match its operation.",
    );
    const batch = state.imports.find((b) => b.id === review.batchId);
    check(batch && order.get(batch.id)! < position, "A review must follow its source file.");
    const entriesById = new Map(state.entries.map((e) => [e.id, e]));
    for (const stored of review.actions) {
      const a = validateDecision(stored),
        row = batch.rows.find((row) => row.index === a.rowIndex);
      check(row, "Missing imported row.");
      const status = rowStatus(state, batch, row, decisions, canceled, entriesById),
        prior = decisions.get(rowKey(batch, row));
      if (a.action === "reopen")
        check(prior && prior.action !== "reopen", "Invalid row reopening history.");
      else {
        check(
          !["linked", "posted", "skipped"].includes(status.kind),
          "An imported row was resolved twice without reopening.",
        );
        if (a.action !== "skip") {
          check(
            !row.error && status.kind !== "duplicate" && status.kind !== "conflict",
            "Duplicate or invalid import posting history.",
          );
          const entryId = (stored as Extract<ImportDecision, { action: "match" | "post" }>).entryId,
            e = entriesById.get(entryId);
          check(
            e && !canceled.has(e.linkId) && order.get(e.linkId)! < position,
            "Import target must precede its review and be active.",
          );
          if (a.action === "match")
            check(
              e.date <= row.date &&
                candidateEntries(
                  state,
                  batch,
                  row,
                  decisions,
                  canceled,
                  position,
                  entriesById,
                ).some((e) => e.id === entryId),
              "Imported match does not agree with an unlinked financial movement.",
            );
          else {
            const recordId = importPostingId(review.id, row.index);
            check(
              e.linkId === recordId && postingEntry(state, batch, row, recordId).id === entryId,
              "Imported posting identity does not match its row.",
            );
            const child = state.operations.find((o) => o.id === recordId);
            check(
              child?.fingerprint === canonical(a.posting),
              "Import classification does not match the posted record.",
            );
            check(
              !candidateEntries(
                state,
                batch,
                row,
                decisions,
                canceled,
                order.get(recordId)!,
                entriesById,
              ).length || a.additionalReason.trim().length > 0,
              "Missing review of an additional transaction.",
            );
          }
        }
      }
      decisions.set(rowKey(batch, row), stored);
    }
  }
}

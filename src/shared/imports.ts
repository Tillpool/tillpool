import {
  inRange,
  type Account,
  type DateRange,
  type Entry,
  type FinancialCommand,
  type State,
} from "./domain.js";
import { paymentAccount, paymentMovement, paymentType } from "./accounts.js";
import { canonical, check, dayNumber, id, integer, object, text, timestamp } from "./validation.js";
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
  pool?: ReturnType<typeof importMatchPool>,
): Entry[] {
  if (row.error) return [];
  const { account, entries, byMovement } =
    pool ?? importMatchPool(state, batch, decisions, canceled, before, entriesById);
  const candidates = byMovement?.get(row.cents);
  const rowDay = dayNumber(row.date);
  if (candidates)
    return candidates.filter((entry) => Math.abs(dayNumber(entry.date) - rowDay) <= 7);
  return entries.filter(
    (entry) =>
      paymentMovement(account, entry).toString() === row.cents &&
      Math.abs(dayNumber(entry.date) - rowDay) <= 7,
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
  const entries = state.entries.filter(
    (e) =>
      movement(e) &&
      !canceled.has(e.linkId) &&
      !claimed.has(e.id) &&
      (order.get(e.linkId) ?? Infinity) < before &&
      e.postings.some((p) => p.accountId === account.id),
  );
  const byMovement = new Map<string, Entry[]>();
  for (const entry of entries) {
    const key = paymentMovement(account, entry).toString();
    const list = byMovement.get(key);
    if (list) list.push(entry);
    else byMovement.set(key, [entry]);
  }
  return { account, entries, byMovement };
}
export type SourceIdIndex = Map<string, { batch: ImportBatch; row: CsvRow }[]>;
export function importSourceIndex(state: State, accountId: string): SourceIdIndex {
  const index: SourceIdIndex = new Map();
  for (const b of state.imports) {
    if (b.accountId !== accountId) continue;
    for (const row of b.rows) {
      if (!row.sourceId) continue;
      let list = index.get(row.sourceId);
      if (!list) {
        list = [];
        index.set(row.sourceId, list);
      }
      list.push({ batch: b, row });
    }
  }
  return index;
}
export function rowStatus(
  state: State,
  batch: ImportBatch,
  row: CsvRow,
  decisions = importDecisions(state),
  canceled = new Set(state.voids.map((v) => v.targetId)),
  entriesById = new Map(state.entries.map((e) => [e.id, e])),
  sourceIndex?: SourceIdIndex,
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
  if (row.sourceId) {
    const peers = sourceIndex?.get(row.sourceId);
    if (peers) {
      for (const { batch: b, row: other } of peers) {
        if (b.id === batch.id && other.index === row.index) continue;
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
    } else {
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
  canceled?: Set<string>,
  entriesById?: Map<string, Entry>,
  sourceIndex?: SourceIdIndex,
): void {
  const status = rowStatus(state, batch, row, decisions, canceled, entriesById, sourceIndex),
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
    const candidate = candidateEntries(
      state,
      batch,
      row,
      decisions,
      canceled,
      Infinity,
      entriesById,
    ).find((e) => e.id === a.entryId);
    check(
      candidate,
      "Choose an unlinked active movement with this amount and a date within seven days.",
    );
    check(
      candidate.date <= row.date,
      `This movement is dated ${candidate.date}, after the statement row (${row.date}). Correct the record date or choose another movement before linking; the later date can prevent statement reconciliation.`,
    );
  } else if (candidateEntries(state, batch, row, decisions, canceled, Infinity, entriesById).length)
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
function importBatchEqual(want: ImportBatch, actual: ImportBatch): boolean {
  if (
    Object.keys(actual).length !== 9 ||
    actual.id !== want.id ||
    actual.accountId !== want.accountId ||
    actual.fileName !== want.fileName ||
    actual.sourceText !== want.sourceText ||
    actual.sha256 !== want.sha256 ||
    actual.recordedAt !== want.recordedAt ||
    !Array.isArray(actual.headers) ||
    actual.headers.length !== want.headers.length ||
    !Array.isArray(actual.rows) ||
    actual.rows.length !== want.rows.length ||
    !actual.mapping ||
    typeof actual.mapping !== "object" ||
    Array.isArray(actual.mapping) ||
    Object.keys(actual.mapping).length !== 11
  )
    return false;
  const wm = want.mapping,
    am = actual.mapping;
  if (
    am.delimiter !== wm.delimiter ||
    am.dateColumn !== wm.dateColumn ||
    am.descriptionColumn !== wm.descriptionColumn ||
    am.idColumn !== wm.idColumn ||
    am.currencyColumn !== wm.currencyColumn ||
    am.dateFormat !== wm.dateFormat ||
    am.amountMode !== wm.amountMode ||
    am.amountColumn !== wm.amountColumn ||
    am.increaseColumn !== wm.increaseColumn ||
    am.decreaseColumn !== wm.decreaseColumn ||
    am.sign !== wm.sign
  )
    return false;
  for (let i = 0; i < want.headers.length; i++)
    if (actual.headers[i] !== want.headers[i]) return false;
  for (let i = 0; i < want.rows.length; i++) {
    const wr = want.rows[i]!,
      ar = actual.rows[i]!;
    if (
      !ar ||
      typeof ar !== "object" ||
      Array.isArray(ar) ||
      Object.keys(ar).length !== 6 ||
      ar.index !== wr.index ||
      ar.date !== wr.date ||
      ar.description !== wr.description ||
      ar.sourceId !== wr.sourceId ||
      ar.cents !== wr.cents ||
      ar.error !== wr.error
    )
      return false;
  }
  return true;
}

export function validateImports(state: State): void {
  if (!state.imports.length && !state.importResolutions.length) return;
  const order = new Map<string, number>();
  const opsById = new Map<string, { id: string; fingerprint: string }>();
  for (let i = 0; i < state.operations.length; i++) {
    const o = state.operations[i]!;
    order.set(o.id, i);
    opsById.set(o.id, o);
  }
  const accountsById = new Map<string, Account>();
  for (const a of state.accounts) accountsById.set(a.id, a);
  check(
    new Set(state.imports.map((b) => `${b.accountId}:${b.sha256}:${canonical(b.mapping)}`)).size ===
      state.imports.length,
    "Duplicate imported files.",
  );
  let last = -1;
  const batchesById = new Map<string, ImportBatch>();
  const rowsByBatch = new Map<string, Map<number, CsvRow>>();
  const rowsByAccountAndSourceId = new Map<string, { batch: ImportBatch; row: CsvRow }[]>();
  const importAccountIds = new Set<string>();
  for (const b of state.imports) {
    object(b);
    id(b.id);
    const acc = accountsById.get(b.accountId);
    check(acc && paymentType(acc), "Choose a bank/card account in the correct book.");
    timestamp(b.recordedAt);
    const reconstructed = makeImport(state, b.id, b as unknown as Record<string, unknown>);
    check(
      importBatchEqual(reconstructed, b),
      "Imported source rows or mapping do not match the CSV.",
    );
    check(
      opsById.get(b.id)?.fingerprint ===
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
    const bOrder = order.get(b.id);
    check(bOrder !== undefined && bOrder > last, "Import file history is out of order.");
    last = bOrder;
    batchesById.set(b.id, b);
    importAccountIds.add(b.accountId);
    const rowMap = new Map<number, CsvRow>();
    for (const row of b.rows) {
      rowMap.set(row.index, row);
      if (row.sourceId) {
        const sKey = `${b.accountId}\0${row.sourceId}`;
        let list = rowsByAccountAndSourceId.get(sKey);
        if (!list) {
          list = [];
          rowsByAccountAndSourceId.set(sKey, list);
        }
        list.push({ batch: b, row });
      }
    }
    rowsByBatch.set(b.id, rowMap);
  }
  const reviews = new Map(state.importResolutions.map((r) => [r.id, r]));
  last = -1;
  for (const r of state.importResolutions) {
    object(r);
    id(r.id);
    id(r.batchId);
    timestamp(r.recordedAt);
    const rOrder = order.get(r.id);
    check(rOrder !== undefined && rOrder > last, "Import review history is out of order.");
    last = rOrder;
  }
  if (!state.importResolutions.length) return;
  const decisions: DecisionMap = new Map(),
    canceled = new Set<string>(),
    voids = new Map(state.voids.map((v) => [v.id, v]));
  const entriesById = new Map<string, Entry>();
  const entriesByLink = new Map<string, Entry[]>();
  const movementsByAccountAndCents = new Map<
    string,
    Map<string, { entry: Entry; opOrder: number; day: number }[]>
  >();
  for (const e of state.entries) {
    entriesById.set(e.id, e);
    let linkList = entriesByLink.get(e.linkId);
    if (!linkList) {
      linkList = [];
      entriesByLink.set(e.linkId, linkList);
    }
    linkList.push(e);
    if (!movement(e)) continue;
    let touched: Set<string> | undefined;
    for (const p of e.postings) {
      if (!importAccountIds.has(p.accountId)) continue;
      if (!touched) touched = new Set<string>();
      touched.add(p.accountId);
    }
    if (!touched) continue;
    const opOrder = order.get(e.linkId) ?? Infinity;
    const day = dayNumber(e.date);
    for (const accountId of touched) {
      const account = accountsById.get(accountId)!;
      const centsStr = paymentMovement(account, e).toString();
      let byCents = movementsByAccountAndCents.get(accountId);
      if (!byCents) {
        byCents = new Map();
        movementsByAccountAndCents.set(accountId, byCents);
      }
      let bucket = byCents.get(centsStr);
      if (!bucket) {
        bucket = [];
        byCents.set(centsStr, bucket);
      }
      bucket.push({ entry: e, opOrder, day });
    }
  }
  // Track entryId claim counts per account incrementally across review decisions.
  const claimedByAccount = new Map<string, Map<string, number>>();
  const isClaimed = (accountId: string, entryId: string): boolean => {
    const count = claimedByAccount.get(accountId)?.get(entryId) ?? 0;
    if (count <= 0) return false;
    return !canceled.has(entriesById.get(entryId)?.linkId ?? "");
  };
  const setDecision = (accountId: string, key: string, next: ImportDecision) => {
    const prior = decisions.get(key);
    let counts = claimedByAccount.get(accountId);
    if (prior && (prior.action === "match" || prior.action === "post") && counts) {
      const n = (counts.get(prior.entryId) ?? 0) - 1;
      if (n <= 0) counts.delete(prior.entryId);
      else counts.set(prior.entryId, n);
    }
    if (next.action === "match" || next.action === "post") {
      if (!counts) {
        counts = new Map();
        claimedByAccount.set(accountId, counts);
      }
      counts.set(next.entryId, (counts.get(next.entryId) ?? 0) + 1);
    }
    decisions.set(key, next);
  };
  const fastRowStatusKind = (batch: ImportBatch, row: CsvRow) => {
    const key = rowKey(batch, row);
    const own = decisions.get(key);
    if (own?.action === "skip") return "skipped";
    if (own && (own.action === "match" || own.action === "post")) {
      const e = entriesById.get(own.entryId);
      if (e && !canceled.has(e.linkId)) return own.action === "post" ? "posted" : "linked";
    }
    if (row.error) return "rejected";
    if (row.sourceId) {
      const peers = rowsByAccountAndSourceId.get(`${batch.accountId}\0${row.sourceId}`);
      if (peers && peers.length > 1) {
        for (const { batch: b, row: other } of peers) {
          if (b === batch && other.index === row.index) continue;
          const d = decisions.get(rowKey(b, other));
          if (
            !d ||
            (d.action !== "match" && d.action !== "post") ||
            canceled.has(entriesById.get(d.entryId)?.linkId ?? "")
          )
            continue;
          return other.date === row.date && other.cents === row.cents ? "duplicate" : "conflict";
        }
      }
    }
    return "pending";
  };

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
    const validatedActions = review.actions.map(validateDecision);
    check(
      operation.fingerprint ===
        canonical({
          type: "import-review",
          payload: {
            batchId: review.batchId,
            actions: validatedActions,
            recordedAt: review.recordedAt,
          },
        }),
      "Import review metadata does not match its operation.",
    );
    const batch = batchesById.get(review.batchId);
    check(batch && order.get(batch.id)! < position, "A review must follow its source file.");
    const account = accountsById.get(batch.accountId)!;
    const rowMap = rowsByBatch.get(batch.id)!;
    for (let i = 0; i < review.actions.length; i++) {
      const stored = review.actions[i]!,
        a = validatedActions[i]!,
        row = rowMap.get(a.rowIndex);
      check(row, "Missing imported row.");
      const statusKind = fastRowStatusKind(batch, row),
        key = rowKey(batch, row),
        prior = decisions.get(key);
      if (a.action === "reopen")
        check(prior && prior.action !== "reopen", "Invalid row reopening history.");
      else {
        check(
          statusKind !== "linked" && statusKind !== "posted" && statusKind !== "skipped",
          "An imported row was resolved twice without reopening.",
        );
        if (a.action !== "skip") {
          check(
            !row.error && statusKind !== "duplicate" && statusKind !== "conflict",
            "Duplicate or invalid import posting history.",
          );
          const entryId = (stored as Extract<ImportDecision, { action: "match" | "post" }>).entryId,
            e = entriesById.get(entryId);
          check(
            e && !canceled.has(e.linkId) && order.get(e.linkId)! < position,
            "Import target must precede its review and be active.",
          );
          const rowDay = dayNumber(row.date);
          if (a.action === "match") {
            check(
              e.date <= row.date &&
                movement(e) &&
                !isClaimed(batch.accountId, e.id) &&
                e.postings.some((p) => p.accountId === account.id) &&
                paymentMovement(account, e).toString() === row.cents &&
                Math.abs(dayNumber(e.date) - rowDay) <= 7,
              "Imported match does not agree with an unlinked financial movement.",
            );
          } else {
            const recordId = importPostingId(review.id, row.index);
            const linked = (entriesByLink.get(recordId) ?? []).filter((entry) =>
              entry.postings.some((p) => p.accountId === account.id),
            );
            check(
              e.linkId === recordId &&
                linked.length === 1 &&
                linked[0]!.id === entryId &&
                linked[0]!.date === row.date &&
                paymentMovement(account, linked[0]!).toString() === row.cents,
              "Imported posting identity does not match its row.",
            );
            const child = opsById.get(recordId);
            check(
              child?.fingerprint === canonical(a.posting),
              "Import classification does not match the posted record.",
            );
            if (!a.additionalReason.trim().length) {
              const beforeOrder = order.get(recordId)!;
              const bucket = movementsByAccountAndCents.get(batch.accountId)?.get(row.cents);
              let hasCandidate = false;
              if (bucket) {
                for (const item of bucket) {
                  if (
                    item.opOrder < beforeOrder &&
                    !canceled.has(item.entry.linkId) &&
                    !isClaimed(batch.accountId, item.entry.id) &&
                    Math.abs(item.day - rowDay) <= 7
                  ) {
                    hasCandidate = true;
                    break;
                  }
                }
              }
              check(!hasCandidate, "Missing review of an additional transaction.");
            }
          }
        }
      }
      setDecision(batch.accountId, key, stored);
    }
  }
}

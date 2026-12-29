import type { Account, Entry, State } from "./domain.js";
import { paymentAccount, paymentAccounts, paymentMovement, openingFor } from "./accounts.js";
import {
  check,
  id,
  integer,
  text,
  signedCents,
  timestamp,
  validDate,
  voidedSet,
} from "./validation.js";
import { parseSignedMoney } from "./money.js";

export interface Reconciliation {
  id: string;
  accountId: string;
  from: string;
  through: string;
  startingCents: string;
  endingCents: string;
  entryIds: string[];
  recordedAt: string;
}
export interface ReconciliationReopen {
  id: string;
  reconciliationId: string;
  reason: string;
  recordedAt: string;
}
export type ReconciliationCommand =
  | {
      id: string;
      expectedRevision: number;
      type: "reconcile";
      payload: {
        accountId: string;
        through: string;
        endingBalance: string;
        entryIds: string[];
        recordedAt: string;
      };
    }
  | {
      id: string;
      expectedRevision: number;
      type: "reconciliation-reopen";
      payload: { reconciliationId: string; reason: string; recordedAt: string };
    };

export function activeReconciliations(state: State, accountId?: string): Reconciliation[] {
  const reopened = new Set(state.reconciliationReopens.map((o) => o.reconciliationId));
  return state.reconciliations.filter(
    (r) => (!accountId || r.accountId === accountId) && !reopened.has(r.id),
  );
}
function nextDate(date: string): string {
  const day = new Date(`${validDate(date)}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 1);
  return validDate(day.toISOString().slice(0, 10));
}
export function statementStart(state: State, a: Account): { from: string; cents: string } {
  const previous = activeReconciliations(state, a.id).at(-1);
  const opening = openingFor(state, a);
  return previous
    ? { from: nextDate(previous.through), cents: previous.endingCents }
    : { from: opening.date, cents: opening.cents };
}
function isMovement(e: Entry): boolean {
  return ["purchase", "income", "repayment", "transfer", "household", "portfolio"].includes(e.kind);
}
export function statementEntries(state: State, accountId: string, through: string): Entry[] {
  const a = paymentAccount(state, accountId);
  validDate(through);
  const cleared = new Set(activeReconciliations(state, accountId).flatMap((r) => r.entryIds));
  const voided = new Set(state.voids.map((v) => v.targetId));
  return state.entries
    .filter(
      (e) =>
        isMovement(e) &&
        !voided.has(e.linkId) &&
        !cleared.has(e.id) &&
        e.date <= through &&
        e.postings.some((p) => p.accountId === a.id),
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}
export function protectsEntries(state: State, entries: Entry[]): boolean {
  return activeReconciliations(state).some((r) =>
    entries.some(
      (e) => r.entryIds.includes(e.id) && e.postings.some((p) => p.accountId === r.accountId),
    ),
  );
}
export function applyReconciliationCommand(
  state: State,
  operationId: string,
  type: string,
  p: Record<string, unknown>,
): void {
  const recordedAt = timestamp(p.recordedAt);
  if (type === "reconcile") {
    const a = paymentAccount(state, p.accountId),
      through = validDate(p.through),
      start = statementStart(state, a);
    check(
      through >= start.from,
      "The statement must end after the previous statement, or on/after the opening date.",
    );
    check(
      Array.isArray(p.entryIds) &&
        p.entryIds.length <= 100000 &&
        new Set(p.entryIds).size === p.entryIds.length,
      "Invalid cleared entry selection.",
    );
    const entries = statementEntries(state, a.id, through),
      entriesById = new Map(entries.map((e) => [e.id, e])),
      selected = p.entryIds.map((value) => {
        id(value);
        const e = entriesById.get(value);
        check(e, "A selected entry is missing, already cleared, voided, or outside the statement.");
        return e;
      });
    const ending = parseSignedMoney(text(p.endingBalance, "Statement ending balance", 30));
    const calculated =
      BigInt(start.cents) + selected.reduce((sum, e) => sum + paymentMovement(a, e), 0n);
    check(
      calculated === ending,
      "The cleared balance and statement ending balance must match before completing reconciliation.",
    );
    state.reconciliations.push({
      id: operationId,
      accountId: a.id,
      from: start.from,
      through,
      startingCents: start.cents,
      endingCents: ending.toString(),
      entryIds: p.entryIds as string[],
      recordedAt,
    });
  } else {
    check(type === "reconciliation-reopen", "Unknown reconciliation command.");
    const target = state.reconciliations.find((r) => r.id === p.reconciliationId);
    check(
      target && activeReconciliations(state, target.accountId).at(-1)?.id === target.id,
      "Reopen the latest completed statement for this account first.",
    );
    state.reconciliationReopens.push({
      id: operationId,
      reconciliationId: target.id,
      reason: text(p.reason, "Reopen reason", 500),
      recordedAt,
    });
  }
}

export function validateReconciliationHistory(state: State): void {
  const reconciliations = new Map(state.reconciliations.map((r) => [r.id, r]));
  const reopens = new Map(state.reconciliationReopens.map((r) => [r.id, r]));
  const operationIds = new Set(state.operations.map((o) => o.id));
  check(
    new Set(state.reconciliationReopens.map((r) => r.reconciliationId)).size ===
      state.reconciliationReopens.length,
    "A statement was reopened more than once.",
  );
  for (const r of state.reconciliations) {
    id(r.id);
    id(r.accountId);
    paymentAccount(state, r.accountId);
    validDate(r.from);
    validDate(r.through);
    signedCents(r.startingCents);
    signedCents(r.endingCents);
    timestamp(r.recordedAt);
    check(
      Array.isArray(r.entryIds) &&
        r.entryIds.length <= 100000 &&
        new Set(r.entryIds).size === r.entryIds.length,
      "Invalid cleared entry selection.",
    );
    r.entryIds.forEach(id);
    check(operationIds.has(r.id), "Missing reconciliation operation.");
  }
  for (const r of state.reconciliationReopens) {
    id(r.id);
    id(r.reconciliationId);
    text(r.reason, "Reopen reason", 500);
    timestamp(r.recordedAt);
    check(operationIds.has(r.id), "Missing reopen operation.");
  }
  const active = new Map<string, Reconciliation[]>(),
    clearedByAccount = new Map<string, Set<string>>(),
    payments = paymentAccounts(state),
    paymentAccountIds = new Set(payments.map((a) => a.id)),
    openings = new Map(
      payments.map((a) => [a.id, { date: a.openingDate!, cents: a.openingCents! }]),
    );
  const initialIds = payments.filter((a) => !a.id.includes(".account.")).map((a) => a.id);
  const created = new Set(initialIds),
    seen = new Set<string>(),
    canceled = new Set<string>();
  const changes = new Map(state.accountChanges.map((c) => [c.id, c]));
  const voids = new Map(state.voids.map((v) => [v.id, v]));
  const entryMap = new Map(state.entries.map((e) => [e.id, e]));
  const movementsByLink = new Map<string, Entry[]>();
  for (const e of state.entries) {
    if (!isMovement(e)) continue;
    const list = movementsByLink.get(e.linkId) ?? [];
    list.push(e);
    movementsByLink.set(e.linkId, list);
  }
  for (const o of state.operations) {
    const change = changes.get(o.id),
      reversal = voids.get(o.id),
      reconciliation = reconciliations.get(o.id),
      reopen = reopens.get(o.id);
    if (change?.type === "create") created.add(change.accountId);
    if (change?.type === "opening") {
      check(
        !active.get(change.accountId)?.length,
        "Reopen completed statements before correcting this opening balance.",
      );
      openings.set(change.accountId, { date: change.date, cents: change.cents });
    }
    for (const e of movementsByLink.get(o.id) ?? [])
      for (const p of e.postings)
        if (paymentAccountIds.has(p.accountId))
          check(created.has(p.accountId), "A transaction precedes its account creation.");
    if (reversal) {
      const originals = movementsByLink.get(reversal.targetId) ?? [];
      for (const e of originals)
        for (const p of e.postings)
          check(
            !clearedByAccount.get(p.accountId)?.has(e.id),
            "Reopen the reconciled statement before voiding this record.",
          );
      canceled.add(reversal.targetId);
    }
    if (reconciliation) {
      const r = reconciliation,
        a = paymentAccount(state, r.accountId),
        previous = active.get(a.id)?.at(-1),
        opening = openings.get(a.id)!;
      check(created.has(a.id), "A reconciliation precedes its account creation.");
      const from = previous ? nextDate(previous.through) : opening.date,
        starting = previous ? previous.endingCents : opening.cents;
      check(
        r.from === from && r.through >= from && r.startingCents === starting,
        "Statement dates or starting balance do not match reconciliation history.",
      );
      let cleared = clearedByAccount.get(a.id);
      if (!cleared) {
        cleared = new Set<string>();
        clearedByAccount.set(a.id, cleared);
      }
      let calculated = BigInt(starting);
      for (const entryId of r.entryIds) {
        const e = entryMap.get(entryId);
        check(
          e &&
            isMovement(e) &&
            e.date <= r.through &&
            e.postings.some((p) => p.accountId === a.id) &&
            seen.has(e.linkId) &&
            !canceled.has(e.linkId) &&
            !cleared.has(entryId),
          "Invalid or previously cleared reconciliation entry.",
        );
        calculated += paymentMovement(a, e);
      }
      check(
        calculated.toString() === r.endingCents,
        "Reconciliation ending balance does not match cleared movements.",
      );
      for (const entryId of r.entryIds) cleared.add(entryId);
      const list = active.get(a.id) ?? [];
      list.push(r);
      active.set(a.id, list);
    }
    if (reopen) {
      const target = reconciliations.get(reopen.reconciliationId);
      check(
        target && seen.has(target.id) && active.get(target.accountId)?.at(-1)?.id === target.id,
        "Reopen history must reverse the latest completed statement first.",
      );
      active.get(target.accountId)!.pop();
      const cleared = clearedByAccount.get(target.accountId);
      if (cleared) for (const entryId of target.entryIds) cleared.delete(entryId);
    }
    seen.add(o.id);
  }
}

export interface ReconciliationCoverage {
  accountId: string;
  bookId: string;
  through: string;
  statementIds: string[];
  uncoveredMonths: string[];
  outstandingEntryIds: string[];
}
export function reconciliationCoverage(
  state: State,
  year: number,
  book = "all",
): ReconciliationCoverage[] {
  integer(year, 1, 9999);
  const prefix = String(year).padStart(4, "0"),
    through = `${prefix}-12-31`,
    yearStart = `${prefix}-01-01`;
  const openingDateByAccount = new Map<string, string>();
  for (const change of state.accountChanges)
    if (change.type === "opening") openingDateByAccount.set(change.accountId, change.date);
  const eligibleAccounts = paymentAccounts(state).filter((a) => {
    if (book !== "all" && a.bookId !== book) return false;
    const openDate = openingDateByAccount.get(a.id) ?? a.openingDate!;
    return openDate <= through;
  });
  if (!eligibleAccounts.length) return [];
  const accountIds = new Set(eligibleAccounts.map((a) => a.id));
  const statementsByAccount = new Map<string, Reconciliation[]>();
  const clearedByAccount = new Map<string, Set<string>>();
  for (const r of activeReconciliations(state)) {
    if (!accountIds.has(r.accountId)) continue;
    const list = statementsByAccount.get(r.accountId);
    if (list) list.push(r);
    else statementsByAccount.set(r.accountId, [r]);
    let cleared = clearedByAccount.get(r.accountId);
    if (!cleared) {
      cleared = new Set();
      clearedByAccount.set(r.accountId, cleared);
    }
    for (const entryId of r.entryIds) cleared.add(entryId);
  }
  const voided = voidedSet(state);
  const outstandingByAccount = new Map<string, Entry[]>();
  for (const e of state.entries) {
    if (!isMovement(e) || voided.has(e.linkId) || e.date > through) continue;
    const seen = new Set<string>();
    for (const p of e.postings) {
      if (!accountIds.has(p.accountId) || seen.has(p.accountId)) continue;
      seen.add(p.accountId);
      if (clearedByAccount.get(p.accountId)?.has(e.id)) continue;
      const list = outstandingByAccount.get(p.accountId);
      if (list) list.push(e);
      else outstandingByAccount.set(p.accountId, [e]);
    }
  }
  return eligibleAccounts.map((a) => {
    const statements = statementsByAccount.get(a.id) ?? [],
      uncoveredMonths: string[] = [],
      opening = openingDateByAccount.get(a.id) ?? a.openingDate!;
    const sortedStatements = [...statements].sort((x, y) => x.from.localeCompare(y.from));
    for (let month = 1; month <= 12; month++) {
      const start = `${prefix}-${String(month).padStart(2, "0")}-01`,
        day = new Date(`${start}T00:00:00Z`);
      day.setUTCMonth(day.getUTCMonth() + 1);
      day.setUTCDate(0);
      const end = day.toISOString().slice(0, 10);
      if (opening > end) continue;
      let cursor = opening > start ? opening : start;
      for (const r of sortedStatements) {
        if (r.from > cursor || r.through < cursor) continue;
        const next = new Date(`${r.through}T00:00:00Z`);
        next.setUTCDate(next.getUTCDate() + 1);
        cursor = next.toISOString().slice(0, 10);
      }
      if (cursor <= end) uncoveredMonths.push(start.slice(0, 7));
    }
    const outstanding = (outstandingByAccount.get(a.id) ?? []).sort(
      (x, y) => x.date.localeCompare(y.date) || x.id.localeCompare(y.id),
    );
    return {
      accountId: a.id,
      bookId: a.bookId,
      through:
        statements
          .filter((r) => r.from <= through)
          .map((r) => r.through)
          .sort()
          .at(-1) ?? "",
      statementIds: statements
        .filter((r) => r.from <= through && r.through >= yearStart)
        .map((r) => r.id),
      uncoveredMonths,
      outstandingEntryIds: outstanding.map((e) => e.id),
    };
  });
}

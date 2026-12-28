import { accountBalances, type State } from "./domain.js";
import { openingFor, paymentAccounts } from "./accounts.js";
import { unresolvedImportCounts } from "./imports.js";
import { monthEnd } from "./period-close.js";
import { activeReconciliations } from "./reconciliation.js";
import {
  filterTransactions,
  transactionEffects,
  transactionEffectTotals,
  transactionRecords,
} from "./transactions.js";
import { workspaceData } from "./workspace.js";

const MOVEMENT_KINDS = new Set([
  "purchase",
  "income",
  "repayment",
  "transfer",
  "household",
  "portfolio",
]);

/** Derived review aids only; acknowledgments and financial history remain unchanged. */
export function monthlyReviewSummary(state: State, book: string, month: string) {
  const from = `${month}-01`,
    through = monthEnd(month),
    rows = filterTransactions(state, transactionRecords(state), {
      book,
      from,
      through,
      activity: "all",
    }),
    counts = unresolvedImportCounts(state, { from, through }),
    pendingByAccount = new Map<string, number>();
  for (const batch of state.imports) {
    pendingByAccount.set(
      batch.accountId,
      (pendingByAccount.get(batch.accountId) ?? 0) + (counts.get(batch.id) ?? 0),
    );
  }
  const active = activeReconciliations(state),
    inbox = workspaceData(state).inbox.filter((i) => i.status === "new");
  const bookAccounts = paymentAccounts(state, book);
  const bookAccountIds = new Set(bookAccounts.map((a) => a.id));
  const balances = accountBalances(state, bookAccountIds, { through });
  const latestByAccount = new Map<string, (typeof active)[number]>();
  const clearedByAccount = new Map<string, Set<string>>();
  for (const r of active) {
    if (!bookAccountIds.has(r.accountId)) continue;
    latestByAccount.set(r.accountId, r);
    let set = clearedByAccount.get(r.accountId);
    if (!set) {
      set = new Set<string>();
      clearedByAccount.set(r.accountId, set);
    }
    for (const entryId of r.entryIds) set.add(entryId);
  }
  const voided = new Set(state.voids.map((v) => v.targetId));
  const unclearedByAccount = new Map<string, number>();
  for (const e of state.entries) {
    if (e.date < from || e.date > through || !MOVEMENT_KINDS.has(e.kind) || voided.has(e.linkId))
      continue;
    let counted: Set<string> | undefined;
    for (const p of e.postings) {
      if (!bookAccountIds.has(p.accountId)) continue;
      if (counted?.has(p.accountId)) continue;
      if (clearedByAccount.get(p.accountId)?.has(e.id)) continue;
      if (!counted) counted = new Set<string>();
      counted.add(p.accountId);
      unclearedByAccount.set(p.accountId, (unclearedByAccount.get(p.accountId) ?? 0) + 1);
    }
  }
  const accounts = bookAccounts.map((account) => {
    const openingDate = openingFor(state, account).date,
      latest = latestByAccount.get(account.id),
      coverage =
        openingDate > through
          ? "not-open"
          : latest && latest.through >= through
            ? "complete"
            : latest && latest.through >= from
              ? "partial"
              : "none";
    return {
      account,
      openingDate,
      balance: balances.get(account.id)!,
      coverage,
      coverageThrough: latest?.through,
      pendingImports: pendingByAccount.get(account.id) ?? 0,
      unclearedCount: unclearedByAccount.get(account.id) ?? 0,
    };
  });
  return {
    from,
    through,
    activeCount: rows.filter((r) => !r.voided).length,
    voidedCount: rows.filter((r) => r.voided).length,
    totals: transactionEffectTotals(transactionEffects(state, rows, { book })),
    accounts,
    pendingImports: accounts.reduce((n, a) => n + a.pendingImports, 0),
    inboxCount: inbox.filter((i) => i.bookId === book).length,
    unassignedInboxCount: inbox.filter((i) => !i.bookId).length,
  };
}

export function adjacentReviewMonth(month: string, offset: -1 | 1): string | undefined {
  monthEnd(month);
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1 + offset;
  if (index < 0 || index >= 10000 * 12) return;
  return `${String(Math.floor(index / 12)).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}`;
}

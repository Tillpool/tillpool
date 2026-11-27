import { accountBalance, type State } from "./domain.js";
import { openingFor, paymentAccounts } from "./accounts.js";
import { importDecisions, rowStatus } from "./imports.js";
import { monthEnd } from "./period-close.js";
import { activeReconciliations, statementEntries } from "./reconciliation.js";
import {
  filterTransactions,
  transactionEffects,
  transactionEffectTotals,
  transactionRecords,
} from "./transactions.js";
import { workspaceData } from "./workspace.js";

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
    decisions = importDecisions(state),
    pendingByAccount = new Map<string, number>();
  for (const batch of state.imports) {
    if (state.accounts.find((a) => a.id === batch.accountId)?.bookId !== book) continue;
    for (const row of batch.rows) {
      const date = row.date || batch.recordedAt.slice(0, 10);
      if (
        date >= from &&
        date <= through &&
        !["linked", "posted", "skipped"].includes(rowStatus(state, batch, row, decisions).kind)
      )
        pendingByAccount.set(batch.accountId, (pendingByAccount.get(batch.accountId) ?? 0) + 1);
    }
  }
  const active = activeReconciliations(state),
    inbox = workspaceData(state).inbox.filter((i) => i.status === "new");
  const accounts = paymentAccounts(state, book).map((account) => {
    const openingDate = openingFor(state, account).date,
      latest = active.filter((r) => r.accountId === account.id).at(-1),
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
      balance: accountBalance(state, account.id, { through }),
      coverage,
      coverageThrough: latest?.through,
      pendingImports: pendingByAccount.get(account.id) ?? 0,
      unclearedCount: statementEntries(state, account.id, through).filter((e) => e.date >= from)
        .length,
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

import type { State } from "./domain.js";
import { parseMoney } from "./money.js";
import { invoiceBalances, portfolioData } from "./portfolio.js";
import { refunds } from "./returns-finance.js";
import { validDate } from "./validation.js";

export type InvoiceStatus = "open" | "part-paid" | "overdue" | "paid" | "cancelled";

/** Current invoice configuration and linked receipts; this is not a historical ledger report. */
export function invoiceReview(state: State, asOf: string, bookId = "") {
  return reviewBalances(invoiceBalances(state), asOf, bookId);
}

export function reviewBalances(
  balances: ReturnType<typeof invoiceBalances>,
  asOf: string,
  bookId: string,
) {
  validDate(asOf);
  const day = Date.parse(`${asOf}T00:00:00Z`);
  const rows = balances.invoices
    .filter((invoice) => !bookId || invoice.bookId === bookId)
    .map((invoice) => {
      const outstanding = balances.outstanding(invoice);
      const daysUntilDue = Math.round(
        (Date.parse(`${invoice.dueDate}T00:00:00Z`) - day) / 86400000,
      );
      const status: InvoiceStatus =
        invoice.status === "cancelled"
          ? "cancelled"
          : outstanding === 0n
            ? "paid"
            : daysUntilDue < 0
              ? "overdue"
              : outstanding < parseMoney(invoice.amount)
                ? "part-paid"
                : "open";
      return {
        invoice,
        outstanding,
        status,
        daysPastDue: outstanding > 0n && daysUntilDue < 0 ? -daysUntilDue : 0,
        dueSoon: outstanding > 0n && daysUntilDue >= 0 && daysUntilDue <= 30,
      };
    })
    .sort((a, b) => {
      const rank = (status: InvoiceStatus) =>
        status === "cancelled" ? 2 : status === "paid" ? 1 : 0;
      return (
        rank(a.status) - rank(b.status) ||
        a.invoice.dueDate.localeCompare(b.invoice.dueDate) ||
        a.invoice.reference.localeCompare(b.invoice.reference) ||
        a.invoice.id.localeCompare(b.invoice.id)
      );
    });
  const unpaid = rows.filter((r) => r.outstanding > 0n),
    overdue = unpaid.filter((r) => r.status === "overdue"),
    dueSoon = unpaid.filter((r) => r.dueSoon);
  const total = (items: typeof rows) => items.reduce((sum, r) => sum + r.outstanding, 0n);
  return {
    rows,
    outstanding: total(unpaid),
    unpaidCount: unpaid.length,
    overdue: total(overdue),
    overdueCount: overdue.length,
    dueSoon: total(dueSoon),
    dueSoonCount: dueSoon.length,
  };
}

/** Keep voided receipts for link history, but never offer them for allocation. */
export function invoiceReceipts(
  state: State,
  data = portfolioData(state),
  balances = invoiceBalances(state, data),
) {
  const voided = new Set(state.voids.map((v) => v.targetId));
  const returned = new Map<string, bigint>();
  for (const refund of refunds(state)) {
    if (voided.has(refund.id)) continue;
    returned.set(
      refund.targetId,
      (returned.get(refund.targetId) ?? 0n) + parseMoney(refund.amount),
    );
  }
  return [
    ...state.incomes.map((i) => ({
      id: i.id,
      bookId: i.bookId,
      date: i.date,
      label: `${i.payer}${i.reference ? ` · ${i.reference}` : ""}`,
      kind: "income" as const,
      accountId: i.destinationAccountId,
      total: BigInt(i.grossCents) - (returned.get(i.id) ?? 0n),
    })),
    ...data.settlements.map((s) => ({
      id: s.id,
      bookId: s.bookId,
      date: s.date,
      label: `${s.payer}${s.reference ? ` · ${s.reference}` : ""}`,
      kind: "settlement" as const,
      accountId: s.accountId,
      total: parseMoney(s.gross) - parseMoney(s.refunds),
    })),
  ].map(({ total, ...receipt }) => {
    const remaining = total - balances.allocated(receipt.id);
    return {
      ...receipt,
      active: !voided.has(receipt.id),
      available: voided.has(receipt.id) || remaining < 0n ? 0n : remaining,
    };
  });
}

import type { State } from "./domain.js";
import { parseMoney } from "./money.js";
import { invoiceBalances } from "./portfolio.js";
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

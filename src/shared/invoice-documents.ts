import type { State } from "./domain.js";
import { decimal, money, parseMoney } from "./money.js";
import { portfolioData } from "./portfolio.js";
import { invoiceReview } from "./receivables.js";
import { check } from "./validation.js";

/** A current-record view, never a ledger mutation or historical as-of report. */
export function invoiceDocument(state: State, invoiceId: string, preparedDate: string) {
  const row = invoiceReview(state, preparedDate).rows.find((r) => r.invoice.id === invoiceId);
  check(row, "This invoice is no longer available. Reopen a current invoice.");
  const business = state.books.find((b) => b.id === row.invoice.bookId);
  check(business?.kind === "business", "The invoice business is unavailable.");
  const data = portfolioData(state);
  const payments = data.invoicePayments
    .filter((p) => p.invoiceId === invoiceId)
    .map((p) => {
      const source =
        state.incomes.find((i) => i.id === p.transactionId) ??
        data.settlements.find((s) => s.id === p.transactionId);
      const removed = state.voids.some((v) => v.targetId === p.id);
      const voided = state.voids.some((v) => v.targetId === p.transactionId);
      return {
        ...p,
        date: source?.date ?? "",
        reference: source?.reference ?? "",
        status: removed ? "Link removed" : voided ? "Receipt voided" : "Linked receipt",
        counted: !removed && !voided,
      };
    });
  return { ...row, business, payments, preparedDate, revision: state.revision };
}
export type InvoiceDocument = ReturnType<typeof invoiceDocument>;

export function invoiceReminder(doc: InvoiceDocument): string {
  check(
    doc.status !== "cancelled" && doc.outstanding > 0n,
    "Reminders are available only for invoices with an outstanding balance.",
  );
  return `Subject: Invoice ${doc.invoice.reference} — ${doc.business.name}\n\nHello ${doc.invoice.payer},\n\nOur current records show ${money(doc.outstanding)} USD outstanding on invoice ${doc.invoice.reference}, issued ${doc.invoice.issuedDate}, due ${doc.invoice.dueDate}. The original invoice amount was ${money(parseMoney(doc.invoice.amount))} USD.\n\nIf you have already paid, please share the payment date and reference so we can review our records. Please contact us to confirm payment arrangements or discuss any questions.\n\nThank you,\n${doc.business.name}\n\nPrepared ${doc.preparedDate} from current records.`;
}

// All record text is escaped, including title and attributes. No customer HTML is admitted.
export function escapeInvoiceHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
}
export function printableInvoice(doc: InvoiceDocument, stylesheetUrl: string): string {
  const e = escapeInvoiceHtml,
    i = doc.invoice;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Invoice ${e(i.reference)}</title><link rel="stylesheet" href="${e(stylesheetUrl)}"></head><body><main><header><div>Issued by</div><h2>${e(doc.business.name)}</h2><div>Business owner: ${e(doc.business.owner)}</div><h1>${doc.status === "paid" || doc.status === "cancelled" ? "Payment statement" : "Invoice / payment statement"}</h1><div>${e(i.reference)} · ${e(doc.status)}</div></header>
  <dl><div><dt>Bill to</dt><dd>${e(i.payer)}</dd></div><div><dt>Prepared from current records</dt><dd>${e(doc.preparedDate)}</dd></div><div><dt>Issued</dt><dd>${e(i.issuedDate)}</dd></div><div><dt>Due</dt><dd>${e(i.dueDate)}</dd></div><div><dt>Original amount (USD)</dt><dd>${money(parseMoney(i.amount))}</dd></div><div><dt>Outstanding (USD)</dt><dd class="balance">${money(doc.outstanding)}</dd></div></dl>
  ${doc.status === "cancelled" ? "<p>Cancelled invoice. No payment is requested. Retained links below are history, not a new payment request.</p>" : doc.status === "paid" ? "<p>Paid in full according to current linked receipts. No payment is requested.</p>" : "<p>Please contact the issuing business to confirm payment arrangements.</p>"}
  ${i.notes ? `<h2>Invoice notes</h2><pre>${e(i.notes)}</pre>` : ""}
  <h2>Payment history</h2>${doc.payments.length ? `<table><thead><tr><th>Date / reference</th><th>Allocated (USD)</th><th>Current link status</th></tr></thead><tbody>${doc.payments.map((p) => `<tr><td>${e(p.date)}<br>${e(p.reference)}<br>Receipt #${e(p.transactionId)}</td><td>${money(parseMoney(p.amount))}</td><td>${e(p.status)}</td></tr>`).join("")}</tbody></table>` : "<p>No recorded payment links.</p>"}
  <footer>Current record statement · revision ${doc.revision}. Only active links to active receipts reduce the balance. Removed links and voided receipts remain visible. This document does not record income or confirm bank clearance.</footer></main></body></html>`;
}

export interface InvoiceLineItem {
  description: string;
  quantity: string;
  unitPrice: string;
}
/** Integer quantities and bounded exact cents; output still needs explicit application/save. */
export function composeInvoiceItems(items: InvoiceLineItem[]) {
  check(items.length > 0 && items.length <= 50, "Enter between 1 and 50 items.");
  let total = 0n;
  const lines = items.map((item) => {
    check(
      item.description.trim().length > 0 &&
        item.description.length <= 200 &&
        !/[\r\n]/.test(item.description),
      "Each item needs a single-line description of at most 200 characters.",
    );
    check(
      /^[1-9]\d{0,5}$/.test(item.quantity),
      "Quantity must be a whole number from 1 to 999999.",
    );
    const price = parseMoney(item.unitPrice),
      amount = price * BigInt(item.quantity);
    total += amount;
    check(total <= 99999999999999n, "Item total exceeds the maximum invoice amount.");
    return `${item.description.trim()} — ${item.quantity} × ${money(price)} = ${money(amount)} USD`;
  });
  check(total > 0n, "The invoice total must be greater than zero.");
  const notes = `Items:\n${lines.join("\n")}\nTotal: ${money(total)} USD`;
  check(
    notes.length <= 2000,
    "Itemized notes exceed 2000 characters. Shorten descriptions or remove items before applying.",
  );
  return { amount: decimal(total), notes };
}

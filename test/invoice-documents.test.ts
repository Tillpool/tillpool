import assert from "node:assert/strict";
import { test } from "node:test";
import { applyCommand, createState, type State } from "../src/shared/domain.js";
import type { PortfolioCommand, PortfolioValues } from "../src/shared/portfolio.js";
import {
  composeInvoiceItems,
  invoiceDocument,
  invoiceReminder,
  printableInvoice,
} from "../src/shared/invoice-documents.js";

function change<K extends keyof PortfolioValues>(s: State, kind: K, value: PortfolioValues[K]) {
  return applyCommand(s, {
    id: kind === "invoice-payment" ? value.id : `config-${s.revision}`,
    expectedRevision: s.revision,
    type: "portfolio-change",
    payload: { kind, value },
  } as PortfolioCommand);
}
function fixture() {
  let s = createState(
    {
      name: "Synthetic",
      mainBalance: "0",
      mainCardBalance: "0",
      people: [],
      businesses: [{ name: "Studio <&>", owner: "Owner", balance: "0", cardBalance: "0" }],
    },
    "invoice-doc-test",
    "2026-01-01T00:00:00.000Z",
  );
  s = change(s, "invoice", {
    id: "invoice",
    bookId: "business-a",
    reference: 'INV <script>"&',
    payer: "Customer </pre><img src=x onerror=alert(1)>",
    issuedDate: "2026-01-01",
    dueDate: "2026-02-01",
    amount: "100.01",
    status: "open",
    notes: "First line\n<script>alert('x')</script>",
  });
  s = applyCommand(s, {
    id: "income",
    expectedRevision: s.revision,
    type: "income",
    payload: {
      bookId: "business-a",
      date: "2026-01-10",
      payer: "Customer",
      category: "Services",
      channel: "Client invoice",
      reference: "receipt <&>",
      memo: "",
      gross: "40.01",
      fees: "0",
      destinationAccountId: "business-a.bank",
    },
  });
  return change(s, "invoice-payment", {
    id: "link",
    invoiceId: "invoice",
    transactionId: "income",
    amount: "40.01",
  });
}
function voidRecord(s: State, id: string) {
  return applyCommand(s, {
    id: `void-${id}`,
    expectedRevision: s.revision,
    type: "void",
    payload: {
      targetId: id,
      reason: "Synthetic correction",
      recordedAt: "2026-02-02T00:00:00.000Z",
    },
  });
}
test("print and reminder use current exact cents and escape all customer HTML without writing records", () => {
  const s = fixture(),
    before = structuredClone(s),
    doc = invoiceDocument(s, "invoice", "2026-02-02");
  assert.equal(doc.outstanding, 6000n);
  assert.equal(doc.status, "overdue");
  const html = printableInvoice(doc, "/assets/invoice-print.css"),
    draft = invoiceReminder(doc);
  assert.match(html, /Studio &lt;&amp;&gt;/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<script>|<img |onclick=/);
  assert.match(html, /<link rel="stylesheet" href="\/assets\/invoice-print.css">/);
  assert.doesNotMatch(html, /<style>/);
  assert.match(html, /\$60\.00/);
  assert.match(html, /receipt &lt;&amp;&gt;/);
  assert.match(draft, /\$60\.00 USD outstanding/);
  assert.match(draft, /\$100\.01 USD/);
  assert.ok(draft.includes("\n\nHello "));
  assert.match(draft, /Studio <&>/); // Plain text, not HTML.
  assert.deepEqual(s, before);
});
test("removed links and voided receipts remain visible but do not reduce the current balance", () => {
  for (const id of ["link", "income"]) {
    const s = voidRecord(fixture(), id),
      doc = invoiceDocument(s, "invoice", "2026-02-02");
    assert.equal(doc.outstanding, 10001n);
    assert.equal(doc.payments[0]?.counted, false);
    assert.equal(doc.payments[0]?.status, id === "link" ? "Link removed" : "Receipt voided");
    assert.match(invoiceReminder(doc), /\$100\.01 USD outstanding/);
    assert.match(printableInvoice(doc, "/assets/invoice-print.css"), /Receipt #income/);
  }
});
test("paid/cancelled statements request no payment and block reminders; current changes replace old facts", () => {
  let s = fixture();
  const original = invoiceDocument(s, "invoice", "2026-02-02").invoice;
  s = change(s, "invoice", {
    ...original,
    amount: "40.01",
    reference: "Updated",
    notes: "Current notes",
  });
  const paid = invoiceDocument(s, "invoice", "2026-02-02");
  assert.equal(paid.status, "paid");
  assert.match(printableInvoice(paid, "/assets/invoice-print.css"), /Paid in full/);
  assert.match(printableInvoice(paid, "/assets/invoice-print.css"), /Updated/);
  assert.throws(() => invoiceReminder(paid), /outstanding balance/);
  s = voidRecord(s, "link");
  s = change(s, "invoice", { ...paid.invoice, status: "cancelled" });
  const cancelled = invoiceDocument(s, "invoice", "2026-02-02");
  assert.equal(cancelled.outstanding, 0n);
  assert.equal(cancelled.payments.length, 1);
  assert.match(
    printableInvoice(cancelled, "/assets/invoice-print.css"),
    /Cancelled invoice. No payment is requested/,
  );
  assert.throws(() => invoiceReminder(cancelled), /outstanding balance/);
  assert.throws(() => invoiceDocument(s, "missing", "2026-02-02"), /no longer available/);
  assert.throws(() => invoiceDocument(s, "invoice", "2026-02-30"), /valid date/);
  assert.equal(invoiceDocument(s, "invoice", "2026-02-02").business.name, "Studio <&>");
});
test("line composer uses bounded integer quantities and exact cents without changing its inputs", () => {
  const items = [
      { description: "Service <&>", quantity: "3", unitPrice: "0.10" },
      { description: "Materials", quantity: "2", unitPrice: "1.01" },
    ],
    before = structuredClone(items);
  const result = composeInvoiceItems(items);
  assert.equal(result.amount, "2.32");
  assert.equal(result.notes.split("\n").length, 4);
  assert.match(result.notes, /3 × \$0\.10 = \$0\.30/);
  assert.deepEqual(items, before);
  for (const quantity of ["0", "-1", "1.5", "01", "1e3", "1000000", " 1"])
    assert.throws(() => composeInvoiceItems([{ ...items[0]!, quantity }]), /Quantity/);
  for (const unitPrice of ["0.001", "1e2", "-1", "1000000000000"])
    assert.throws(() => composeInvoiceItems([{ ...items[0]!, unitPrice }]));
  assert.throws(
    () => composeInvoiceItems([{ ...items[0]!, unitPrice: "999999999999.99", quantity: "2" }]),
    /maximum/,
  );
  assert.throws(
    () => composeInvoiceItems([{ ...items[0]!, description: "one\ntwo" }]),
    /single-line/,
  );
  assert.throws(() => composeInvoiceItems([{ ...items[0]!, unitPrice: "0" }]), /greater than zero/);
  assert.throws(() => composeInvoiceItems([]), /1 and 50/);
  assert.throws(() => composeInvoiceItems(Array.from({ length: 51 }, () => items[0]!)), /1 and 50/);
  assert.throws(
    () =>
      composeInvoiceItems(
        Array.from({ length: 20 }, () => ({ ...items[0]!, description: "x".repeat(200) })),
      ),
    /2000 characters/,
  );
});

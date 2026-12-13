import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyCommand,
  createState,
  validateState,
  accountBalance,
  type State,
  type Command,
} from "../src/shared/domain.js";
import {
  invoiceBalances,
  invoiceOutstanding,
  type PortfolioCommand,
  type PortfolioValues,
} from "../src/shared/portfolio.js";
import { invoiceReceipts, invoiceReview } from "../src/shared/receivables.js";
import { statementEntries } from "../src/shared/reconciliation.js";

function initial() {
  return createState(
    {
      name: "Household",

      mainBalance: "0",
      mainCardBalance: "0",
      people: [],
      businesses: Array.from({ length: 4 }, (_, i) => ({
        name: `Business ${i + 1}`,
        owner: "Alex & Sam",
        balance: "0",
        cardBalance: "0",
      })),
    },
    "review",
    "2026-01-01T00:00:00.000Z",
  );
}
function change<K extends keyof PortfolioValues>(s: State, kind: K, value: PortfolioValues[K]) {
  return applyCommand(s, {
    id: kind === "invoice-payment" ? value.id : `config-${s.revision}`,
    expectedRevision: s.revision,
    type: "portfolio-change",
    payload: { kind, value },
  } as PortfolioCommand);
}
function invoice(
  s: State,
  id: string,
  bookId: string,
  dueDate: string,
  amount: string,
  status: "open" | "cancelled" = "open",
) {
  return change(s, "invoice", {
    id,
    bookId,
    reference: id,
    payer: "Client",
    issuedDate: "2026-01-01",
    dueDate,
    amount,
    status,
    notes: "",
  });
}
function payment(s: State, invoiceId: string, bookId: string, amount: string) {
  const id = `receipt-${invoiceId}`;
  s = applyCommand(s, {
    id,
    expectedRevision: s.revision,
    type: "income",
    payload: {
      bookId,
      date: "2026-10-01",
      payer: "Client",
      category: "Services",
      channel: "Client invoice",
      reference: invoiceId,
      memo: "",
      gross: amount,
      fees: "0",
      destinationAccountId: `${bookId}.bank`,
    },
  });
  return change(s, "invoice-payment", {
    id: `link-${invoiceId}`,
    invoiceId,
    transactionId: id,
    amount,
  });
}
function fixture() {
  let s = initial();
  for (const [id, book, due, amount] of [
    ["late", "business-a", "2026-10-18", "100.01"],
    ["today", "business-b", "2026-10-19", "20.02"],
    ["day-30", "business-3", "2026-11-18", "30.03"],
    ["day-31", "business-4", "2026-11-19", "40.04"],
    ["paid", "business-4", "2026-10-01", "50"],
  ] as const)
    s = invoice(s, id, book, due, amount);
  s = invoice(s, "cancelled", "business-a", "2026-10-01", "999", "cancelled");
  s = payment(s, "late", "business-a", "40.01");
  return payment(s, "paid", "business-4", "50");
}

test("collection totals use remaining cents, include today and day 30, and exclude paid/cancelled invoices", () => {
  const s = fixture(),
    before = structuredClone(s);
  const review = invoiceReview(s, "2026-10-19");
  assert.equal(review.outstanding, 15009n);
  assert.equal(review.unpaidCount, 4);
  assert.equal(review.overdue, 6000n);
  assert.equal(review.overdueCount, 1);
  assert.equal(review.dueSoon, 5005n);
  assert.equal(review.dueSoonCount, 2);
  assert.deepEqual(
    review.rows.map((r) => [r.invoice.id, r.status]),
    [
      ["late", "overdue"],
      ["today", "open"],
      ["day-30", "open"],
      ["day-31", "open"],
      ["paid", "paid"],
      ["cancelled", "cancelled"],
    ],
  );
  assert.equal(review.rows[0]?.daysPastDue, 1);
  assert.deepEqual(s, before);
});
test("collection totals keep four business books separate and show empty household results", () => {
  const s = fixture();
  const review = invoiceReview(s, "2026-10-19", "business-4");
  assert.equal(review.outstanding, 4004n);
  assert.equal(review.unpaidCount, 1);
  assert.equal(review.overdueCount, 0);
  assert.equal(review.rows.length, 2);
  assert.equal(invoiceReview(s, "2026-10-19", "household").outstanding, 0n);
  assert.equal(invoiceReview(initial(), "2026-10-19").rows.length, 0);
});
test("voiding a linked receipt reopens the collection balance without treating it as another payment", () => {
  let s = fixture();
  s = applyCommand(s, {
    id: "void-receipt",
    expectedRevision: s.revision,
    type: "void",
    payload: {
      targetId: "receipt-late",
      reason: "Returned payment",
      recordedAt: "2026-10-19T12:00:00.000Z",
    },
  });
  const review = invoiceReview(s, "2026-10-19");
  assert.equal(review.outstanding, 19010n);
  assert.equal(review.overdue, 10001n);
  assert.equal(review.rows[0]?.status, "overdue");
});

test("removing an invoice payment link preserves cash and releases its allocation for another invoice", () => {
  let s = fixture();
  const entries = structuredClone(s.entries),
    incomes = structuredClone(s.incomes),
    cash = accountBalance(s, "business-a.bank");
  const unlink: Command = {
    id: "unlink-mistake",
    expectedRevision: s.revision,
    type: "void",
    payload: {
      targetId: "link-late",
      reason: "Linked to the wrong invoice",
      recordedAt: "2026-10-20T12:00:00.000Z",
    },
  };
  s = applyCommand(s, unlink);
  assert.deepEqual(s.entries, entries);
  assert.deepEqual(s.incomes, incomes);
  assert.equal(accountBalance(s, "business-a.bank"), cash);
  assert.equal(
    invoiceReview(s, "2026-10-20").rows.find((r) => r.invoice.id === "late")?.outstanding,
    10001n,
  );
  assert.deepEqual(applyCommand(s, unlink), s);
  assert.throws(
    () => applyCommand(s, { ...unlink, id: "unlink-again", expectedRevision: s.revision }),
    /active/,
  );
  s = invoice(s, "correct-invoice", "business-a", "2026-10-30", "40.01");
  s = change(s, "invoice-payment", {
    id: "correct-link",
    invoiceId: "correct-invoice",
    transactionId: "receipt-late",
    amount: "40.01",
  });
  assert.equal(
    invoiceReview(s, "2026-10-20").rows.find((r) => r.invoice.id === "correct-invoice")?.status,
    "paid",
  );
  assert.deepEqual(s.entries, entries);
  assert.deepEqual(validateState(JSON.parse(JSON.stringify(s))), s);
  const reordered = structuredClone(s);
  reordered.voids[0]!.targetId = "correct-link";
  assert.throws(() => validateState(reordered), /reference or order|allocation exceeds/);
  assert.throws(
    () =>
      applyCommand(s, {
        ...unlink,
        id: "void-invoice",
        expectedRevision: s.revision,
        payload: { ...unlink.payload, targetId: "late" },
      }),
    /active/,
  );
});

test("payment links can be removed after bank reconciliation without undoing the reconciled receipt", () => {
  let s = payment(
    invoice(initial(), "invoice", "business-a", "2026-10-30", "40.01"),
    "invoice",
    "business-a",
    "40.01",
  );
  const entries = statementEntries(s, "business-a.bank", "2026-10-31");
  s = applyCommand(s, {
    id: "statement",
    expectedRevision: s.revision,
    type: "reconcile",
    payload: {
      accountId: "business-a.bank",
      through: "2026-10-31",
      endingBalance: "40.01",
      entryIds: entries.map((e) => e.id),
      recordedAt: "2026-11-01T00:00:00.000Z",
    },
  });
  const before = structuredClone(s.entries);
  s = applyCommand(s, {
    id: "unlink-reconciled",
    expectedRevision: s.revision,
    type: "void",
    payload: {
      targetId: "link-invoice",
      reason: "Wrong invoice allocation",
      recordedAt: "2026-11-01T01:00:00.000Z",
    },
  });
  assert.deepEqual(s.entries, before);
  assert.equal(accountBalance(s, "business-a.bank"), 4001n);
  assert.equal(invoiceReview(s, "2026-11-01").outstanding, 4001n);
  assert.deepEqual(validateState(s), s);
  s = invoice(s, "invoice", "business-a", "2026-10-30", "40.01", "cancelled");
  assert.equal(invoiceReview(s, "2026-11-01").outstanding, 0n);
});
test("due status uses calendar days across leap day and daylight saving changes", () => {
  let s = invoice(initial(), "leap", "business-a", "2028-02-29", "1");
  s = payment(s, "leap", "business-a", "0.50");
  assert.equal(invoiceReview(s, "2028-02-29").rows[0]?.status, "part-paid");
  assert.equal(invoiceReview(s, "2028-03-01").rows[0]?.daysPastDue, 1);
  s = invoice(s, "dst", "business-b", "2026-03-08", "1");
  assert.equal(
    invoiceReview(s, "2026-03-09").rows.find((r) => r.invoice.id === "dst")?.daysPastDue,
    1,
  );
  assert.throws(() => invoiceReview(s, "2026-02-30"), /valid date/);
});

test("split receipts and relinks count exact cents once and retain inactive history", () => {
  let s = fixture();
  s = invoice(s, "second", "business-a", "2026-10-31", "40.01");
  const unlink = (id: string) => {
    s = applyCommand(s, {
      id: `void-${id}`,
      type: "void",
      expectedRevision: s.revision,
      payload: {
        targetId: id,
        reason: "Synthetic correction",
        recordedAt: "2026-10-21T12:00:00.000Z",
      },
    });
  };
  unlink("link-late");
  const link = (id: string, invoiceId: string, amount: string) =>
    change(s, "invoice-payment", { id, invoiceId, amount, transactionId: "receipt-late" });
  s = link("split-a", "late", "0.01");
  s = link("split-b", "second", "40");
  assert.throws(() => link("over", "second", "0.01"), /allocation exceeds/);
  const before = invoiceBalances(s);
  assert.equal(before.allocated("receipt-late"), 4001n);
  assert.equal(before.paid("late"), 1n);
  assert.equal(invoiceOutstanding(s, "late"), 10000n);
  assert.equal(invoiceOutstanding(s, "second"), 1n);
  assert.equal(invoiceOutstanding(s, "missing"), 0n);
  assert.deepEqual(
    before.history("late").map((p) => p.id),
    ["link-late", "split-a"],
  );
  unlink("receipt-late");
  const after = invoiceBalances(s);
  assert.equal(after.allocated("receipt-late"), 0n);
  assert.equal(after.paid("late"), 0n);
  assert.equal(after.paid("second"), 0n);
  assert.equal(after.allocated("receipt-paid"), 5000n);
  assert.deepEqual(after.history("late"), before.history("late"));
  assert.equal(before.allocated("receipt-late"), 4001n);
  assert.deepEqual(validateState(s), s);
});

test("receipt availability subtracts active returns and allocations and retains voided history", () => {
  let state = fixture();
  const receipt = () => invoiceReceipts(state).find((r) => r.id === "receipt-late")!;
  const voidRecord = (targetId: string) => {
    state = applyCommand(state, {
      id: `void-${targetId}`,
      type: "void",
      expectedRevision: state.revision,
      payload: { targetId, reason: "Correction", recordedAt: "2026-10-21T12:00:00.000Z" },
    });
  };
  assert.equal(receipt().available, 0n);
  voidRecord("link-late");
  assert.equal(receipt().available, 4001n);
  for (const id of ["return-a", "return-b"]) {
    state = applyCommand(state, {
      id,
      expectedRevision: state.revision,
      type: "finance-change",
      payload: {
        kind: "refund",
        value: {
          id,
          targetId: "receipt-late",
          date: "2026-10-05",
          amount: "1.03",
          accountId: "business-a.bank",
          reason: "Partial return",
        },
      },
    });
  }
  assert.equal(receipt().available, 3795n);
  voidRecord("return-a");
  assert.equal(receipt().available, 3898n);
  state = change(state, "invoice-payment", {
    id: "relink",
    invoiceId: "late",
    transactionId: "receipt-late",
    amount: "38.97",
  });
  assert.equal(receipt().available, 1n);
  voidRecord("relink");
  voidRecord("return-b");
  voidRecord("receipt-late");
  assert.equal(receipt().active, false);
  assert.equal(receipt().available, 0n);
  assert.deepEqual(validateState(state), state);
});

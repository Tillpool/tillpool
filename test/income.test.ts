import { test } from "node:test";
import assert from "node:assert/strict";
import {
  accountBalance,
  applyCommand,
  createState,
  validateState,
  type Command,
} from "../src/shared/domain.js";
import { decryptBackup, encryptBackup, makeReceipt } from "../src/shared/backup.js";

const initial = () =>
  createState(
    {
      people: ["Alex", "Sam"],
      businesses: [
        { name: "Studio", owner: "Alex", balance: "0", cardBalance: "0" },
        { name: "Shop", owner: "Sam", balance: "0", cardBalance: "0" },
      ],

      name: "Income test",

      mainBalance: "0",
      mainCardBalance: "0",
    },
    "income-test",
    "2026-10-12T12:00:00Z",
  );
const payment = (revision = 1, id = "payment-1"): Extract<Command, { type: "income" }> => ({
  id,
  expectedRevision: revision,
  type: "income",
  payload: {
    bookId: "business-a",
    date: "2026-10-12",
    payer: "Client",
    category: "Services",
    channel: "Client invoice",
    reference: "invoice-123",
    memo: "Paid invoice",
    gross: "100.00",
    fees: "5.00",
    destinationAccountId: "business-a.bank",
  },
});
test("income keeps gross revenue, fee expense and net checking deposit distinct", () => {
  const state = applyCommand(initial(), payment());
  assert.equal(accountBalance(state, "business-a.income"), 10000n);
  assert.equal(accountBalance(state, "business-a.expense"), 500n);
  assert.equal(accountBalance(state, "business-a.bank"), 9500n);
  assert.equal(accountBalance(state, "household.bank"), 0n);
  assert.equal(accountBalance(state, "business-a.owner-due"), 0n);
  assert.deepEqual(state.entries[0]?.postings, [
    { accountId: "business-a.bank", side: "debit", cents: "9500" },
    { accountId: "business-a.expense", side: "debit", cents: "500" },
    { accountId: "business-a.income", side: "credit", cents: "10000" },
  ]);
});
test("fee-free partner income and separate owners do not borrow another book's bank", () => {
  const command = payment();
  Object.assign(command.payload, {
    bookId: "business-b",
    gross: "0.01",
    fees: "0",
    category: "Product sales",
    channel: "Etsy",
    destinationAccountId: "business-b.bank",
  });
  const state = applyCommand(initial(), command);
  assert.equal(state.entries[0]?.postings.length, 2);
  assert.equal(accountBalance(state, "business-b.bank"), 1n);
  assert.equal(accountBalance(state, "business-a.income"), 0n);
  assert.equal(accountBalance(state, "business-b.income"), 1n);
});
test("income retries do not duplicate deposits; repeated invoice references can represent partial payments", () => {
  const original = payment(),
    first = applyCommand(initial(), original);
  assert.deepEqual(applyCommand(first, original), first);
  const altered = structuredClone(original);
  altered.payload.fees = "6.00";
  assert.throws(() => applyCommand(first, altered), /reused/);
  assert.throws(() => applyCommand(first, payment(1, "stale-payment")), /Records changed/);
  const second = applyCommand(first, payment(2, "second-partial-payment"));
  assert.equal(second.incomes.length, 2);
  assert.equal(accountBalance(second, "business-a.bank"), 19000n);
});
test("invalid income allocations, destinations, dates and classification cannot post", () => {
  for (const change of [
    { gross: "0" },
    { gross: "1.001" },
    { fees: "-1" },
    { fees: "100.00" },
    { fees: "100.01" },
    { destinationAccountId: "household.bank" },
    { destinationAccountId: "business-b.bank" },
    { date: "2026-02-30" },
    { category: "Loan proceeds" },
    { channel: "Unknown source" },
  ]) {
    const command = payment();
    Object.assign(command.payload, change);
    const input = initial();
    assert.throws(() => applyCommand(input, command));
    assert.equal(input.incomes.length, 0);
  }
});
test("repayment funded by earned income changes no income or expense total", () => {
  let state = applyCommand(initial(), {
    id: "expense",
    expectedRevision: 1,
    type: "purchase",
    payload: {
      bookId: "business-a",
      date: "2026-10-12",
      payee: "Hosting",
      memo: "",
      category: "Software subscriptions",
      total: "80",
      businessPercent: "100",
      fundingAccountId: "household.bank",
    },
  });
  state = applyCommand(state, payment(2));
  state = applyCommand(state, {
    id: "repay",
    expectedRevision: 3,
    type: "repayment",
    payload: {
      purchaseId: "expense",
      date: "2026-10-12",
      amount: "80",
      destinationAccountId: "household.bank",
    },
  });
  assert.equal(accountBalance(state, "business-a.income"), 10000n);
  assert.equal(accountBalance(state, "business-a.expense"), 8500n);
  assert.equal(accountBalance(state, "business-a.bank"), 1500n);
  assert.equal(accountBalance(state, "business-a.owner-due"), 0n);
});
test("restore rejects inconsistent income measures, missing entries and balanced but incorrect postings", () => {
  const state = applyCommand(initial(), payment()),
    amounts = structuredClone(state),
    entries = structuredClone(state),
    missing = structuredClone(state);
  amounts.incomes[0]!.netCents = "9400";
  assert.throws(() => validateState(amounts), /inconsistent/);
  entries.entries[0]!.postings[0]!.cents = "9400";
  entries.entries[0]!.postings[1]!.cents = "600";
  assert.throws(() => validateState(entries), /does not match/);
  missing.entries.pop();
  assert.throws(() => validateState(missing), /Incomplete/);
});
test("income evidence survives encrypted backup and restore byte for byte", async () => {
  const command = payment();
  command.payload.receipt = await makeReceipt(
    {
      name: "paid-invoice.txt",
      type: "text/plain",
      arrayBuffer: async () =>
        new TextEncoder().encode("Synthetic $100 invoice, $5 fee, $95 deposited.").buffer,
    },
    "income-evidence",
  );
  const state = applyCommand(initial(), command);
  assert.deepEqual(
    await decryptBackup(
      await encryptBackup(state, "income backup passphrase"),
      "income backup passphrase",
    ),
    state,
  );
});

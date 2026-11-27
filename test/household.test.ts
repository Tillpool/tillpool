import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  createState,
  applyCommand,
  accountBalance,
  validateState,
  type Command,
  type State,
} from "../src/shared/domain.js";
import type { HouseholdCommand } from "../src/shared/household.js";
import { statementEntries } from "../src/shared/reconciliation.js";
import { encryptBackup, decryptBackup, makeReceipt } from "../src/shared/backup.js";
import { summaryCsv } from "../src/shared/reports.js";
import { SQLiteStore } from "../src/server/store.js";
const setup = {
  people: ["Alex", "Sam"],
  businesses: [
    { name: "Studio", owner: "Alex", balance: "0", cardBalance: "0" },
    { name: "Shop", owner: "Sam", balance: "0", cardBalance: "0" },
  ],

  name: "Household test",

  mainBalance: "1000",
  mainCardBalance: "0",
  openingDate: "2026-01-01",
};
const initial = () => createState(setup, "household-test", "2026-10-13T12:00:00Z");
const deposit = (
  revision = 1,
  id = "pay",
): Extract<HouseholdCommand, { type: "household-income" }> => ({
  id,
  expectedRevision: revision,
  type: "household-income",
  payload: {
    date: "2026-10-01",
    payer: "Employer",
    amount: "2500",
    category: "Take-home pay",
    recipient: "person-1",
    reference: "pay-123",
    memo: "Net bank deposit",
    destinationAccountId: "household.bank",
  },
});
const expense = (
  revision = 1,
  id = "groceries",
): Extract<HouseholdCommand, { type: "personal-expense" }> => ({
  id,
  expectedRevision: revision,
  type: "personal-expense",
  payload: {
    date: "2026-10-02",
    payee: "Grocer",
    amount: "125.40",
    category: "Groceries",
    memo: "",
    fundingAccountId: "household.card",
  },
});
const post = (s: State, command: Command) =>
  applyCommand(s, { ...command, expectedRevision: s.revision });
const voidRecord = (s: State, targetId: string) =>
  post(s, {
    id: `void-${targetId}`,
    expectedRevision: s.revision,
    type: "void",
    payload: { targetId, reason: "Entry mistake", recordedAt: "2026-10-13T12:00:00.000Z" },
  });

test("take-home pay and personal bank/card spending never affect either business or owner balances", () => {
  let s = applyCommand(initial(), deposit());
  s = post(s, expense());
  const bankExpense = expense(s.revision, "rent");
  Object.assign(bankExpense.payload, {
    fundingAccountId: "household.bank",
    category: "Housing",
    amount: "800",
  });
  s = post(s, bankExpense);
  assert.equal(accountBalance(s, "household.income"), 250000n);
  assert.equal(accountBalance(s, "household.bank"), 270000n);
  assert.equal(accountBalance(s, "household.card"), 12540n);
  assert.equal(accountBalance(s, "household.expense"), 92540n);
  for (const book of ["business-a", "business-b"])
    for (const suffix of ["income", "expense", "bank", "card", "owner-due", "draw"])
      assert.equal(accountBalance(s, `${book}.${suffix}`), 0n);
  assert.equal(accountBalance(s, "household.due.business-a"), 0n);
  assert.equal(s.entries.filter((e) => e.kind === "household").length, 3);
  assert.ok(s.entries.filter((e) => e.kind === "household").every((e) => e.bookId === "household"));
  assert.ok(
    summaryCsv(s, { from: "2026-10-01", through: "2026-10-31" }, "household").includes(
      '"2500.00","925.40","1574.60","2700.00","125.40",""',
    ),
  );
  assert.equal(accountBalance(s, "household.income", { from: "2026-10-02" }), 0n);
});

test("household transactions use named household accounts and reject cross-book funding and non-bank deposits", () => {
  let s = post(initial(), {
    id: "savings",
    expectedRevision: 1,
    type: "account-create",
    payload: {
      bookId: "household",
      name: "Savings",
      paymentType: "bank",
      openingDate: "2026-01-01",
      openingBalance: "100",
      recordedAt: "2026-10-13T12:00:00.000Z",
    },
  });
  const c = deposit(s.revision);
  c.payload.destinationAccountId = "household.account.savings";
  c.payload.category = "Interest";
  c.payload.recipient = "household";
  s = post(s, c);
  assert.equal(accountBalance(s, c.payload.destinationAccountId), 260000n);
  const original = initial();
  for (const change of [
    { destinationAccountId: "business-a.bank" },
    { destinationAccountId: "household.card" },
    { amount: "0" },
    { amount: "1.001" },
    { amount: "-1" },
    { category: "Services" },
    { recipient: "stranger" },
    { recipient: "household" },
    { date: "2026-02-30" },
  ]) {
    const bad = deposit();
    Object.assign(bad.payload, change);
    assert.throws(() => applyCommand(original, bad));
  }
  for (const change of [
    { fundingAccountId: "business-b.bank" },
    { fundingAccountId: "household.income" },
    { amount: "0" },
    { category: "Supplies" },
    { amount: "-1" },
  ]) {
    const bad = expense();
    Object.assign(bad.payload, change);
    assert.throws(() => applyCommand(original, bad));
  }
  assert.equal(original.revision, 1);
  assert.equal(original.householdTransactions.length, 0);
});

test("card payments and business reimbursements do not become household income or duplicate personal spending", () => {
  let s = post(initial(), deposit());
  s = post(s, expense());
  s = post(s, {
    id: "card-payment",
    expectedRevision: s.revision,
    type: "transfer",
    payload: {
      bookId: "household",
      type: "card-payment",
      date: "2026-10-03",
      amount: "125.40",
      memo: "",
    },
  });
  s = post(s, {
    id: "business-cost",
    expectedRevision: s.revision,
    type: "purchase",
    payload: {
      bookId: "business-a",
      date: "2026-10-04",
      payee: "Supplies",
      total: "100",
      businessPercent: "60",
      category: "Supplies",
      memo: "",
      fundingAccountId: "household.bank",
    },
  });
  s = post(s, {
    id: "reimbursement",
    expectedRevision: s.revision,
    type: "repayment",
    payload: {
      purchaseId: "business-cost",
      date: "2026-10-05",
      amount: "60",
      destinationAccountId: "household.bank",
    },
  });
  s = post(s, {
    id: "draw",
    expectedRevision: s.revision,
    type: "transfer",
    payload: {
      bookId: "business-b",
      type: "owner-withdrawal",
      date: "2026-10-06",
      amount: "50",
      memo: "",
    },
  });
  assert.equal(accountBalance(s, "household.income"), 250000n);
  assert.equal(accountBalance(s, "household.expense"), 16540n);
  assert.equal(accountBalance(s, "business-a.expense"), 6000n);
  assert.equal(accountBalance(s, "household.card"), 0n);
  assert.equal(accountBalance(s, "business-a.owner-due"), 0n);
});

test("household bank and card statements protect transactions until reopened; corrections restate the original period", () => {
  let s = post(initial(), deposit());
  s = post(s, expense());
  for (const [accountId, endingBalance] of [
    ["household.bank", "3500"],
    ["household.card", "125.40"],
  ]) {
    const entries = statementEntries(s, accountId!, "2026-10-31");
    assert.equal(entries.length, 1);
    s = post(s, {
      id: `statement-${accountId}`,
      expectedRevision: s.revision,
      type: "reconcile",
      payload: {
        accountId: accountId!,
        through: "2026-10-31",
        endingBalance: endingBalance!,
        entryIds: entries.map((e) => e.id),
        recordedAt: "2026-10-13T12:00:00.000Z",
      },
    });
  }
  assert.throws(() => voidRecord(s, "pay"), /Reopen/);
  assert.throws(() => voidRecord(s, "groceries"), /Reopen/);
  s = post(s, {
    id: "reopen-bank",
    expectedRevision: s.revision,
    type: "reconciliation-reopen",
    payload: {
      reconciliationId: "statement-household.bank",
      reason: "Payroll entry correction",
      recordedAt: "2026-10-13T12:00:00.000Z",
    },
  });
  s = voidRecord(s, "pay");
  assert.equal(accountBalance(s, "household.bank"), 100000n);
  assert.equal(
    accountBalance(s, "household.income", { from: "2026-10-01", through: "2026-10-01" }),
    0n,
  );
  assert.equal(s.householdTransactions.length, 2);
  assert.equal(statementEntries(s, "household.bank", "2026-10-31").length, 0);
});

test("household retry identity, stale writes, corrupted amounts/accounts/receipts/history are rejected", () => {
  const c = deposit();
  const s = applyCommand(initial(), c);
  assert.deepEqual(applyCommand(s, c), s);
  const changed = structuredClone(c);
  changed.payload.amount = "2501";
  assert.throws(() => applyCommand(s, changed), /reused/);
  assert.throws(() => applyCommand(s, expense()), /Records changed/);
  for (const mutate of [
    (v: State) => {
      v.householdTransactions[0]!.cents = "249999";
    },
    (v: State) => {
      const t = v.householdTransactions[0]!;
      if (t.type === "income") t.destinationAccountId = "business-a.bank";
    },
    (v: State) => {
      v.householdTransactions[0]!.receiptIds.push("missing");
    },
    (v: State) => {
      v.entries.pop();
    },
    (v: State) => {
      v.householdTransactions.push(structuredClone(v.householdTransactions[0]!));
    },
    (v: State) => {
      v.operations.pop();
    },
    (v: State) => {
      v.entries.find((e) => e.kind === "household")!.postings = [
        { accountId: "household.bank", side: "debit", cents: "250000" },
        { accountId: "household.equity", side: "credit", cents: "250000" },
      ];
    },
  ]) {
    const bad = structuredClone(s);
    mutate(bad);
    assert.throws(() => validateState(bad));
  }
});

test("household evidence and corrections survive SQLite restart and encrypted portable restore", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tillpool-household-"));
  let store = new SQLiteStore(join(dir, "ledger.sqlite"));
  try {
    const w = await store.create(setup);
    const c = deposit();
    c.payload.receipt = await makeReceipt(
      {
        name: "pay.txt",
        type: "text/plain",
        arrayBuffer: async () =>
          new TextEncoder().encode("Synthetic take-home pay deposit: $2500").buffer,
      },
      "pay-evidence",
    );
    let saved = await store.execute(w.slotId, c);
    saved = await store.execute(w.slotId, expense(saved.state.revision));
    assert.deepEqual(await store.execute(w.slotId, c), saved);
    saved = await store.execute(w.slotId, {
      id: "void-groceries",
      expectedRevision: saved.state.revision,
      type: "void",
      payload: {
        targetId: "groceries",
        reason: "Mistaken card entry",
        recordedAt: "2026-10-13T12:00:00.000Z",
      },
    });
    assert.equal(accountBalance(saved.state, "household.expense"), 0n);
    store.close();
    store = new SQLiteStore(join(dir, "ledger.sqlite"));
    assert.deepEqual(await store.load(), saved);
    const decoded = await decryptBackup(
      await encryptBackup(saved.state, "household portable passphrase"),
      "household portable passphrase",
    );
    assert.deepEqual(decoded, saved.state);
    const restored = await store.restore(decoded, saved.slotId, saved.state.revision);
    assert.notEqual(restored.slotId, saved.slotId);
    assert.equal(restored.state.receipts[0]!.data, c.payload.receipt.data);
    const bad = expense(restored.state.revision, "invalid-receipt");
    bad.payload.receipt = { ...c.payload.receipt, id: "bad-receipt", sha256: "0".repeat(64) };
    await assert.rejects(store.execute(restored.slotId, bad), /checksum/);
    assert.deepEqual(await store.load(), restored);
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("current household reads require the household collection without rewriting storage", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tillpool-household-current-"));
  const path = join(directory, "ledger.sqlite");
  const store = new SQLiteStore(path);
  const raw = new DatabaseSync(path);
  try {
    const w = await store.create(setup);
    const incomplete = JSON.parse(JSON.stringify(w.state));
    delete incomplete.householdTransactions;
    const before = JSON.stringify(incomplete);
    raw.prepare("UPDATE datasets SET state=? WHERE slot=?").run(before, w.slotId);
    await assert.rejects(store.load(), /Invalid householdTransactions collection/);
    await assert.rejects(
      store.execute(w.slotId, deposit()),
      /Invalid householdTransactions collection/,
    );
    assert.equal(
      raw.prepare("SELECT state FROM datasets WHERE slot=?").get(w.slotId)!.state,
      before,
    );
  } finally {
    raw.close();
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
});

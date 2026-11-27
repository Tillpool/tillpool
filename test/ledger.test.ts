import { test } from "node:test";
import assert from "node:assert/strict";
import {
  accountBalance,
  applyCommand,
  createState,
  parseMoney,
  validateState,
  type Command,
} from "../src/shared/domain.js";
import { decryptBackup, encryptBackup, makeReceipt } from "../src/shared/backup.js";

export const setup = {
  people: ["Alex", "Sam"],
  businesses: [
    { name: "Game studio", owner: "Alex", balance: "0", cardBalance: "0" },
    { name: "Craft shop", owner: "Sam", balance: "0", cardBalance: "0" },
  ],

  name: "Test household",

  mainBalance: "300.00",
  mainCardBalance: "0",
};
const initial = () => createState(setup, "test-dataset", "2026-10-12T12:00:00Z");
export const purchase = (revision = 1, id = "purchase-1"): Command => ({
  id,
  expectedRevision: revision,
  type: "purchase",
  payload: {
    bookId: "business-a",
    date: "2026-10-12",
    payee: "Hosting provider",
    memo: "Game server hosting",
    total: "80.00",
    businessPercent: "100",
    category: "Software subscriptions",
    fundingAccountId: "household.bank",
  },
});
function repayment(revision: number, amount: string, id = "repayment-1"): Command {
  return {
    id,
    expectedRevision: revision,
    type: "repayment",
    payload: {
      purchaseId: "purchase-1",
      date: "2026-10-12",
      amount,
      destinationAccountId: "household.bank",
    },
  };
}
test("household-funded expense and partial/full repayment leave exactly one business expense", () => {
  let state = applyCommand(initial(), purchase());
  assert.equal(accountBalance(state, "business-a.expense"), 8000n);
  assert.equal(accountBalance(state, "household.bank"), 22000n);
  assert.equal(accountBalance(state, "business-a.owner-due"), 8000n);
  assert.equal(accountBalance(state, "household.due.business-a"), 8000n);
  state = applyCommand(state, repayment(2, "30.00"));
  assert.equal(accountBalance(state, "business-a.owner-due"), 5000n);
  state = applyCommand(state, repayment(3, "50.00", "repayment-2"));
  assert.equal(accountBalance(state, "business-a.owner-due"), 0n);
  assert.equal(accountBalance(state, "household.bank"), 30000n);
  assert.equal(accountBalance(state, "business-a.bank"), -8000n);
  assert.equal(accountBalance(state, "business-a.expense"), 8000n);
});
test("mixed household credit-card purchase and card reimbursement", () => {
  const cmd = purchase();
  assert.equal(cmd.type, "purchase");
  if (cmd.type !== "purchase") return;
  cmd.payload.total = "100.01";
  cmd.payload.businessPercent = "60";
  cmd.payload.fundingAccountId = "household.card";
  let state = applyCommand(initial(), cmd);
  assert.equal(state.purchases[0]?.businessCents, "6001");
  assert.equal(state.purchases[0]?.personalCents, "4000");
  assert.equal(accountBalance(state, "household.card"), 10001n);
  assert.equal(accountBalance(state, "household.expense"), 4000n);
  const repay = repayment(2, "60.01");
  if (repay.type !== "repayment") return;
  repay.payload.destinationAccountId = "household.card";
  state = applyCommand(state, repay);
  assert.equal(accountBalance(state, "household.card"), 4000n);
  assert.equal(accountBalance(state, "business-a.expense"), 6001n);
});
test("business-funded personal share is owner use and never creates household receivable", () => {
  const cmd = purchase();
  if (cmd.type !== "purchase") return;
  cmd.payload.fundingAccountId = "business-a.card";
  cmd.payload.businessPercent = "75";
  const state = applyCommand(initial(), cmd);
  assert.equal(accountBalance(state, "business-a.expense"), 6000n);
  // Owner use reduces equity, whose normal balance is a credit.
  assert.equal(accountBalance(state, "business-a.draw"), -2000n);
  assert.equal(accountBalance(state, "business-a.card"), 8000n);
  assert.equal(accountBalance(state, "household.expense"), 2000n);
  assert.equal(accountBalance(state, "business-a.owner-due"), 0n);
  assert.throws(() => applyCommand(state, repayment(2, "1.00")), /no household-funded/);
});
test("same command retries are idempotent, mismatched retries and stale writes fail", () => {
  const original = initial(),
    cmd = purchase(),
    state = applyCommand(original, cmd);
  assert.equal(original.purchases.length, 0);
  assert.deepEqual(applyCommand(state, cmd), state);
  const changed = structuredClone(cmd);
  if (changed.type === "purchase") changed.payload.total = "81.00";
  assert.throws(() => applyCommand(state, changed), /reused/);
  assert.throws(() => applyCommand(state, purchase(1, "other-id")), /Records changed/);
  assert.throws(() => applyCommand(state, repayment(2, "80.01")), /outstanding/);
  assert.throws(() => applyCommand(state, repayment(2, "0")), /positive/);
});
test("invalid dates, decimal input, allocation, and other-business funding never post", () => {
  for (const value of ["1.001", "1e3", "-1", "NaN", "01", "$80", "1,000"])
    assert.throws(() => parseMoney(value));
  assert.equal(parseMoney("999999999999.99"), 99999999999999n);
  for (const change of [
    { date: "2026-02-30" },
    { businessPercent: "101" },
    { businessPercent: "0" },
    { fundingAccountId: "business-b.bank" },
    { total: "0" },
    { total: "0.01", businessPercent: "1" },
  ]) {
    const cmd = purchase();
    if (cmd.type !== "purchase") continue;
    Object.assign(cmd.payload, change);
    assert.throws(() => applyCommand(initial(), cmd));
  }
});
test("restore validation rejects balanced entries that disagree with transactions", () => {
  const state = applyCommand(initial(), purchase());
  const broken = structuredClone(state);
  const entry = broken.entries.find((e) => e.kind === "purchase");
  assert.ok(entry);
  for (const line of entry.postings) line.cents = "9000";
  assert.throws(() => validateState(broken), /does not match/);
  const missing = structuredClone(state);
  missing.entries.pop();
  assert.throws(() => validateState(missing), /Incomplete/);
  const reference = structuredClone(state);
  reference.purchases[0]!.repaidCents = "100";
  assert.throws(() => validateState(reference), /inconsistent/);
});
test("encrypted backups round-trip exact records and receipt bytes; bad passwords/tampering fail", async () => {
  const receipt = await makeReceipt(
    {
      name: "receipt.txt",
      type: "text/plain",
      arrayBuffer: async () => new TextEncoder().encode("Paid $80.00 for hosting").buffer,
    },
    "receipt-1",
  );
  const cmd = purchase();
  if (cmd.type !== "purchase") return;
  cmd.payload.receipt = receipt;
  const state = applyCommand(initial(), cmd),
    encrypted = await encryptBackup(state, "correct horse battery staple");
  assert.ok(!encrypted.includes("Hosting provider"));
  assert.deepEqual(await decryptBackup(encrypted, "correct horse battery staple"), state);
  await assert.rejects(decryptBackup(encrypted, "wrong password 123"), /Could not unlock/);
  const envelope = JSON.parse(encrypted);
  envelope.data = `${envelope.data[0] === "A" ? "B" : "A"}${envelope.data.slice(1)}`;
  await assert.rejects(
    decryptBackup(JSON.stringify(envelope), "correct horse battery staple"),
    /integrity/,
  );
  const damaged = structuredClone(state);
  damaged.receipts[0]!.sha256 = "0".repeat(64);
  await assert.rejects(encryptBackup(damaged, "correct horse battery staple"), /checksum/);
});

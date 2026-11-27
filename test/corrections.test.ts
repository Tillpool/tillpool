import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyCommand,
  accountBalance,
  validateState,
  type Command,
  type State,
} from "../src/shared/domain.js";
import { encryptBackup, decryptBackup } from "../src/shared/backup.js";
import { SQLiteStore } from "../src/server/store.js";

const fixture = async () =>
  validateState(JSON.parse(await readFile("test/fixtures/current-state.json", "utf8")));
const correction = (
  state: State,
  targetId: string,
  id = `void-${targetId}`,
): Extract<Command, { type: "void" }> => ({
  id,
  expectedRevision: state.revision,
  type: "void",
  payload: { targetId, reason: "Duplicate test entry", recordedAt: "2026-10-12T18:00:00.000Z" },
});

test("void income reverses gross, fees and net on its original date without removing evidence or entries", async () => {
  const original = await fixture();
  const command = correction(original, "v2-income");
  const state = applyCommand(original, command);
  assert.deepEqual(state.entries.slice(0, original.entries.length), original.entries);
  assert.deepEqual(state.incomes, original.incomes);
  assert.deepEqual(state.receipts, original.receipts);
  assert.equal(accountBalance(state, "business-a.income"), 0n);
  assert.equal(accountBalance(state, "business-a.expense"), 6000n);
  assert.equal(accountBalance(state, "business-a.bank"), -1000n);
  const reversed = state.entries.filter((e) => e.kind === "void");
  assert.equal(reversed.length, 1);
  assert.equal(reversed[0]?.date, "2026-10-12");
  assert.deepEqual(applyCommand(state, command), state);
  assert.throws(() => applyCommand(state, correction(state, "v2-income", "second-void")), /active/);
  assert.throws(
    () => applyCommand(state, { ...command, payload: { ...command.payload, reason: "Different" } }),
    /reused/,
  );
  assert.deepEqual(
    await decryptBackup(
      await encryptBackup(state, "correction test passphrase"),
      "correction test passphrase",
    ),
    state,
  );
});

test("repayment must be reversed first; both books and outstanding expense then return to their opening balances", async () => {
  const original = await fixture();
  const purchase = original.purchases[0]!;
  const repayment = original.repayments[0]!;
  assert.throws(
    () => applyCommand(original, correction(original, purchase.id)),
    /linked repayments/,
  );
  const withoutRepayment = applyCommand(original, correction(original, repayment.id));
  assert.equal(withoutRepayment.purchases[0]?.repaidCents, "0");
  assert.equal(accountBalance(withoutRepayment, "business-a.owner-due"), 6000n);
  assert.equal(accountBalance(withoutRepayment, "household.card"), 8000n);
  assert.equal(accountBalance(withoutRepayment, "business-a.bank"), 11500n);
  const state = applyCommand(withoutRepayment, correction(withoutRepayment, purchase.id));
  assert.equal(accountBalance(state, "business-a.owner-due"), 0n);
  assert.equal(accountBalance(state, "household.due.business-a"), 0n);
  assert.equal(accountBalance(state, "household.card"), 0n);
  assert.equal(accountBalance(state, "household.expense"), 0n);
  assert.equal(accountBalance(state, "business-a.expense"), 500n);
  assert.deepEqual(state.entries.slice(0, original.entries.length), original.entries);
  assert.deepEqual(state.receipts, original.receipts);
  assert.throws(
    () =>
      applyCommand(state, {
        id: "bad-repayment",
        expectedRevision: state.revision,
        type: "repayment",
        payload: {
          purchaseId: purchase.id,
          date: "2026-10-12",
          amount: "1",
          destinationAccountId: "household.bank",
        },
      }),
    /no household-funded/,
  );
});

test("a corrected repayment can be entered again without double counting its original", async () => {
  const original = await fixture(),
    repayment = original.repayments[0]!;
  let state = applyCommand(original, correction(original, repayment.id));
  state = applyCommand(state, {
    id: "new-repayment",
    expectedRevision: state.revision,
    type: "repayment",
    payload: {
      purchaseId: repayment.purchaseId,
      date: "2026-10-12",
      amount: "20",
      destinationAccountId: "household.bank",
    },
  });
  assert.equal(state.purchases[0]?.repaidCents, "2000");
  assert.equal(accountBalance(state, "business-a.owner-due"), 4000n);
  assert.equal(accountBalance(state, "household.due.business-a"), 4000n);
});

test("business-funded mixed expense reversal restores the draw, household spending and business card", async () => {
  const original = await fixture();
  const state = applyCommand(original, {
    id: "mixed",
    expectedRevision: original.revision,
    type: "purchase",
    payload: {
      bookId: "business-b",
      date: "2026-09-20",
      payee: "Shared supplies",
      memo: "",
      category: "Supplies",
      total: "80",
      businessPercent: "75",
      fundingAccountId: "business-b.card",
    },
  });
  const corrected = applyCommand(state, correction(state, "mixed"));
  for (const account of [
    "business-b.card",
    "business-b.draw",
    "business-b.expense",
    "household.expense",
    "household.equity",
  ])
    assert.equal(accountBalance(corrected, account), accountBalance(original, account));
});

test("invalid, stale, or corrupted reversals cannot change a valid workspace", async () => {
  const original = await fixture();
  for (const patch of [
    { targetId: "opening" },
    { targetId: "missing" },
    { reason: " " },
    { recordedAt: "2026-02-30T18:00:00.000Z" },
  ]) {
    const command = correction(original, "v2-income");
    Object.assign(command.payload, patch);
    assert.throws(() => applyCommand(original, command));
  }
  assert.throws(
    () => applyCommand(original, { ...correction(original, "v2-income"), expectedRevision: 1 }),
    /Records changed/,
  );
  const state = applyCommand(original, correction(original, "v2-income"));
  const missing = structuredClone(state);
  missing.entries.pop();
  assert.throws(() => validateState(missing), /Incomplete/);
  const wrongDate = structuredClone(state);
  wrongDate.entries.at(-1)!.date = "2026-10-11";
  assert.throws(() => validateState(wrongDate), /Posting history/);
  const ordered = structuredClone(state);
  const operation = ordered.operations.pop()!;
  ordered.operations.unshift(operation);
  assert.throws(() => validateState(ordered), /order/);
});

test("SQLite corrections persist, retry once, and survive portable restore without losing old records", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tillpool-void-"));
  const path = join(directory, "ledger.sqlite");
  let store = new SQLiteStore(path);
  try {
    const loaded = await store.restore(await fixture(), null, null);
    const command = correction(loaded.state, "v2-income");
    const corrected = await store.execute(loaded.slotId, command);
    assert.deepEqual(await store.execute(loaded.slotId, command), corrected);
    store.close();
    store = new SQLiteStore(path);
    assert.deepEqual(await store.load(), corrected);
    const restored = await store.restore(
      corrected.state,
      corrected.slotId,
      corrected.state.revision,
    );
    assert.notEqual(restored.slotId, corrected.slotId);
    assert.deepEqual(restored.state, corrected.state);
    await assert.rejects(store.execute(corrected.slotId, command), /workspace changed/);
  } finally {
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("restore rejects a history that temporarily over-repays even when its final balance is valid", async () => {
  let state = await fixture();
  const purchase = state.purchases[0]!,
    originalRepayment = state.repayments[0]!;
  const repay = (id: string, amount: string): Command => ({
    id,
    expectedRevision: state.revision,
    type: "repayment",
    payload: {
      purchaseId: purchase.id,
      date: "2026-10-12",
      amount,
      destinationAccountId: "household.bank",
    },
  });
  state = applyCommand(state, repay("complete-repayment", "50"));
  state = applyCommand(state, correction(state, originalRepayment.id));
  state = applyCommand(state, repay("replacement-repayment", "10"));
  assert.equal(state.purchases[0]?.repaidCents, "6000");
  const bad = structuredClone(state);
  const last = bad.operations.pop()!;
  bad.operations.splice(bad.operations.length - 1, 0, last);
  assert.throws(() => validateState(bad), /history exceeds/);
});

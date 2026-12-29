import { test } from "node:test";
import assert from "node:assert/strict";
import {
  accountBalance,
  applyCommand,
  createState,
  transferAccounts,
  transferPreview,
  validateState,
  type Command,
  type State,
  type TransferType,
} from "../src/shared/domain.js";
import { encryptBackup, decryptBackup } from "../src/shared/backup.js";
import { summaryCsv } from "../src/shared/reports.js";
import { SQLiteStore } from "../src/server/store.js";
const setup = {
  people: ["Alex", "Sam"],
  businesses: [
    { name: "Studio", owner: "Alex", balance: "0", cardBalance: "0" },
    { name: "Shop", owner: "Sam", balance: "0", cardBalance: "0" },
  ],

  name: "Transfer household",

  mainBalance: "0",
  mainCardBalance: "0",
};
const purchase = (): Command => ({
  id: "owner-paid-expense",
  expectedRevision: 1,
  type: "purchase",
  payload: {
    bookId: "business-a",
    date: "2026-10-12",
    payee: "Hosting",
    memo: "",
    total: "80",
    businessPercent: "100",
    category: "Software subscriptions",
    fundingAccountId: "household.bank",
  },
});

const balances = {
  ...setup,
  openingDate: "2026-01-01",
  mainBalance: "1000",
  mainCardBalance: "200",
  businesses: [
    { ...setup.businesses[0]!, balance: "300", cardBalance: "80" },
    { ...setup.businesses[1]!, balance: "100", cardBalance: "10" },
  ],
};
const initial = () => createState(balances, "transfer-test", "2026-10-13T12:00:00Z");
function transfer(
  state: State,
  type: TransferType,
  amount: string,
  bookId: "household" | "business-a" | "business-b" = "business-a",
  id = `movement-${state.revision}`,
): Extract<Command, { type: "transfer" }> {
  return {
    id,
    expectedRevision: state.revision,
    type: "transfer",
    payload: { bookId, type, amount, date: "2026-10-13", memo: "Test movement" },
  };
}
const net = (s: State) =>
  s.books.reduce(
    (sum, b) => sum + accountBalance(s, `${b.id}.bank`) - accountBalance(s, `${b.id}.card`),
    0n,
  );

test("all six opening balances use an explicit date and never create income or expenses", () => {
  const s = initial();
  assert.equal(s.openingDate, "2026-01-01");
  assert.equal(s.createdAt, "2026-10-13T12:00:00Z");
  assert.equal(s.entries.length, 6);
  assert.ok(s.entries.every((e) => e.date === "2026-01-01"));
  for (const [book, bank, card] of [
    ["household", 100000n, 20000n],
    ["business-a", 30000n, 8000n],
    ["business-b", 10000n, 1000n],
  ] as const) {
    assert.equal(accountBalance(s, `${book}.bank`, { through: "2025-12-31" }), 0n);
    assert.equal(accountBalance(s, `${book}.bank`, { through: "2026-01-01" }), bank);
    assert.equal(accountBalance(s, `${book}.card`), card);
    assert.equal(accountBalance(s, `${book}.expense`), 0n);
  }
  assert.equal(accountBalance(s, "business-a.income"), 0n);
  const wrong = structuredClone(s);
  wrong.entries.find((e) => e.bookId === "business-a")!.postings.reverse();
  assert.deepEqual(validateState(wrong), wrong); // Posting order has no monetary meaning.
  wrong.entries.find((e) => e.bookId === "business-a")!.postings[0]!.accountId =
    "business-a.income";
  assert.throws(() => validateState(wrong), /opening balance/);
  assert.equal(
    accountBalance(
      createState(
        {
          ...balances,
          businesses: [{ ...balances.businesses[0]!, cardBalance: "-1" }, balances.businesses[1]!],
        },
        "credit",
        s.createdAt,
      ),
      "business-a.card",
    ),
    -100n,
  );
  assert.throws(() => createState(balances, "bad-time", "invalid timestamp"));
});
test("owner funding and withdrawals preserve combined cash and do not repay an expense", () => {
  let s = applyCommand(initial(), purchase());
  const before = net(s);
  s = applyCommand(s, transfer(s, "owner-funding", "150.57"));
  assert.equal(accountBalance(s, "household.bank"), 76943n);
  assert.equal(accountBalance(s, "business-a.bank"), 45057n);
  assert.equal(accountBalance(s, "business-a.owner-due"), 8000n);
  assert.equal(accountBalance(s, "household.due.business-a"), 8000n);
  s = applyCommand(s, transfer(s, "owner-withdrawal", "25.12"));
  assert.equal(accountBalance(s, "household.bank"), 79455n);
  assert.equal(accountBalance(s, "business-a.bank"), 42545n);
  assert.equal(accountBalance(s, "business-a.draw"), -2512n);
  assert.equal(accountBalance(s, "business-a.expense"), 8000n);
  assert.equal(accountBalance(s, "business-a.income"), 0n);
  assert.equal(net(s), before);
  for (const t of s.transfers) assert.equal(s.entries.filter((e) => e.linkId === t.id).length, 2);
});
test("transfer previews match the posted bank and card balances, including credits, using the transfer date", () => {
  const state = initial();
  for (const type of ["owner-funding", "owner-withdrawal", "card-payment"] as const) {
    const command = transfer(state, type, "100.01");
    const { from, to } = transferAccounts(command.payload);
    const result = transferPreview(state, command.payload, 10001n);
    const saved = applyCommand(state, command);
    assert.equal(result.source, accountBalance(state, from));
    assert.equal(result.destination, accountBalance(state, to));
    assert.equal(result.after?.source, accountBalance(saved, from));
    assert.equal(result.after?.destination, accountBalance(saved, to));
    if (type === "card-payment") assert.equal(result.after?.destination, -2001n);
    const prior = { ...command.payload, date: "2026-10-12" };
    assert.deepEqual(transferPreview(saved, prior, 10001n), result);
    assert.equal(transferPreview(state, prior, null).after, null);
    assert.equal(transferPreview(state, prior, 0n).after, null);
    assert.throws(
      () => transferPreview(state, { ...prior, date: "2025-12-31" }, 100n),
      /accounts opened/,
    );
    assert.throws(() => transferPreview(state, { ...prior, date: "" }, 100n), /date/i);
  }
  assert.throws(
    () => transferPreview(state, transfer(state, "bank-transfer", "1").payload, 100n),
    /different accounts/,
  );
  assert.equal(state.transfers.length, 0);
});

test("card payments decrease both checking and debt exactly, including genuine overpayments", () => {
  for (const book of ["household", "business-a", "business-b"] as const) {
    const before = initial(),
      s = applyCommand(before, transfer(before, "card-payment", "100.01", book));
    for (const suffix of ["bank", "card"])
      assert.equal(
        accountBalance(s, `${book}.${suffix}`),
        accountBalance(before, `${book}.${suffix}`) - 10001n,
      );
    assert.equal(accountBalance(s, `${book}.expense`), 0n);
    assert.equal(net(s), net(before));
    assert.equal(s.entries.filter((e) => e.kind === "transfer").length, 1);
  }
});
test("invalid transfer types/books/amounts/dates leave records untouched; retries and conflicts are safe", () => {
  const before = initial(),
    cmd = transfer(before, "owner-funding", "15"),
    s = applyCommand(before, cmd);
  assert.deepEqual(applyCommand(s, cmd), s);
  assert.throws(
    () => applyCommand(s, { ...cmd, payload: { ...cmd.payload, amount: "16" } }),
    /reused/,
  );
  assert.throws(() => applyCommand(s, { ...cmd, id: "stale" }), /Records changed/);
  for (const changed of [
    { type: "loan" },
    { bookId: "household" },
    { bookId: "other" },
    { amount: "0" },
    { amount: "-1" },
    { amount: "1.001" },
    { date: "2026-02-30" },
  ])
    assert.throws(() =>
      applyCommand(before, { ...cmd, payload: { ...cmd.payload, ...changed } } as Command),
    );
  assert.equal(before.transfers.length, 0);
});
test("voids restore transfer balances in the original period without destroying history", () => {
  const before = initial();
  for (const type of ["owner-funding", "owner-withdrawal", "card-payment"] as const) {
    const cmd = transfer(before, type, "20"),
      posted = applyCommand(before, cmd);
    const reversed = applyCommand(posted, {
      id: "void-transfer",
      expectedRevision: posted.revision,
      type: "void",
      payload: {
        targetId: cmd.id,
        reason: "Mistaken amount",
        recordedAt: "2026-11-01T12:00:00.000Z",
      },
    });
    assert.deepEqual(reversed.transfers, posted.transfers);
    for (const a of before.accounts)
      assert.equal(
        accountBalance(reversed, a.id, { through: "2026-10-31" }),
        accountBalance(before, a.id),
      );
    assert.equal(summaryCsv(reversed, {}, "all"), summaryCsv(before, {}, "all"));
    const damaged = structuredClone(posted);
    damaged.transfers[0]!.cents = "2001";
    assert.throws(() => validateState(damaged), /does not match/);
    const missing = structuredClone(posted);
    missing.entries.pop();
    assert.throws(() => validateState(missing), /Incomplete/);
    const unlinked = structuredClone(posted);
    unlinked.operations = [];
    assert.throws(() => validateState(unlinked), /history/);
  }
});
test("current transfer commands save default routes while stored transfers require both endpoints", () => {
  const before = initial();
  for (const type of ["owner-funding", "owner-withdrawal", "card-payment"] as const) {
    const posted = applyCommand(before, transfer(before, type, "1.01"));
    assert.equal(typeof posted.transfers[0]!.fromAccountId, "string");
    assert.equal(typeof posted.transfers[0]!.toAccountId, "string");
    for (const key of ["fromAccountId", "toAccountId"] as const) {
      const incomplete = structuredClone(posted);
      delete (incomplete.transfers[0] as Partial<State["transfers"][number]>)[key];
      assert.throws(() => validateState(incomplete), /Invalid transfer account references/);
      assert.equal(Object.hasOwn(incomplete.transfers[0]!, key), false);
    }
  }
});

test("SQLite, encrypted backups and atomic restore carry opening balances and transfer history", async () => {
  const store = new SQLiteStore(":memory:");
  try {
    const w = await store.create(balances);
    const cmd = transfer(w.state, "owner-funding", "17.09", "business-b");
    const saved = await store.execute(w.slotId, cmd);
    assert.deepEqual(await store.execute(w.slotId, cmd), saved);
    const decoded = await decryptBackup(
      await encryptBackup(saved.state, "transfer test passphrase"),
      "transfer test passphrase",
    );
    assert.deepEqual(decoded, saved.state);
    const restored = await store.restore(decoded, saved.slotId, saved.state.revision);
    assert.deepEqual((await store.load())!.state, saved.state);
    await assert.rejects(
      store.execute(saved.slotId, transfer(saved.state, "card-payment", "1")),
      /workspace changed/,
    );
    assert.notEqual(restored.slotId, saved.slotId);
  } finally {
    store.close();
  }
});

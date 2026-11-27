import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createState,
  applyCommand,
  accountBalance,
  bookPaymentBalance,
  validateState,
  type Command,
  type State,
} from "../src/shared/domain.js";
import { openingFor, paymentAccounts } from "../src/shared/accounts.js";
import {
  statementEntries,
  statementStart,
  activeReconciliations,
} from "../src/shared/reconciliation.js";
import { encryptBackup, decryptBackup } from "../src/shared/backup.js";
import { SQLiteStore } from "../src/server/store.js";
import { summaryCsv } from "../src/shared/reports.js";
import { canonical } from "../src/shared/validation.js";

const recordedAt = "2026-10-13T12:00:00.000Z";
const setup = {
  people: ["Alex", "Sam"],
  businesses: [
    { name: "Studio", owner: "Alex", balance: "300", cardBalance: "80" },
    { name: "Shop", owner: "Sam", balance: "100", cardBalance: "10" },
  ],

  name: "Account test",

  openingDate: "2026-01-01",
  mainBalance: "1000",
  mainCardBalance: "200",
};
const initial = () => createState(setup, "account-test", recordedAt);
function command<T extends Command["type"]>(
  state: State,
  type: T,
  payload: Extract<Command, { type: T }>["payload"],
  id = `op-${state.revision}`,
): Extract<Command, { type: T }> {
  return { id, expectedRevision: state.revision, type, payload } as Extract<Command, { type: T }>;
}
function income(
  state: State,
  amount = "100",
  date = "2026-01-20",
  accountId = "business-a.bank",
): State {
  return applyCommand(
    state,
    command(state, "income", {
      bookId: "business-a",
      date,
      payer: "Client",
      category: "Services",
      channel: "Client invoice",
      reference: "",
      memo: "",
      gross: amount,
      fees: "5",
      destinationAccountId: accountId,
    }),
  );
}
function expense(state: State, accountId = "business-a.bank", date = "2026-01-21"): State {
  return applyCommand(
    state,
    command(state, "purchase", {
      bookId: "business-a",
      date,
      payee: "Supplies",
      category: "Supplies",
      memo: "",
      total: "80",
      businessPercent: "100",
      fundingAccountId: accountId,
    }),
  );
}
function close(
  state: State,
  accountId: string,
  through: string,
  endingBalance: string,
  entryIds = statementEntries(state, accountId, through).map((e) => e.id),
): State {
  return applyCommand(
    state,
    command(state, "reconcile", { accountId, through, endingBalance, entryIds, recordedAt }),
  );
}
function reopen(state: State, reconciliationId: string): State {
  return applyCommand(
    state,
    command(state, "reconciliation-reopen", {
      reconciliationId,
      reason: "Review statement",
      recordedAt,
    }),
  );
}

test("named additional accounts have signed openings, distinct identities and audited names", () => {
  let s = initial();
  s = applyCommand(
    s,
    command(
      s,
      "account-create",
      {
        bookId: "business-a",
        name: "Savings",
        paymentType: "bank",
        openingDate: "2026-01-05",
        openingBalance: "125.07",
        recordedAt,
      },
      "savings",
    ),
  );
  const a = s.accounts.find((a) => a.id === "business-a.account.savings")!;
  assert.equal(accountBalance(s, a.id, { through: "2026-01-04" }), 0n);
  assert.equal(accountBalance(s, a.id), 12507n);
  assert.equal(bookPaymentBalance(s, "business-a", "bank"), 42507n);
  assert.equal(accountBalance(s, "business-a.income"), 0n);
  assert.equal(paymentAccounts(s).length, 7);
  const before = s.entries;
  s = applyCommand(
    s,
    command(s, "account-rename", { accountId: a.id, name: "Tax savings", recordedAt }),
  );
  assert.deepEqual(s.entries, before);
  assert.equal(s.accountChanges.at(-1)?.type, "rename");
  assert.equal(s.accounts.find((a) => a.id === "business-a.account.savings")?.name, "Tax savings");
  const damaged = structuredClone(s);
  damaged.accounts.find((a) => a.name === "Tax savings")!.kind = "liability";
  assert.throws(() => validateState(damaged), /definition/);
  for (const paymentType of ["bank", "card"] as const) {
    s = applyCommand(
      s,
      command(s, "account-create", {
        bookId: "business-b",
        name: paymentType,
        paymentType,
        openingDate: "2026-01-01",
        openingBalance: "-12.34",
        recordedAt,
      }),
    );
    assert.equal(accountBalance(s, s.accountChanges.at(-1)!.accountId), -1234n);
  }
});
test("restore rejects accounts outside the household books, duplicate labels and malformed account history", () => {
  const s = initial();
  const created = applyCommand(
    s,
    command(
      s,
      "account-create",
      {
        bookId: "business-a",
        name: "Extra bank",
        paymentType: "bank",
        openingDate: "2026-01-01",
        openingBalance: "0",
        recordedAt,
      },
      "extra",
    ),
  );
  const unknown = structuredClone(created),
    a = unknown.accounts.at(-1)!,
    c = unknown.accountChanges[0]!;
  a.id = "unknown.account.extra";
  a.bookId = "unknown" as typeof a.bookId;
  assert.equal(c.type, "create");
  if (c.type === "create") {
    c.accountId = a.id;
    c.bookId = a.bookId;
  }
  assert.throws(() => validateState(unknown), /definition/);
  const duplicate = structuredClone(created),
    extra = duplicate.accounts.at(-1)!,
    record = duplicate.accountChanges[0]!;
  extra.name = extra.baseName = "Business checking";
  if (record.type === "create") record.name = extra.name;
  assert.throws(() => validateState(duplicate), /Duplicate/);
  const malformed = { ...created, accountChanges: [null] };
  assert.throws(() => validateState(malformed), /Expected a record/);
});
test("new accounts work in income, expense, owner funding, bank transfers and repayments", () => {
  let s = initial();
  s = applyCommand(
    s,
    command(
      s,
      "account-create",
      {
        bookId: "business-a",
        name: "Savings",
        paymentType: "bank",
        openingDate: "2026-01-01",
        openingBalance: "0",
        recordedAt,
      },
      "savings",
    ),
  );
  const accountId = "business-a.account.savings";
  s = income(s, "100", "2026-01-20", accountId);
  s = expense(s, accountId);
  assert.equal(accountBalance(s, accountId), 1500n);
  s = applyCommand(
    s,
    command(s, "transfer", {
      bookId: "business-a",
      type: "bank-transfer",
      date: "2026-01-22",
      amount: "10",
      memo: "",
      fromAccountId: "business-a.bank",
      toAccountId: accountId,
    }),
  );
  assert.equal(accountBalance(s, accountId), 2500n);
  assert.equal(bookPaymentBalance(s, "business-a", "bank"), 31500n);
  s = applyCommand(
    s,
    command(s, "transfer", {
      bookId: "business-a",
      type: "owner-funding",
      date: "2026-01-22",
      amount: "100",
      memo: "",
      fromAccountId: "household.bank",
      toAccountId: accountId,
    }),
  );
  s = expense(s, "household.card", "2026-01-23");
  const p = s.purchases.at(-1)!;
  s = applyCommand(
    s,
    command(s, "repayment", {
      purchaseId: p.id,
      date: "2026-01-24",
      amount: "80",
      sourceAccountId: accountId,
      destinationAccountId: "household.bank",
    }),
  );
  assert.equal(accountBalance(s, accountId), 4500n);
  assert.equal(accountBalance(s, "business-a.owner-due"), 0n);
  assert.equal(accountBalance(s, "business-a.income"), 10000n);
  assert.equal(accountBalance(s, "business-a.expense"), 16500n);
  const wrong = command(s, "transfer", {
    bookId: "business-a",
    type: "bank-transfer",
    date: "2026-01-22",
    amount: "10",
    memo: "",
    fromAccountId: accountId,
    toAccountId: "business-b.bank",
  });
  assert.throws(() => applyCommand(s, wrong), /correct book/);
  assert.throws(
    () =>
      applyCommand(
        s,
        command(s, "account-create", {
          bookId: "business-a",
          name: " savings ",
          paymentType: "bank",
          openingDate: "2026-01-01",
          openingBalance: "0",
          recordedAt,
        }),
      ),
    /already exists/,
  );
  assert.ok(summaryCsv(s, {}, "business-a").includes('"335.00"'));
});
test("opening corrections reverse the prior amount/date and keep all financial totals and evidence history", () => {
  let s = expense(initial());
  const baseline = s.entries.slice();
  const payload = {
    accountId: "business-a.bank",
    date: "2026-01-02",
    balance: "400.01",
    reason: "Statement start",
    recordedAt,
  };
  const cmd = command(s, "account-opening", payload);
  s = applyCommand(s, cmd);
  assert.deepEqual(applyCommand(s, cmd), s);
  assert.deepEqual(s.entries.slice(0, baseline.length), baseline);
  assert.equal(accountBalance(s, "business-a.bank", { through: "2026-01-01" }), 0n);
  assert.equal(accountBalance(s, "business-a.bank"), 32001n);
  assert.equal(accountBalance(s, "business-a.expense"), 8000n);
  assert.deepEqual(
    openingFor(
      s,
      s.accounts.find((a) => a.id === "business-a.bank")!,
    ),
    { date: "2026-01-02", cents: "40001" },
  );
  const corrupted = structuredClone(s);
  const change = corrupted.accountChanges[0]!;
  assert.equal(change.type, "opening");
  if (change.type === "opening") change.beforeCents = "29999";
  assert.throws(() => validateState(corrupted), /history/);
  s = applyCommand(
    s,
    command(s, "account-opening", { ...payload, balance: "-1.05", reason: "Actual overdraft" }),
  );
  assert.equal(accountBalance(s, "business-a.bank"), -8105n);
  assert.equal(s.accounts.find((a) => a.id === "business-a.bank")!.openingCents, "30000");
});
test("live posting and recovery reject voids of opening, creation and nonfinancial changes with or without statements", async (t) => {
  for (const kind of ["opening", "create", "rename"] as const) {
    for (const withStatement of [false, true]) {
      await t.test(`${kind}, statement=${withStatement}`, () => {
        let state = initial();
        const targetId = `target-${kind}`;
        if (kind === "create") {
          state = applyCommand(
            state,
            command(
              state,
              "account-create",
              {
                bookId: "household",
                name: "Extra account",
                paymentType: "bank",
                openingDate: "2026-01-01",
                openingBalance: "2000",
                recordedAt,
              },
              targetId,
            ),
          );
        } else if (kind === "opening") {
          state = applyCommand(
            state,
            command(
              state,
              "account-opening",
              {
                accountId: "household.bank",
                date: "2026-01-01",
                balance: "2000",
                reason: "Correct the opening",
                recordedAt,
              },
              targetId,
            ),
          );
        } else {
          state = applyCommand(
            state,
            command(
              state,
              "account-rename",
              {
                accountId: "household.bank",
                name: "Renamed checking",
                recordedAt,
              },
              targetId,
            ),
          );
        }
        const accountId = kind === "create" ? `household.account.${targetId}` : "household.bank";
        if (withStatement)
          state = close(state, accountId, "2026-01-31", kind === "rename" ? "1000" : "2000", []);
        const operation = command(
          state,
          "void",
          {
            targetId,
            reason: "Synthetic disallowed reversal",
            recordedAt,
          },
          "bad-void",
        );
        const original = canonical(state);
        assert.throws(() => applyCommand(state, operation), /Choose an active/);
        assert.equal(canonical(state), original);
        // Model an imported history with otherwise exact, balanced reversals.
        const changed = structuredClone(state);
        changed.voids.push({ id: operation.id, ...operation.payload });
        changed.entries.push(
          ...state.entries
            .filter((e) => e.linkId === targetId)
            .map((e, index) => ({
              ...e,
              id: `${operation.id}.reversal.${index}`,
              linkId: operation.id,
              kind: "void" as const,
              memo: `Void: ${e.memo}`,
              postings: e.postings.map((p) => ({
                ...p,
                side: p.side === "debit" ? ("credit" as const) : ("debit" as const),
              })),
            })),
        );
        changed.operations.push({
          id: operation.id,
          fingerprint: canonical({ type: "void", payload: operation.payload }),
        });
        changed.revision++;
        if (kind === "opening") {
          assert.equal(accountBalance(changed, accountId), 100000n);
          if (withStatement) assert.equal(changed.reconciliations[0]!.endingCents, "200000");
        }
        assert.throws(() => validateState(changed), /Invalid correction reference or order/);
      });
    }
  }
});
test("a statement carries uncleared prior-period entries forward and never creates expense adjustments", () => {
  let s = income(initial());
  s = expense(s);
  const entriesBefore = s.entries.slice();
  const rows = statementEntries(s, "business-a.bank", "2026-01-31");
  s = close(s, "business-a.bank", "2026-01-31", "395", [rows.find((e) => e.kind === "income")!.id]);
  assert.deepEqual(s.entries, entriesBefore);
  assert.equal(accountBalance(s, "business-a.bank"), 31500n);
  assert.deepEqual(
    statementStart(
      s,
      s.accounts.find((a) => a.id === "business-a.bank")!,
    ),
    { from: "2026-02-01", cents: "39500" },
  );
  assert.deepEqual(
    statementEntries(s, "business-a.bank", "2026-02-28").map((e) => e.kind),
    ["purchase"],
  );
  s = close(s, "business-a.bank", "2026-02-28", "315");
  assert.equal(activeReconciliations(s, "business-a.bank").length, 2);
  assert.equal(statementEntries(s, "business-a.bank", "2026-03-31").length, 0);
  assert.equal(accountBalance(s, "business-a.expense"), 8500n);
});
test("bank and card sides clear independently and reconciled movements require reopening before voiding", () => {
  let s = applyCommand(
    initial(),
    command(initial(), "transfer", {
      bookId: "business-a",
      type: "card-payment",
      date: "2026-01-10",
      amount: "30",
      memo: "",
    }),
  );
  const movement = s.transfers[0]!;
  s = close(s, "business-a.bank", "2026-01-31", "270");
  assert.equal(statementEntries(s, "business-a.card", "2026-01-31").length, 1);
  s = close(s, "business-a.card", "2026-01-31", "50");
  const voidCommand = (state: State) =>
    command(state, "void", { targetId: movement.id, reason: "Mistake", recordedAt });
  assert.throws(() => applyCommand(s, voidCommand(s)), /Reopen/);
  const bank = s.reconciliations[0]!,
    card = s.reconciliations[1]!;
  s = reopen(s, bank.id);
  assert.throws(() => applyCommand(s, voidCommand(s)), /Reopen/);
  s = reopen(s, card.id);
  s = applyCommand(s, voidCommand(s));
  assert.equal(accountBalance(s, "business-a.bank"), 30000n);
  assert.equal(accountBalance(s, "business-a.card"), 8000n);
  assert.equal(statementEntries(s, "business-a.bank", "2026-01-31").length, 0);
  assert.equal(s.reconciliations.length, 2);
});
test("reopen order protects subsequent statements and opening corrections retain historical reconciliations", () => {
  let s = close(income(initial()), "business-a.bank", "2026-01-31", "395");
  s = close(s, "business-a.bank", "2026-02-28", "395", []);
  const opening = (state: State) =>
    command(state, "account-opening", {
      accountId: "business-a.bank",
      date: "2026-01-01",
      balance: "600",
      reason: "Review opening",
      recordedAt,
    });
  assert.throws(() => applyCommand(s, opening(s)), /Reopen/);
  assert.throws(() => reopen(s, s.reconciliations[0]!.id), /latest/);
  s = reopen(s, s.reconciliations[1]!.id);
  assert.throws(() => applyCommand(s, opening(s)), /Reopen/);
  s = reopen(s, s.reconciliations[0]!.id);
  s = applyCommand(s, opening(s));
  assert.equal(accountBalance(s, "business-a.bank"), 69500n);
  s = close(s, "business-a.bank", "2026-01-31", "695");
  assert.equal(s.reconciliations[0]!.startingCents, "30000");
  assert.equal(s.reconciliations.at(-1)!.startingCents, "60000");
});
test("invalid reconciliation selections/balances/dates and corrupt history cannot become financial adjustments", () => {
  const s = income(initial()),
    entry = statementEntries(s, "business-a.bank", "2026-01-31")[0]!;
  for (const changed of [
    { endingBalance: "394.99" },
    { entryIds: [entry.id, entry.id] },
    { through: "2026-01-19" },
    { accountId: "household.bank" },
    { entryIds: ["missing"] },
    { through: "2025-12-31" },
  ]) {
    const cmd = command(s, "reconcile", {
      accountId: "business-a.bank",
      through: "2026-01-31",
      endingBalance: "395",
      entryIds: [entry.id],
      recordedAt,
    });
    Object.assign(cmd.payload, changed);
    assert.throws(() => applyCommand(s, cmd));
  }
  const closed = close(s, "business-a.bank", "2026-01-31", "395");
  for (const change of [
    (s: State) => {
      s.reconciliations[0]!.startingCents = "30001";
    },
    (s: State) => {
      s.reconciliations[0]!.entryIds = [];
    },
    (s: State) => {
      s.reconciliations[0]!.accountId = "household.bank";
    },
  ]) {
    const broken = structuredClone(closed);
    change(broken);
    assert.throws(() => validateState(broken));
  }
  let corrected = reopen(closed, closed.reconciliations[0]!.id);
  corrected = applyCommand(
    corrected,
    command(corrected, "void", {
      targetId: corrected.incomes[0]!.id,
      reason: "Mistake",
      recordedAt,
    }),
  );
  [
    corrected.operations[corrected.operations.length - 1],
    corrected.operations[corrected.operations.length - 2],
  ] = [
    corrected.operations[corrected.operations.length - 2]!,
    corrected.operations[corrected.operations.length - 1]!,
  ];
  assert.throws(() => validateState(corrected), /Reopen/);
});
test("new account changes and statements retry once, survive SQLite and portable restore, and reject stale writes", async () => {
  const store = new SQLiteStore(":memory:");
  try {
    let w = await store.create(setup);
    const cmd = command(w.state, "account-create", {
      bookId: "business-b",
      name: "Extra card",
      paymentType: "card",
      openingDate: "2026-01-01",
      openingBalance: "-3.21",
      recordedAt,
    });
    w = await store.execute(w.slotId, cmd);
    assert.deepEqual(await store.execute(w.slotId, cmd), w);
    await assert.rejects(store.execute(w.slotId, { ...cmd, id: "stale" }), /Records changed/);
    const state = close(w.state, "business-b.account.op-1", "2026-01-31", "-3.21", []);
    const restored = await decryptBackup(
      await encryptBackup(state, "account reconciliation passphrase"),
      "account reconciliation passphrase",
    );
    assert.deepEqual(restored, state);
    w = await store.restore(restored, w.slotId, w.state.revision);
    assert.deepEqual((await store.load())!.state, state);
    assert.equal(w.state.reconciliations.length, 1);
  } finally {
    store.close();
  }
});

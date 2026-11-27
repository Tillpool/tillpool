import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyCommand,
  createState,
  validateState,
  accountBalance,
  type Command,
} from "../src/shared/domain.js";
import { workspaceData } from "../src/shared/workspace.js";
import { readSecretaryMessage } from "../src/shared/secretary-messages.js";
import {
  secretaryPreparationContext,
  secretaryPreparationResult,
  MAX_SECRETARY_PREPARATIONS,
  secretaryPreparationId,
  validateSecretaryPreparation,
  checkSecretaryPreparationScope,
  type SecretaryPreparation,
} from "../src/shared/secretary-preparations.js";
import { secretaryTaskContext, type SecretaryTaskRequest } from "../src/shared/secretary-tasks.js";

const transfer: SecretaryPreparation = {
  kind: "transfer",
  title: "Pay the household card",
  payload: {
    bookId: "household",
    type: "card-payment",
    date: "2026-11-03",
    amount: "25.01",
    memo: "Synthetic card payment",
    fromAccountId: "household.bank",
    toAccountId: "household.card",
  },
};
const recurring: Extract<SecretaryPreparation, { kind: "recurring" }> = {
  kind: "recurring",
  title: "Plan the internet bill",
  payload: {
    bookId: "household",
    personId: "",
    name: "Internet",
    payee: "Synthetic internet",
    amount: "40.25",
    frequency: "monthly",
    nextDate: "2026-11-05",
    category: "Other personal expense",
    accountId: "household.bank",
    kind: "utilities",
    notes: "Synthetic monthly bill",
  },
};
const draft = {
  title: "Prepared for review",
  body: "Review and save these forms. No payment has been recorded.",
  needsReply: false,
  links: [],
  preparations: [transfer, recurring],
};
function state() {
  return createState(
    {
      name: "Synthetic preparations",
      mainBalance: "1000",
      mainCardBalance: "30",
      openingDate: "2026-01-01",
      people: ["Alex"],
      businesses: [{ name: "Studio", owner: "Alex", balance: "0", cardBalance: "0" }],
    },
    "synthetic",
    "2026-11-03T00:00:00.000Z",
  );
}
const request: SecretaryTaskRequest = {
  instructions: "Prepare a card payment and internet bill.",
  bookId: "household",
  matchText: "",
  allowTrash: false,
  allowVoid: false,
};

test("prepared forms use scoped metadata without granting financial-write authority", () => {
  const before = state(),
    context = secretaryTaskContext(before, request);
  assert(context.preparation);
  assert.deepEqual(
    context.preparation.books.map((b) => b.id),
    ["household"],
  );
  assert(context.preparation.accounts.every((a) => a.bookId === "household"));
  assert.deepEqual(readSecretaryMessage(draft, context).message, draft);
  assert.equal(before.transfers.length, 0);
  assert.equal(workspaceData(before).recurring.length, 0);
  assert.equal(
    context.preparation.accounts.some((a) => a.id === "business-a.bank"),
    false,
  );
  const narrowed = secretaryTaskContext(before, request, {
    inbox: [],
    transactions: [],
    media: [],
    books: [],
  });
  assert.deepEqual(narrowed.preparation?.books, []);
  assert(readSecretaryMessage(draft, narrowed).feedbackWarning);
});

test("invalid prepared details preserve the plain message and do not expand scope", () => {
  const context = secretaryTaskContext(state(), request);
  for (const prepared of [
    { ...transfer, payload: { ...transfer.payload, amount: "1.005" } },
    { ...transfer, payload: { ...transfer.payload, date: "2026-02-30" } },
    { ...transfer, payload: { ...transfer.payload, fromAccountId: "household.card" } },
    { ...transfer, payload: { ...transfer.payload, toAccountId: "business-a.card" } },
    { ...transfer, payload: { ...transfer.payload, type: "owner-funding" } },
    { ...recurring, payload: { ...recurring.payload, frequency: "daily" } },
    { ...recurring, payload: { ...recurring.payload, personId: "foreign-person" } },
    { ...recurring, payload: { ...recurring.payload, category: "Missing category" } },
    { ...recurring, payload: { ...recurring.payload, amount: "0" } },
    { ...recurring, payload: { ...recurring.payload, status: "cancelled" } },
  ]) {
    const result = readSecretaryMessage({ ...draft, preparations: [prepared] }, context);
    assert(result.feedbackWarning);
    assert.equal(result.message?.body, draft.body);
    assert.equal(result.message?.preparations, undefined);
  }
  assert(readSecretaryMessage(draft, { inbox: [], transactions: [] }).feedbackWarning);
  assert(
    readSecretaryMessage(
      { ...draft, preparations: Array(MAX_SECRETARY_PREPARATIONS + 1).fill(transfer) },
      context,
    ).feedbackWarning,
  );
});

test("retained preparations are immutable, recoverable and never executed by saving a message", () => {
  let current = state();
  const originalBank = accountBalance(current, "household.bank");
  const value = {
    ...draft,
    id: "message-1",
    createdAt: "2026-11-03T01:00:00.000Z",
    status: "unread" as const,
    origin: {
      kind: "task" as const,
      id: "task-1",
      instructions: request.instructions,
      bookId: "household",
      matchText: "",
    },
  };
  current = applyCommand(current, {
    id: "save-message",
    expectedRevision: current.revision,
    type: "workspace-change",
    payload: { kind: "secretary-message", value },
  });
  assert.equal(accountBalance(current, "household.bank"), originalBank);
  assert.equal(current.transfers.length, 0);
  assert.equal(workspaceData(current).recurring.length, 0);
  assert.deepEqual(validateState(JSON.parse(JSON.stringify(current))), current);
  const edit = {
    ...value,
    preparations: [{ ...transfer, payload: { ...transfer.payload, amount: "999" } }],
  };
  assert.throws(
    () =>
      applyCommand(current, {
        id: "mutate-message",
        expectedRevision: current.revision,
        type: "workspace-change",
        payload: { kind: "secretary-message", value: edit },
      }),
    /retain their original/,
  );
  const invalid = JSON.parse(JSON.stringify(current));
  invalid.workspaceChanges[0].value.preparations[0].payload.amount = "NaN";
  assert.throws(() => validateState(invalid));
});

test("human-approved draft identities prevent replay and changed-payload duplication", () => {
  let current = state();
  const tid = secretaryPreparationId("message-1", 0),
    rid = secretaryPreparationId("message-1", 1);
  assert.notEqual(tid, rid);
  assert.notEqual(tid, secretaryPreparationId("message-2", 0));
  assert.throws(() => secretaryPreparationId("message-1", MAX_SECRETARY_PREPARATIONS));
  assert.throws(() => secretaryPreparationId("message-1", NaN));
  const command: Command = {
    id: tid,
    expectedRevision: current.revision,
    type: "transfer",
    payload: transfer.payload,
  };
  current = applyCommand(current, command);
  const recorded = current;
  current = applyCommand(current, { ...command, expectedRevision: 1 });
  assert.deepEqual(current, recorded);
  assert.equal(current.transfers.length, 1);
  assert.equal(current.transfers[0]!.cents, "2501");
  assert.throws(
    () =>
      applyCommand(current, {
        ...command,
        expectedRevision: current.revision,
        payload: { ...transfer.payload, amount: "99" },
      }),
    /different|already|conflict/i,
  );
  const schedule: Command = {
    id: rid,
    expectedRevision: current.revision,
    type: "workspace-change",
    payload: { kind: "recurring", value: { ...recurring.payload, id: rid, status: "active" } },
  };
  current = applyCommand(current, schedule);
  const balance = accountBalance(current, "household.bank");
  current = applyCommand(current, { ...schedule, expectedRevision: 1 });
  assert.equal(workspaceData(current).recurring.length, 1);
  assert.equal(accountBalance(current, "household.bank"), balance);
  assert.deepEqual(validateState(JSON.parse(JSON.stringify(current))), current);
  current = applyCommand(current, {
    id: "user-voided-transfer",
    expectedRevision: current.revision,
    type: "void",
    payload: {
      targetId: tid,
      reason: "Synthetic correction",
      recordedAt: "2026-11-04T00:00:00.000Z",
    },
  });
  current = applyCommand(current, {
    id: "user-edited-schedule",
    expectedRevision: current.revision,
    type: "workspace-change",
    payload: {
      kind: "recurring",
      value: { ...recurring.payload, id: rid, status: "paused", amount: "99.00" },
    },
  });
  const corrected = current;
  current = applyCommand(current, { ...command, expectedRevision: 1 });
  current = applyCommand(current, { ...schedule, expectedRevision: 1 });
  assert.deepEqual(
    current,
    corrected,
    "Reopening old proposals must preserve later voids and schedule edits.",
  );
});

test("current account types and recurring income categories are checked before review", () => {
  const context = secretaryPreparationContext(state(), ["household"]);
  const banks = {
    ...context,
    accounts: [
      ...context.accounts,
      {
        id: "household.savings",
        bookId: "household",
        name: "Savings",
        paymentType: "bank" as const,
      },
    ],
  };
  checkSecretaryPreparationScope(
    validateSecretaryPreparation({
      ...transfer,
      payload: { ...transfer.payload, type: "bank-transfer", toAccountId: "household.savings" },
    }),
    banks,
  );
  assert.throws(
    () =>
      checkSecretaryPreparationScope(
        validateSecretaryPreparation({
          ...transfer,
          payload: { ...transfer.payload, type: "bank-transfer" },
        }),
        banks,
      ),
    /account/,
  );
  assert.throws(
    () =>
      checkSecretaryPreparationScope(
        validateSecretaryPreparation({
          ...recurring,
          payload: {
            ...recurring.payload,
            kind: "income",
            accountId: "household.card",
            category: "Other household income",
          },
        }),
        context,
      ),
    /account/,
  );
  checkSecretaryPreparationScope(
    validateSecretaryPreparation({
      ...recurring,
      payload: { ...recurring.payload, kind: "income", category: "Other household income" },
    }),
    context,
  );
});

function withTargets() {
  let current = state();
  current = applyCommand(current, {
    id: "original-expense",
    expectedRevision: current.revision,
    type: "personal-expense",
    payload: {
      date: "2026-11-01",
      amount: "50.01",
      payee: "Synthetic shop",
      category: "Other personal expense",
      memo: "",
      fundingAccountId: "household.bank",
    },
  });
  return applyCommand(current, {
    id: "plan-version-1",
    expectedRevision: current.revision,
    type: "workspace-change",
    payload: {
      kind: "recurring",
      value: { ...recurring.payload, id: "existing-plan", status: "active" },
    },
  });
}
function refundPreparation(current = withTargets()): SecretaryPreparation & { kind: "refund" } {
  const target = secretaryPreparationContext(current, ["household"], ["original-expense"])
    .returns[0]!;
  return {
    kind: "refund",
    title: "Return part of the purchase",
    expectedVersion: target.version,
    payload: {
      bookId: "household",
      targetId: target.id,
      date: "2026-11-03",
      amount: "20.01",
      accountId: target.accountId,
      reason: "Items returned",
    },
  };
}
function editPreparation(
  current = withTargets(),
): SecretaryPreparation & { kind: "recurring-edit" } {
  const { id, version, ...payload } = secretaryPreparationContext(current, ["household"])
    .recurring[0]!;
  return {
    kind: "recurring-edit",
    title: "Pause the existing bill",
    targetId: id,
    expectedVersion: version,
    payload: { ...payload, status: "paused", amount: "45.02" },
  };
}
function saveRefund(current: ReturnType<typeof state>, id: string, amount: string) {
  const { bookId: _book, ...payload } = refundPreparation(current).payload;
  return applyCommand(current, {
    id,
    expectedRevision: current.revision,
    type: "finance-change",
    payload: { kind: "refund", value: { ...payload, id, amount } },
  });
}

test("return preparations include only admitted transactions and every affected book", () => {
  const current = withTargets(),
    prepared = refundPreparation(current);
  assert.equal(secretaryPreparationContext(current, ["household"]).returns.length, 0);
  const context = secretaryTaskContext(current, {
    ...request,
    recordScope: {
      from: "",
      to: "",
      selection: { inbox: [], transactions: ["original-expense"], media: [] },
    },
  });
  assert.equal(context.preparation?.returns.length, 1);
  assert.deepEqual(
    readSecretaryMessage({ ...draft, preparations: [prepared] }, context).message?.preparations,
    [prepared],
  );
  assert(
    readSecretaryMessage({ ...draft, preparations: [prepared] }, { ...context, transactions: [] })
      .feedbackWarning,
  );
  for (const change of [
    { date: "2026-10-31" },
    { amount: "50.02" },
    { accountId: "business-a.bank" },
  ]) {
    assert(
      readSecretaryMessage(
        { ...draft, preparations: [{ ...prepared, payload: { ...prepared.payload, ...change } }] },
        context,
      ).feedbackWarning,
    );
  }
  const mixed = applyCommand(current, {
    id: "mixed-purchase",
    expectedRevision: current.revision,
    type: "purchase",
    payload: {
      bookId: "business-a",
      date: "2026-11-01",
      total: "50",
      businessPercent: "60",
      payee: "Synthetic mixed purchase",
      category: "Supplies",
      memo: "",
      fundingAccountId: "household.bank",
    },
  });
  assert.equal(
    secretaryPreparationContext(mixed, ["business-a"], ["mixed-purchase"]).returns.length,
    0,
  );
  assert.equal(
    secretaryPreparationContext(mixed, ["household"], ["mixed-purchase"]).returns.length,
    0,
  );
  assert.equal(
    secretaryPreparationContext(mixed, ["household", "business-a"], ["mixed-purchase"]).returns
      .length,
    1,
  );
});

test("return proposals become stale after another return, even if it is later voided", () => {
  const baseline = withTargets(),
    prepared = refundPreparation(baseline);
  assert.equal(
    secretaryPreparationResult(baseline, "return-message", 0, prepared).status,
    "pending",
  );
  let current = saveRefund(baseline, "other-return", "5.00");
  assert.equal(secretaryPreparationResult(current, "return-message", 0, prepared).status, "stale");
  assert.throws(
    () =>
      checkSecretaryPreparationScope(
        prepared,
        secretaryPreparationContext(current, ["household"], ["original-expense"]),
      ),
    /changed/,
  );
  current = applyCommand(current, {
    id: "void-other-return",
    expectedRevision: current.revision,
    type: "void",
    payload: {
      targetId: "other-return",
      reason: "Synthetic correction",
      recordedAt: "2026-11-04T00:00:00.000Z",
    },
  });
  assert.equal(secretaryPreparationResult(current, "return-message", 0, prepared).status, "stale");
  const fresh = refundPreparation(current),
    commandId = secretaryPreparationId("fresh-return", 11);
  current = saveRefund(current, commandId, "19.02");
  const result = secretaryPreparationResult(current, "fresh-return", 11, fresh);
  assert.equal(result.status, "returned");
  if (result.status === "returned") assert.equal(result.refund.amount, "19.02");
  current = applyCommand(current, {
    id: "void-prepared-return",
    expectedRevision: current.revision,
    type: "void",
    payload: {
      targetId: commandId,
      reason: "Synthetic correction",
      recordedAt: "2026-11-04T00:00:00.000Z",
    },
  });
  assert.equal(
    secretaryPreparationResult(current, "fresh-return", 11, fresh).status,
    "return-voided",
  );
  assert.deepEqual(validateState(JSON.parse(JSON.stringify(current))), current);
});

test("existing recurring edits track the target audit version and the current result", () => {
  const baseline = withTargets(),
    prepared = editPreparation(baseline);
  const context = secretaryTaskContext(baseline, request);
  assert.deepEqual(
    readSecretaryMessage({ ...draft, preparations: [prepared] }, context).message?.preparations,
    [prepared],
  );
  const commandId = secretaryPreparationId("edit-message", 0);
  const command: Command = {
    id: commandId,
    expectedRevision: baseline.revision,
    type: "workspace-change",
    payload: { kind: "recurring", value: { ...prepared.payload, id: prepared.targetId } },
  };
  let current = applyCommand(baseline, command);
  assert.equal(workspaceData(current).recurring.length, 1);
  assert.equal(secretaryPreparationResult(current, "edit-message", 0, prepared).status, "planned");
  const changed = applyCommand(baseline, { ...command, id: "manual-change" });
  assert.equal(secretaryPreparationResult(changed, "edit-message", 0, prepared).status, "stale");
  const restored = applyCommand(changed, {
    ...command,
    id: "manual-change-back",
    expectedRevision: changed.revision,
    payload: {
      kind: "recurring",
      value: { ...recurring.payload, id: "existing-plan", status: "active" },
    },
  });
  assert.equal(secretaryPreparationResult(restored, "edit-message", 0, prepared).status, "stale");
  current = applyCommand(current, {
    ...command,
    id: "later-human-edit",
    expectedRevision: current.revision,
    payload: {
      kind: "recurring",
      value: { ...prepared.payload, id: prepared.targetId, amount: "99.00", status: "cancelled" },
    },
  });
  const result = secretaryPreparationResult(current, "edit-message", 0, prepared);
  assert.equal(result.status, "planned");
  if (result.status === "planned") assert.equal(result.recurring.amount, "99.00");
  assert.deepEqual(applyCommand(current, { ...command, expectedRevision: 1 }), current);
  assert.equal(
    accountBalance(current, "household.bank"),
    accountBalance(baseline, "household.bank"),
  );
  assert.deepEqual(validateState(JSON.parse(JSON.stringify(current))), current);
  for (const change of [
    { expectedVersion: "wrong-version" },
    { targetId: "missing-plan" },
    { payload: { ...prepared.payload, bookId: "business-a" } },
  ]) {
    assert(
      readSecretaryMessage({ ...draft, preparations: [{ ...prepared, ...change }] }, context)
        .feedbackWarning,
    );
  }
});

test("owner funding and withdrawals require both books and the correct bank route", () => {
  const current = state(),
    context = secretaryPreparationContext(current, ["household", "business-a"]);
  for (const type of ["owner-funding", "owner-withdrawal"] as const) {
    const prepared: SecretaryPreparation = {
      ...transfer,
      payload: {
        ...transfer.payload,
        bookId: "business-a",
        type,
        fromAccountId: type === "owner-funding" ? "household.bank" : "business-a.bank",
        toAccountId: type === "owner-funding" ? "business-a.bank" : "household.bank",
      },
    };
    checkSecretaryPreparationScope(prepared, context);
    assert.throws(
      () =>
        checkSecretaryPreparationScope(
          prepared,
          secretaryPreparationContext(current, ["business-a"]),
        ),
      /both/,
    );
    assert.throws(
      () =>
        checkSecretaryPreparationScope(
          { ...prepared, payload: { ...prepared.payload, fromAccountId: "household.card" } },
          context,
        ),
      /account/,
    );
    assert.equal(
      secretaryPreparationResult(current, "owner-message", 0, prepared, ["business-a"]).status,
      "stale",
    );
  }
  assert.equal(
    readSecretaryMessage(
      { ...draft, preparations: Array(MAX_SECRETARY_PREPARATIONS).fill(transfer) },
      secretaryTaskContext(current, request),
    ).message?.preparations?.length,
    MAX_SECRETARY_PREPARATIONS,
  );
});

test("expanded retained preparations recover with exact indices and reject malformed current formats", () => {
  const before = withTargets(),
    preparations = [
      refundPreparation(before),
      editPreparation(before),
      ...Array(10).fill(transfer),
    ];
  const value = {
    ...draft,
    preparations,
    id: "expanded-message",
    createdAt: "2026-11-03T01:00:00.000Z",
    status: "unread" as const,
    origin: {
      kind: "task" as const,
      id: "expanded-task",
      instructions: "Synthetic common tasks",
      bookId: "household",
      matchText: "",
    },
  };
  const current = applyCommand(before, {
    id: "retain-expanded-message",
    expectedRevision: before.revision,
    type: "workspace-change",
    payload: { kind: "secretary-message", value },
  });
  assert.equal(
    current.entries.length,
    before.entries.length,
    "Saving proposals never executes them",
  );
  const recovered = validateState(JSON.parse(JSON.stringify(current)));
  assert.deepEqual(workspaceData(recovered).secretaryMessages[0]!.preparations, preparations);
  assert.equal(
    secretaryPreparationResult(recovered, value.id, 0, preparations[0]!).status,
    "pending",
  );
  assert.equal(
    secretaryPreparationResult(recovered, value.id, 1, preparations[1]!).status,
    "pending",
  );
  assert.notEqual(secretaryPreparationId(value.id, 11), secretaryPreparationId(value.id, 1));
  assert.throws(
    () =>
      applyCommand(current, {
        id: "mutate-expanded-message",
        expectedRevision: current.revision,
        type: "workspace-change",
        payload: {
          kind: "secretary-message",
          value: {
            ...value,
            preparations: [{ ...refundPreparation(before), expectedVersion: "changed-version" }],
          },
        },
      }),
    /retain their original/,
  );
  for (const corrupt of [
    (p: Record<string, unknown>) => {
      p.kind = "unsupported-financial-action";
    },
    (p: Record<string, unknown>) => {
      p.expectedVersion = "bad/version";
    },
  ]) {
    const invalid = JSON.parse(JSON.stringify(current));
    const message = invalid.workspaceChanges.find(
      (c: { type: string }) => c.type === "secretary-message",
    );
    corrupt(message.value.preparations[0]);
    assert.throws(() => validateState(invalid));
  }
});

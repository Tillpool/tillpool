import { secretarySettlementFixture as fixture } from "./support/secretary-settlement-fixture.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyCommand,
  accountBalance,
  validateState,
  purchaseOutstanding,
  type State,
  type Command,
} from "../src/shared/domain.js";
import { portfolioData, invoiceOutstanding, sharedOutstanding } from "../src/shared/portfolio.js";
import { refundOwed } from "../src/shared/returns-finance.js";
import { workspaceData } from "../src/shared/workspace.js";
import {
  secretaryPreparationContext,
  checkSecretaryPreparationScope,
  secretaryPreparationId,
  secretaryPreparationResult,
  type SecretaryPreparation,
} from "../src/shared/secretary-preparations.js";
import {
  secretarySettlementCommand,
  type SecretarySettlement,
} from "../src/shared/secretary-settlements.js";
import { readSecretaryMessage } from "../src/shared/secretary-messages.js";
import { secretaryTaskContext } from "../src/shared/secretary-tasks.js";

function post(s: State, id: string, type: Command["type"], payload: unknown) {
  return applyCommand(s, { id, expectedRevision: s.revision, type, payload } as Command);
}
const bookIds = ["household", "business-a", "business-b"],
  targets = ["purchase", "shared", "returned-purchase", "refund", "receipt"];
function context(s = fixture()) {
  return secretaryPreparationContext(s, bookIds, targets);
}
function reimbursement(
  s = fixture(),
  type: "purchase" | "shared" | "refund-share" = "purchase",
): Extract<SecretarySettlement, { kind: "reimbursement" }> {
  const c = context(s),
    r = c.reimbursements.find(
      (r) => r.type === type && r.bookId === (type === "shared" ? "business-b" : "business-a"),
    )!;
  assert(r, JSON.stringify(c));
  return {
    kind: "reimbursement",
    title: `Repay ${r.label}`,
    expectedVersion: r.version,
    payload: {
      type: r.type,
      targetId: r.targetId,
      originalId: r.originalId,
      bookId: r.bookId,
      date: "2026-11-03",
      amount: r.remaining,
      fromAccountId: `${r.fromBookId}.bank`,
      toAccountId: `${r.toBookId}.bank`,
      memo: type === "purchase" ? "" : "Synthetic repayment",
    },
  };
}
function allocation(s = fixture()): Extract<SecretarySettlement, { kind: "invoice-payment" }> {
  const c = context(s);
  return {
    kind: "invoice-payment",
    title: "Link recorded customer receipt",
    expectedVersion: c.invoices[0]!.version,
    expectedReceiptVersion: c.receipts[0]!.version,
    payload: {
      bookId: "business-a",
      invoiceId: "invoice",
      transactionId: "receipt",
      amount: "75.01",
    },
  };
}
function message(preparations: SecretaryPreparation[]) {
  return {
    title: "Review prepared payments",
    body: "No payment recorded; review and save each form.",
    needsReply: false,
    links: [],
    preparations,
  };
}
function voided(s: State, targetId: string) {
  return post(s, `void-${targetId}`, "void", {
    targetId,
    reason: "Synthetic correction",
    recordedAt: "2026-11-04T00:00:00.000Z",
  });
}

test("settlement context admits exact sources, all affected books and recorded business receipts", () => {
  const s = fixture(),
    c = context(s),
    task = secretaryTaskContext(s, {
      instructions: "Prepare repayments and invoice linking",
      bookId: "",
      matchText: "",
      allowTrash: false,
      allowVoid: false,
    });
  assert.equal(c.reimbursements.filter((r) => r.type === "purchase").length, 1);
  assert.equal(c.reimbursements.find((r) => r.type === "purchase")!.remaining, "60.01");
  assert.equal(c.reimbursements.filter((r) => r.type === "shared").length, 2);
  assert.equal(c.reimbursements.find((r) => r.type === "refund-share")!.remaining, "20.01");
  assert.equal(c.receipts[0]!.available, "150.03");
  assert.equal(secretaryPreparationContext(s, bookIds, targets, "SYN-01").invoices.length, 1);
  assert.equal(
    secretaryPreparationContext(s, bookIds, targets, "unrelated invoice").invoices.length,
    0,
  );
  for (const type of ["purchase", "shared", "refund-share"] as const)
    assert.deepEqual(
      readSecretaryMessage(message([reimbursement(s, type)]), task).message?.preparations,
      [reimbursement(s, type)],
    );
  assert.deepEqual(readSecretaryMessage(message([allocation(s)]), task).message?.preparations, [
    allocation(s),
  ]);
  const narrow = secretaryPreparationContext(s, ["business-a"], targets);
  assert.equal(narrow.reimbursements.length, 0);
  assert.equal(secretaryPreparationContext(s, bookIds, []).receipts.length, 0);
  assert.equal(secretaryPreparationContext(s, bookIds, ["refund"]).reimbursements.length, 0);
  assert.equal(
    secretaryPreparationContext(s, bookIds, ["returned-purchase"]).reimbursements.length,
    0,
  );
  assert(
    readSecretaryMessage(message([allocation(s)]), { ...task, transactions: [] }).feedbackWarning,
  );
});

test("normal repayment commands settle exact obligations without creating expenses or income", () => {
  for (const type of ["purchase", "shared", "refund-share"] as const) {
    const before = fixture(),
      prepared = reimbursement(before, type),
      operationId = secretaryPreparationId(`message-${type}`, 0),
      command = secretarySettlementCommand(prepared, operationId, before.revision);
    checkSecretaryPreparationScope(prepared, context(before));
    const after = applyCommand(before, command);
    assert.equal(after.purchases.length, before.purchases.length);
    assert.equal(after.incomes.length, before.incomes.length);
    assert.equal(portfolioData(after).expenses.length, 1);
    if (type === "purchase") assert.equal(purchaseOutstanding(after, after.purchases[0]!), 0n);
    if (type === "shared") assert.equal(sharedOutstanding(after, "shared", "business-b"), 0n);
    if (type === "refund-share") assert.equal(refundOwed(after, "refund", "business-a"), 0n);
    assert.equal(
      secretaryPreparationResult(after, `message-${type}`, 0, prepared).status,
      "repaid",
    );
    assert.equal(
      secretaryPreparationResult(after, `alternative-${type}`, 0, prepared).status,
      "stale",
    );
    assert.equal(
      secretaryPreparationResult(after, `message-${type}`, 0, prepared, [prepared.payload.bookId])
        .status,
      "outside-scope",
    );
    assert.deepEqual(applyCommand(after, { ...command, expectedRevision: 1 }), after);
    assert.deepEqual(validateState(JSON.parse(JSON.stringify(after))), after);
    const corrected = voided(after, operationId);
    assert.equal(
      secretaryPreparationResult(corrected, `message-${type}`, 0, prepared).status,
      "repayment-voided",
    );
    assert.deepEqual(applyCommand(corrected, { ...command, expectedRevision: 1 }), corrected);
    assert.equal(
      secretaryPreparationResult(corrected, `alternative-${type}`, 0, prepared).status,
      "stale",
    );
  }
});

test("repayment validation rejects wrong routes, overpayments and stale related changes", () => {
  const before = fixture(),
    prepared = reimbursement(before);
  for (const change of [
    { fromAccountId: "household.bank" },
    { toAccountId: "business-b.bank" },
    { fromAccountId: "business-a.card" },
    { date: "2026-10-31" },
    { amount: "60.02" },
    { originalId: "shared" },
  ]) {
    const invalid = { ...prepared, payload: { ...prepared.payload, ...change } };
    assert.throws(() => checkSecretaryPreparationScope(invalid, context(before)));
  }
  let current = applyCommand(
    before,
    secretarySettlementCommand(
      { ...prepared, payload: { ...prepared.payload, amount: "1.01" } },
      "other-payment",
      before.revision,
    ),
  );
  assert.equal(secretaryPreparationResult(current, "pending-payment", 0, prepared).status, "stale");
  current = voided(current, "other-payment");
  assert.equal(
    secretaryPreparationResult(current, "pending-payment", 0, prepared).status,
    "stale",
    "An edit round trip must not revive an old proposal",
  );
  const fresh = reimbursement(current),
    command = secretarySettlementCommand(fresh, "concurrent-payment", current.revision);
  const changed = post(current, "unrelated-income", "household-income", {
    date: "2026-11-03",
    amount: "1",
    payer: "Synthetic payer",
    category: "Other household income",
    recipient: "household",
    reference: "",
    memo: "",
    destinationAccountId: "household.bank",
  });
  assert.throws(() => applyCommand(changed, command), /changed|revision/i);
  assert.equal(
    secretaryPreparationResult(current, "pending-payment", 0, prepared, ["business-a"]).status,
    "stale",
  );
});

test("invoice allocations consume an existing receipt without another deposit and remain inspectable after void", () => {
  const before = fixture(),
    prepared = allocation(before),
    operationId = secretaryPreparationId("invoice-message", 0),
    command = secretarySettlementCommand(prepared, operationId, before.revision),
    balance = accountBalance(before, "business-a.bank");
  checkSecretaryPreparationScope(prepared, context(before));
  let current = applyCommand(before, command);
  assert.equal(invoiceOutstanding(current, "invoice"), 4501n);
  assert.equal(accountBalance(current, "business-a.bank"), balance);
  assert.equal(current.incomes.length, 1);
  assert.equal(
    secretaryPreparationResult(current, "invoice-message", 0, prepared).status,
    "linked",
  );
  assert.equal(
    secretaryPreparationResult(current, "other-invoice-message", 0, prepared).status,
    "stale",
  );
  current = voided(current, operationId);
  assert.equal(
    secretaryPreparationResult(current, "invoice-message", 0, prepared).status,
    "unlinked",
  );
  assert.equal(
    secretaryPreparationResult(current, "other-invoice-message", 0, prepared).status,
    "stale",
  );
  assert.equal(invoiceOutstanding(current, "invoice"), 12002n);
  assert.deepEqual(applyCommand(current, { ...command, expectedRevision: 1 }), current);
  assert.deepEqual(validateState(JSON.parse(JSON.stringify(current))), current);
  for (const change of [
    { amount: "120.03" },
    { bookId: "business-b" },
    { transactionId: "purchase" },
  ])
    assert.throws(() =>
      checkSecretaryPreparationScope(
        { ...prepared, payload: { ...prepared.payload, ...change } },
        context(before),
      ),
    );
  const otherInvoice = post(before, "invoice-v2", "portfolio-change", {
    kind: "invoice",
    value: { ...portfolioData(before).invoices[0]!, notes: "Changed instructions" },
  });
  assert.equal(
    secretaryPreparationResult(otherInvoice, "pending-link", 0, prepared).status,
    "stale",
  );
  assert.equal(
    secretaryPreparationResult(current, "invoice-message", 0, prepared, ["household"]).status,
    "outside-scope",
  );
});

test("retained settlement proposals recover immutable versions and reject malformed new kinds", () => {
  const before = fixture(),
    preparations = [
      reimbursement(before),
      reimbursement(before, "shared"),
      reimbursement(before, "refund-share"),
      allocation(before),
    ],
    value = {
      ...message(preparations),
      id: "settlement-message",
      createdAt: "2026-11-03T00:00:00.000Z",
      status: "unread",
      origin: {
        kind: "task",
        id: "settlement-task",
        instructions: "Review these synthetic payments",
        bookId: "",
        matchText: "",
      },
    };
  const current = post(before, "save-settlement-message", "workspace-change", {
    kind: "secretary-message",
    value,
  });
  assert.deepEqual(
    workspaceData(validateState(JSON.parse(JSON.stringify(current)))).secretaryMessages[0]!
      .preparations,
    preparations,
  );
  assert.equal(current.entries.length, before.entries.length);
  assert.throws(
    () =>
      post(current, "mutate-settlement-message", "workspace-change", {
        kind: "secretary-message",
        value: { ...value, preparations: [] },
      }),
    /retain their original/,
  );
  for (const key of ["expectedReceiptVersion", "kind"]) {
    const invalid = JSON.parse(JSON.stringify(current)),
      saved = invalid.workspaceChanges.find(
        (c: { type: string }) => c.type === "secretary-message",
      );
    saved.value.preparations[3][key] = "bad/value";
    assert.throws(() => validateState(invalid));
  }
});

test("allocating a receipt to another invoice invalidates its remaining-amount proposal", () => {
  const before = fixture(),
    prepared = allocation(before);
  const otherInvoice = post(before, "another-invoice-v1", "portfolio-change", {
    kind: "invoice",
    value: { ...portfolioData(before).invoices[0]!, id: "another-invoice", amount: "100.01" },
  });
  assert.equal(
    secretaryPreparationResult(otherInvoice, "pending-link", 0, prepared).status,
    "pending",
  );
  const allocated = post(otherInvoice, "another-allocation", "portfolio-change", {
    kind: "invoice-payment",
    value: {
      id: "another-allocation",
      invoiceId: "another-invoice",
      transactionId: "receipt",
      amount: "100.01",
    },
  });
  assert.equal(secretaryPreparationResult(allocated, "pending-link", 0, prepared).status, "stale");
  assert.throws(() => checkSecretaryPreparationScope(prepared, context(allocated)), /changed/);
  assert.equal(
    accountBalance(allocated, "business-a.bank"),
    accountBalance(before, "business-a.bank"),
  );
});

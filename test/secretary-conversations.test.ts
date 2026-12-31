import { secretaryThreads, secretaryThreadMatches } from "../src/shared/secretary-threads.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyCommand,
  createState,
  validateState,
  type State,
  type Command,
} from "../src/shared/domain.js";
import { workspaceData } from "../src/shared/workspace.js";
import {
  secretaryConversation,
  secretaryCorrespondence,
  secretaryLaterReplies,
  MAX_SECRETARY_CONVERSATION_MESSAGES,
} from "../src/shared/secretary-conversations.js";
import {
  secretaryPreparationId,
  secretaryPreparationResult,
  type SecretaryPreparation,
} from "../src/shared/secretary-preparations.js";
import {
  secretaryTaskContext,
  validateSecretaryTaskDecision,
  type SecretaryTaskRequest,
} from "../src/shared/secretary-tasks.js";
import type { SecretaryMessage } from "../src/shared/secretary-messages.js";
import {
  secretaryMessageReplyState,
  secretaryMessageHasPendingForms,
} from "../src/shared/secretary-attention.js";

const request: SecretaryTaskRequest = {
  instructions: "What remains?",
  bookId: "household",
  matchText: "",
  allowTrash: false,
  allowVoid: false,
};
const transfer: SecretaryPreparation = {
  kind: "transfer",
  title: "Card payment",
  payload: {
    bookId: "household",
    type: "card-payment",
    date: "2026-11-03",
    amount: "25.01",
    memo: "Synthetic payment",
    fromAccountId: "household.bank",
    toAccountId: "household.card",
  },
};
const recurring: SecretaryPreparation = {
  kind: "recurring",
  title: "Internet plan",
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
    notes: "",
  },
};
function initial() {
  return createState(
    {
      name: "Synthetic conversations",
      openingDate: "2026-01-01",
      mainBalance: "1000",
      mainCardBalance: "100",
      people: ["Alex"],
      businesses: [{ name: "Studio", owner: "Alex", balance: "0", cardBalance: "0" }],
    },
    "synthetic",
    "2026-11-03T00:00:00.000Z",
  );
}
function message(
  state: State,
  id: string,
  instructions: string,
  replyTo?: string,
  preparations?: SecretaryPreparation[],
) {
  const value: SecretaryMessage = {
    id,
    createdAt: "2026-11-03T00:00:00.000Z",
    title: `Question ${id}`,
    body: `Secretary question ${id}`,
    needsReply: true,
    status: "unread",
    links: [],
    ...(preparations ? { preparations } : {}),
    origin: {
      kind: "task",
      id: `task-${id}`,
      instructions,
      bookId: "household",
      matchText: "",
      ...(replyTo ? { replyTo } : {}),
    },
  };
  return applyCommand(state, {
    id: `save-${id}`,
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: { kind: "secretary-message", value },
  });
}
function save(
  state: State,
  command: Omit<Extract<Command, { type: "transfer" }>, "expectedRevision">,
) {
  return applyCommand(state, { ...command, expectedRevision: state.revision });
}

test("follow-ups retain the complete selected branch and exclude unrelated and later replies", () => {
  let state = message(initial(), "root", "Prepare a card payment for 25.01. Ask me for the date.");
  state = message(state, "date", "Use 2026-11-03.", "root");
  state = message(state, "account", "Use Household bank and Household card.", "date", [transfer]);
  state = message(state, "other-branch", "This is an unrelated branch.", "root");
  state = message(state, "unrelated", "Keep this other task separate.");
  const before = structuredClone(state);
  const context = secretaryTaskContext(state, { ...request, replyTo: "account" });
  assert.deepEqual(
    context.correspondence!.messages.map((m) => m.id),
    ["root", "date", "account"],
  );
  assert.equal(
    context.correspondence!.messages[0]!.userInstructions,
    "Prepare a card payment for 25.01. Ask me for the date.",
  );
  assert.equal(context.correspondence!.messages[1]!.userInstructions, "Use 2026-11-03.");
  assert.equal(context.correspondence!.messages[2]!.preparations[0]!.result.status, "pending");
  assert.equal(context.correspondence!.replyTo, "account");
  assert.deepEqual(state, before);
  assert.deepEqual(
    secretaryLaterReplies(workspaceData(state).secretaryMessages, "root").map((m) => m.id),
    ["date", "account", "other-branch"],
  );
  assert.deepEqual(
    secretaryLaterReplies(workspaceData(state).secretaryMessages, "date").map((m) => m.id),
    ["account"],
  );
  assert.throws(
    () => secretaryCorrespondence(state, "foreign", ["household"]),
    /unavailable in this household/,
  );
});

test("current results distinguish edited saves, plans and voids from original proposals", () => {
  let state = message(initial(), "root", "Prepare two forms.", undefined, [transfer, recurring]);
  const transferId = secretaryPreparationId("root", 0),
    recurringId = secretaryPreparationId("root", 1);
  state = save(state, {
    id: transferId,
    type: "transfer",
    payload: { ...transfer.payload, amount: "26.02" },
  });
  state = applyCommand(state, {
    id: recurringId,
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: {
      kind: "recurring",
      value: { ...recurring.payload, id: recurringId, status: "active", amount: "41.26" },
    },
  });
  let results = secretaryCorrespondence(state, "root", ["household"]).messages[0]!.preparations;
  assert.equal(results[0]!.proposal.payload.amount, "25.01");
  assert.equal(results[0]!.result.status, "recorded");
  assert.equal(
    results[0]!.result.status === "recorded" && results[0]!.result.transfer.cents,
    "2602",
  );
  assert.equal(results[1]!.result.status, "planned");
  assert.equal(
    results[1]!.result.status === "planned" && results[1]!.result.recurring.amount,
    "41.26",
  );
  state = applyCommand(state, {
    id: "user-void",
    expectedRevision: state.revision,
    type: "void",
    payload: {
      targetId: transferId,
      reason: "Synthetic correction",
      recordedAt: "2026-11-04T00:00:00.000Z",
    },
  });
  state = applyCommand(state, {
    id: "user-edited-plan",
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: {
      kind: "recurring",
      value: { ...recurring.payload, id: recurringId, status: "paused", amount: "99.00" },
    },
  });
  const restored = validateState(JSON.parse(JSON.stringify(state)));
  results = secretaryCorrespondence(restored, "root", ["household"]).messages[0]!.preparations;
  assert.equal(results[0]!.result.status, "voided");
  assert.equal(
    results[1]!.result.status === "planned" && results[1]!.result.recurring.status,
    "paused",
  );
  assert.equal(
    results[1]!.result.status === "planned" && results[1]!.result.recurring.amount,
    "99.00",
  );
  assert.equal(state.householdTransactions.length, 0);
  assert.deepEqual(workspaceData(restored).secretaryMessages[0]!.preparations, [
    transfer,
    recurring,
  ]);
});

test("reply context withholds current results outside the selected or admitted books", () => {
  let state = message(initial(), "root", "Prepare two forms.", undefined, [transfer, recurring]);
  state = save(state, {
    id: secretaryPreparationId("root", 0),
    type: "transfer",
    payload: { ...transfer.payload, amount: "876.54" },
  });
  const context = secretaryTaskContext(state, {
    ...request,
    replyTo: "root",
    bookId: "business-a",
  });
  assert.equal(JSON.stringify(context.correspondence).includes("87654"), false);
  assert(
    context.correspondence!.messages[0]!.preparations.every(
      (p) => p.result.status === "outside-scope",
    ),
  );
  const admitted = secretaryTaskContext(
    state,
    { ...request, replyTo: "root" },
    { inbox: [], transactions: [], media: [], books: [] },
  );
  assert(
    admitted.correspondence!.messages[0]!.preparations.every(
      (p) => p.result.status === "outside-scope",
    ),
  );
  // A user may have moved a recurring definition to another book since saving it.
  const id = secretaryPreparationId("root", 1);
  state = applyCommand(state, {
    id,
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: { kind: "recurring", value: { ...recurring.payload, id, status: "active" } },
  });
  state = applyCommand(state, {
    id: "move-plan",
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: {
      kind: "recurring",
      value: {
        ...recurring.payload,
        id,
        status: "active",
        bookId: "business-a",
        accountId: "business-a.bank",
        category: "Other operating cost",
        notes: "Private to the other book",
      },
    },
  });
  assert.deepEqual(secretaryPreparationResult(state, "root", 1, recurring, ["household"]), {
    status: "outside-scope",
  });
});

test("historical results do not admit financial actions or record links into a narrowed task", () => {
  let state = message(initial(), "root", "Prepare a card payment.", undefined, [transfer]);
  const id = secretaryPreparationId("root", 0);
  state = save(state, { id, type: "transfer", payload: transfer.payload });
  const context = secretaryTaskContext(state, {
    ...request,
    replyTo: "root",
    matchText: "no matching records",
  });
  assert.equal(context.transactions.length, 0);
  assert.equal(context.correspondence!.messages[0]!.preparations[0]!.result.status, "recorded");
  assert.throws(
    () =>
      validateSecretaryTaskDecision(
        {
          summary: "Undo an old request",
          actions: [{ action: "void", targetId: id, reason: "An old message requested it" }],
        },
        context,
      ),
    /scope/,
  );
  const feedback = validateSecretaryTaskDecision(
    {
      summary: "Explain the result",
      actions: [],
      message: {
        title: "Old result",
        body: "Inspect the result",
        needsReply: false,
        links: [{ kind: "transaction", targetId: id }],
      },
    },
    context,
  );
  assert(feedback.feedbackWarning);
  assert.deepEqual(feedback.message?.links, []);
  assert.equal(feedback.message?.body, "Inspect the result");
});

test("conversation limits reject before omitting the original request or excessive history", () => {
  let state = initial(),
    previous: string | undefined;
  for (let i = 0; i <= MAX_SECRETARY_CONVERSATION_MESSAGES; i++) {
    const id = `turn-${i}`;
    state = message(state, id, `Clarification ${i}`, previous);
    previous = id;
  }
  assert.throws(
    () => secretaryCorrespondence(state, previous!, ["household"]),
    /20 messages maximum.*no history was omitted/,
  );
  state = initial();
  previous = undefined;
  for (let i = 0; i < 9; i++) {
    const id = `large-${i}`;
    state = message(state, id, "x".repeat(10000), previous);
    previous = id;
  }
  assert.throws(
    () => secretaryCorrespondence(state, previous!, ["household"]),
    /80,000 characters maximum.*no history was omitted/,
  );
});

test("invalid reply cycles and missing ancestors are rejected rather than followed indefinitely", () => {
  let state = message(initial(), "root", "Original request");
  state = message(state, "reply", "Clarification", "root");
  const messages = structuredClone(workspaceData(state).secretaryMessages);
  messages[0]!.origin.replyTo = "reply";
  assert.throws(() => secretaryConversation(messages, "reply"), /cycle/);
  messages[0]!.origin.replyTo = "missing";
  assert.throws(() => secretaryConversation(messages, "reply"), /unavailable/);
});

test("transaction capture remains an exact new source rather than copying conversation claims", () => {
  const state = message(initial(), "root", "An older request with guessed values.");
  const context = secretaryTaskContext(state, {
    ...request,
    replyTo: "root",
    entries: { personId: "" },
  });
  assert.equal(context.correspondence, undefined);
  assert.throws(
    () =>
      secretaryTaskContext(state, { ...request, replyTo: "missing", entries: { personId: "" } }),
    /unavailable/,
  );
});

test("attention follows explicit completion and replies while preserving historical questions and pending forms", () => {
  let state = message(initial(), "root", "Prepare a payment.", undefined, [transfer]);
  const original = workspaceData(state).secretaryMessages[0]!;
  assert.equal(secretaryMessageReplyState(state, original), "needs-reply");
  assert.equal(secretaryMessageHasPendingForms(state, original), true);
  state = message(state, "reply", "Use the date from the receipt.", "root");
  state = message(state, "separate", "A separate unresolved task.");
  let messages = workspaceData(state).secretaryMessages;
  assert.equal(secretaryMessageReplyState(state, messages[0]!), "followed-up");
  assert.equal(secretaryMessageReplyState(state, messages[1]!), "needs-reply");
  assert.equal(secretaryMessageReplyState(state, messages[2]!), "needs-reply");
  assert.equal(
    secretaryMessageHasPendingForms(state, messages[0]!),
    true,
    "A reply does not dismiss an unsaved form.",
  );
  state = applyCommand(state, {
    id: "complete-root",
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: { kind: "secretary-message", value: { ...original, status: "done" } },
  });
  messages = workspaceData(state).secretaryMessages;
  assert.equal(secretaryMessageReplyState(state, messages[0]!), "done");
  assert.equal(secretaryMessageHasPendingForms(state, messages[0]!), false);
  assert.equal(messages[0]!.needsReply, true, "Historical content remains immutable.");
  state = applyCommand(state, {
    id: "reopen-root",
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: { kind: "secretary-message", value: { ...original, status: "read" } },
  });
  assert.equal(
    secretaryMessageReplyState(state, workspaceData(state).secretaryMessages[0]!),
    "followed-up",
  );
  assert.equal(
    secretaryMessageHasPendingForms(state, workspaceData(state).secretaryMessages[0]!),
    true,
  );
  assert.equal(state.transfers.length, 0);
  validateState(state);
});

test("inbox replies, newer processing feedback and explicit source disposition supersede old questions", () => {
  let state = initial();
  const item = {
    id: "source",
    title: "Synthetic source",
    text: "Purchase",
    kind: "expense" as const,
    bookId: "household",
    personId: "",
    documents: [],
    status: "new" as const,
    recordedAt: "2026-11-03T00:00:00.000Z",
    transactionIds: [],
  };
  state = applyCommand(state, {
    id: "source-save",
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: { kind: "intake", value: item },
  });
  const original: SecretaryMessage = {
    id: "source-question",
    title: "Missing date",
    body: "Which date?",
    needsReply: true,
    status: "unread",
    createdAt: item.recordedAt,
    links: [],
    origin: {
      kind: "inbox",
      id: "report",
      itemId: item.id,
      bookId: "household",
      matchText: "",
      instructions: "File this purchase.",
    },
  };
  state = applyCommand(state, {
    id: "question-save",
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: { kind: "secretary-message", value: original },
  });
  assert.equal(secretaryMessageReplyState(state, original), "needs-reply");
  state = applyCommand(state, {
    id: "reply-save",
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: {
      kind: "intake",
      value: {
        ...item,
        replies: [
          {
            id: "date-reply",
            draftId: "",
            text: "2026-11-03",
            questions: ["Which date?"],
            recordedAt: item.recordedAt,
          },
        ],
      },
    },
  });
  assert.equal(secretaryMessageReplyState(state, original), "followed-up");
  const nextQuestion = {
    ...original,
    id: "next-question",
    body: "Which account?",
    origin: { ...original.origin, id: "new-report" },
  };
  state = applyCommand(state, {
    id: "next-question-save",
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: { kind: "secretary-message", value: nextQuestion },
  });
  assert.equal(
    secretaryMessageReplyState(state, nextQuestion),
    "needs-reply",
    "An earlier answer cannot resolve a new question with the same timestamp.",
  );
  const before = structuredClone(state);
  secretaryMessageReplyState(state, original);
  assert.deepEqual(state, before);
  const retainedItem = workspaceData(state).inbox[0]!;
  state = applyCommand(state, {
    id: "archive-source",
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: { kind: "intake", value: { ...retainedItem, status: "archived" } },
  });
  assert.equal(secretaryMessageReplyState(state, original), "done");
  validateState(state);
});

test("conversation work groups branches by audit order and retains older unsaved forms", () => {
  let state = message(initial(), "root-work", "Original utility request", undefined, [recurring]);
  state = message(state, "unrelated-work", "Another task");
  state = message(state, "first-branch", "Use the bank", "root-work");
  state = message(state, "other-branch", "Use the card instead", "root-work");
  const financial = JSON.stringify([
    state.householdTransactions,
    state.transfers,
    state.books,
    state.accounts,
  ]);
  let threads = secretaryThreads(state);
  assert.deepEqual(
    threads.map((t) => t.latest.id),
    ["other-branch", "unrelated-work"],
  );
  const thread = threads[0]!;
  assert.equal(thread.messages.length, 3);
  assert.deepEqual(
    thread.questions.map((m) => m.id),
    ["first-branch", "other-branch"],
  );
  assert.deepEqual(
    thread.pendingForms.map((f) => [f.message.id, f.title]),
    [["root-work", "Internet plan"]],
  );
  assert(secretaryThreadMatches(thread, "original utility"));
  assert(!secretaryThreadMatches(thread, "another task"));
  for (const m of thread.messages)
    state = applyCommand(state, {
      id: `done-${m.id}`,
      expectedRevision: state.revision,
      type: "workspace-change",
      payload: { kind: "secretary-message", value: { ...m, status: "done" } },
    });
  threads = secretaryThreads(state);
  assert.equal(threads[0]!.done, true);
  assert.equal(threads[0]!.unread, 0);
  assert.equal(threads[0]!.pendingForms.length, 0);
  assert.equal(
    JSON.stringify([state.householdTransactions, state.transfers, state.books, state.accounts]),
    financial,
  );
  assert.deepEqual(
    secretaryConversation(workspaceData(state).secretaryMessages, "other-branch").map((m) => m.id),
    ["root-work", "other-branch"],
    "Presentation grouping never merges sibling agent context.",
  );
});

test("presentation groups repeated source passes and transitive explicit replies without joining unrelated sources", () => {
  let state = initial();
  for (const [messageId, itemId, replyTo] of [
    ["source-a", "source-1", undefined],
    ["source-b", "source-2", undefined],
    ["a-pass-2", "source-1", undefined],
    ["bridge", "source-2", "a-pass-2"],
    ["source-c", "source-3", undefined],
  ]) {
    const value: SecretaryMessage = {
      id: messageId!,
      createdAt: "2026-11-03T00:00:00.000Z",
      title: messageId!,
      body: "Synthetic feedback",
      needsReply: true,
      links: [],
      status: "unread",
      origin: {
        kind: "inbox",
        id: `job-${messageId}`,
        itemId,
        ...(replyTo ? { replyTo } : {}),
        instructions: "Review this source",
        bookId: "household",
        matchText: "",
      },
    };
    state = applyCommand(state, {
      id: `save-${messageId}`,
      expectedRevision: state.revision,
      type: "workspace-change",
      payload: { kind: "secretary-message", value },
    });
  }
  const threads = secretaryThreads(state);
  assert.equal(threads.length, 2);
  assert.deepEqual(
    threads[1]!.messages.map((m) => m.id),
    ["source-a", "source-b", "a-pass-2", "bridge"],
  );
  assert.deepEqual(
    threads[1]!.questions.map((m) => m.id),
    ["bridge"],
  );
  assert.equal(threads[0]!.latest.id, "source-c");
});

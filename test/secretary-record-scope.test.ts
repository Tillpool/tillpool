import assert from "node:assert/strict";
import { test } from "node:test";
import { applyCommand, createState, validateState, type Command } from "../src/shared/domain.js";
import {
  secretaryTaskContext,
  secretaryTaskScope,
  secretaryTaskRecordOptions,
  validateSecretaryTaskDecision,
  validateSecretaryTaskRequest,
  type SecretaryTaskRequest,
} from "../src/shared/secretary-tasks.js";
import { validateSecretaryRecordScope } from "../src/shared/secretary-record-scope.js";
import { workspaceData } from "../src/shared/workspace.js";

const request: SecretaryTaskRequest = {
  instructions: "Review the selected records.",
  bookId: "household",
  matchText: "",
  allowTrash: false,
  allowVoid: false,
};
function fixture() {
  let state = createState(
    {
      name: "Synthetic record scope",
      openingDate: "2026-01-01",
      mainBalance: "1000",
      mainCardBalance: "0",
      people: ["Alex"],
      businesses: [],
    },
    "synthetic",
    "2026-11-03T12:00:00.000Z",
  );
  function save(command: Omit<Command, "expectedRevision">) {
    state = applyCommand(state, { ...command, expectedRevision: state.revision } as Command);
  }
  for (const [id, date] of [
    ["oct-expense", "2026-10-31"],
    ["nov-expense", "2026-11-01"],
    ["dec-expense", "2026-12-01"],
  ] as const) {
    save({
      id,
      expectedRevision: state.revision,
      type: "personal-expense",
      payload: {
        date,
        amount: "10",
        payee: "Synthetic supplier",
        category: "Other personal expense",
        fundingAccountId: "household.bank",
        memo: "",
      },
    } as Command);
    save({
      id: `save-source-${id}`,
      expectedRevision: state.revision,
      type: "workspace-change",
      payload: {
        kind: "intake",
        value: {
          id: `source-${id}`,
          title: `Receipt ${id}`,
          text: "Synthetic source",
          kind: "expense",
          bookId: "household",
          personId: "",
          documents: [],
          status: "reviewed",
          recordedAt: `${date}T12:00:00.000Z`,
          transactionIds: [id],
        },
      },
    } as Command);
  }
  return state;
}

test("date scopes use inclusive transaction and UTC received dates before linked records are admitted", () => {
  const state = fixture(),
    before = JSON.stringify(state);
  const context = secretaryTaskContext(state, {
    ...request,
    recordScope: { from: "2026-11-01", to: "2026-11-30" },
  });
  assert.deepEqual(
    context.transactions.map((t) => t.id),
    ["nov-expense"],
  );
  assert.deepEqual(
    context.inbox.map((i) => i.id),
    ["source-nov-expense"],
  );
  assert.equal(JSON.stringify(state), before);
  assert.throws(
    () =>
      validateSecretaryTaskDecision(
        {
          summary: "Wrong target",
          actions: [{ action: "void", targetId: "oct-expense", reason: "Linked elsewhere" }],
        },
        context,
      ),
    /outside this task/,
  );
});

test("explicit selection intersects date, book and text bounds and never admits a linked unselected operation", () => {
  const state = fixture();
  const context = secretaryTaskContext(state, {
    ...request,
    recordScope: {
      from: "2026-11-01",
      to: "2026-11-30",
      selection: { inbox: ["source-nov-expense"], transactions: [], media: [] },
    },
  });
  assert.equal(context.inbox.length, 1);
  assert.deepEqual(context.inbox[0]!.transactionIds, []);
  assert.equal(context.transactions.length, 0);
  assert.throws(
    () =>
      validateSecretaryTaskDecision(
        {
          summary: "Wrong target",
          actions: [
            { action: "void", targetId: "nov-expense", reason: "Linked to the selected document" },
          ],
        },
        context,
      ),
    /outside this task/,
  );
  const empty = secretaryTaskContext(state, {
    ...request,
    recordScope: { from: "", to: "", selection: { inbox: [], transactions: [], media: [] } },
  });
  assert.equal(empty.inbox.length + empty.transactions.length + empty.media.length, 0);
  assert(empty.preparation?.accounts.length);
});

test("permission continuations reuse the original admitted IDs after their own changes and exclude new matching records", () => {
  let state = fixture();
  const scoped = { ...request, recordScope: { from: "2026-11-01", to: "2026-11-30" } };
  const admitted = secretaryTaskScope(secretaryTaskContext(state, scoped));
  state = applyCommand(state, {
    id: "new-matching",
    expectedRevision: state.revision,
    type: "personal-expense",
    payload: {
      date: "2026-11-02",
      amount: "12",
      payee: "Synthetic supplier",
      category: "Other personal expense",
      fundingAccountId: "household.bank",
      memo: "",
    },
  });
  assert.equal(secretaryTaskContext(state, scoped).transactions.length, 2);
  assert.deepEqual(
    secretaryTaskContext(state, scoped, admitted).transactions.map((t) => t.id),
    ["nov-expense"],
  );
  assert.equal(workspaceData(state).inbox.length, 3);
});

test("record choices remain available when a context is too large, so explicit selection can narrow it", () => {
  const state = fixture();
  const source = state.workspaceChanges.find((change) => change.type === "intake")!;
  if (source.type === "intake") source.value.text = "x".repeat(200001);
  assert.throws(() => secretaryTaskContext(state, request), /Too many records/);
  const options = secretaryTaskRecordOptions(state, request);
  assert.equal(options.inbox.total, 3);
  assert.equal(options.transactions.total, 3);
  assert.equal(options.transactions.records[1]!.id, "nov-expense");
  const narrowed = secretaryTaskContext(state, {
    ...request,
    recordScope: {
      from: "",
      to: "",
      selection: { inbox: [], transactions: ["nov-expense"], media: [] },
    },
  });
  assert.equal(narrowed.transactions.length, 1);
  assert.equal(narrowed.inbox.length, 0);
});

test("record scope rejects impossible dates, duplicates, oversized/partial selections and incompatible task types", () => {
  for (const invalid of [
    { from: "2026-02-30", to: "" },
    { from: "2026-11-30", to: "2026-11-01" },
    { from: "", to: "", selection: { inbox: ["same", "same"], transactions: [], media: [] } },
    { from: "", to: "", selection: { inbox: [], transactions: [] } },
    {
      from: "",
      to: "",
      selection: {
        inbox: Array.from({ length: 201 }, (_, n) => `id-${n}`),
        transactions: [],
        media: [],
      },
    },
  ])
    assert.throws(() => validateSecretaryRecordScope(invalid));
  assert.throws(
    () =>
      validateSecretaryTaskRequest({
        ...request,
        entries: { personId: "" },
        recordScope: { from: "", to: "" },
      }),
    /only to general/,
  );
  assert.throws(
    () => validateSecretaryTaskRequest({ ...request, previewRevision: -1 }),
    /record number/,
  );
  const normalized = validateSecretaryTaskRequest({
    ...request,
    recordScope: { selection: { inbox: [], transactions: [], media: [] } },
    previewRevision: 0,
  });
  assert.deepEqual(normalized.recordScope, {
    from: "",
    to: "",
    selection: { inbox: [], transactions: [], media: [] },
  });
});

test("retained conversation limits cannot disappear implicitly on follow-up and remain validated in recovery", () => {
  const base = fixture();
  const recordScope = {
    from: "2026-11-01",
    to: "2026-11-30",
    selection: { inbox: [], transactions: ["nov-expense"], media: [] },
  };
  const state = applyCommand(base, {
    id: "save-scoped-message",
    expectedRevision: base.revision,
    type: "workspace-change",
    payload: {
      kind: "secretary-message",
      value: {
        id: "scoped-message",
        title: "Review complete",
        body: "One selected payment reviewed.",
        needsReply: false,
        links: [],
        status: "unread",
        createdAt: "2026-11-03T12:00:00.000Z",
        origin: {
          kind: "task",
          id: "scoped-task",
          instructions: request.instructions,
          bookId: request.bookId,
          matchText: "",
          recordScope,
        },
      },
    },
  });
  assert.throws(
    () => secretaryTaskContext(state, { ...request, replyTo: "scoped-message" }),
    /conversation has date or record limits/,
  );
  const context = secretaryTaskContext(state, {
    ...request,
    replyTo: "scoped-message",
    recordScope,
  });
  assert.deepEqual(context.correspondence!.messages[0]!.recordScope, recordScope);
  assert.deepEqual(
    context.transactions.map((t) => t.id),
    ["nov-expense"],
  );
  const explicitNew = secretaryTaskContext(state, {
    ...request,
    replyTo: "scoped-message",
    recordScope: { from: "", to: "" },
  });
  assert.equal(
    explicitNew.transactions.length,
    3,
    "An explicitly chosen new scope is allowed with fresh permissions.",
  );
  const restored = validateState(JSON.parse(JSON.stringify(state)));
  assert.deepEqual(workspaceData(restored).secretaryMessages[0]!.origin.recordScope, recordScope);
  const invalid = structuredClone(restored);
  const change = invalid.workspaceChanges.find((entry) => entry.type === "secretary-message")!;
  if (change.type === "secretary-message") change.value.origin.recordScope!.from = "2026-02-30";
  assert.throws(() => validateState(invalid), /history/);
  if (change.type === "secretary-message")
    assert.throws(
      () =>
        applyCommand(base, {
          id: "save-invalid-scope",
          expectedRevision: base.revision,
          type: "workspace-change",
          payload: { kind: "secretary-message", value: change.value },
        }),
      /valid date/,
    );
});

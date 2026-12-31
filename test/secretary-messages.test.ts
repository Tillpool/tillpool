import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQLiteStore } from "../src/server/store.js";
import { SecretaryService } from "../src/server/secretary.js";
import { defaultAgentSettings, type AnalysisJob } from "../src/shared/analysis.js";
import { defaultSecretarySettings, validateSecretaryDecision } from "../src/shared/secretary.js";
import { workspaceData } from "../src/shared/workspace.js";
import { validateState, accountBalance, type Command } from "../src/shared/domain.js";
import { canonical, DomainError } from "../src/shared/validation.js";
import {
  validateSecretaryMessageDraft,
  type SecretaryMessageDraft,
} from "../src/shared/secretary-messages.js";
import {
  secretaryTaskContext,
  validateSecretaryTaskDecision,
  validateSecretaryTaskRequest,
  type SecretaryTaskRequest,
  type SecretaryTaskContext,
  type SecretaryTaskDecision,
} from "../src/shared/secretary-tasks.js";
import { withoutSecretaryFeedback } from "./support/secretary-feedback.js";

const request: SecretaryTaskRequest = {
  instructions: "Help me record a transfer. Ask what information you need.",
  bookId: "household",
  matchText: "",
  allowTrash: false,
  allowVoid: false,
};
const message: SecretaryMessageDraft = {
  title: "Transfer details needed",
  body: "Which accounts, date and amount should be used? Open Record a transfer once you have them.",
  needsReply: true,
  questions: [
    {
      id: "payment-date",
      label: "Payment date",
      type: "date",
      hint: "Actual payment date",
      options: [],
    },
  ],
  links: [{ kind: "tool", targetId: "transfer" }],
};
const metadata = {
  runner: "synthetic",
  modelSelection: {
    useCase: "secretary" as const,
    mode: "default" as const,
    model: "synthetic",
    reasoning: "high" as const,
    sourceCharacters: 0,
    explanation: "Synthetic test",
  },
};
async function fixture(
  decide: (
    request: SecretaryTaskRequest,
    context: SecretaryTaskContext,
  ) => Promise<SecretaryTaskDecision> = async () => ({
    summary: "Transfer guidance prepared.",
    actions: [],
    message,
  }),
) {
  const dir = await mkdtemp(join(tmpdir(), "tillpool-secretary-feedback-"));
  const store = new SQLiteStore(join(dir, "ledger.sqlite"));
  await store.create({
    name: "Synthetic feedback",
    mainBalance: "1000",
    mainCardBalance: "0",
    openingDate: "2026-01-01",
    people: ["Alex"],
    businesses: [{ name: "Studio", owner: "Alex", balance: "0", cardBalance: "0" }],
  });
  let calls = 0;
  const analysis = {
    isBusy: () => false,
    status: () => ({
      settings: { ...defaultAgentSettings(), runner: "codex" as const },
      executable: "synthetic",
    }),
    processInstruction: async (r: SecretaryTaskRequest, c: SecretaryTaskContext) => {
      calls++;
      return { ...metadata, decision: await decide(r, c) };
    },
    processSecretary: async (id: string): Promise<AnalysisJob> => {
      calls++;
      const item = workspaceData((await store.load())!.state).inbox.find((i) => i.id === id)!;
      const line = item.text.split("\n").find((l) => l.includes("2026-11-01"))!;
      const candidates = (
        [
          ["payee", "Synthetic supplies"],
          ["date", "2026-11-01"],
          ["amount", "12.34"],
        ] as const
      ).map(([field, value]) => ({
        id: field,
        field,
        value,
        uncertainty: "",
        source: {
          sourceId: `notes:${id}`,
          sourceName: "Original inbox notes",
          page: 1,
          line: item.text.split("\n").indexOf(line) + 1,
          snippet: line,
        },
      }));
      return {
        id: "synthetic-entry-job",
        itemId: id,
        mode: "agent",
        status: "completed",
        stage: "ready",
        createdAt: new Date().toISOString(),
        runner: "synthetic",
        result: {
          documents: [],
          agent: {
            summary: "One source-backed expense",
            questions: [],
            candidates,
            secretary: {
              action: "prepare",
              reason: "Prepared one purchase from your list.",
              kind: "expense",
              bookId: item.bookId,
              personId: "",
              category: "Other personal expense",
              transactions: [
                {
                  kind: "expense",
                  bookId: item.bookId,
                  personId: "",
                  category: "Other personal expense",
                  memo: "",
                  targetId: "",
                  payeeCandidate: 0,
                  dateCandidate: 1,
                  amountCandidate: 2,
                },
              ],
            },
          },
        },
      };
    },
  };
  let service = new SecretaryService(store, analysis, dir, undefined, false);
  await service.configure({
    revision: 0,
    settings: { ...defaultSecretarySettings(), enabled: true, mode: "off" },
  });
  const wait = async () => {
    for (let n = 0; n < 500; n++) {
      const s = await service.status();
      if (!s.activeTaskId) return s.instructionReports![0]!;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw Error("Task timeout");
  };
  const execute = async (command: Pick<Command, "type" | "payload">) => {
    const w = (await store.load())!;
    return store.execute(w.slotId, {
      ...command,
      id: crypto.randomUUID(),
      expectedRevision: w.state.revision,
    } as Command);
  };
  return {
    store,
    dir,
    analysis,
    get service() {
      return service;
    },
    wait,
    execute,
    calls: () => calls,
    restart: () => {
      service.close();
      service = new SecretaryService(store, analysis, dir, undefined, false);
    },
    close: async () => {
      service.close();
      store.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

test("empty-scope tasks leave durable messages, preserve all financial records and retain reply context without permissions", async () => {
  const contexts: SecretaryTaskContext[] = [];
  const f = await fixture(async (_r, c) => {
    contexts.push(c);
    return { summary: "Guidance prepared", actions: [], message };
  });
  try {
    const before = (await f.store.load())!.state;
    await f.service.instruct({ ...request, requestId: "help-1" });
    const report = await f.wait();
    assert.equal(report.outcome, "completed", report.summary);
    let state = (await f.store.load())!.state;
    const saved = workspaceData(state).secretaryMessages[0]!;
    assert.equal(saved.id, report.messageId);
    assert.equal(saved.status, "unread");
    assert.deepEqual(saved.links, message.links);
    assert.deepEqual(saved.questions, message.questions);
    assert.deepEqual(withoutSecretaryFeedback(state), before);
    assert.equal(contexts[0]!.inbox.length + contexts[0]!.transactions.length, 0);
    await f.execute({
      type: "workspace-change",
      payload: { kind: "secretary-message", value: { ...saved, status: "done" } },
    });
    f.restart();
    assert.equal(workspaceData((await f.store.load())!.state).secretaryMessages[0]!.status, "done");
    const replay = await f.service.instruct({ ...request, requestId: "help-1" });
    assert(!replay.activeTaskId);
    assert.equal(f.calls(), 1);
    await assert.rejects(
      f.service.instruct({ ...request, requestId: "help-1", allowVoid: true }),
      /already used/,
    );
    await f.service.instruct({
      ...request,
      instructions: "The amount is 42.50. Help me choose the next step.",
      replyTo: saved.id,
    });
    await f.wait();
    assert.equal(contexts[1]!.correspondence!.messages[0]!.body, message.body);
    assert.deepEqual(contexts[1]!.correspondence!.messages[0]!.questions, message.questions);
    state = (await f.store.load())!.state;
    assert.equal(workspaceData(state).secretaryMessages[1]!.origin.replyTo, saved.id);
    validateState(state);
    const copy = new SQLiteStore(join(f.dir, "restored.sqlite"));
    try {
      await copy.restore(state, null, null);
      assert.deepEqual(
        workspaceData((await copy.load())!.state).secretaryMessages,
        workspaceData(state).secretaryMessages,
      );
    } finally {
      copy.close();
    }
  } finally {
    await f.close();
  }
});

test("messages keep immutable audited content and reject invalid links, status, scope, and foreign replies", async () => {
  const f = await fixture();
  try {
    await f.service.instruct(request);
    await f.wait();
    const state = (await f.store.load())!.state;
    const saved = workspaceData(state).secretaryMessages[0]!;
    await assert.rejects(
      f.execute({
        type: "workspace-change",
        payload: { kind: "secretary-message", value: { ...saved, body: "Changed by a retry" } },
      }),
      /Only their status/,
    );
    await assert.rejects(
      f.execute({
        type: "workspace-change",
        payload: {
          kind: "secretary-message",
          value: { ...saved, id: "starts-done", status: "done" },
        },
      }),
      /start unread/,
    );
    await assert.rejects(
      f.service.instruct({ ...request, replyTo: "foreign-message" }),
      /unavailable in this household/,
    );
    assert.throws(
      () =>
        validateSecretaryMessageDraft({
          ...message,
          links: [{ kind: "tool", targetId: "https://example.test" }],
        }),
      /ID/,
    );
    assert.throws(
      () =>
        validateSecretaryMessageDraft({
          ...message,
          links: [{ kind: "tool", targetId: "settings" }],
        }),
      /available/,
    );
    assert(
      validateSecretaryTaskDecision(
        {
          summary: "Invalid",
          actions: [],
          message: { ...message, links: [{ kind: "inbox", targetId: "outside" }] },
        },
        secretaryTaskContext(state, request),
      ).feedbackWarning,
    );
    assert.throws(
      () => validateSecretaryMessageDraft({ ...message, body: "x".repeat(4001) }),
      /4000/,
    );
    const corrupt = structuredClone(state);
    (
      corrupt.workspaceChanges.find((c) => c.type === "secretary-message")!
        .value as unknown as Record<string, unknown>
    ).status = "done";
    assert.throws(() => validateState(corrupt));
  } finally {
    await f.close();
  }
});

test("transaction tasks capture exact source text and file only under explicit validated grants; lost-response retry is durable", async () => {
  const f = await fixture();
  try {
    const instructions = "Record this expense.\n2026-11-01 | Synthetic supplies | 12.34";
    const input = {
      ...request,
      instructions,
      entries: { personId: "", expenseAccountId: "household.bank" },
      requestId: "list-1",
    };
    const execute = f.store.execute.bind(f.store);
    let injected = false;
    f.store.execute = async (slot, command) => {
      if (!injected && command.type === "workspace-change" && command.payload.kind === "intake") {
        injected = true;
        throw new DomainError("Concurrent edit", "conflict");
      }
      return execute(slot, command);
    };
    await f.service.instruct(input);
    const report = await f.wait();
    assert.equal(report.outcome, "completed", report.summary);
    assert(report.entryItemId);
    const state = (await f.store.load())!.state;
    const item = workspaceData(state).inbox[0]!;
    assert.equal(item.text, instructions);
    assert.equal(item.instructions!.text, instructions);
    assert.equal(item.transactionIds.length, 1);
    assert.equal(accountBalance(state, "household.bank"), 98766n);
    assert.equal(workspaceData(state).secretaryMessages.length, 1);
    assert.equal(workspaceData(state).secretaryMessages[0]!.links[0]!.targetId, item.id);
    validateState(state);
    f.restart();
    await f.service.instruct(input);
    assert.equal(f.calls(), 1);
    assert.equal((await f.store.load())!.state.revision, state.revision);
    // Receipts survive report retention; retrying an old request cannot capture or file again.
    for (let i = 0; i < 21; i++) {
      await f.service.instruct({ ...request, requestId: `later-${i}` });
      await f.wait();
    }
    const calls = f.calls();
    await f.service.instruct(input);
    assert.equal(f.calls(), calls);
    assert.equal(workspaceData((await f.store.load())!.state).inbox.length, 1);
  } finally {
    await f.close();
  }
});

test("transaction tasks default to drafts and reject route/recipient/cleanup mistakes before saving a source or calling an agent", async () => {
  const f = await fixture();
  try {
    const input = {
      ...request,
      instructions: "2026-11-01 | Synthetic supplies | 12.34",
      entries: { personId: "" },
    };
    const before = (await f.store.load())!.state;
    for (const bad of [
      { ...input, entries: { personId: "", expenseAccountId: "foreign.bank" } },
      { ...input, entries: { personId: "foreign" } },
      { ...input, entries: { personId: "", incomeAccountId: "business-a.bank" } },
      { ...input, allowVoid: true },
      { ...input, permissionMode: "auto" },
      { ...input, bookId: "" },
    ]) {
      await assert.rejects(f.service.instruct(bad));
      assert.equal(f.calls(), 0);
      assert.equal(canonical((await f.store.load())!.state), canonical(before));
    }
    await f.service.instruct(input);
    const report = await f.wait();
    assert.equal(report.outcome, "completed", report.summary);
    const state = (await f.store.load())!.state;
    const item = workspaceData(state).inbox[0]!;
    assert.equal(item.transactionIds.length, 0);
    assert.equal(item.drafts!.length, 1);
    assert.equal(accountBalance(state, "household.bank"), 100000n);
    assert(workspaceData(state).secretaryMessages[0]!.needsReply);
  } finally {
    await f.close();
  }
});

test("feedback storage failure remains visible in the completed task report without hiding its work", async () => {
  const f = await fixture();
  try {
    const execute = f.store.execute.bind(f.store);
    f.store.execute = async (slot, c) => {
      if (c.type === "workspace-change" && c.payload.kind === "secretary-message")
        throw Error("Synthetic storage failure");
      return execute(slot, c);
    };
    await f.service.instruct(request);
    const report = await f.wait();
    assert.equal(report.outcome, "completed");
    assert.match(report.feedbackError!, /storage failure/);
    assert.equal(report.messageId, undefined);
  } finally {
    await f.close();
  }
});

test("adapter validation notices survive task revalidation and a restart", async () => {
  const f = await fixture(async (_r, context) =>
    validateSecretaryTaskDecision(
      {
        summary: "Details needed",
        actions: [],
        feedbackWarning: "Model-supplied warning",
        message: {
          ...message,
          links: [...message.links, { kind: "transaction", targetId: "outside" }, ...message.links],
          preparations: [{ kind: "invalid" }],
        },
      },
      context,
    ),
  );
  try {
    await f.service.instruct(request);
    const report = await f.wait();
    assert.equal(report.outcome, "completed");
    assert.match(report.feedbackWarning!, /links were omitted/);
    assert.match(report.feedbackWarning!, /prepared forms were omitted/);
    assert.doesNotMatch(report.feedbackWarning!, /Model-supplied|outside/);
    assert.deepEqual(report.message, message);
    f.restart();
    const saved = workspaceData((await f.store.load())!.state).secretaryMessages[0]!;
    assert.equal(saved.body, report.feedbackWarning + "\n\n" + message.body);
    assert.deepEqual(saved.links, message.links);
    assert.deepEqual(saved.questions, message.questions);
    assert.equal(
      (await f.service.status()).instructionReports![0]!.feedbackWarning,
      report.feedbackWarning,
    );
  } finally {
    await f.close();
  }
});

test("full-length task notes retain recorded outcomes and omitted-form warnings", async () => {
  let targets: string[] = [];
  const note = "Synthetic review detail. ".repeat(200).slice(0, 3999) + ".";
  const f = await fixture(async () => ({
    summary: "Review complete.",
    actions: targets.map((targetId) => ({ action: "void", targetId, reason: "Synthetic cleanup" })),
    message: {
      ...message,
      body: note,
      preparations: [{ kind: "invalid" }] as unknown as SecretaryMessageDraft["preparations"],
    },
  }));
  try {
    for (const payee of ["Synthetic removable expense", "Synthetic protected expense"])
      await f.execute({
        type: "personal-expense",
        payload: {
          date: "2026-11-01",
          amount: "12.34",
          payee,
          memo: "Synthetic record",
          category: "Other personal expense",
          fundingAccountId: "household.bank",
        },
      });
    targets = (await f.store.load())!.state.householdTransactions.map((t) => t.id);
    const execute = f.store.execute.bind(f.store);
    f.store.execute = async (slot, command) => {
      if (command.type === "void" && command.payload.targetId === targets[1])
        throw Error("Synthetic protected expense");
      return execute(slot, command);
    };
    await f.service.instruct({ ...request, allowVoid: true });
    const report = await f.wait();
    assert.equal(report.outcome, "completed", report.summary);
    assert.equal(report.actions.filter((a) => a.result === "applied").length, 1);
    assert.equal(report.actions.filter((a) => a.result === "blocked").length, 1);
    assert(report.feedbackWarning);
    const state = (await f.store.load())!.state;
    const saved = workspaceData(state).secretaryMessages[0]!;
    assert.match(saved.body, /^Recorded result: 1 applied; 1 proposed, blocked or declined\./);
    assert(saved.body.includes(report.feedbackWarning));
    assert.match(saved.body, /Secretary note shortened/);
    assert(saved.body.length <= 4000);
    assert.equal(report.message!.body, note);
    assert.equal(saved.needsReply, true);
    assert.equal(accountBalance(state, "household.bank"), 98766n);
    assert.deepEqual(
      state.voids.map((v) => v.targetId),
      [targets[0]],
    );
    validateState(state);
    f.restart();
    assert.deepEqual(workspaceData((await f.store.load())!.state).secretaryMessages[0], saved);
  } finally {
    await f.close();
  }
});

test("review-only proposals keep their recorded outcome when the note fills the message limit", async () => {
  let targetId = "";
  const f = await fixture(async () => ({
    summary: "A proposed cleanup for review.",
    actions: [{ action: "void", targetId, reason: "Propose only" }],
    message: { ...message, body: "R".repeat(4000) },
  }));
  try {
    await f.execute({
      type: "personal-expense",
      payload: {
        date: "2026-11-01",
        amount: "12.34",
        payee: "Synthetic expense",
        memo: "",
        category: "Other personal expense",
        fundingAccountId: "household.bank",
      },
    });
    const before = (await f.store.load())!.state;
    targetId = before.householdTransactions[0]!.id;
    await f.service.instruct(request);
    const report = await f.wait();
    assert.equal(report.actions[0]!.result, "proposed");
    const state = (await f.store.load())!.state;
    const saved = workspaceData(state).secretaryMessages[0]!;
    assert.match(saved.body, /^Recorded result: 0 applied; 1 proposed, blocked or declined\./);
    assert.match(saved.body, /Secretary note shortened/);
    assert.deepEqual(withoutSecretaryFeedback(state), before);
  } finally {
    await f.close();
  }
});

test("failed tasks disclose actions already applied before the failure", async () => {
  let targetId = "";
  const f = await fixture(async () => ({
    summary: "Cleanup proposed.",
    actions: [{ action: "void", targetId, reason: "Synthetic cleanup" }],
    message,
  }));
  try {
    await f.execute({
      type: "personal-expense",
      payload: {
        date: "2026-11-01",
        amount: "12.34",
        payee: "Synthetic expense",
        memo: "",
        category: "Other personal expense",
        fundingAccountId: "household.bank",
      },
    });
    targetId = (await f.store.load())!.state.householdTransactions[0]!.id;
    Object.assign(f.analysis, {
      withInstructionSession: async (
        run: (session: {
          processInstruction: typeof f.analysis.processInstruction;
        }) => Promise<void>,
      ) => {
        await run({ processInstruction: f.analysis.processInstruction });
        throw Error("Synthetic session failure after applying work");
      },
    });
    await f.service.instruct({ ...request, allowVoid: true });
    const report = await f.wait();
    assert.equal(report.outcome, "failed");
    assert.equal(report.actions[0]!.result, "applied");
    const state = (await f.store.load())!.state;
    const saved = workspaceData(state).secretaryMessages[0]!;
    assert.match(saved.body, /^Recorded result: 1 applied; 0 proposed, blocked or declined\./);
    assert.match(saved.body, /Synthetic session failure/);
    assert.equal(saved.needsReply, true);
    assert.equal(accountBalance(state, "household.bank"), 100000n);
    assert.deepEqual(
      state.voids.map((v) => v.targetId),
      [targetId],
    );
    validateState(state);
  } finally {
    await f.close();
  }
});

test("a full-length read-only answer remains complete when no application notices are needed", async () => {
  const body = "A".repeat(4000);
  const f = await fixture(async () => ({
    summary: "Question answered.",
    actions: [],
    message: { ...message, body },
  }));
  try {
    const before = (await f.store.load())!.state;
    await f.service.instruct(request);
    const report = await f.wait();
    assert.equal(report.outcome, "completed");
    const state = (await f.store.load())!.state;
    assert.equal(workspaceData(state).secretaryMessages[0]!.body, body);
    assert.deepEqual(withoutSecretaryFeedback(state), before);
  } finally {
    await f.close();
  }
});

test("model message contracts reject invalid payloads and transaction requests keep filing permissions separate", () => {
  assert(
    validateSecretaryDecision({
      action: "skip",
      reason: "Needs a date",
      kind: "expense",
      bookId: "",
      personId: "",
      category: "",
      transactions: [],
      message: { ...message, needsReply: "yes" },
    }).feedbackWarning,
  );
  assert.throws(
    () =>
      validateSecretaryTaskRequest({
        ...request,
        entries: { personId: "", incomeApproval: "bypass" },
      }),
    /approval/,
  );
});

test("inbox feedback reports actual blocked filing even if the model predicted success", async () => {
  const f = await fixture();
  try {
    const run = f.analysis.processSecretary;
    f.analysis.processSecretary = async (id) => {
      const job = await run(id);
      job.result!.agent!.secretary!.message = {
        title: "All transactions filed",
        body: "The purchase is ready.",
        needsReply: false,
        links: [],
      };
      return job;
    };
    const execute = f.store.execute.bind(f.store);
    f.store.execute = async (slot, c) => {
      if (c.type === "document-entry") throw Error("Synthetic posting failure");
      return execute(slot, c);
    };
    await f.execute({
      type: "workspace-change",
      payload: {
        kind: "intake",
        value: {
          id: "blocked-list",
          title: "Supplies",
          text: "2026-11-01 | Synthetic supplies | 12.34",
          kind: "expense",
          bookId: "household",
          personId: "",
          documents: [],
          status: "new",
          recordedAt: new Date().toISOString(),
          transactionIds: [],
          instructions: {
            text: "Record this purchase.",
            expenseAccountId: "household.bank",
            revisionMode: "suggest",
            targetIds: [],
          },
        },
      },
    });
    await f.service.configure({
      revision: (await f.service.status()).revision,
      settings: { ...defaultSecretarySettings(), enabled: true, mode: "continuous" },
    });
    await f.service.tick();
    const state = (await f.store.load())!.state;
    const saved = workspaceData(state).secretaryMessages[0]!;
    assert.equal(saved.needsReply, true);
    assert.match(saved.title, /Review/);
    assert.match(saved.body, /Recorded result/);
    assert.match(saved.body, /review/i);
    assert.equal(accountBalance(state, "household.bank"), 100000n);
  } finally {
    await f.close();
  }
});

test("a transaction-list capture failure never links to a source that was not saved", async () => {
  const f = await fixture();
  try {
    const execute = f.store.execute.bind(f.store);
    f.store.execute = async (slot, c) => {
      if (c.type === "workspace-change" && c.payload.kind === "intake")
        throw Error("Synthetic capture failure");
      return execute(slot, c);
    };
    await f.service.instruct({
      ...request,
      instructions: "2026-11-01 | Synthetic supplies | 12.34",
      entries: { personId: "" },
    });
    const report = await f.wait();
    assert.equal(report.outcome, "failed");
    assert.equal(report.entryItemId, undefined);
    assert.equal(f.calls(), 0);
    const data = workspaceData((await f.store.load())!.state);
    assert.equal(data.inbox.length, 0);
    assert.deepEqual(data.secretaryMessages[0]!.links, []);
    assert.match(data.secretaryMessages[0]!.body, /capture failure/);
  } finally {
    await f.close();
  }
});

for (const invalid of ["payload", "scope"])
  test(`invalid optional message ${invalid} cannot block a valid, permitted transaction`, async () => {
    const f = await fixture();
    try {
      const run = f.analysis.processSecretary;
      f.analysis.processSecretary = async (id) => {
        const job = await run(id);
        job.result!.agent!.secretary = validateSecretaryDecision({
          ...job.result!.agent!.secretary,
          message:
            invalid === "payload"
              ? { ...message, body: "x".repeat(4001) }
              : {
                  ...message,
                  links: [...message.links, { kind: "inbox", targetId: "outside" }],
                  preparations: [{ kind: "invalid" }],
                },
        });
        return job;
      };
      await f.service.instruct({
        ...request,
        instructions: "2026-11-01 | Synthetic supplies | 12.34",
        entries: { personId: "", expenseAccountId: "household.bank" },
      });
      const report = await f.wait();
      assert.equal(report.outcome, "completed", report.summary);
      assert(report.feedbackWarning);
      assert.equal(report.feedbackError, undefined);
      const state = (await f.store.load())!.state;
      assert.equal(accountBalance(state, "household.bank"), 98766n);
      const saved = workspaceData(state).secretaryMessages[0]!;
      assert.equal(saved.title, "Transactions filed");
      assert(!saved.links.some((l) => l.targetId === "outside"));
      assert.match(saved.body, /omitted/);
      assert.equal(saved.needsReply, invalid === "scope");
      if (invalid === "scope") {
        assert.deepEqual(saved.questions, message.questions);
        assert.deepEqual(saved.links, [
          { kind: "inbox", targetId: report.entryItemId },
          ...message.links,
        ]);
        assert.match(saved.body, /prepared forms were omitted/);
        assert.match(saved.body, /links were omitted/);
        assert(saved.body.includes(message.body));
      }
    } finally {
      await f.close();
    }
  });

test("Secretary prepares scoped transfer and recurring forms without posting or creating schedules", async () => {
  const f = await fixture(async (_r, c) => {
    assert.deepEqual(
      c.preparation!.books.map((b) => b.id),
      ["household"],
    );
    assert(c.preparation!.accounts.every((a) => a.bookId === "household"));
    return {
      summary: "Two forms prepared for your review.",
      actions: [],
      message: {
        ...message,
        needsReply: false,
        preparations: [
          {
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
          },
          {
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
          },
        ],
      },
    };
  });
  try {
    const before = (await f.store.load())!.state;
    await f.service.instruct(request);
    const report = await f.wait();
    assert.equal(report.outcome, "completed", report.summary);
    const after = (await f.store.load())!.state;
    assert.deepEqual(withoutSecretaryFeedback(after), before);
    assert.equal(workspaceData(after).secretaryMessages[0]!.preparations!.length, 2);
    assert.equal(workspaceData(after).recurring.length, 0);
    assert.equal(after.transfers.length, 0);
    f.restart();
    assert.deepEqual((await f.store.load())!.state, after);
    validateState(after);
  } finally {
    await f.close();
  }
});

for (const invalid of [false, true])
  test(`inbox capture retains prepared forms beside valid filing, isolating invalid=${invalid}`, async () => {
    const f = await fixture();
    try {
      const run = f.analysis.processSecretary;
      f.analysis.processSecretary = async (id) => {
        const job = await run(id);
        job.result!.agent!.secretary = validateSecretaryDecision({
          ...job.result!.agent!.secretary,
          message: {
            ...message,
            preparations: [
              {
                kind: "transfer",
                title: "Separate card payment",
                payload: {
                  bookId: "household",
                  type: "card-payment",
                  date: "2026-11-03",
                  amount: "25.01",
                  memo: "Synthetic payment",
                  fromAccountId: "household.bank",
                  toAccountId: invalid ? "foreign.card" : "household.card",
                },
              },
            ],
          },
        });
        return job;
      };
      await f.service.instruct({
        ...request,
        instructions: "2026-11-01 | Synthetic supplies | 12.34",
        entries: { personId: "", expenseAccountId: "household.bank" },
      });
      const report = await f.wait();
      assert.equal(report.outcome, "completed", report.summary);
      const state = (await f.store.load())!.state;
      assert.equal(accountBalance(state, "household.bank"), 98766n);
      assert.equal(state.transfers.length, 0);
      const saved = workspaceData(state).secretaryMessages[0]!;
      assert.match(saved.body, /Secretary note/);
      if (invalid) {
        assert(report.feedbackWarning);
        assert.equal(saved.preparations, undefined);
        assert.match(saved.body, /prepared forms were omitted/);
      } else assert.equal(saved.preparations![0]!.kind, "transfer");
    } finally {
      await f.close();
    }
  });

test("multi-turn clarification survives service restart and retries without repeating financial work", async () => {
  const contexts: SecretaryTaskContext[] = [];
  const f = await fixture(async (r, c) => {
    contexts.push(c);
    assert.equal(r.allowVoid, false);
    assert.equal(r.allowTrash, false);
    const count = c.correspondence?.messages.length ?? 0;
    if (count === 0)
      return { summary: "Date needed", actions: [], message: { ...message, title: "Which date?" } };
    assert.match(c.correspondence!.messages[0]!.userInstructions, /25.01/);
    if (count === 1)
      return {
        summary: "Account choice needed",
        actions: [],
        message: { ...message, title: "Which accounts?" },
      };
    assert.equal(c.correspondence!.messages[1]!.userInstructions, "Use 2026-11-03.");
    if (count === 2)
      return {
        summary: "Prepared for your review",
        actions: [],
        message: {
          ...message,
          title: "Review card payment",
          needsReply: false,
          preparations: [
            {
              kind: "transfer",
              title: "Card payment",
              payload: {
                bookId: "household",
                type: "card-payment",
                date: "2026-11-03",
                amount: "25.01",
                memo: "Synthetic",
                fromAccountId: "household.bank",
                toAccountId: "household.card",
              },
            },
          ],
        },
      };
    const result = c.correspondence!.messages[2]!.preparations[0]!.result;
    assert.equal(result.status, "recorded");
    assert.equal(result.status === "recorded" && result.transfer.cents, "2602");
    return {
      summary: "Payment already recorded",
      actions: [],
      message: {
        ...message,
        title: "Payment recorded",
        body: "Your saved payment is 26.02. No new payment was prepared.",
        needsReply: false,
      },
    };
  });
  try {
    let replyTo: string | undefined;
    for (const instructions of [
      "Help me prepare a card payment for 25.01. Ask for missing details.",
      "Use 2026-11-03.",
      "Use Household bank and Household card.",
    ]) {
      await f.service.instruct({ ...request, instructions, ...(replyTo ? { replyTo } : {}) });
      const report = await f.wait();
      assert.equal(report.outcome, "completed", report.summary);
      replyTo = report.messageId;
    }
    const w = (await f.store.load())!;
    const proposal = workspaceData(w.state).secretaryMessages[2]!.preparations![0]!;
    assert.equal(proposal.kind, "transfer");
    if (proposal.kind !== "transfer") throw Error("Expected transfer proposal");
    const { secretaryPreparationId } = await import("../src/shared/secretary-preparations.js");
    await f.store.execute(w.slotId, {
      id: secretaryPreparationId(replyTo!, 0),
      expectedRevision: w.state.revision,
      type: "transfer",
      payload: { ...proposal.payload, amount: "26.02" },
    });
    f.restart();
    await f.service.instruct({
      ...request,
      requestId: "status-followup",
      replyTo,
      instructions: "What has already been saved?",
    });
    const report = await f.wait();
    assert.equal(report.outcome, "completed", report.summary);
    await f.service.instruct({
      ...request,
      requestId: "status-followup",
      replyTo,
      instructions: "What has already been saved?",
    });
    assert.equal(f.calls(), 4);
    const after = (await f.store.load())!.state;
    assert.equal(after.transfers.length, 1);
    assert.equal(after.transfers[0]!.cents, "2602");
    assert.equal(workspaceData(after).secretaryMessages.length, 4);
    assert.deepEqual(
      contexts[3]!.correspondence!.messages.map((m) => m.userInstructions),
      [
        "Help me prepare a card payment for 25.01. Ask for missing details.",
        "Use 2026-11-03.",
        "Use Household bank and Household card.",
      ],
    );
    validateState(after);
  } finally {
    await f.close();
  }
});

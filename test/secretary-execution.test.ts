import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SecretaryPreparationDetails } from "../src/web/secretary-preparation-details.js";
import { SecretaryService } from "../src/server/secretary.js";
import { SQLiteStore } from "../src/server/store.js";
import { defaultAgentSettings } from "../src/shared/analysis.js";
import { defaultSecretarySettings } from "../src/shared/secretary.js";
import type { SecretaryTaskContext, SecretaryTaskRequest } from "../src/shared/secretary-tasks.js";
import { accountBalance, applyCommand, validateState } from "../src/shared/domain.js";
import {
  executeSecretaryPreparations,
  secretaryPreparationCommand,
} from "../src/shared/secretary-execution.js";
import {
  type SecretaryPreparation,
  secretaryPreparationContext,
  secretaryPreparationResult,
  secretaryPreparationId,
  checkSecretaryPreparationScope,
  validateSecretaryPreparation,
} from "../src/shared/secretary-preparations.js";
import { workspaceData } from "../src/shared/workspace.js";
import { portfolioData } from "../src/shared/portfolio.js";
import { secretaryTaskContext, checkSecretaryTaskSize } from "../src/shared/secretary-tasks.js";
import { readSecretaryMessage } from "../src/shared/secretary-messages.js";
import { secretaryCorrespondence } from "../src/shared/secretary-conversations.js";
import {
  executionAt,
  executionFixture,
  executionPreparations,
  retainExecutionMessage,
} from "./support/secretary-execution-fixture.js";

const request = {
  instructions: "Review the synthetic records",
  bookId: "household",
  matchText: "",
  allowVoid: false,
  allowTrash: false,
};
test("one approved batch executes complete steps, leaves close confirmation and questions, and resumes without duplicates", async () => {
  let current = retainExecutionMessage(executionFixture()),
    baseline = current;
  const result = await executeSecretaryPreparations(
    current,
    "execution-message",
    [0, 1, 2, 3, 4],
    executionAt,
    async (c) => {
      current = applyCommand(current, c);
      return true;
    },
  );
  assert.deepEqual(result, { saved: [0, 1, 2, 3, 4], skipped: [], blocked: [], stopped: false });
  assert.equal(
    accountBalance(current, "household.bank"),
    accountBalance(baseline, "household.bank"),
  );
  assert.equal(portfolioData(current).paychecks.length, 1);
  assert.deepEqual(workspaceData(current).inbox[0]!.transactionIds, ["expense"]);
  assert.equal(current.importResolutions.length, 2);
  assert.equal(current.reconciliations.length, 0);
  current = validateState(JSON.parse(JSON.stringify(current)));
  const resumed = await executeSecretaryPreparations(
    current,
    "execution-message",
    [0, 1, 2, 3, 4],
    executionAt,
    async () => {
      assert.fail("completed work must not be submitted");
    },
  );
  assert.deepEqual(resumed.skipped, [0, 1, 2, 3, 4]);
  const context = secretaryCorrespondence(current, "execution-message", ["household"]);
  assert.equal(context.messages[0]!.preparations[1]!.result.status, "paycheck-saved");
  assert.equal(context.messages[0]!.questions.length, 1);
  assert.throws(
    () => secretaryPreparationCommand(current, "execution-message", 6, executionAt),
    /Reconcile tool/,
  );
});
test("an uncertain save stops the batch; fresh recovery skips the write that completed", async () => {
  let current = retainExecutionMessage(executionFixture());
  const result = await executeSecretaryPreparations(
    current,
    "execution-message",
    [0, 1, 2],
    executionAt,
    async (c) => {
      current = applyCommand(current, c);
      return false;
    },
  );
  assert.equal(result.stopped, true);
  assert.equal(current.operations.at(-1)!.id, secretaryPreparationId("execution-message", 0));
  assert.equal(portfolioData(current).paychecks.length, 0);
  const retry = await executeSecretaryPreparations(
    validateState(JSON.parse(JSON.stringify(current))),
    "execution-message",
    [0, 1, 2],
    executionAt,
    async (c) => {
      current = applyCommand(current, c);
      return true;
    },
  );
  assert.deepEqual(retry.saved, [1, 2]);
  assert.deepEqual(retry.skipped, [0]);
  assert.equal(workspaceData(current).secretaryMessages.length, 1);
});
test("stale and invalid actions wait while independent steps complete; concurrent revisions stop writes", async () => {
  let current = retainExecutionMessage(executionFixture());
  current = applyCommand(current, {
    id: "source-change",
    expectedRevision: current.revision,
    type: "workspace-change",
    payload: {
      kind: "intake",
      value: { ...workspaceData(current).inbox[0]!, text: "Changed source" },
    },
  });
  const result = await executeSecretaryPreparations(
    current,
    "execution-message",
    [2, 0],
    executionAt,
    async (c) => {
      current = applyCommand(current, c);
      return true;
    },
  );
  assert.deepEqual(result.saved, [0]);
  assert.equal(result.blocked[0]!.index, 2);
  const before = current;
  const conflict = await executeSecretaryPreparations(
    before,
    "execution-message",
    [1, 3],
    executionAt,
    async (c) => {
      current = applyCommand(current, {
        id: "concurrent",
        expectedRevision: current.revision,
        type: "transfer",
        payload: {
          bookId: "household",
          date: "2026-11-15",
          amount: "1",
          type: "card-payment",
          fromAccountId: "household.bank",
          toAccountId: "household.card",
          memo: "",
        },
      });
      assert.throws(() => applyCommand(current, c), /changed/);
      return false;
    },
  );
  assert.equal(conflict.stopped, true);
  assert.equal(portfolioData(current).paychecks.length, 0);
});
test("corrections reuse the atomic evidence-preserving path and completed statement protections", () => {
  const base = executionFixture();
  let current = retainExecutionMessage(base);
  const command = secretaryPreparationCommand(current, "execution-message", 5, executionAt)!;
  current = applyCommand(current, command);
  assert.equal(current.voids[0]!.targetId, "expense");
  const replacement = current.householdTransactions.find((t) => t.id === `${command.id}.record`)!;
  assert.equal(replacement.category, "Groceries");
  assert.equal(replacement.cents, "2001");
  assert.equal(accountBalance(current, "household.bank"), accountBalance(base, "household.bank"));
  assert.equal(workspaceData(current).inbox[0]!.drafts![0]!.proposal.revision!.targetId, "expense");
  assert.deepEqual(validateState(JSON.parse(JSON.stringify(current))), current);
  assert.equal(
    secretaryPreparationCommand(current, "execution-message", 5, executionAt),
    undefined,
  );
  const protectedState = applyCommand(retainExecutionMessage(base), {
    id: "completed-statement",
    expectedRevision: retainExecutionMessage(base).revision,
    type: "reconcile",
    payload: {
      accountId: "household.bank",
      through: "2026-11-30",
      endingBalance: "3679.99",
      entryIds: base.entries
        .filter((e) => ["expense", "salary"].includes(e.linkId))
        .map((e) => e.id),
      recordedAt: executionAt,
    },
  });
  const protectedCommand = secretaryPreparationCommand(
    protectedState,
    "execution-message",
    5,
    executionAt,
  )!;
  assert.throws(() => applyCommand(protectedState, protectedCommand), /Reopen/);
  assert.equal(protectedState.voids.length, 0);
});
test("paychecks reject arithmetic errors, unadmitted deposits and duplicate breakdowns", () => {
  const baseline = executionFixture(),
    preparations = executionPreparations(baseline),
    pay = preparations[1]!;
  assert.equal(pay.kind, "paycheck");
  if (pay.kind !== "paycheck") return;
  assert.throws(
    () => validateSecretaryPreparation({ ...pay, payload: { ...pay.payload, gross: "3999.99" } }),
    /Gross pay/,
  );
  assert.throws(
    () => checkSecretaryPreparationScope(pay, secretaryPreparationContext(baseline, ["household"])),
    /admitted matching/,
  );
  let current = retainExecutionMessage(baseline);
  current = applyCommand(
    current,
    secretaryPreparationCommand(current, "execution-message", 1, executionAt)!,
  );
  current = retainExecutionMessage(current, [pay], "duplicate-pay");
  assert.throws(
    () => secretaryPreparationCommand(current, "duplicate-pay", 0, executionAt),
    /already exists/,
  );
  assert.equal(current.householdTransactions.filter((t) => t.type === "income").length, 1);
});
test("prepared metadata honors book, date and exact record scope, and counts new metadata toward task limits", () => {
  const current = executionFixture(),
    context = secretaryTaskContext(current, {
      ...request,
      recordScope: {
        from: "2026-11-02",
        to: "2026-11-03",
        selection: { inbox: [], transactions: ["salary"], media: [] },
      },
    });
  assert(context.preparation);
  const preparation = context.preparation;
  assert.equal(context.preparation.sources.length, 0);
  assert.equal(context.preparation.correctionTargets.length, 1);
  assert.equal(context.preparation.statementRows.length, 0);
  assert(context.preparation.statementMovements.every((e) => e.transactionId === "salary"));
  checkSecretaryTaskSize(context);
  assert.throws(
    () =>
      checkSecretaryTaskSize({
        ...context,
        preparation: {
          ...preparation,
          employments: Array(601).fill(preparation.employments[0]),
        },
      }),
    /Too many records/,
  );
});
test("valid independent forms survive a malformed sibling and new variants round-trip strictly", () => {
  let current = executionFixture();
  const preparations = executionPreparations(current);
  const context = secretaryTaskContext(current, request);
  const feedback = readSecretaryMessage(
    {
      title: "Mixed plan",
      body: "Please review",
      needsReply: false,
      links: [],
      preparations: [
        preparations[0],
        { ...preparations[1], payload: { ...preparations[1]!.payload, amount: "invalid" } },
        preparations[2],
      ],
    },
    context,
  );
  assert.equal(feedback.message?.preparations?.length, 2);
  assert(feedback.feedbackWarning);
  current = retainExecutionMessage(current);
  assert.deepEqual(validateState(JSON.parse(JSON.stringify(current))), current);
  for (const change of [
    (p: Record<string, unknown>) => {
      p.kind = "unsupported";
    },
    (p: Record<string, unknown>) => {
      (p.payload as Record<string, unknown>).unrecognized = true;
    },
    (p: Record<string, unknown>) => {
      (p.payload as Record<string, unknown>).amount = "1.001";
    },
  ]) {
    const invalid = JSON.parse(JSON.stringify(current));
    const message = invalid.workspaceChanges.find(
      (c: { type: string }) => c.type === "secretary-message",
    );
    change(message.value.preparations[1]);
    assert.throws(() => validateState(invalid));
  }
  assert.equal(
    secretaryPreparationResult(current, "execution-message", 0, preparations[0]!).status,
    "pending",
  );
});

test("projected batch checks prevent duplicate unlinked paychecks and preserve multiple receipt links", async () => {
  const initial = executionFixture(),
    pay = executionPreparations(initial)[1]!;
  assert.equal(pay.kind, "paycheck");
  if (pay.kind !== "paycheck") return;
  const unlinked = { ...pay, payload: { ...pay.payload, transactionId: "" } };
  let current = retainExecutionMessage(initial, [unlinked, unlinked]);
  const result = await executeSecretaryPreparations(
    current,
    "execution-message",
    [0, 1],
    executionAt,
    async (c) => {
      current = applyCommand(current, c);
      return true;
    },
  );
  assert.deepEqual(result.saved, [0]);
  assert.equal(result.blocked[0]!.index, 1);
  assert.equal(portfolioData(current).paychecks.length, 1);
  const linked = executionPreparations(initial)[2]!;
  assert.equal(linked.kind, "receipt-link");
  if (linked.kind !== "receipt-link") return;
  const target = secretaryPreparationContext(initial, ["household"], ["salary"], "", ["source"])
    .correctionTargets[0]!;
  current = retainExecutionMessage(initial, [
    linked,
    {
      ...linked,
      expectedVersion: target.version,
      payload: { ...linked.payload, targetId: "salary", date: target.date, amount: target.amount },
    },
  ]);
  const added = await executeSecretaryPreparations(
    current,
    "execution-message",
    [0, 1],
    executionAt,
    async (c) => {
      current = applyCommand(current, c);
      return true;
    },
  );
  assert.deepEqual(added.saved, [0, 1]);
  assert.deepEqual(workspaceData(current).inbox[0]!.transactionIds, ["expense", "salary"]);
});

test("payroll history and linked IDs outside exact selection are withheld from context", () => {
  let current = retainExecutionMessage(executionFixture());
  current = applyCommand(
    current,
    secretaryPreparationCommand(current, "execution-message", 1, executionAt)!,
  );
  current = applyCommand(
    current,
    secretaryPreparationCommand(current, "execution-message", 2, executionAt)!,
  );
  const context = secretaryTaskContext(current, {
    ...request,
    recordScope: {
      from: "",
      to: "",
      selection: { inbox: ["source"], transactions: [], media: [] },
    },
  });
  assert.equal(context.preparation!.paychecks.length, 0);
  assert.deepEqual(context.preparation!.sources[0]!.transactionIds, []);
  assert.equal(context.preparation!.salaryReceipts.length, 0);
  const dated = secretaryTaskContext(current, {
    ...request,
    recordScope: { from: "2026-11-03", to: "2026-11-30" },
  });
  assert.equal(dated.preparation!.paychecks.length, 0);
});

test("statement close results follow reopen and the latest completion of the same period", () => {
  const baseline = executionFixture(),
    prepared = executionPreparations(baseline)[6]!;
  assert.equal(prepared.kind, "statement-close");
  if (prepared.kind !== "statement-close") return;
  let current = retainExecutionMessage(baseline);
  const payload = {
    accountId: "household.bank",
    through: prepared.payload.date,
    endingBalance: prepared.payload.amount,
    entryIds: prepared.payload.entryIds,
    recordedAt: executionAt,
  };
  current = applyCommand(current, {
    id: "first-close",
    expectedRevision: current.revision,
    type: "reconcile",
    payload,
  });
  assert.equal(
    secretaryPreparationResult(current, "execution-message", 6, prepared).status,
    "bookkeeping-saved",
  );
  current = applyCommand(current, {
    id: "reopen-close",
    expectedRevision: current.revision,
    type: "reconciliation-reopen",
    payload: {
      reconciliationId: "first-close",
      reason: "Synthetic recheck",
      recordedAt: executionAt,
    },
  });
  assert.equal(
    secretaryPreparationResult(current, "execution-message", 6, prepared).status,
    "stale",
  );
  current = applyCommand(current, {
    id: "second-close",
    expectedRevision: current.revision,
    type: "reconcile",
    payload,
  });
  const result = secretaryPreparationResult(current, "execution-message", 6, prepared);
  assert.equal(result.status, "bookkeeping-saved");
  if (result.status === "bookkeeping-saved") assert.equal(result.recordId, "second-close");
});

test("recurring duplicates compare exact cents in individual and batch preparation", async () => {
  const recurring: SecretaryPreparation = {
    kind: "recurring",
    title: "Plan synthetic bill",
    payload: {
      bookId: "household",
      personId: "",
      name: "Bill",
      payee: "Synthetic utility",
      amount: "40",
      frequency: "monthly",
      nextDate: "2026-12-01",
      category: "Utilities",
      accountId: "household.bank",
      kind: "utilities",
      notes: "",
    },
  };
  let current = retainExecutionMessage(executionFixture(), [
    recurring,
    { ...recurring, payload: { ...recurring.payload, amount: "40.00" } },
  ]);
  const result = await executeSecretaryPreparations(
    current,
    "execution-message",
    [0, 1],
    executionAt,
    async (c) => {
      current = applyCommand(current, c);
      return true;
    },
  );
  assert.deepEqual(result.saved, [0]);
  assert.equal(result.blocked[0]!.index, 1);
  current = retainExecutionMessage(
    current,
    [{ ...recurring, payload: { ...recurring.payload, amount: "40.00" } }],
    "second-schedule",
  );
  assert.throws(
    () => secretaryPreparationCommand(current, "second-schedule", 0, executionAt),
    /matching recurring/,
  );
});

test("approval previews retain literal text and identify the proposed statement entry", () => {
  const state = executionFixture(),
    prepared = executionPreparations(state)[5]!;
  assert.equal(prepared.kind, "correction");
  if (prepared.kind !== "correction") return;
  const markup = renderToStaticMarkup(
    createElement(SecretaryPreparationDetails, {
      state,
      prepared: {
        ...prepared,
        payload: { ...prepared.payload, payee: "household", memo: "person-1" },
      },
    }),
  );
  assert.match(markup, /<dd><del>Synthetic shop<\/del> → household<\/dd>/);
  assert.match(markup, /<dd><del>Original memo<\/del> → person-1<\/dd>/);
  const match = renderToStaticMarkup(
    createElement(SecretaryPreparationDetails, {
      state,
      prepared: executionPreparations(state)[3]!,
    }),
  );
  assert.match(match, /2026-11-01 · Synthetic shop/);
  assert(!match.includes("expense.household"));
});

test("hosted instructions retain proposals and completed results across restart and a clarification follow-up", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tillpool-secretary-execution-restart-")),
    store = new SQLiteStore(join(dir, "ledger.sqlite"));
  const created = await store.create({
    name: "Synthetic restart",
    mainBalance: "0",
    mainCardBalance: "0",
    people: [],
    businesses: [],
  });
  const initial = executionFixture();
  await store.restore(initial, created.slotId, created.state.revision);
  let turn = 0;
  const analysis = {
    isBusy: () => false,
    status: () => ({
      settings: { ...defaultAgentSettings(), runner: "codex" as const },
      executable: "synthetic",
    }),
    processSecretary: async () => {
      throw Error("No inbox job expected");
    },
    processInstruction: async (_r: SecretaryTaskRequest, context: SecretaryTaskContext) => {
      turn++;
      if (turn === 2) {
        assert.equal(context.correspondence!.messages.length, 1);
        assert.deepEqual(
          context.correspondence!.messages[0]!.preparations.map((p) => p.result.status),
          ["budget-saved", "paycheck-saved"],
        );
        assert.equal(context.correspondence!.messages[0]!.questions[0]!.id, "missing-fact");
      }
      return {
        runner: "synthetic",
        modelSelection: {
          useCase: "secretary" as const,
          mode: "custom" as const,
          model: "synthetic",
          reasoning: "",
          sourceCharacters: 0,
          explanation: "Synthetic restart regression",
        },
        decision: {
          summary: "Prepared bookkeeping; clarification retained",
          actions: [],
          message: {
            title: "Restart-safe bookkeeping",
            body:
              turn === 1
                ? "Review the plan and pay stub; identify the remaining statement payment."
                : "Clarification retained. Previously saved work has not been repeated.",
            needsReply: turn === 1,
            links: [],
            preparations: turn === 1 ? executionPreparations(initial).slice(0, 2) : [],
            questions:
              turn === 1
                ? [
                    {
                      id: "missing-fact",
                      label: "What was the remaining payment?",
                      type: "text" as const,
                      hint: "Identify the statement line.",
                      options: [],
                    },
                  ]
                : [],
          },
        },
      };
    },
  };
  let service = new SecretaryService(store, analysis, dir, () => new Date(executionAt), false);
  const wait = async () => {
    const deadline = Date.now() + 5000;
    while ((await service.status()).activeTaskId) {
      assert(Date.now() < deadline);
      await new Promise((r) => setTimeout(r, 10));
    }
    return (await service.status()).instructionReports![0]!;
  };
  try {
    await service.configure({
      revision: 0,
      settings: { ...defaultSecretarySettings(), enabled: true },
    });
    await service.instruct({
      ...request,
      instructions:
        "Record my supplied pay stub and monthly spending plan. Ask about the remaining payment.",
    });
    const report = await wait();
    assert.equal(report.outcome, "completed");
    assert(report.messageId);
    let current = (await store.load())!.state;
    const rootId = report.messageId;
    const result = await executeSecretaryPreparations(
      current,
      rootId,
      [0, 1],
      executionAt,
      async (command) => {
        const w = (await store.load())!;
        await store.execute(w.slotId, command);
        return true;
      },
    );
    assert.deepEqual(result.saved, [0, 1]);
    service.close();
    service = new SecretaryService(store, analysis, dir, () => new Date(executionAt), false);
    current = (await store.load())!.state;
    const revision = current.revision;
    await service.instruct({
      ...request,
      replyTo: rootId,
      instructions:
        "The remaining payment was a grocery purchase. Continue reviewing, keeping the completed steps.",
    });
    const followUp = await wait();
    assert.equal(followUp.outcome, "completed");
    const after = (await store.load())!.state;
    assert.equal(after.revision, revision + 1, "Only the follow-up message is saved");
    assert.equal(portfolioData(after).paychecks.length, 1);
    assert.equal(workspaceData(after).secretaryMessages.at(-1)!.origin.replyTo, rootId);
    assert.deepEqual(validateState(JSON.parse(JSON.stringify(after))), after);
  } finally {
    service.close();
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

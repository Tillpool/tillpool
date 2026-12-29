import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { accountBalance, applyCommand, validateState } from "../src/shared/domain.js";
import { rowStatus } from "../src/shared/imports.js";
import { decimal } from "../src/shared/money.js";
import { workspaceData } from "../src/shared/workspace.js";
import { statementRowVersion } from "../src/shared/secretary-bookkeeping.js";
import {
  checkSecretaryPreparationScope,
  secretaryPreparationContext,
  secretaryPreparationResult,
  validateSecretaryPreparation,
} from "../src/shared/secretary-preparations.js";
import {
  executeSecretaryPreparations,
  secretaryPreparationCommand,
} from "../src/shared/secretary-execution.js";
import { secretaryTaskContext } from "../src/shared/secretary-tasks.js";
import { readSecretaryMessage } from "../src/shared/secretary-messages.js";
import { SecretaryPreparationDetails } from "../src/web/secretary-preparation-details.js";
import { ImportsPage } from "../src/web/imports.js";
import { secretaryPreparationFeedback } from "../src/web/secretary-prepared-items.js";
import {
  executionAt,
  executionFixture,
  executionPreparations,
  retainExecutionMessage,
  statementReviewFixture,
  statementReviewPreparations,
} from "./support/secretary-execution-fixture.js";

test("statement exception proposals retain exact rows, hide unavailable money and reject incomplete reasons", () => {
  const state = statementReviewFixture(),
    proposals = statementReviewPreparations(state),
    context = secretaryPreparationContext(state, ["household"]);
  assert.deepEqual(
    context.statementRows.filter((r) => r.batchId === "statement-review").map((r) => r.status),
    ["duplicate", "conflict", "rejected", "rejected", "pending"],
  );
  for (const proposal of proposals) {
    assert.deepEqual(validateSecretaryPreparation(proposal), proposal);
    checkSecretaryPreparationScope(proposal, context);
    if (proposal.kind !== "statement-skip") assert.fail();
    assert.throws(
      () =>
        validateSecretaryPreparation({
          ...proposal,
          payload: { ...proposal.payload, reason: " " },
        }),
      /Skip reason/,
    );
    assert.throws(
      () =>
        checkSecretaryPreparationScope(
          {
            ...proposal,
            payload: { ...proposal.payload, date: "2026-11-10" },
          },
          context,
        ),
      /identify the original/,
    );
  }
  const rejected = proposals[3]!;
  assert.equal(rejected.kind, "statement-skip");
  assert.equal(rejected.payload.amount, "");
  assert.throws(
    () =>
      checkSecretaryPreparationScope(
        {
          ...rejected,
          payload: { ...rejected.payload, amount: "0" },
        },
        context,
      ),
    /unavailable amounts/,
  );
  const markup = renderToStaticMarkup(
    createElement(SecretaryPreparationDetails, { state, prepared: rejected }),
  );
  assert.match(markup, /Synthetic rejected amount/);
  assert.match(markup, /Unavailable from the imported row/);
  assert.match(markup, /Rejected:/);
  assert.match(
    secretaryPreparationFeedback(rejected, { status: "pending" }).summary,
    /Amount unavailable/,
  );
});

test("approved statement skips preserve money, source history and recovery, and uncertain retries never replay", async () => {
  const baseline = statementReviewFixture(),
    proposals = statementReviewPreparations(baseline);
  let current = retainExecutionMessage(baseline, proposals, "statement-exceptions");
  const uncertain = await executeSecretaryPreparations(
    current,
    "statement-exceptions",
    [0, 1, 2, 3, 4],
    executionAt,
    async (command) => {
      current = applyCommand(current, command);
      return false;
    },
  );
  assert.equal(uncertain.stopped, true);
  assert.equal(current.importResolutions.length, baseline.importResolutions.length + 1);
  current = validateState(JSON.parse(JSON.stringify(current)));
  const retry = await executeSecretaryPreparations(
    current,
    "statement-exceptions",
    [0, 1, 2, 3, 4],
    executionAt,
    async (command) => {
      current = applyCommand(current, command);
      return true;
    },
  );
  assert.deepEqual(retry, { saved: [1, 2, 3, 4], skipped: [0], blocked: [], stopped: false });
  assert.deepEqual(current.entries, baseline.entries);
  assert.deepEqual(current.imports, baseline.imports);
  assert.deepEqual(current.householdTransactions, baseline.householdTransactions);
  assert.equal(
    accountBalance(current, "household.bank"),
    accountBalance(baseline, "household.bank"),
  );
  const batch = current.imports.find((b) => b.id === "statement-review")!;
  assert(batch.rows.every((r) => rowStatus(current, batch, r).kind === "skipped"));
  assert.deepEqual(validateState(JSON.parse(JSON.stringify(current))), current);
  assert.match(
    secretaryPreparationResult(current, "statement-exceptions", 0, proposals[0]!).status,
    /bookkeeping-saved/,
  );
  current = applyCommand(current, {
    id: "reopen-exception",
    expectedRevision: current.revision,
    type: "import-review",
    payload: {
      batchId: batch.id,
      actions: [{ action: "reopen", rowIndex: 1, reason: "Inspect updated source" }],
      recordedAt: executionAt,
    },
  });
  const result = secretaryPreparationResult(current, "statement-exceptions", 0, proposals[0]!);
  assert.equal(result.status, "bookkeeping-saved");
  if (result.status === "bookkeeping-saved") assert.match(result.summary, /duplicate/);
  assert.equal(
    secretaryPreparationCommand(current, "statement-exceptions", 0, executionAt),
    undefined,
  );
});

test("statement skips reject stale and previously reviewed rows and original-scope violations", () => {
  let state = statementReviewFixture();
  const proposals = statementReviewPreparations(state);
  state = retainExecutionMessage(state, proposals, "statement-exceptions");
  const command = secretaryPreparationCommand(state, "statement-exceptions", 4, executionAt)!;
  state = applyCommand(state, command);
  assert.throws(
    () =>
      checkSecretaryPreparationScope(
        proposals[4]!,
        secretaryPreparationContext(state, ["household"]),
      ),
    /changed or is unavailable/,
  );
  assert.equal(
    secretaryPreparationCommand(state, "statement-exceptions", 0, executionAt)!.type,
    "import-review",
  );
  const context = secretaryPreparationContext(state, ["household"]),
    reviewed = {
      ...proposals[4]!,
      expectedVersion: context.statementRows.find(
        (r) => r.batchId === "statement-review" && r.rowIndex === 5,
      )!.version,
    };
  assert.throws(
    () => checkSecretaryPreparationScope(reviewed, context),
    /changed or is unavailable/,
  );
  const original = state.imports[0]!.rows[0]!,
    linked = {
      ...proposals[0]!,
      expectedVersion: context.statementRows[0]!.version,
      payload: {
        ...proposals[0]!.payload,
        batchId: "statement",
        rowIndex: 1,
        date: original.date,
        amount: decimal(BigInt(original.cents)),
      },
    };
  assert.throws(() => checkSecretaryPreparationScope(linked, context), /changed or is unavailable/);
  const scoped = structuredClone(state),
    change = scoped.workspaceChanges.find(
      (c) => c.type === "secretary-message" && c.value.id === "statement-exceptions",
    )!;
  if (change.type !== "secretary-message") assert.fail();
  change.value.origin.recordScope = { from: "2026-12-01", to: "2026-12-31" };
  assert.throws(
    () => secretaryPreparationCommand(scoped, "statement-exceptions", 0, executionAt),
    /outside the original task scope/,
  );
  change.value.origin.recordScope = {
    from: "",
    to: "",
    selection: { transactions: [], inbox: [], media: [] },
  };
  assert.throws(
    () => secretaryPreparationCommand(scoped, "statement-exceptions", 0, executionAt),
    /outside the original task scope/,
  );
  const changed = applyCommand(state, {
    id: "changed-account",
    expectedRevision: state.revision,
    type: "transfer",
    payload: {
      bookId: "household",
      date: "2026-11-10",
      type: "card-payment",
      fromAccountId: "household.bank",
      toAccountId: "household.card",
      amount: "1",
      memo: "",
    },
  });
  assert.throws(
    () => secretaryPreparationCommand(changed, "statement-exceptions", 0, executionAt),
    /changed or is unavailable/,
  );
});

test("statement skip admission follows task scope and strict current-format recovery", () => {
  const state = statementReviewFixture(),
    proposals = statementReviewPreparations(state),
    request = {
      instructions: "Review confirmed synthetic statement exceptions",
      bookId: "household",
      matchText: "",
      allowVoid: false,
      allowTrash: false,
    };
  const draft = {
    title: "Statement exceptions",
    body: "Review the reasons",
    needsReply: false,
    links: [],
    preparations: proposals,
  };
  assert.equal(
    readSecretaryMessage(draft, secretaryTaskContext(state, request)).message!.preparations!.length,
    5,
  );
  for (const recordScope of [
    { from: "2026-12-01", to: "2026-12-31" },
    { from: "", to: "", selection: { inbox: [], transactions: ["expense"], media: [] } },
  ]) {
    const feedback = readSecretaryMessage(
      draft,
      secretaryTaskContext(state, { ...request, recordScope }),
    );
    assert.equal(feedback.message!.preparations, undefined);
    assert.match(feedback.feedbackWarning!, /omitted/);
  }
  const retained = retainExecutionMessage(state, proposals, "statement-exceptions");
  assert.deepEqual(validateState(JSON.parse(JSON.stringify(retained))), retained);
  for (const mutate of [
    (p: Record<string, unknown>) => {
      p.kind = "unsupported-statement-skip";
    },
    (p: Record<string, unknown>) => {
      p.extra = true;
    },
    (p: Record<string, unknown>) => {
      (p.payload as Record<string, unknown>).amount = "1.001";
    },
    (p: Record<string, unknown>) => {
      (p.payload as Record<string, unknown>).reason = "";
    },
  ]) {
    const invalid = JSON.parse(JSON.stringify(retained));
    const message = invalid.workspaceChanges.find(
      (c: { type: string }) => c.type === "secretary-message",
    );
    mutate(message.value.preparations[0]);
    assert.throws(() => validateState(invalid));
  }
  assert.equal(workspaceData(retained).secretaryMessages.length, 1);
});

test("undated statement rows require an unbounded task period at preparation and execution", () => {
  const state = statementReviewFixture(),
    proposals = statementReviewPreparations(state),
    request = {
      instructions: "Review synthetic exceptions",
      bookId: "household",
      matchText: "",
      allowVoid: false,
      allowTrash: false,
    };
  for (const recordScope of [
    { from: "", to: "2026-11-30" },
    { from: "2026-11-01", to: "" },
    { from: "2026-11-01", to: "2026-11-30" },
  ]) {
    const context = secretaryTaskContext(state, { ...request, recordScope });
    assert(context.preparation!.statementRows.every((r) => r.date));
    assert(context.preparation!.statementRows.some((r) => r.error && r.date === "2026-11-05"));
    const retained = retainExecutionMessage(state, proposals, "dated-exceptions"),
      message = retained.workspaceChanges.find((c) => c.type === "secretary-message")!;
    if (message.type !== "secretary-message") assert.fail();
    message.value.origin.recordScope = recordScope;
    assert.throws(
      () => secretaryPreparationCommand(retained, "dated-exceptions", 2, executionAt),
      /outside the original task scope/,
    );
  }
  assert(secretaryTaskContext(state, request).preparation!.statementRows.some((r) => !r.date));
});

test("statement preparation excludes matches dated after their statement row", () => {
  const base = executionFixture();
  const state = applyCommand(base, {
    id: "later-shop",
    expectedRevision: base.revision,
    type: "personal-expense",
    payload: {
      date: "2026-11-04",
      amount: "20.01",
      payee: "Synthetic later shop",
      category: "Other personal expense",
      memo: "",
      fundingAccountId: "household.bank",
    },
  });
  const row = secretaryPreparationContext(state, ["household"], ["expense", "later-shop"])
    .statementRows[0]!;
  assert.deepEqual(
    row.candidates.map((c) => c.transactionId),
    ["expense"],
  );
});

test("import result links select the exact file and reject missing or mismatched targets", (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: { href: "https://fin.example/local/" } },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else delete (globalThis as unknown as Record<string, unknown>).window;
  });
  const state = statementReviewFixture();
  const render = (batchId: string, accountId = "household.bank") =>
    renderToStaticMarkup(
      createElement(ImportsPage, {
        state,
        accountId,
        batchId,
        busy: false,
        submit: async () => {
          assert.fail("rendering must not submit");
        },
        run: async () => undefined,
        onAccountChange: () => {},
        browse: () => {},
      }),
    );
  assert.match(render("statement-review"), /<h2>Synthetic statement exceptions.csv<\/h2>/);
  assert.doesNotMatch(render("statement-review"), /<h2>Synthetic statement.csv<\/h2>/);
  assert.match(render("statement-review"), /Unavailable/);
  for (const markup of [render("missing"), render("statement-review", "household.card")]) {
    assert.match(markup, /statement file in this link is unavailable/);
    assert.doesNotMatch(markup, /<section class="import-review">/);
  }
});

test("partial statement match batches resume while changed duplicates and claimed candidates remain blocked", async () => {
  let state = retainExecutionMessage(executionFixture());
  const first = await executeSecretaryPreparations(
    state,
    "execution-message",
    [3, 4],
    executionAt,
    async (command) => {
      state = applyCommand(state, command);
      return false;
    },
  );
  assert.equal(first.stopped, true);
  const second = await executeSecretaryPreparations(
    validateState(JSON.parse(JSON.stringify(state))),
    "execution-message",
    [3, 4],
    executionAt,
    async (command) => {
      state = applyCommand(state, command);
      return true;
    },
  );
  assert.deepEqual(second, { saved: [4], skipped: [3], blocked: [], stopped: false });

  state = statementReviewFixture();
  const duplicate = statementReviewPreparations(state)[0]!;
  state = retainExecutionMessage(state, [duplicate], "duplicate-exception");
  state = applyCommand(state, {
    id: "reopen-original",
    expectedRevision: state.revision,
    type: "import-review",
    payload: {
      batchId: "statement",
      actions: [{ action: "reopen", rowIndex: 1, reason: "Recheck original linkage" }],
      recordedAt: executionAt,
    },
  });
  assert.throws(
    () => secretaryPreparationCommand(state, "duplicate-exception", 0, executionAt),
    /changed or is unavailable/,
  );

  state = executionFixture();
  const sourceText =
    "Date,Description,Amount,ID\n2026-11-03,Synthetic other salary claim,2700,other-salary";
  state = applyCommand(state, {
    id: "other-import",
    expectedRevision: state.revision,
    type: "import-file",
    payload: {
      accountId: "household.bank",
      fileName: "Synthetic other salary.csv",
      sourceText,
      sha256: createHash("sha256").update(sourceText).digest("hex"),
      mapping: state.imports[0]!.mapping,
      recordedAt: executionAt,
    },
  });
  const salaryMatch = executionPreparations(state)[4]!;
  state = retainExecutionMessage(state, [salaryMatch], "salary-match");
  state = applyCommand(state, {
    id: "other-claim",
    expectedRevision: state.revision,
    type: "import-review",
    payload: {
      batchId: "other-import",
      actions: [
        {
          action: "match",
          rowIndex: 1,
          entryId: state.entries.find((e) => e.linkId === "salary")!.id,
        },
      ],
      recordedAt: executionAt,
    },
  });
  assert.throws(
    () => secretaryPreparationCommand(state, "salary-match", 0, executionAt),
    /exact-amount statement candidate/,
  );
});

test("batch statement row digests match standalone statementRowVersion before and after resolutions", () => {
  let state = statementReviewFixture();
  const checkVersions = () => {
    const context = secretaryPreparationContext(state, ["household"]);
    assert.ok(context.statementRows.length > 0);
    for (const row of context.statementRows)
      assert.equal(row.version, statementRowVersion(state, row.batchId, row.rowIndex));
  };
  checkVersions();
  state = applyCommand(state, {
    id: "partial-skip",
    expectedRevision: state.revision,
    type: "import-review",
    payload: {
      batchId: "statement-review",
      actions: [{ action: "skip", rowIndex: 1, reason: "Synthetic duplicate skip" }],
      recordedAt: executionAt,
    },
  });
  checkVersions();
});

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyCommand,
  createState,
  validateState,
  accountBalance,
  type State,
} from "../src/shared/domain.js";
import { planningRows } from "../src/shared/planning-finance.js";
import { secretaryBudgetValue, type SecretaryBudget } from "../src/shared/secretary-budgets.js";
import {
  secretaryPreparationContext,
  secretaryPreparationId,
  secretaryPreparationResult,
  validateSecretaryPreparation,
  checkSecretaryPreparationScope,
} from "../src/shared/secretary-preparations.js";
import { readSecretaryMessage } from "../src/shared/secretary-messages.js";
import { workspaceData } from "../src/shared/workspace.js";
import { canonical } from "../src/shared/validation.js";

const proposal: SecretaryBudget = {
  kind: "budget",
  title: "Plan household expenses",
  targetId: "",
  expectedVersion: "",
  payload: {
    bookId: "household",
    category: "Other personal expense",
    amount: "100.01",
    startMonth: "2026-11",
    rollover: "positive",
    archived: false,
    notes: "Synthetic budget",
  },
};
function seed() {
  return createState(
    {
      name: "Synthetic budgets",
      mainBalance: "1000",
      mainCardBalance: "0",
      people: [],
      businesses: [{ name: "Studio", owner: "Alex", balance: "0", cardBalance: "0" }],
    },
    "synthetic",
    "2026-11-03T00:00:00.000Z",
  );
}
function save(state: State, p: SecretaryBudget, operationId: string) {
  checkSecretaryPreparationScope(p, secretaryPreparationContext(state, [p.payload.bookId]));
  return applyCommand(state, {
    id: operationId,
    expectedRevision: state.revision,
    type: "finance-change",
    payload: { kind: "category-budget", value: { ...secretaryBudgetValue(p, operationId) } },
  });
}
test("Secretary budget month boundaries match the normal editor", () => {
  for (const startMonth of ["1900-01", "9999-12"]) {
    const prepared = validateSecretaryPreparation({
      ...proposal,
      payload: { ...proposal.payload, startMonth },
    }) as SecretaryBudget;
    const after = save(seed(), prepared, "boundary-budget");
    assert.equal(planningRows(after, "category-budget")[0]!.startMonth, startMonth);
  }
});
test("Secretary budgets prepare a scoped plan and retain edited current results without changing cash", () => {
  const state = seed(),
    context = secretaryPreparationContext(state, ["household"]);
  assert.equal(context.budgets.length, 0);
  assert.deepEqual(validateSecretaryPreparation(proposal), proposal);
  checkSecretaryPreparationScope(proposal, context);
  const op = secretaryPreparationId("message", 0);
  const edited = { ...proposal, payload: { ...proposal.payload, amount: "95.03" } };
  const after = save(state, edited, op);
  assert.equal(planningRows(after, "category-budget")[0]!.monthlyCents, "9503");
  assert.equal(accountBalance(after, "household.bank"), accountBalance(state, "household.bank"));
  assert.equal(after.purchases.length, 0);
  assert.equal(after.incomes.length, 0);
  const result = secretaryPreparationResult(after, "message", 0, proposal);
  assert.equal(result.status, "budget-saved");
  if (result.status === "budget-saved") assert.equal(result.budget.monthlyCents, "9503");
  assert.equal(
    secretaryPreparationResult(after, "message", 0, proposal, ["business-a"]).status,
    "outside-scope",
  );
  assert.deepEqual(validateState(JSON.parse(JSON.stringify(after))), after);
  // Normal audited idempotency still accepts a retry after the first response is lost.
  assert.equal(
    applyCommand(after, {
      id: op,
      expectedRevision: state.revision,
      type: "finance-change",
      payload: { kind: "category-budget", value: { ...secretaryBudgetValue(edited, op) } },
    }).revision,
    after.revision,
  );
});
test("existing budget edits detect changes and round trips, retain one definition and show later archive status", () => {
  let state = save(seed(), proposal, "original");
  const target = secretaryPreparationContext(state, ["household"]).budgets[0]!;
  const edit: SecretaryBudget = {
    ...proposal,
    targetId: target.id,
    expectedVersion: target.version,
    payload: { ...proposal.payload, amount: "0.00", rollover: "signed" },
  };
  const prior = state;
  state = save(state, edit, secretaryPreparationId("edit-message", 0));
  assert.equal(planningRows(state, "category-budget").length, 1);
  assert.equal(secretaryPreparationResult(state, "other", 0, edit).status, "stale");
  state = applyCommand(state, {
    id: "roundtrip",
    expectedRevision: state.revision,
    type: "finance-change",
    payload: { kind: "category-budget", value: { ...planningRows(prior, "category-budget")[0]! } },
  });
  assert.throws(
    () => checkSecretaryPreparationScope(edit, secretaryPreparationContext(state, ["household"])),
    /changed/,
  );
  const current = planningRows(state, "category-budget")[0]!;
  state = applyCommand(state, {
    id: "archive",
    expectedRevision: state.revision,
    type: "finance-change",
    payload: { kind: "category-budget", value: { ...current, archived: true } },
  });
  const result = secretaryPreparationResult(state, "edit-message", 0, edit);
  assert.equal(result.status, "budget-saved");
  if (result.status === "budget-saved") assert.equal(result.budget.archived, true);
  assert.deepEqual(validateState(JSON.parse(JSON.stringify(state))), state);
});
test("budget scope rejects malformed fields, mismatched versions, duplicate active plans and book changes", () => {
  for (const fields of [
    { amount: "-1.00" },
    { amount: "1.001" },
    { startMonth: "2026-13" },
    { startMonth: "2026-1" },
    { startMonth: "1899-12" },
    { startMonth: "0000-01" },
    { rollover: "guess" },
    { archived: "false" },
  ])
    assert.throws(() =>
      validateSecretaryPreparation({ ...proposal, payload: { ...proposal.payload, ...fields } }),
    );
  assert.throws(
    () => validateSecretaryPreparation({ ...proposal, targetId: "unknown" }),
    /version/,
  );
  assert.throws(
    () =>
      checkSecretaryPreparationScope(proposal, secretaryPreparationContext(seed(), ["business-a"])),
    /scope/,
  );
  const state = save(seed(), proposal, "original"),
    context = secretaryPreparationContext(state, ["household"]);
  assert.equal(secretaryPreparationResult(state, "alternative", 0, proposal).status, "stale");
  assert.throws(() => checkSecretaryPreparationScope(proposal, context), /already exists/);
  const target = context.budgets[0]!;
  assert.throws(
    () =>
      checkSecretaryPreparationScope(
        {
          ...proposal,
          targetId: target.id,
          expectedVersion: target.version,
          payload: { ...proposal.payload, bookId: "business-a" },
        },
        secretaryPreparationContext(
          state,
          state.books.map((b) => b.id),
        ),
      ),
    /existing budget/,
  );
  const malformed = JSON.parse(JSON.stringify(state));
  malformed.financeEvents[0].value.monthlyCents = "12.1";
  assert.throws(() => validateState(malformed));
});
test("retained budget proposals and configuration guidance recover immutably, invalid forms leave readable feedback", () => {
  let state = seed();
  const draft = {
    title: "Budget guidance",
    body: "Review the plan before saving.",
    needsReply: false,
    links: [{ kind: "tool" as const, targetId: "configuration" }],
    preparations: [proposal],
  };
  assert.deepEqual(
    readSecretaryMessage(draft, {
      preparation: secretaryPreparationContext(state, ["household"]),
      inbox: [],
      transactions: [],
    }).message,
    draft,
  );
  state = applyCommand(state, {
    id: "feedback",
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: {
      kind: "secretary-message",
      value: {
        ...draft,
        id: "message",
        createdAt: "2026-11-03T00:00:00.000Z",
        origin: {
          kind: "task",
          id: "synthetic-report",
          matchText: "",
          bookId: "household",
          instructions: "Plan this budget",
        },
        status: "unread",
      },
    },
  });
  assert.deepEqual(validateState(JSON.parse(JSON.stringify(state))), state);
  const invalidMonth = JSON.parse(JSON.stringify(state));
  invalidMonth.workspaceChanges[0].value.preparations[0].payload.startMonth = "1899-12";
  invalidMonth.operations.find(
    (operation: { id: string }) => operation.id === "feedback",
  ).fingerprint = canonical({
    type: "workspace-change",
    payload: { kind: "secretary-message", value: invalidMonth.workspaceChanges[0].value },
  });
  assert.throws(() => validateState(invalidMonth), /1900/);
  const changed = {
    ...workspaceData(state).secretaryMessages[0]!,
    preparations: [{ ...proposal, payload: { ...proposal.payload, amount: "9.00" } }],
  };
  assert.throws(
    () =>
      applyCommand(state, {
        id: "mutate",
        expectedRevision: state.revision,
        type: "workspace-change",
        payload: { kind: "secretary-message", value: changed },
      }),
    /retain their original content/i,
  );
  const invalid = readSecretaryMessage(
    {
      ...draft,
      preparations: [{ ...proposal, payload: { ...proposal.payload, rollover: "guessed" } }],
    },
    { preparation: secretaryPreparationContext(state, ["household"]), inbox: [], transactions: [] },
  );
  assert.equal(invalid.message?.body, draft.body);
  assert.equal(invalid.message?.preparations, undefined);
  assert(invalid.feedbackWarning);
  const invalidMonthReply = readSecretaryMessage(
    {
      ...draft,
      preparations: [{ ...proposal, payload: { ...proposal.payload, startMonth: "1899-12" } }],
    },
    { preparation: secretaryPreparationContext(state, ["household"]), inbox: [], transactions: [] },
  );
  assert.equal(invalidMonthReply.message?.body, draft.body);
  assert.equal(invalidMonthReply.message?.preparations, undefined);
  assert(invalidMonthReply.feedbackWarning);
});

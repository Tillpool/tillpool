import { test } from "node:test";
import assert from "node:assert/strict";
import { createState, applyCommand, validateState, type State } from "../src/shared/domain.js";
import { checksum } from "../src/shared/backup.js";
import { inferMapping } from "../src/shared/csv.js";
import { importRuleSuggestions, reusableImportMappings } from "../src/shared/import-settings.js";
import { categoryNames } from "../src/shared/workspace.js";
import { canonical } from "../src/shared/validation.js";

const headers = ["Date", "Description", "Amount", "ID"];
const recordedAt = "2026-11-17T12:00:00.000Z";
function initial() {
  return createState(
    {
      name: "Synthetic import settings",
      people: ["Alex"],
      businesses: [
        { name: "Studio", owner: "Alex", balance: "0", cardBalance: "0" },
        { name: "Shop", owner: "Alex", balance: "0", cardBalance: "0" },
      ],
      mainBalance: "100",
      mainCardBalance: "0",
      openingDate: "2026-01-01",
    },
    "settings-fixture",
    recordedAt,
  );
}
async function file(
  state: State,
  id: string,
  accountId = "household.bank",
  sign = "increase-positive" as "increase-positive" | "decrease-positive",
) {
  const sourceText = `${headers.join(",")}\n2026-11-01,ACME [TOOLS],-12.34,${id}`;
  return applyCommand(state, {
    id,
    expectedRevision: state.revision,
    type: "import-file",
    payload: {
      sourceText,
      sha256: await checksum(new TextEncoder().encode(sourceText)),
      accountId,
      fileName: `${id}.csv`,
      mapping: { ...inferMapping(headers, ","), sign },
      recordedAt,
    },
  });
}
function rule(state: State, id: string, changes = {}) {
  return applyCommand(state, {
    id: `save-${id}`,
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: {
      kind: "review-rule",
      value: {
        id,
        enabled: true,
        match: "[tools]",
        kind: "expense",
        payee: "Acme Tools",
        category: "Software subscriptions",
        ...changes,
      },
    },
  });
}
test("audited mappings survive reload and require account, ordered header, and delimiter identity", async () => {
  let state = await file(initial(), "first");
  state = await file(state, "second", "household.bank", "decrease-positive");
  state = await file(state, "third");
  state = await file(state, "other", "business-a.bank");
  state = await file(state, "other-sign", "business-a.bank", "decrease-positive");
  state = await file(state, "card-only", "household.card", "decrease-positive");
  state = JSON.parse(JSON.stringify(state)) as State;
  validateState(state);
  assert.deepEqual(
    reusableImportMappings(state, "household.bank", headers, ",").map((b) => b.id),
    ["third", "second"],
  );
  assert.deepEqual(
    reusableImportMappings(state, "household.card", headers, ",").map((b) => b.id),
    ["card-only"],
  );
  assert.deepEqual(
    reusableImportMappings(state, "business-b.bank", headers, ",", "compatible").map((b) => b.id),
    ["other-sign", "other"],
  );
  assert.equal(reusableImportMappings(state, "business-b.bank", headers, ",").length, 0);
  assert.deepEqual(
    reusableImportMappings(state, "household.card", headers, ",", "compatible").map((b) => b.id),
    ["card-only"],
  );
  for (const mismatch of [
    [...headers].reverse(),
    [...headers, "Balance"],
    ["date", ...headers.slice(1)],
    ["Date", "Merchant", "Amount", "ID"],
  ])
    assert.equal(reusableImportMappings(state, "household.bank", mismatch, ",").length, 0);
  assert.equal(reusableImportMappings(state, "household.bank", headers, ";").length, 0);
});
test("rules are literal review-only suggestions scoped to the chosen classification, book and account", async () => {
  let state = await file(initial(), "source");
  state = rule(state, "expense");
  state = rule(state, "disabled", { enabled: false });
  state = rule(state, "income", { kind: "income" });
  state = rule(state, "regex", { match: ".*" });
  state = rule(state, "unavailable", { category: "Unconfigured category" });
  state = JSON.parse(JSON.stringify(state)) as State;
  validateState(state);
  const before = canonical(state),
    batch = state.imports[0]!,
    row = batch.rows[0]!;
  const suggestions = importRuleSuggestions(state, batch, row, "purchase", "business-a");
  assert.deepEqual(
    suggestions.map((s) => [s.rule.id, s.categoryAvailable]),
    [
      ["expense", true],
      ["unavailable", false],
    ],
  );
  for (const [choice, book] of [
    ["", "business-a"],
    ["transfer", "household"],
    ["purchase", "household"],
    ["purchase", "missing"],
    ["income", "business-a"],
    ["personal-expense", "business-a"],
  ])
    assert.deepEqual(importRuleSuggestions(state, batch, row, choice!, book!), []);
  assert.equal(
    importRuleSuggestions(state, batch, row, "personal-expense", "household")[0]!.categoryAvailable,
    false,
  );
  assert.equal(canonical(state), before);
  state = await file(state, "business", "business-a.bank");
  const business = state.imports.at(-1)!;
  assert.deepEqual(
    importRuleSuggestions(state, business, business.rows[0]!, "purchase", "business-b"),
    [],
  );
  assert.equal(
    importRuleSuggestions(state, business, business.rows[0]!, "purchase", "business-a").length,
    2,
  );
});
test("invalid, resolved and duplicate rows cannot receive posting suggestions", async () => {
  let state = rule(await file(initial(), "source"), "expense");
  const batch = state.imports[0]!,
    row = batch.rows[0]!;
  assert.deepEqual(
    importRuleSuggestions(
      state,
      batch,
      { ...row, error: "Invalid amount" },
      "purchase",
      "business-a",
    ),
    [],
  );
  state = applyCommand(state, {
    id: "post",
    expectedRevision: state.revision,
    type: "import-review",
    payload: {
      batchId: batch.id,
      recordedAt,
      actions: [
        {
          rowIndex: row.index,
          action: "post",
          additionalReason: "",
          posting: {
            type: "personal-expense",
            payload: {
              date: row.date,
              payee: row.description,
              amount: "12.34",
              category: categoryNames(state, "personal-expense")[0]!,
              memo: "",
              fundingAccountId: "household.bank",
            },
          },
        },
      ],
    },
  });
  assert.deepEqual(importRuleSuggestions(state, batch, row, "purchase", "business-a"), []);
  state = await file(state, "overlap");
  const overlap = state.imports.at(-1)!;
  // Same retained source ID: duplicate checks must still win over categorization rules.
  assert.deepEqual(
    importRuleSuggestions(
      state,
      overlap,
      { ...overlap.rows[0]!, sourceId: row.sourceId },
      "purchase",
      "business-a",
    ),
    [],
  );
});

test("income and card-expense signs follow account direction and explicit category scopes", async () => {
  let state = rule(initial(), "income", { kind: "income", category: "Take-home pay" });
  state = rule(state, "card-expense", { kind: "expense", category: "Groceries" });
  state = await file(state, "deposit", "household.bank", "decrease-positive");
  const deposit = state.imports.at(-1)!;
  const income = importRuleSuggestions(
    state,
    deposit,
    deposit.rows[0]!,
    "household-income",
    "household",
  );
  assert.equal(income.length, 1);
  assert.equal(income[0]!.categoryAvailable, true);
  assert.deepEqual(
    importRuleSuggestions(state, deposit, deposit.rows[0]!, "personal-expense", "household"),
    [],
  );
  state = await file(state, "card-purchase", "household.card", "decrease-positive");
  const card = state.imports.at(-1)!;
  assert(BigInt(card.rows[0]!.cents) > 0n);
  assert.equal(
    importRuleSuggestions(state, card, card.rows[0]!, "personal-expense", "household")[0]!.rule.id,
    "card-expense",
  );
  assert.deepEqual(
    importRuleSuggestions(state, card, card.rows[0]!, "household-income", "household"),
    [],
  );
  state = await file(state, "business-income", "business-a.bank", "decrease-positive");
  state = rule(state, "business-income-rule", {
    kind: "income",
    category: categoryNames(state, "business-income")[0]!,
  });
  const business = state.imports.at(-1)!;
  assert(
    importRuleSuggestions(state, business, business.rows[0]!, "income", "business-a").some(
      (s) => s.rule.id === "business-income-rule" && s.categoryAvailable,
    ),
  );
  assert.deepEqual(
    importRuleSuggestions(state, business, business.rows[0]!, "income", "business-b"),
    [],
  );
});

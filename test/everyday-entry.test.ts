import { test } from "node:test";
import assert from "node:assert/strict";
import { applyCommand, createState, type State } from "../src/shared/domain.js";
import { entryTemplate, merchantSuggestion } from "../src/shared/everyday-entry.js";
import { entryDraftScope, parseEntryDraft } from "../src/web/entry-draft-store.js";
import { readRoute, routeHref } from "../src/web/routes.js";

const initial = () =>
  createState(
    {
      name: "Synthetic everyday entries",
      openingDate: "2026-01-01",
      mainBalance: "1000",
      mainCardBalance: "0",
      people: ["Alex"],
      businesses: [{ name: "Studio", owner: "Alex", balance: "100", cardBalance: "0" }],
    },
    "everyday-fixture",
    "2026-01-01T00:00:00.000Z",
  );
function expense(s: State, id: string, category = "Groceries", accountId = "household.bank") {
  return applyCommand(s, {
    id,
    expectedRevision: s.revision,
    type: "personal-expense",
    payload: {
      date: "2026-01-10",
      amount: "12.34",
      payee: "Synthetic shop",
      category,
      fundingAccountId: accountId,
      memo: "Original note",
    },
  });
}
test("repeat templates retain exact ordinary entry amounts and allocations without copying evidence or references", () => {
  let state = expense(initial(), "personal");
  state = applyCommand(state, {
    id: "purchase",
    expectedRevision: state.revision,
    type: "purchase",
    payload: {
      bookId: "business-a",
      date: "2026-01-11",
      total: "0.03",
      businessPercent: "33.33",
      payee: "Synthetic shop",
      category: "Supplies",
      fundingAccountId: "household.card",
      memo: "Business purpose",
    },
  });
  state = applyCommand(state, {
    id: "income",
    expectedRevision: state.revision,
    type: "income",
    payload: {
      bookId: "business-a",
      date: "2026-01-12",
      gross: "10.03",
      fees: "0.02",
      payer: "Synthetic client",
      category: "Services",
      channel: "Other",
      reference: "UNIQUE-OLD",
      destinationAccountId: "business-a.bank",
      memo: "Income note",
    },
  });
  const before = JSON.stringify(state);
  assert.deepEqual(entryTemplate(state, "personal")?.fields, {
    bookId: "household",
    category: "Groceries",
    payee: "Synthetic shop",
    total: "12.34",
    fundingAccountId: "household.bank",
    memo: "Original note",
  });
  const purchase = entryTemplate(state, "purchase")!;
  assert.equal(purchase.fields.businessPercent, "33.33");
  assert.equal(purchase.fields.total, "0.03");
  assert.equal(purchase.bookId, "business-a");
  const income = entryTemplate(state, "income")!;
  assert.equal(income.fields.gross, "10.03");
  assert.equal(income.fields.fees, "0.02");
  for (const t of [purchase, income]) {
    assert.equal(t.fields.reference, undefined);
    assert.equal(t.fields.receiptIds, undefined);
    assert.equal(t.fields.receipt, undefined);
    assert.equal(t.fields.id, undefined);
  }
  assert.equal(entryTemplate(state, "missing"), undefined);
  assert.equal(JSON.stringify(state), before);
});
test("merchant suggestions use the latest saved active entry in exactly this book", () => {
  let state = expense(initial(), "first");
  state = expense(state, "second", "Utilities", "household.card");
  state = applyCommand(state, {
    id: "business",
    expectedRevision: state.revision,
    type: "purchase",
    payload: {
      bookId: "business-a",
      date: "2026-01-01",
      total: "3",
      businessPercent: "100",
      payee: "Synthetic shop",
      category: "Supplies",
      fundingAccountId: "business-a.bank",
      memo: "",
    },
  });
  assert.deepEqual(merchantSuggestion(state, "expense", "household", "  SYNTHETIC SHOP "), {
    sourceId: "second",
    category: "Utilities",
    accountId: "household.card",
  });
  assert.equal(
    merchantSuggestion(state, "expense", "business-a", "Synthetic shop")?.accountId,
    "business-a.bank",
  );
  assert.equal(merchantSuggestion(state, "income", "household", "Synthetic shop"), undefined);
  assert.equal(merchantSuggestion(state, "expense", "household", ""), undefined);
  state = applyCommand(state, {
    id: "void-second",
    expectedRevision: state.revision,
    type: "void",
    payload: {
      targetId: "second",
      reason: "Synthetic correction",
      recordedAt: "2026-01-12T00:00:00.000Z",
    },
  });
  assert.equal(
    merchantSuggestion(state, "expense", "household", "Synthetic shop")?.sourceId,
    "first",
  );
  assert.equal(entryTemplate(state, "second")?.voided, true);
});
test("income templates preserve recipients while references and source receipts remain separate", () => {
  let state = initial();
  state = applyCommand(state, {
    id: "pay",
    expectedRevision: state.revision,
    type: "household-income",
    payload: {
      date: "2026-01-10",
      amount: "25.01",
      payer: "Synthetic employer",
      category: "Take-home pay",
      recipient: "person-1",
      reference: "PAY-OLD",
      memo: "",
      destinationAccountId: "household.bank",
    },
  });
  const t = entryTemplate(state, "pay")!;
  assert.equal(t.kind, "income");
  assert.equal(t.fields.recipient, "person-1");
  assert.equal(t.fields.gross, "25.01");
  assert.equal(t.fields.reference, undefined);
  assert.deepEqual(merchantSuggestion(state, "income", "household", "synthetic employer"), {
    sourceId: "pay",
    category: "Take-home pay",
    accountId: "household.bank",
  });
});

test("repeat and corrected income templates require active categories and channels", () => {
  let state = initial();
  state = applyCommand(state, {
    id: "business-pay",
    expectedRevision: state.revision,
    type: "income",
    payload: {
      bookId: "business-a",
      date: "2026-01-10",
      gross: "10.03",
      fees: "0.02",
      payer: "Synthetic client",
      category: "Services",
      channel: "Other",
      reference: "",
      destinationAccountId: "business-a.bank",
      memo: "",
    },
  });
  for (const [scope, name] of [
    ["channel", "Other"],
    ["business-income", "Services"],
  ] as const)
    state = applyCommand(state, {
      id: `archive-${scope}`,
      expectedRevision: state.revision,
      type: "workspace-change",
      payload: { kind: "category", value: { id: `old-${scope}`, scope, name, archived: true } },
    });
  assert.equal(entryTemplate(state, "business-pay")?.fields.channel, "");
  assert.equal(entryTemplate(state, "business-pay")?.fields.category, "");
  state = applyCommand(state, {
    id: "void-business-pay",
    expectedRevision: state.revision,
    type: "void",
    payload: {
      targetId: "business-pay",
      reason: "Synthetic correction",
      recordedAt: "2026-01-11T00:00:00.000Z",
    },
  });
  const corrected = entryTemplate(state, "business-pay")!;
  assert.equal(corrected.voided, true);
  assert.equal(corrected.fields.channel, "");
  assert.equal(corrected.fields.gross, "10.03");
  assert.equal(corrected.fields.fees, "0.02");
});
test("entry draft parsing bounds incomplete fields and retains retry identity without financial execution", () => {
  const draft = {
    fields: { bookId: "household", total: "invalid", memo: "  unfinished\n" },
    requestId: "stable-request",
    attempted: true,
    attachment: true,
  };
  assert.deepEqual(parseEntryDraft(JSON.parse(JSON.stringify(draft))), draft);
  assert.equal(parseEntryDraft(null), null);
  for (const bad of [
    [],
    {},
    { ...draft, requestId: "bad id" },
    { ...draft, attempted: "yes" },
    { ...draft, fields: { receipt: "bytes" } },
    { ...draft, fields: { memo: "x".repeat(501) } },
    { ...draft, fields: { total: 12 } },
  ])
    assert.throws(() => parseEntryDraft(bad));
  const scopes = new Set([
    entryDraftScope("browser", "slot-a"),
    entryDraftScope("service", "slot-a"),
    entryDraftScope("desktop", "slot-a"),
    entryDraftScope("browser", "slot-b"),
  ]);
  assert.equal(scopes.size, 4);
});
test("repeat, corrected-entry and selected recurring source routes retain exact IDs only on their pages", () => {
  const base = new URL("https://example.invalid/");
  for (const route of [
    { page: "expense" as const, book: "household", repeat: "entry-a" },
    { page: "income" as const, book: "business-a", replaceEntry: "entry-b" },
    { page: "recurring-tracking" as const, book: "household", from: "2026-01-01", record: "bill" },
  ]) {
    assert.deepEqual(readRoute(new URL(routeHref(route, base), base)), route);
  }
  assert.deepEqual(readRoute(new URL("?page=overview&repeat=entry-a&replaceEntry=entry-b", base)), {
    page: "overview",
  });
});

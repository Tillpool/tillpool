import assert from "node:assert/strict";
import { test } from "node:test";
import { applyCommand, createState, type Command } from "../src/shared/domain.js";
import {
  createRecordSearch,
  RECORD_SEARCH_LIMIT,
  searchRecords,
} from "../src/shared/record-search.js";
import { readRoute, routeHref } from "../src/web/routes.js";
import type { IntakeItem } from "../src/shared/workspace.js";

function fixture() {
  let state = createState(
    {
      name: "Synthetic finder",
      mainBalance: "1000",
      mainCardBalance: "0",
      people: ["Alex"],
      businesses: [{ name: "Synthetic studio", owner: "Alex", balance: "1000", cardBalance: "0" }],
    },
    "search-fixture",
    "2026-01-01T00:00:00.000Z",
  );
  const apply = (command: Omit<Command, "expectedRevision">) => {
    state = applyCommand(state, { ...command, expectedRevision: state.revision } as Command);
  };
  apply({
    id: "purchase",
    type: "purchase",
    payload: {
      bookId: "business-a",
      date: "2026-10-02",
      payee: "Needle <script>alert(1)</script>",
      memo: "Annual literal [a.*] renewal",
      total: "80",
      businessPercent: "100",
      category: "Software subscriptions",
      fundingAccountId: "business-a.bank",
    },
  } as Omit<Command, "expectedRevision">);
  apply({
    id: "invoice-command",
    type: "portfolio-change",
    payload: {
      kind: "invoice",
      value: {
        id: "invoice-1",
        bookId: "business-a",
        payer: "Needle client",
        reference: "INV/42",
        issuedDate: "2026-10-03",
        dueDate: "2026-11-03",
        amount: "100",
        status: "cancelled",
        notes: "private-invoice-notes",
      },
    },
  } as Omit<Command, "expectedRevision">);
  const item: IntakeItem = {
    id: "document-1",
    title: "Needle evidence",
    text: "Recorded invoice text with literal [a.*]",
    kind: "other",
    bookId: "business-a",
    personId: "",
    documents: [],
    status: "archived",
    recordedAt: "2026-10-04T00:00:00.000Z",
    transactionIds: [],
    instructions: { text: "private-instructions", targetIds: [], revisionMode: "suggest" },
  };
  apply({
    id: "intake-command",
    type: "workspace-change",
    payload: { kind: "intake", value: item },
  });
  return {
    get state() {
      return state;
    },
    apply,
    item,
  };
}

test("record terms match across allowed fields, literally and without case sensitivity", () => {
  const { state } = fixture();
  assert.deepEqual(
    searchRecords(state, "  NEEDLE   subscriptions renewal ").results.map((r) => r.id),
    ["purchase"],
  );
  assert.deepEqual(
    searchRecords(state, "[a.*]").results.map((r) => r.id),
    ["document-1", "purchase"],
  );
  assert.equal(searchRecords(state, ".*").total, 2);
  assert.equal(searchRecords(state, "needle nonexistent").total, 0);
  assert.equal(searchRecords(state, "inv/42 client").results[0]?.id, "invoice-1");
  assert.equal(searchRecords(state, "recorded text").results[0]?.id, "document-1");
  assert.equal(searchRecords(state, "  \n\t").total, 0);
});

test("retained records carry exact routes, dates, books and explicit status", () => {
  const f = fixture();
  f.apply({
    id: "void-purchase",
    type: "void",
    payload: {
      targetId: "purchase",
      reason: "Synthetic duplicate",
      recordedAt: "2026-10-05T00:00:00.000Z",
    },
  });
  const result = searchRecords(f.state, "needle");
  assert.equal(result.total, 3);
  assert.deepEqual(
    result.results.map((r) => [r.kind, r.date, r.status]),
    [
      ["inbox", "2026-10-04", "Archived"],
      ["invoice", "2026-10-03", "Cancelled"],
      ["transaction", "2026-10-02", "Voided"],
    ],
  );
  assert.ok(result.results.every((r) => r.books.includes("Synthetic studio")));
  assert.deepEqual(
    result.results.map((r) => r.target),
    [
      { page: "inbox", item: "document-1", status: "archived", inboxDetail: "source" },
      { page: "receivables", record: "invoice-1", filter: "all" },
      { page: "transactions", record: "purchase", activity: "all" },
    ],
  );
  for (const { target } of result.results) {
    const base = new URL(
      "https://example.invalid/app/?page=transactions&book=household&account=household.card&from=2026-11-01&type=income&key=secret",
    );
    const url = new URL(routeHref(target, base), base);
    assert.deepEqual(readRoute(url), target);
    assert.equal(url.searchParams.has("key"), false);
  }
});

test("only current inbox and invoice versions are searched; Trash remains inspectable", () => {
  const f = fixture();
  f.apply({
    id: "update-inbox",
    type: "workspace-change",
    payload: {
      kind: "intake",
      value: {
        ...f.item,
        title: "Replacement",
        text: "New saved content",
        status: "trashed",
      },
    },
  });
  assert.equal(searchRecords(f.state, "evidence").total, 0);
  const hit = searchRecords(f.state, "replacement").results[0]!;
  assert.equal(hit.status, "Trash");
  assert.deepEqual(hit.target, {
    page: "inbox",
    item: "document-1",
    status: "trashed",
    inboxDetail: "source",
  });
});

test("search excludes instructions, invoice notes, operation fingerprints and document paths", () => {
  const f = fixture();
  // Synthetic sentinels only: never read real household data or storage.
  const state = structuredClone(f.state);
  state.operations.push({ id: "private-operation-id", fingerprint: "private-fingerprint" });
  state.receipts.push({
    id: "receipt",
    name: "private-receipt-name",
    type: "text/plain",
    size: 1,
    sha256: "private-hash",
    data: "private-bytes",
  });
  for (const query of [
    "private-instructions",
    "private-invoice-notes",
    "private-operation-id",
    "private-fingerprint",
    "private-receipt-name",
    "private-hash",
    "private-bytes",
  ]) {
    assert.equal(searchRecords(state, query).total, 0, query);
  }
});

test("display limit retains full count and stable order without changing source records", () => {
  const f = fixture();
  for (let i = RECORD_SEARCH_LIMIT + 4; i >= 0; i--) {
    f.apply({
      id: `add-${i}`,
      type: "workspace-change",
      payload: {
        kind: "intake",
        value: {
          ...f.item,
          id: `document-${String(i).padStart(3, "0")}`,
          title: "Batch match",
        },
      },
    });
  }
  const before = JSON.stringify(f.state);
  const result = searchRecords(f.state, "batch");
  assert.equal(result.total, RECORD_SEARCH_LIMIT + 5);
  assert.equal(result.results.length, RECORD_SEARCH_LIMIT);
  assert.deepEqual(
    result.results.map((r) => r.id),
    Array.from({ length: RECORD_SEARCH_LIMIT }, (_, i) => `document-${String(i).padStart(3, "0")}`),
  );
  const search = createRecordSearch(f.state);
  const last = search("batch", 1);
  assert.equal(last.page, 1);
  assert.equal(last.total, result.total);
  assert.deepEqual(
    last.results.map((r) => r.id),
    ["document-020", "document-021", "document-022", "document-023", "document-024"],
  );
  assert.deepEqual(search("batch", 2), last);
  assert.deepEqual(search("batch", -1), result);
  assert.deepEqual(search("needle", 1), searchRecords(f.state, "needle"));
  assert.deepEqual(search(" ", 1), { page: 0, total: 0, results: [] });
  assert.equal(JSON.stringify(f.state), before);
  assert.deepEqual(searchRecords(f.state, "batch"), result);
});

test("excerpt includes a matching term deep in recorded text and bounds displayed text", () => {
  const f = fixture();
  f.apply({
    id: "long-text",
    type: "workspace-change",
    payload: {
      kind: "intake",
      value: {
        ...f.item,
        text: `${"prefix ".repeat(150)}unique-saved-term ${"suffix ".repeat(150)}`,
      },
    },
  });
  const hit = searchRecords(f.state, "unique-saved-term").results[0]!;
  assert.match(hit.excerpt, /unique-saved-term/);
  assert.ok(hit.excerpt.length <= 162);
});

test("finder amounts distinguish similar records without broadening searchable fields", () => {
  const search = createRecordSearch(fixture().state);
  assert.deepEqual(
    search("needle").results.map((r) => r.amount),
    [undefined, "$100.00", "$80.00"],
  );
  assert.equal(search("80.00").total, 0);
  assert.equal(search("Synthetic studio").total, 0);
  assert.equal(search("cancelled").total, 0);
  assert.equal(search("needle ".repeat(140000)).total, 3);
});

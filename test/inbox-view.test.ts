import { test } from "node:test";
import assert from "node:assert/strict";
import { inboxItems, undoInboxStatus, inboxItemSummary } from "../src/web/inbox-view.js";
import type { IntakeItem } from "../src/shared/workspace.js";
const item = (id: string, patch: Partial<IntakeItem> = {}): IntakeItem => ({
  id,
  title: id,
  text: "Original note",
  kind: "expense",
  bookId: "household",
  personId: "",
  status: "new",
  documents: [],
  transactionIds: [],
  recordedAt: "2026-10-19T12:00:00.000Z",
  ...patch,
});
test("unassigned inbox filters include only items without a book and compose with views and search", () => {
  const source = [
    item("assigned"),
    item("unassigned", { bookId: "" }),
    item("trash", { bookId: "", status: "trashed" }),
    item("archived", { bookId: "", status: "archived" }),
  ];
  assert.deepEqual(
    inboxItems(source, "new", "unassigned", "").map((i) => i.id),
    ["unassigned"],
  );
  assert.deepEqual(
    inboxItems(source, "all", "unassigned", "").map((i) => i.id),
    ["archived", "unassigned"],
  );
  assert.deepEqual(
    inboxItems(source, "trashed", "unassigned", "Original note").map((i) => i.id),
    ["trash"],
  );
  assert.deepEqual(inboxItems(source, "new", "unassigned", "missing"), []);
  assert.deepEqual(inboxItems(source, "new", "unavailable-book", ""), []);
});
test("inbox views isolate trash, narrow by book, search prepared fields and leave source order untouched", () => {
  const prepared = item("prepared", {
    bookId: "business-4",
    preparation: {
      preparedAt: "2026-10-19T12:00:00.000Z",
      reportId: "r1",
      summary: "Ready",
    },
    drafts: [
      {
        id: "one",
        transactionId: "",
        proposal: {
          draftId: "one",
          kind: "expense",
          bookId: "business-4",
          personId: "",
          payee: "Stationery Co",
          date: "2026-10-19",
          amount: "42.00",
          category: "Office supplies",
          memo: "",
          sourceItemId: "prepared",
          originalNotes: "Original note",
          documentIds: [],
          reviewedCandidates: [],
        },
      },
    ],
  });
  const source = [
    item("a"),
    prepared,
    item("filed", { status: "reviewed" }),
    item("trash", { status: "trashed" }),
    item("archive", { status: "archived" }),
  ];
  assert.deepEqual(
    inboxItems(source, "all", "", "").map((i) => i.id),
    ["archive", "filed", "prepared", "a"],
  );
  assert.deepEqual(
    inboxItems(source, "trashed", "", "").map((i) => i.id),
    ["trash"],
  );
  assert.deepEqual(
    inboxItems(source, "new", "business-4", "  STATIONERY  ").map((i) => i.id),
    ["prepared"],
  );
  assert.deepEqual(inboxItems(source, "new", "household", "Office supplies"), []);
  assert.equal(source[0]?.id, "a");
});
test("status undo preserves newer notes and preparation and refuses changed statuses, new links or another item", () => {
  const change = {
    id: "a",
    title: "a",
    from: "new" as const,
    to: "trashed" as const,
    transactionIds: [],
  };
  const current = item("a", { status: "trashed", text: "Newer notes" });
  const restored = undoInboxStatus(current, change);
  assert.equal(restored?.status, "new");
  assert.equal(restored?.text, "Newer notes");
  assert.equal(current.status, "trashed");
  assert.equal(undoInboxStatus({ ...current, transactionIds: ["new-record"] }, change), undefined);
  assert.equal(undoInboxStatus({ ...current, status: "reviewed" }, change), undefined);
  assert.equal(undoInboxStatus({ ...current, id: "different" }, change), undefined);
  assert.equal(undoInboxStatus(undefined, change), undefined);
});

test("compact inbox summaries surface pending questions without treating saved entries as unfinished", () => {
  const source = item("questions", {
    preparation: {
      preparedAt: "2026-10-19T12:00:00.000Z",
      reportId: "r1",
      summary: "Review",
      questions: ["Is this order total tax-inclusive?"],
    },
  });
  assert.equal(inboxItemSummary(source).label, "Needs your answer");
  assert.equal(inboxItemSummary(source).question, "Is this order total tax-inclusive?");
  assert.equal(inboxItems([source], "new", "", "tax-inclusive").length, 1);
  assert.equal(
    inboxItemSummary({ ...source, status: "reviewed", transactionIds: ["saved"] }).question,
    "",
  );
  assert.equal(
    inboxItemSummary({ ...source, status: "reviewed", transactionIds: ["saved"] }).saved,
    1,
  );
  assert.equal(inboxItemSummary({ ...source, status: "trashed" }).label, "Trash");
});

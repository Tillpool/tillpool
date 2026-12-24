import assert from "node:assert/strict";
import { test } from "node:test";
import { applyCommand, createState, validateState } from "../src/shared/domain.js";
import { MAX_DOCUMENT_BYTES, workspaceData, type DocumentRef } from "../src/shared/workspace.js";
import { InboxCaptureSession, type InboxCaptureDraft } from "../src/web/inbox-capture-session.js";

const draft = (changes: Partial<InboxCaptureDraft> = {}): InboxCaptureDraft => ({
  title: "",
  text: "Synthetic daily note\nKeep the original details.",
  kind: "other",
  bookId: "",
  personId: "",
  instructions: { text: "", revisionMode: "suggest", targetIds: [] },
  files: [],
  ...changes,
});
const attached = (id: string, name = `${id}.txt`) => ({
  id,
  file: new File([`Synthetic ${id}`], name, { type: "text/plain" }),
});
const document = (file: File, id: string): DocumentRef => ({
  id,
  name: file.name,
  size: file.size,
  type: file.type,
  sha256: "a".repeat(64),
  location: "server",
  storageKey: id,
});
const noUpload = async (): Promise<DocumentRef> => {
  throw Error("Unexpected upload");
};
const ignore = () => {};
const fixture = () =>
  createState(
    {
      name: "Synthetic capture",

      people: ["Alex"],
      businesses: [],
      mainBalance: "100",
      mainCardBalance: "0",
      openingDate: "2026-01-01",
    },
    "synthetic-capture",
    "2026-10-25T12:00:00.000Z",
  );

test("quick notes need no financial context and a lost-response retry cannot duplicate the item", async () => {
  const session = new InboxCaptureSession();
  const state = fixture();
  const first = await session.prepare(draft(), state.revision, noUpload, ignore);
  const saved = applyCommand(state, first.command);
  const retry = await session.prepare(draft(), saved.revision, noUpload, ignore);
  assert.equal(retry.command.id, first.command.id);
  assert.equal(retry.item.id, first.item.id);
  assert.equal(retry.item.recordedAt, first.item.recordedAt);
  assert.equal(retry.command.expectedRevision, saved.revision);
  const retried = applyCommand(saved, retry.command);
  assert.equal(workspaceData(retried).inbox.length, 1);
  assert.equal(workspaceData(retried).inbox[0]!.title, "Synthetic daily note");
  assert.equal(workspaceData(retried).inbox[0]!.bookId, "");
  assert.deepEqual(retried.entries, state.entries);
  validateState(retried);
  session.reset();
  const next = await session.prepare(draft(), retried.revision, noUpload, ignore);
  assert.notEqual(next.item.id, first.item.id);
});

test("partial uploads resume; edited notes and removed files keep only the selected evidence", async () => {
  const session = new InboxCaptureSession();
  const calls: string[] = [];
  let fail = true;
  const save = async (file: File, id: string) => {
    calls.push(id);
    if (id === "second" && fail) {
      fail = false;
      throw Error("Synthetic connection failure");
    }
    return document(file, id);
  };
  const source = draft({ files: [attached("first"), attached("second")] });
  await assert.rejects(session.prepare(source, 1, save, ignore), /connection failure/);
  const prepared = await session.prepare(source, 2, save, ignore);
  assert.deepEqual(calls, ["first", "second", "second"]);
  assert.deepEqual(
    prepared.item.documents.map((d) => d.id),
    ["first", "second"],
  );
  const edited = await session.prepare(
    { ...source, text: "Updated note", files: source.files.slice(1), bookId: "household" },
    3,
    save,
    ignore,
  );
  assert.notEqual(edited.command.id, prepared.command.id);
  assert.equal(edited.item.text, "Updated note");
  assert.equal(edited.item.bookId, "household");
  assert.deepEqual(
    edited.item.documents.map((d) => d.id),
    ["second"],
  );
  assert.deepEqual(calls, ["first", "second", "second"]);
  const saved = applyCommand(fixture(), {
    ...edited.command,
    expectedRevision: fixture().revision,
  });
  validateState(saved);
});

test("invalid later attachments are rejected before any file is uploaded", async () => {
  const session = new InboxCaptureSession();
  let uploads = 0;
  const save = async (file: File, id: string) => {
    uploads++;
    return document(file, id);
  };
  const empty = { id: "empty", file: new File([], "empty.txt") };
  await assert.rejects(
    session.prepare(draft({ files: [attached("valid"), empty] }), 0, save, ignore),
    /empty/,
  );
  const tooLarge = attached("large");
  Object.defineProperty(tooLarge.file, "size", { value: MAX_DOCUMENT_BYTES + 1 });
  await assert.rejects(
    session.prepare(draft({ files: [attached("valid"), tooLarge] }), 0, save, ignore),
    /1 GB/,
  );
  await assert.rejects(
    session.prepare(
      draft({ files: Array.from({ length: 101 }, (_, i) => attached(`file-${i}`)) }),
      0,
      save,
      ignore,
    ),
    /100 files/,
  );
  await assert.rejects(
    session.prepare(draft({ title: "Title alone", text: " " }), 0, save, ignore),
    /Write a note/,
  );
  assert.equal(uploads, 0);
});

test("file-only capture caps its automatic title and preserves explicit instructions", async () => {
  const session = new InboxCaptureSession();
  const instructions = {
    text: "Keep this supporting document for review",
    revisionMode: "suggest" as const,
    targetIds: [],
  };
  const prepared = await session.prepare(
    draft({ text: "", files: [attached("source", `${"x".repeat(210)}.txt`)], instructions }),
    0,
    async (file, id) => document(file, id),
    ignore,
  );
  assert.equal(prepared.item.title.length, 200);
  assert.equal(prepared.item.documents[0]!.name.length, 214);
  instructions.text = "Changed after preparation";
  assert.equal(prepared.item.instructions!.text, "Keep this supporting document for review");
});

test("filing or auto-apply instructions require non-empty trimmed instructions and retain filing settings", async () => {
  const session = new InboxCaptureSession();
  await assert.rejects(
    session.prepare(
      draft({
        instructions: {
          text: "   ",
          revisionMode: "suggest",
          targetIds: [],
          expenseAccountId: "household.bank",
        },
      }),
      0,
      noUpload,
      ignore,
    ),
    /Secretary instructions/,
  );
  await assert.rejects(
    session.prepare(
      draft({
        instructions: {
          text: "\n\t",
          revisionMode: "apply",
          targetIds: ["tx-1"],
        },
      }),
      0,
      noUpload,
      ignore,
    ),
    /Secretary instructions/,
  );
  const prepared = await session.prepare(
    draft({
      instructions: {
        text: "File verified groceries",
        revisionMode: "suggest",
        targetIds: [],
        expenseAccountId: "household.bank",
      },
    }),
    0,
    noUpload,
    ignore,
  );
  assert.equal(prepared.item.instructions?.expenseAccountId, "household.bank");
});

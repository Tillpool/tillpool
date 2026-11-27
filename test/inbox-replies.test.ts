import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import {
  addInboxReply,
  inboxReplyKey,
  validateInboxReplyRequest,
} from "../src/shared/inbox-replies.js";
import { createState, applyCommand, validateState, accountBalance } from "../src/shared/domain.js";
import { workspaceData, intakeSource, type IntakeItem } from "../src/shared/workspace.js";
import {
  reviewDocuments,
  inboxTextLength,
  replyEvidenceMatches,
  type ReviewCandidate,
} from "../src/shared/document-review.js";
import { defaultAgentSettings } from "../src/shared/analysis.js";
import {
  defaultSecretarySettings,
  secretaryNotesNeedReview,
  secretaryNoteAction,
  secretaryTransactionDrafts,
} from "../src/shared/secretary.js";
import { encryptBackup, decryptBackup } from "../src/shared/backup.js";
import { AnalysisService, inboxFingerprint } from "../src/server/analysis-service.js";
import { SecretaryService } from "../src/server/secretary.js";
import { DocumentStore } from "../src/server/documents.js";
import { SQLiteStore } from "../src/server/store.js";
import { appServer } from "../src/server/http.js";
import { fakeRunner } from "./support/fake-runner.js";
import { exportCsv } from "../src/shared/exports.js";
import { parseCsv } from "../src/shared/csv.js";
import { inboxItems } from "../src/web/inbox-view.js";
import { secretaryTaskContext } from "../src/shared/secretary-tasks.js";

const setup = {
  name: "Synthetic replies",
  mainBalance: "1000",
  mainCardBalance: "0",
  people: ["Alex"],
  businesses: [],
};
const at = "2026-10-19T12:00:00.000Z";
const item = (): IntakeItem => ({
  id: "reply-item",
  title: "Two purchases",
  text: "Store A | 2026-10-19 | 42.00\nStore B | date unknown | 12.00",
  kind: "expense",
  bookId: "household",
  personId: "",
  documents: [],
  status: "new",
  recordedAt: at,
  transactionIds: [],
  instructions: {
    text: "File both purchases. Totals include tax.",
    revisionMode: "suggest",
    targetIds: [],
    expenseAccountId: "household.bank",
    expenseApproval: "auto",
  },
});
const request = (value: IntakeItem, draftId = "") => ({
  id: "household-reply",
  itemId: value.id,
  draftId,
  source: inboxReplyKey(value),
  text: "Store B purchase date: 2026-10-20. The 12.00 total includes tax.",
});

test("replies preserve original sources and earlier answers, bind source identities, and survive encrypted recovery", async () => {
  const initial = item(),
    body = request(initial);
  let state = createState(setup, "synthetic", at);
  state = applyCommand(state, {
    id: "add",
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: { kind: "intake", value: initial },
  });
  const updated = addInboxReply(initial, validateInboxReplyRequest(body), at);
  assert.equal(updated.text, initial.text);
  assert.equal(updated.instructions, initial.instructions);
  assert.notEqual(intakeSource(updated), intakeSource(initial));
  assert.notEqual(inboxFingerprint(updated), inboxFingerprint(initial));
  assert(secretaryNotesNeedReview(updated));
  assert.equal(
    secretaryNoteAction({ ...updated, text: "Trash this item", instructions: undefined }),
    undefined,
  );
  const review = reviewDocuments(updated, []);
  assert.equal(review.sources[1]!.sourceId, "reply:household-reply");
  assert.equal(inboxTextLength(updated), initial.text.length + body.text.length);
  assert(
    review.candidates.some(
      (c) =>
        c.field === "date" &&
        c.value === "2026-10-20" &&
        c.source.sourceId === "reply:household-reply",
    ),
  );
  state = applyCommand(state, {
    id: body.id,
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: { kind: "intake", value: updated },
  });
  assert.deepEqual(
    await decryptBackup(
      await encryptBackup(state, "synthetic reply passphrase"),
      "synthetic reply passphrase",
    ),
    state,
  );
  const csv = parseCsv(exportCsv(state, "documents"), ",");
  const repliesColumn = csv[0]!.indexOf("Household replies");
  assert.deepEqual(JSON.parse(csv[1]![repliesColumn]!), updated.replies);
  assert.equal(
    inboxItems(workspaceData(state).inbox, "new", "", "purchase date: 2026-10-20").length,
    1,
  );
  const context = secretaryTaskContext(state, {
    instructions: "Review the confirmed date",
    matchText: "purchase date: 2026-10-20",
    bookId: "",
    allowTrash: false,
    allowVoid: false,
  });
  assert.deepEqual(context.inbox[0]!.replies, updated.replies);
  for (const replies of [undefined, [], [{ ...updated.replies![0]!, text: "Changed answer" }]])
    assert.throws(
      () =>
        applyCommand(state, {
          id: "edit-reply",
          expectedRevision: state.revision,
          type: "workspace-change",
          payload: { kind: "intake", value: { ...updated, replies } },
        }),
      /previous household replies/,
    );
  const next = addInboxReply(
    updated,
    {
      ...request(updated),
      id: "second-reply",
      text: "The date is confirmed; retain both original answers.",
    },
    at,
  );
  assert.deepEqual(next.replies![0], updated.replies![0]);
  assert.equal(next.replies!.length, 2);
});

test("reply validation rejects stale questions, completed targets, conflicting retries and exhausted bounds", () => {
  const initial = item(),
    body = request(initial);
  for (const patch of [
    { text: "" },
    { text: "x".repeat(2001) },
    { source: "unknown" },
    { draftId: "bad id" },
  ])
    assert.throws(() => validateInboxReplyRequest({ ...body, ...patch }));
  assert.throws(
    () => addInboxReply({ ...initial, text: initial.text + "Changed" }, body, at),
    /changed while/,
  );
  assert.throws(
    () =>
      addInboxReply(
        {
          ...initial,
          preparation: {
            preparedAt: at,
            reportId: "new-questions",
            summary: "New details",
            questions: ["Which purchase is this?"],
          },
        },
        body,
        at,
      ),
    /changed while/,
  );
  assert.throws(
    () => addInboxReply(initial, { ...body, draftId: "unknown" }, at),
    /unfinished entry/,
  );
  const updated = addInboxReply(initial, body, at);
  assert.equal(addInboxReply(updated, body, at), updated);
  assert.throws(
    () => addInboxReply(updated, { ...body, text: "Another answer" }, at),
    /different answer/,
  );
  const full = {
    ...initial,
    replies: Array.from({ length: 20 }, (_, i) => ({
      id: `r-${i}`,
      draftId: "",
      text: "Confirmed",
      questions: [],
      recordedAt: at,
    })),
  };
  assert.throws(() => addInboxReply(full, request(full), at), /20-reply limit/);
  const long = { ...initial, text: "x".repeat(49999) };
  assert.throws(() => addInboxReply(long, request(long), at), /50,000-character/);
  assert.throws(
    () =>
      addInboxReply(
        { ...initial, status: "reviewed" },
        request({ ...initial, status: "reviewed" }),
        at,
      ),
    /Needs review/,
  );
});

test("scoped reply evidence cannot supply fields or calculation operands for another entry", () => {
  const value = item();
  const replied = {
    ...value,
    replies: [
      {
        id: "scoped",
        draftId: "transaction-2",
        text: "Date: 2026-10-20\nTotal: 12.00",
        recordedAt: at,
        questions: [],
      },
    ],
  };
  const candidates = reviewDocuments(replied, []).candidates;
  const date = candidates.find((c) => c.field === "date" && c.source.sourceId === "reply:scoped")!;
  assert(replyEvidenceMatches(replied, "transaction-2", date));
  assert(!replyEvidenceMatches(replied, "transaction-1", date));
  const calculated: ReviewCandidate = {
    ...date,
    field: "amount",
    value: "24.00",
    source: { ...date.source, sourceId: `notes:${value.id}` },
    calculation: {
      operation: "sum",
      explanation: "Two amounts",
      inputs: [
        { value: "12.00", source: date.source },
        { value: "12.00", source: { ...date.source, sourceId: `notes:${value.id}` } },
      ],
    },
  };
  assert(!replyEvidenceMatches(replied, "transaction-1", calculated));
  const pending = {
    ...replied,
    drafts: [
      {
        id: "transaction-1",
        transactionId: "",
        proposal: {
          draftId: "transaction-1",
          sourceItemId: value.id,
          documentIds: [],
          originalNotes: value.text,
          reviewedCandidates: [],
          kind: "expense" as const,
          bookId: "household",
          personId: "",
          payee: "",
          date: "",
          amount: "",
          category: "",
          memo: "",
        },
      },
    ],
  };
  assert.throws(
    () =>
      secretaryTransactionDrafts(
        [
          {
            draftId: "transaction-1",
            kind: "expense",
            bookId: "household",
            personId: "",
            category: "Other personal expense",
            memo: "",
            targetId: "",
            payeeCandidate: null,
            dateCandidate: candidates.indexOf(date),
            amountCandidate: null,
          },
        ],
        candidates,
        pending,
        createState(setup, "synthetic", at),
        "Test scoped reply",
      ),
    /only for its named entry/,
  );
});

for (const runner of ["codex", "opencode"] as const)
  test(`${runner} reply pipeline saves a confirmed date once, rechecks approval and retains completed purchases`, async () => {
    const directory = await mkdtemp(join(tmpdir(), "tillpool-inbox-reply-"));
    const store = new SQLiteStore(join(directory, "ledger.sqlite"));
    const docs = new DocumentStore(join(directory, "documents.json"), join(directory, "documents"));
    const executable = await fakeRunner(directory, runner, "secretary-inbox-reply");
    const settings = { ...defaultAgentSettings(), runner, model: "synthetic" };
    for (const policy of Object.values(settings.tasks)) {
      policy.mode = "default";
      policy.model = "";
    }
    await writeFile(
      join(directory, "analysis-settings.json"),
      JSON.stringify({ settings, executables: { [runner]: executable } }),
      { mode: 0o600 },
    );
    const analysis = new AnalysisService(store, docs, directory);
    const secretary = new SecretaryService(store, analysis, directory, () => new Date(at), false);
    try {
      let w = await store.create(setup);
      w = await store.execute(w.slotId, {
        id: "add",
        expectedRevision: w.state.revision,
        type: "workspace-change",
        payload: { kind: "intake", value: item() },
      });
      await secretary.configure({
        revision: 0,
        settings: { ...defaultSecretarySettings(), enabled: true, mode: "continuous" },
      });
      await secretary.tick();
      w = (await store.load())!;
      let current = workspaceData(w.state).inbox[0]!;
      assert.equal(w.state.householdTransactions.length, 1);
      const saved = structuredClone(current.drafts![0]!);
      const savedRecord = structuredClone(w.state.householdTransactions[0]);
      assert.equal(current.drafts![1]!.proposal.date, "");
      const body = request(current, "transaction-2");
      await assert.rejects(secretary.reply({ ...body, draftId: saved.id }), /unfinished entry/);
      await secretary.reply(body);
      const revision = (await store.load())!.state.revision;
      await secretary.reply(body);
      assert.equal((await store.load())!.state.revision, revision);
      current = workspaceData((await store.load())!.state).inbox[0]!;
      assert.equal(current.replies!.length, 1);
      assert.equal(
        current.replies![0]!.questions[0],
        "What is the confirmed purchase date for Store B?",
      );
      assert(!current.drafts![1]!.approval);
      assert.deepEqual(current.drafts![0], saved);
      await secretary.tick();
      w = (await store.load())!;
      current = workspaceData(w.state).inbox[0]!;
      const report = await secretary.reportDetails((await secretary.status()).reports[0]!.id);
      assert.equal(w.state.householdTransactions.length, 2, JSON.stringify(report));
      assert.equal(accountBalance(w.state, "household.bank"), 94600n);
      assert.equal(current.status, "reviewed");
      assert.deepEqual(current.drafts![0], saved);
      assert.deepEqual(w.state.householdTransactions[0], savedRecord);
      assert.equal(
        current.drafts![1]!.proposal.reviewedCandidates.find((c) => c.field === "date")!.source
          .sourceId,
        `reply:${body.id}`,
      );
      assert(report.filingApproval!.decision.decisions[0]!.approved);
      await secretary.reply(body);
      await secretary.tick();
      assert.equal((await store.load())!.state.revision, w.state.revision);
      validateState(w.state);
      assert.deepEqual(
        await decryptBackup(
          await encryptBackup(w.state, "synthetic reply recovery"),
          "synthetic reply recovery",
        ),
        w.state,
      );
    } finally {
      secretary.close();
      analysis.close();
      store.close();
      await rm(directory, { recursive: true, force: true });
    }
  });

test("reply endpoint requires authentication, same-origin permission and enablement, and rejects stale item state", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tillpool-reply-http-"));
  const store = new SQLiteStore(join(directory, "ledger.sqlite"));
  const analysis = {
    isBusy: () => false,
    status: () => ({ settings: defaultAgentSettings(), executable: "" }),
    processSecretary: async () => {
      throw new Error("No provider should be called");
    },
  };
  const secretary = new SecretaryService(store, analysis, directory, () => new Date(at), false);
  const server = appServer(
    store,
    "synthetic-reply-key",
    "missing-static",
    undefined,
    "tillpool_reply_http",
    undefined,
    undefined,
    undefined,
    secretary,
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`,
    headers = { "Content-Type": "application/json", "X-Tillpool-Request": "1" };
  try {
    let w = await store.create(setup);
    const initial = item();
    w = await store.execute(w.slotId, {
      id: "add",
      expectedRevision: w.state.revision,
      type: "workspace-change",
      payload: { kind: "intake", value: initial },
    });
    const body = JSON.stringify(request(initial));
    assert.equal(
      (await fetch(base + "/api/secretary/reply", { method: "POST", headers, body })).status,
      401,
    );
    const login = await fetch(base + "/api/login", {
      method: "POST",
      headers,
      body: JSON.stringify({ key: "synthetic-reply-key" }),
    });
    const auth = { ...headers, Cookie: login.headers.get("set-cookie")!.split(";")[0]! };
    assert.equal(
      (
        await fetch(base + "/api/secretary/reply", {
          method: "POST",
          headers: { ...auth, Origin: "https://other.example" },
          body,
        })
      ).status,
      403,
    );
    assert.equal(
      (await fetch(base + "/api/secretary/reply", { method: "POST", headers: auth, body })).status,
      400,
    );
    await secretary.configure({
      revision: 0,
      settings: { ...defaultSecretarySettings(), enabled: true },
    });
    w = await store.execute(w.slotId, {
      id: "change",
      expectedRevision: w.state.revision,
      type: "workspace-change",
      payload: { kind: "intake", value: { ...initial, title: "Changed while answering" } },
    });
    assert.equal(
      (await fetch(base + "/api/secretary/reply", { method: "POST", headers: auth, body })).status,
      409,
    );
    const current = workspaceData(w.state).inbox[0]!;
    const ok = await fetch(base + "/api/secretary/reply", {
      method: "POST",
      headers: auth,
      body: JSON.stringify(request(current)),
    });
    assert.equal(ok.status, 200, await ok.text());
    assert.equal(workspaceData((await store.load())!.state).inbox[0]!.replies!.length, 1);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    secretary.close();
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
});

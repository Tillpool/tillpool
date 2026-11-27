import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyCommand,
  createState,
  accountBalance,
  validateState,
  type State,
} from "../src/shared/domain.js";
import {
  intakeDraft,
  secretaryTransactionDrafts,
  completeSecretaryDraft,
} from "../src/shared/secretary.js";
import { exportCsv } from "../src/shared/exports.js";
import {
  inboxApprovalKey,
  buildInboxApprovalPrompt,
  INBOX_APPROVAL_SCHEMA,
  validateInboxApproval,
} from "../src/shared/inbox-approval.js";
import {
  secretaryNewEntry,
  hasFiledAmountEvidence,
  type DocumentEntryCommand,
} from "../src/shared/document-transactions.js";
import { workspaceData, intakeSource, type IntakeItem } from "../src/shared/workspace.js";
import { reviewDocuments, type DocumentProposal } from "../src/shared/document-review.js";
import { validateIncomeBreakdown } from "../src/shared/income-breakdown.js";
import { validateAgentFindings, defaultAgentSettings } from "../src/shared/analysis.js";
import { encryptBackup, decryptBackup } from "../src/shared/backup.js";
import { SQLiteStore } from "../src/server/store.js";
import { SecretaryService } from "../src/server/secretary.js";
import { defaultSecretarySettings } from "../src/shared/secretary.js";
import { runAgent, runAgentJson } from "../src/server/agent-runner.js";
import { fakeRunner } from "./support/fake-runner.js";

const at = "2026-11-03T12:00:00.000Z";
function add(state: State, item: IntakeItem) {
  return applyCommand(state, {
    id: crypto.randomUUID(),
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: { kind: "intake", value: item },
  });
}
function fixture() {
  let state = createState(
    {
      name: "Synthetic payouts",
      mainBalance: "0",
      mainCardBalance: "0",
      people: ["Alex"],
      businesses: [{ name: "Studio", owner: "Alex", balance: "0", cardBalance: "0" }],
    },
    "synthetic-payout",
    at,
  );
  const bookId = state.books.find((b) => b.kind === "business")!.id;
  const item: IntakeItem = {
    id: "payout",
    title: "Platform payout",
    kind: "income",
    bookId,
    personId: "",
    text: "Payer: Platform Alpha\nDate: 2026-11-01\nGross receipts: $100.00\nProcessing fees: $3.00\nNet deposit: $97.00",
    documents: [],
    status: "new",
    recordedAt: at,
    transactionIds: [],
    instructions: {
      text: "Record these business receipts with the stated processing fees and net deposit.",
      revisionMode: "suggest",
      targetIds: [],
      incomeAccountId: `${bookId}.bank`,
      incomeFeesAllowed: true,
    },
  };
  const proposal: DocumentProposal = {
    ...intakeDraft(item, state),
    draftId: "transaction-1",
    category: "Services",
  };
  item.drafts = [{ id: proposal.draftId!, transactionId: "", proposal }];
  state = add(state, item);
  return { state, item, bookId, proposal };
}
function command(state: State, item: IntakeItem): DocumentEntryCommand {
  const draft = item.drafts![0]!;
  return {
    id: "post-payout",
    expectedRevision: state.revision,
    type: "document-entry",
    payload: {
      itemId: item.id,
      source: intakeSource(item),
      draftId: draft.id,
      recordedAt: at,
      actor: "secretary",
      proposal: draft.proposal,
    },
  };
}

test("a stated payout posts gross receipts, fee expense and net cash once, retaining audit and encrypted recovery", async () => {
  const f = fixture();
  assert.deepEqual(
    [f.proposal.amount, f.proposal.fees, f.proposal.net],
    ["100.00", "3.00", "97.00"],
  );
  const c = command(f.state, f.item),
    state = applyCommand(f.state, c);
  assert.deepEqual(applyCommand(state, c), state);
  assert.equal(accountBalance(state, `${f.bookId}.bank`), 9700n);
  assert.equal(accountBalance(state, `${f.bookId}.income`), 10000n);
  assert.equal(accountBalance(state, `${f.bookId}.expense`), 300n);
  assert.deepEqual(
    state.incomes.map((i) => [i.grossCents, i.feesCents, i.netCents, i.channel]),
    [["10000", "300", "9700", "Other"]],
  );
  const saved = workspaceData(state).inbox[0]!.drafts![0]!;
  assert.equal(saved.transactionId, "post-payout.record");
  assert.deepEqual(
    saved.proposal.reviewedCandidates.map((c) => c.field),
    ["payee", "date", "amount", "fees", "net"],
  );
  assert.equal(saved.proposal.net, "97.00");
  validateState(state);
  assert.match(exportCsv(state, "transactions"), /"100.00","3.00","97.00"/);
  assert.match(exportCsv(state, "documents"), /Net deposit: \$97.00/);
  assert.deepEqual(
    await decryptBackup(
      await encryptBackup(state, "synthetic payout recovery"),
      "synthetic payout recovery",
    ),
    state,
  );
});

test("fees require an explicit business income grant and approval is bound to every payout field", () => {
  const f = fixture(),
    noFees = { ...f.item, instructions: { ...f.item.instructions!, incomeFeesAllowed: false } };
  assert.throws(
    () => secretaryNewEntry(f.state, noFees, f.proposal),
    /does not authorize processing fees/,
  );
  for (const patch of [
    { incomeAccountId: "" },
    { incomeFeesAllowed: "yes" },
    { incomeAccountId: "household.bank" },
  ])
    assert.throws(() =>
      add(f.state, {
        ...f.item,
        instructions: { ...f.item.instructions!, ...patch } as IntakeItem["instructions"],
      }),
    );
  assert.throws(
    () =>
      add(f.state, {
        ...f.item,
        bookId: "household",
        drafts: [],
        instructions: { ...f.item.instructions!, incomeAccountId: "household.bank" },
      }),
    /business/,
  );
  const auto = {
    ...f.item,
    instructions: { ...f.item.instructions!, incomeApproval: "auto" as const },
  };
  auto.drafts = [
    {
      ...f.item.drafts![0]!,
      approval: {
        key: inboxApprovalKey(auto, f.proposal),
        runner: "synthetic independent reviewer",
        reason: "All five source facts and arithmetic checked",
      },
    },
  ];
  assert.equal(secretaryNewEntry(f.state, auto, f.proposal).type, "income");
  assert.throws(
    () =>
      secretaryNewEntry(
        f.state,
        { ...auto, instructions: { ...auto.instructions, incomeFeesAllowed: false } },
        f.proposal,
      ),
    /processing fees/,
  );
  const changed = { ...f.proposal, fees: "4.00", net: "96.00" };
  assert.throws(() => secretaryNewEntry(f.state, auto, changed), /independent agent approval/);
  assert.notEqual(inboxApprovalKey(auto, f.proposal), inboxApprovalKey(auto, changed));
});

test("partial payout questions survive saving; complete payouts require exact cents and new business income", () => {
  const f = fixture();
  for (const patch of [
    { fees: undefined },
    { net: undefined },
    { fees: "-3.00" },
    { fees: "3.001" },
    { fees: "100.00", net: "0.00" },
    { net: "96.99" },
    { kind: "expense" },
    { bookId: "household" },
    { revision: { targetId: "a", expectedRecord: "a", reason: "a" } },
  ]) {
    const proposal = { ...f.proposal, ...patch } as DocumentProposal;
    assert.throws(() => validateIncomeBreakdown(proposal), JSON.stringify(patch));
    assert.equal(completeSecretaryDraft(f.state, proposal), false);
  }
  const partial = {
    ...f.proposal,
    fees: "",
    net: "",
    questions: ["What are the stated processing fees and deposit?"],
  };
  const state = add(f.state, { ...f.item, drafts: [{ ...f.item.drafts![0]!, proposal: partial }] });
  assert.equal(workspaceData(state).inbox[0]!.drafts![0]!.proposal.fees, "");
  assert.throws(
    () => applyCommand(state, command(state, workspaceData(state).inbox[0]!)),
    /questions/,
  );
  const corrupt = structuredClone(state);
  workspaceData(corrupt).inbox[0]!.drafts![0]!.proposal.net = "500.00";
  assert.throws(() => validateState(corrupt), /history/);
});

test("each payout field needs literal evidence, zero fees are allowed, and a deposit cannot be filed a second time", () => {
  const f = fixture();
  for (const field of ["amount", "fees", "net"] as const) {
    assert.throws(
      () =>
        secretaryNewEntry(f.state, f.item, {
          ...f.proposal,
          reviewedCandidates: f.proposal.reviewedCandidates.filter((c) => c.field !== field),
        }),
      /stated nonnegative source amount/,
    );
    assert.throws(
      () =>
        secretaryNewEntry(f.state, f.item, {
          ...f.proposal,
          reviewedCandidates: f.proposal.reviewedCandidates.map((c) =>
            c.field === field
              ? { ...c, source: { ...c.source, snippet: `Reversal: -${c.value}` } }
              : c,
          ),
        }),
      /stated nonnegative source amount/,
    );
  }
  const zero = {
    ...f.proposal,
    fees: "0.00",
    net: "100.00",
    reviewedCandidates: f.proposal.reviewedCandidates.map((c) =>
      c.field === "fees"
        ? { ...c, value: "0.00", source: { ...c.source, snippet: "Processing fees: $0.00" } }
        : c.field === "net"
          ? { ...c, value: "100.00", source: { ...c.source, snippet: "Net deposit: $100.00" } }
          : c,
    ),
  };
  assert.equal(
    secretaryNewEntry(
      f.state,
      { ...f.item, instructions: { ...f.item.instructions!, incomeFeesAllowed: false } },
      zero,
    ).type,
    "income",
  );
  const state = applyCommand(f.state, command(f.state, f.item)),
    saved = workspaceData(state).inbox[0]!;
  const deposit = {
    ...f.proposal,
    draftId: "deposit",
    amount: "97.00",
    fees: undefined,
    net: undefined,
    reviewedCandidates: f.proposal.reviewedCandidates
      .filter((c) => ["payee", "date", "net"].includes(c.field))
      .map((c) => (c.field === "net" ? { ...c, field: "amount" as const } : c)),
  };
  assert.equal(hasFiledAmountEvidence(saved, deposit), true);
  assert.throws(() => secretaryNewEntry(state, saved, deposit), /same date and amount/);
});

test("manual income edits retain actual gross, fees and net and discard stale evidence", () => {
  const f = fixture(),
    c = command(f.state, f.item);
  c.payload.actor = "user";
  c.payload.proposal = {
    ...f.proposal,
    reviewedCandidates: f.proposal.reviewedCandidates.map((c) =>
      c.field === "amount" ? { ...c, field: "gross" } : c,
    ),
  };
  c.payload.entry = {
    type: "income",
    payload: {
      bookId: f.bookId,
      date: f.proposal.date,
      payer: f.proposal.payee,
      category: "Services",
      memo: "Reviewed correction",
      gross: "100.00",
      fees: "4.00",
      channel: "Other",
      reference: "",
      destinationAccountId: `${f.bookId}.bank`,
    },
  };
  const state = applyCommand(f.state, c),
    saved = workspaceData(state).inbox[0]!.drafts![0]!.proposal;
  assert.deepEqual([saved.amount, saved.fees, saved.net], ["100.00", "4.00", "96.00"]);
  assert(saved.reviewedCandidates.every((c) => !["fees", "net"].includes(c.field)));
  assert(saved.reviewedCandidates.some((c) => c.field === "gross" && c.value === "100.00"));
  assert.equal(accountBalance(state, `${f.bookId}.bank`), 9600n);
  validateState(state);
});

test("fee findings allow literal zero only for fees; invalid references remain entry questions", () => {
  const f = fixture(),
    sources = reviewDocuments(f.item, []).sources;
  const source = { sourceId: sources[0]!.sourceId, page: 1, line: 1, snippet: sources[0]!.text };
  const zeroSources = [{ ...sources[0]!, text: "Processing fees: $0.00" }];
  const finding = {
    summary: "Zero fee",
    questions: [],
    candidates: [
      {
        field: "fees",
        value: "0.00",
        ...source,
        snippet: "Processing fees: $0.00",
        uncertainty: "",
      },
    ],
  };
  assert.equal(
    validateAgentFindings(finding, zeroSources, "synthetic").candidates[0]!.value,
    "0.00",
  );
  assert.throws(() =>
    validateAgentFindings(
      { ...finding, candidates: [{ ...finding.candidates[0], value: "00.00" }] },
      zeroSources,
      "synthetic",
    ),
  );
  for (const field of ["amount", "gross", "net"])
    assert.throws(() =>
      validateAgentFindings(
        { ...finding, candidates: [{ ...finding.candidates[0], field }] },
        zeroSources,
        "synthetic",
      ),
    );
  const candidates = f.proposal.reviewedCandidates;
  const transaction = {
    kind: "income" as const,
    bookId: f.bookId,
    personId: "",
    category: "Services",
    memo: "",
    targetId: "",
    payeeCandidate: 0,
    dateCandidate: 1,
    amountCandidate: 2,
    feesCandidate: 3,
    netCandidate: null,
  };
  const [draft] = secretaryTransactionDrafts(
    [transaction],
    candidates,
    f.item,
    f.state,
    "Read payout",
  );
  assert.equal(draft!.fees, "3.00");
  assert.equal(draft!.net, "");
  assert(draft!.questions?.length);
  assert.equal(completeSecretaryDraft(f.state, draft!), false);
  for (const amountField of ["amount", "gross"] as const) {
    const [continued] = secretaryTransactionDrafts(
      [{ ...transaction, draftId: "transaction-1", feesCandidate: null, netCandidate: null }],
      candidates.map((c) => (c.field === "amount" ? { ...c, field: amountField } : c)),
      f.item,
      f.state,
      "Continue payout",
    );
    assert.equal(continued!.fees, "");
    assert.equal(continued!.net, "");
    assert(continued!.questions?.length);
    assert.equal(completeSecretaryDraft(f.state, continued!), false);
  }
});

for (const runner of ["codex", "opencode"] as const)
  test(`${runner} restricted adapter retains and remaps gross/fees/net source references`, async () => {
    const f = fixture(),
      directory = await mkdtemp(join(tmpdir(), "tillpool-payout-cli-"));
    try {
      const result = await runAgent(
        {
          settings: { ...defaultAgentSettings(), runner },
          executables: { [runner]: await fakeRunner(directory, runner, "secretary-payout") },
        },
        reviewDocuments(f.item, []).sources,
        f.item.title,
        "payout-job",
        new AbortController().signal,
        {
          books: [],
          people: [],
          prefill: f.proposal,
          incomeAccountId: `${f.bookId}.bank`,
          incomeFeesAllowed: true,
        },
      );
      const [draft] = secretaryTransactionDrafts(
        result.secretary!.transactions!,
        result.candidates,
        f.item,
        f.state,
        result.secretary!.reason,
      );
      assert.deepEqual([draft!.amount, draft!.fees, draft!.net], ["100.00", "3.00", "97.00"]);
      assert.equal(secretaryNewEntry(f.state, f.item, draft!).type, "income");
      const input = {
        instructions: f.item.instructions!.text,
        book: { id: f.bookId, name: "Studio" },
        incomeAccount: { id: `${f.bookId}.bank`, name: "Business bank" },
        incomeFeesAllowed: true,
        sources: reviewDocuments(f.item, []).sources,
        drafts: [draft!],
      };
      const config = {
        settings: { ...defaultAgentSettings(), runner },
        executables: { [runner]: await fakeRunner(directory, runner, "secretary-payout") },
      };
      const approval = validateInboxApproval(
        await runAgentJson(
          config,
          buildInboxApprovalPrompt(input),
          INBOX_APPROVAL_SCHEMA,
          new AbortController().signal,
        ),
        input,
      );
      assert.equal(approval.decisions[0]!.approved, true);
      const incomplete = await runAgent(
        {
          ...config,
          executables: {
            [runner]: await fakeRunner(directory, runner, "secretary-payout-missing-fees"),
          },
        },
        input.sources,
        f.item.title,
        "missing-fee-job",
        new AbortController().signal,
        {
          books: [],
          people: [],
          prefill: f.proposal,
          incomeAccountId: `${f.bookId}.bank`,
          incomeFeesAllowed: true,
        },
      );
      const [partial] = secretaryTransactionDrafts(
        incomplete.secretary!.transactions!,
        incomplete.candidates,
        f.item,
        f.state,
        incomplete.secretary!.reason,
      );
      assert.deepEqual([partial!.amount, partial!.fees, partial!.net], ["100.00", "", "97.00"]);
      assert.match(partial!.questions!.join(" "), /fees evidence needs review/);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

for (const mode of ["approve", "deny", "permission"] as const)
  test(`payout worker ${mode} preserves every amount and uses a separate fee grant/reviewer`, async () => {
    const f = fixture(),
      directory = await mkdtemp(join(tmpdir(), "tillpool-payout-service-"));
    const store = new SQLiteStore(join(directory, "ledger.sqlite"));
    await store.create({
      name: "Disposable",
      mainBalance: "0",
      mainCardBalance: "0",
      people: ["Alex"],
      businesses: [],
    });
    const previous = (await store.load())!;
    const source = {
      ...f.item,
      instructions: {
        ...f.item.instructions!,
        incomeFeesAllowed: mode !== "permission",
        incomeApproval: "auto" as const,
      },
    };
    await store.restore(add(f.state, source), previous.slotId, previous.state.revision);
    let reviews = 0;
    const service = new SecretaryService(
      store,
      {
        isBusy: () => false,
        status: () => ({
          settings: { ...defaultAgentSettings(), runner: "codex" as const },
          executable: "synthetic",
        }),
        processSecretary: async (_id, _mode, _extraction, context) => {
          assert.equal(context!.incomeFeesAllowed, mode !== "permission");
          return {
            id: "payout-job",
            stage: "Ready",
            itemId: source.id,
            mode: "agent",
            status: "completed",
            createdAt: at,
            runner: "synthetic worker",
            result: {
              documents: [],
              agent: {
                summary: "Business payout",
                questions: [],
                candidates: f.proposal.reviewedCandidates,
                secretary: {
                  action: "prepare",
                  reason: "Keep gross, fees and net.",
                  kind: "income",
                  bookId: f.bookId,
                  personId: "",
                  category: "Services",
                  template: undefined,
                  transactions: [
                    {
                      draftId: "transaction-1",
                      kind: "income",
                      bookId: f.bookId,
                      personId: "",
                      category: "Services",
                      memo: "",
                      targetId: "",
                      payeeCandidate: 0,
                      dateCandidate: 1,
                      amountCandidate: 2,
                      feesCandidate: 3,
                      netCandidate: 4,
                    },
                  ],
                },
              },
            },
          };
        },
        approveInbox: async (input) => {
          reviews++;
          assert.equal(input.incomeFeesAllowed, true);
          assert.equal(input.account, undefined);
          assert.deepEqual(
            input.drafts.map((d) => [d.amount, d.fees, d.net]),
            [["100.00", "3.00", "97.00"]],
          );
          return {
            runner: "synthetic independent reviewer",
            modelSelection: {
              useCase: "approval",
              mode: "custom",
              model: "synthetic",
              reasoning: "high",
              sourceCharacters: 100,
              explanation: "Synthetic payout check",
            },
            decision: {
              summary: "Reviewed exact payout",
              decisions: input.drafts.map((d) => ({
                draftId: d.draftId!,
                approved: mode === "approve",
                reason:
                  mode === "approve"
                    ? "All five source facts reconcile"
                    : "Confirm the fee is processing cost rather than tax",
              })),
            },
          };
        },
      },
      directory,
      () => new Date(at),
      false,
    );
    try {
      await service.configure({
        settings: { ...defaultSecretarySettings(), enabled: true, mode: "continuous" },
        revision: (await service.status()).revision,
      });
      await service.tick();
      const state = (await store.load())!.state,
        current = workspaceData(state).inbox[0]!;
      assert.equal(state.incomes.length, mode === "approve" ? 1 : 0);
      assert.equal(reviews, mode === "permission" ? 0 : 1);
      assert.deepEqual(
        [
          current.drafts![0]!.proposal.amount,
          current.drafts![0]!.proposal.fees,
          current.drafts![0]!.proposal.net,
        ],
        ["100.00", "3.00", "97.00"],
      );
      if (mode === "deny")
        assert.match(current.drafts![0]!.proposal.questions!.join(" "), /processing cost/);
      const report = await service.reportDetails((await service.status()).reports[0]!.id);
      assert.deepEqual(
        [report.drafts![0]!.amount, report.drafts![0]!.fees, report.drafts![0]!.net],
        ["100.00", "3.00", "97.00"],
      );
      if (mode === "permission") assert.match(report.entries![0]!.reason, /processing fees/);
      await service.tick();
      assert.equal((await store.load())!.state.incomes.length, state.incomes.length);
    } finally {
      service.close();
      store.close();
      await rm(directory, { recursive: true, force: true });
    }
  });

test("a payout and its separately entered deposit block each other across source items", () => {
  const f = fixture();
  const deposit = {
    ...f.proposal,
    amount: "97.00",
    fees: undefined,
    net: undefined,
    reviewedCandidates: f.proposal.reviewedCandidates
      .filter((c) => ["payee", "date", "net"].includes(c.field))
      .map((c) => (c.field === "net" ? { ...c, field: "amount" as const } : c)),
  };
  const existing = applyCommand(f.state, {
    id: "existing-deposit",
    expectedRevision: f.state.revision,
    type: "income",
    payload: {
      bookId: f.bookId,
      date: deposit.date,
      payer: deposit.payee,
      gross: "97.00",
      fees: "0.00",
      channel: "Other",
      category: "Services",
      reference: "",
      memo: "",
      destinationAccountId: `${f.bookId}.bank`,
    },
  });
  assert.throws(() => secretaryNewEntry(existing, f.item, f.proposal), /same date and amount/);
  const payout = applyCommand(f.state, command(f.state, f.item));
  assert.throws(
    () =>
      secretaryNewEntry(
        payout,
        { ...f.item, id: "other-source", drafts: [], transactionIds: [] },
        deposit,
      ),
    /same date and amount/,
  );
});

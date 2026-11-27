import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyCommand,
  createState,
  accountBalance,
  validateState,
  type State,
} from "../src/shared/domain.js";
import { intakeDraft, secretaryCanProcess } from "../src/shared/secretary.js";
import { inboxApprovalKey, buildInboxApprovalPrompt } from "../src/shared/inbox-approval.js";
import {
  secretaryNewEntry,
  type DocumentEntryCommand,
} from "../src/shared/document-transactions.js";
import { workspaceData, intakeSource, type IntakeItem } from "../src/shared/workspace.js";
import { encryptBackup, decryptBackup } from "../src/shared/backup.js";
import { buildAgentPrompt } from "../src/server/agent-runner.js";

const at = "2026-11-03T12:00:00.000Z";
const add = (state: State, item: IntakeItem) =>
  applyCommand(state, {
    id: crypto.randomUUID(),
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: { kind: "intake", value: item },
  });
function fixture(business = false) {
  let state = createState(
    {
      name: "Synthetic income lists",
      mainBalance: "1000",
      mainCardBalance: "0",
      people: ["Alex", "Sam"],
      businesses: [{ name: "Studio", owner: "Alex", balance: "0", cardBalance: "0" }],
    },
    "synthetic-income",
    at,
  );
  const bookId = business ? state.books.find((b) => b.kind === "business")!.id : "household";
  const item: IntakeItem = {
    id: "income-list",
    title: "Income receipts",
    kind: "income",
    bookId,
    personId: workspaceData(state).people[0]!.id,
    text: "2026-11-01 | Client Alpha | 150.25\n2026-11-02 | Client Beta | 25.75",
    documents: [],
    status: "new",
    recordedAt: at,
    transactionIds: [],
    instructions: {
      text: "Record each received payment, without fees, in this book for the selected recipient.",
      revisionMode: "suggest",
      targetIds: [],
      incomeAccountId: `${bookId}.bank`,
    },
  };
  item.drafts = item.text.split("\n").map((line, index) => {
    const [date, payee, amount] = line.split(" | ");
    const draftId = `receipt-${index + 1}`;
    return {
      id: draftId,
      transactionId: "",
      proposal: {
        ...intakeDraft(item, state),
        draftId,
        date: date!,
        payee: payee!,
        amount: amount!,
        category: business ? "Services" : "Other household income",
        reviewedCandidates: (["payee", "date", "amount"] as const).map((field) => ({
          id: `${draftId}-${field}`,
          field,
          value: (field === "payee" ? payee : field === "date" ? date : amount)!,
          uncertainty: "",
          source: {
            sourceId: `notes:${item.id}`,
            sourceName: "Original inbox notes",
            page: 1,
            line: index + 1,
            snippet: line,
          },
        })),
      },
    };
  });
  state = add(state, item);
  return { state, item, bookId };
}
function save(state: State, item: IntakeItem, index = 0): DocumentEntryCommand {
  const draft = item.drafts![index]!;
  return {
    id: `file-${draft.id}`,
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
for (const business of [false, true])
  test(`${business ? "business" : "household"} income list posts exact receipts with source links, audit, recovery and no replay`, async () => {
    const f = fixture(business);
    let state = f.state;
    for (let index = 0; index < 2; index++) {
      const current = workspaceData(state).inbox[0]!;
      if (index) assert(secretaryCanProcess(current));
      const command = save(state, current, index);
      state = applyCommand(state, command);
      assert.deepEqual(applyCommand(state, command), state);
    }
    assert.equal(accountBalance(state, `${f.bookId}.bank`), business ? 17600n : 117600n);
    const current = workspaceData(state).inbox[0]!;
    assert.equal(current.status, "reviewed");
    assert.equal(current.transactionIds.length, 2);
    assert.equal(secretaryCanProcess(current), false);
    assert.equal(
      current.drafts![0]!.proposal.reviewedCandidates[0]!.source.snippet,
      f.item.text.split("\n")[0],
    );
    if (business) {
      assert.deepEqual(
        state.incomes.map((i) => [
          i.grossCents,
          i.feesCents,
          i.netCents,
          i.channel,
          i.destinationAccountId,
        ]),
        [
          ["15025", "0", "15025", "Other", `${f.bookId}.bank`],
          ["2575", "0", "2575", "Other", `${f.bookId}.bank`],
        ],
      );
    } else {
      assert(
        state.householdTransactions.every(
          (t) => t.type === "income" && t.recipient === f.item.personId,
        ),
      );
    }
    validateState(state);
    assert.deepEqual(
      await decryptBackup(
        await encryptBackup(state, "synthetic income recovery"),
        "synthetic income recovery",
      ),
      state,
    );
  });

test("income grants require written instructions and a same-book bank; expense and income permissions stay separate", () => {
  const f = fixture(true);
  const proposal = f.item.drafts![0]!.proposal;
  for (const incomeAccountId of ["missing", `${f.bookId}.card`, "household.bank"])
    assert.throws(
      () => add(f.state, { ...f.item, instructions: { ...f.item.instructions!, incomeAccountId } }),
      /bank account in this book/,
    );
  assert.throws(
    () => add(f.state, { ...f.item, instructions: { ...f.item.instructions!, text: "" } }),
    /written instructions/,
  );
  assert.throws(
    () =>
      add(f.state, {
        ...f.item,
        instructions: { ...f.item.instructions!, incomeAccountId: "", incomeApproval: "auto" },
      }),
    /selected destination account/,
  );
  assert.throws(
    () =>
      add(f.state, {
        ...f.item,
        instructions: { ...f.item.instructions!, incomeApproval: "unexpected" as "auto" },
      }),
    /income approval/,
  );
  assert.throws(
    () =>
      secretaryNewEntry(
        f.state,
        {
          ...f.item,
          instructions: {
            text: "File income",
            revisionMode: "suggest",
            targetIds: [],
            expenseAccountId: "household.bank",
          },
        },
        proposal,
      ),
    /does not authorize/,
  );
  assert.throws(
    () => secretaryNewEntry(f.state, f.item, { ...proposal, kind: "expense" }),
    /does not authorize/,
  );
  assert.throws(
    () =>
      secretaryNewEntry(
        f.state,
        { ...f.item, instructions: { ...f.item.instructions!, incomeAccountId: "household.bank" } },
        proposal,
      ),
    /authorized account/,
  );
  assert.throws(
    () =>
      secretaryNewEntry(
        f.state,
        {
          ...f.item,
          instructions: { ...f.item.instructions!, incomeAccountId: `${f.bookId}.card` },
        },
        proposal,
      ),
    /authorized account/,
  );
  const corrupt = structuredClone(f.state);
  workspaceData(corrupt).inbox[0]!.instructions!.incomeAccountId = "household.bank";
  assert.throws(() => validateState(corrupt), /history/);
  assert.equal(f.state.incomes.length, 0);
});

test("income filing keeps recipient, direct evidence, questions, duplicate and approval boundaries", () => {
  const f = fixture();
  const draft = f.item.drafts![0]!;
  const p = draft.proposal;
  assert.throws(
    () =>
      secretaryNewEntry(f.state, f.item, { ...p, personId: workspaceData(f.state).people[1]!.id }),
    /selected recipient/,
  );
  assert.throws(
    () => secretaryNewEntry(f.state, f.item, { ...p, questions: ["Were fees withheld?"] }),
    /questions/,
  );
  assert.throws(
    () => secretaryNewEntry(f.state, f.item, { ...p, amount: "160.00" }),
    /direct source evidence/,
  );
  assert.throws(
    () =>
      secretaryNewEntry(f.state, f.item, {
        ...p,
        reviewedCandidates: p.reviewedCandidates.map((c) =>
          c.field === "amount"
            ? {
                ...c,
                calculation: {
                  operation: "sum",
                  explanation: "Gross from net",
                  inputs: [{ value: c.value, source: c.source }],
                },
              }
            : c,
        ),
      }),
    /Review calculated income manually/,
  );
  const auto = {
    ...f.item,
    instructions: { ...f.item.instructions!, incomeApproval: "auto" as const },
  };
  assert.throws(() => secretaryNewEntry(f.state, auto, p), /independent agent approval/);
  auto.drafts = [
    {
      ...draft,
      approval: {
        key: inboxApprovalKey(auto, p),
        runner: "synthetic reviewer",
        reason: "Source supported",
      },
    },
  ];
  assert.equal(secretaryNewEntry(f.state, auto, p).type, "household-income");
  assert.throws(
    () => secretaryNewEntry(f.state, { ...auto, personId: "" }, p),
    /selected recipient/,
  );
  assert.throws(
    () =>
      secretaryNewEntry(
        f.state,
        { ...auto, instructions: { ...auto.instructions, text: "Changed instructions" } },
        p,
      ),
    /independent agent approval/,
  );
  const state = applyCommand(f.state, save(f.state, f.item));
  assert.throws(() => secretaryNewEntry(state, f.item, p), /same date and amount/);
  const payroll = { ...f.item, personId: "" };
  assert.throws(
    () => secretaryNewEntry(f.state, payroll, { ...p, personId: "", category: "Take-home pay" }),
    /Only complete/,
  );
  assert.equal(
    secretaryNewEntry(f.state, f.item, { ...p, category: "Take-home pay" }).type,
    "household-income",
  );
});

test("income commands reject a stale permission or supplied account payload atomically", () => {
  const f = fixture();
  const command = save(f.state, f.item);
  assert.throws(
    () =>
      applyCommand(f.state, {
        ...command,
        payload: {
          ...command.payload,
          entry: secretaryNewEntry(f.state, f.item, command.payload.proposal),
        },
      }),
    /verified proposal/,
  );
  const changed = add(f.state, {
    ...f.item,
    instructions: { ...f.item.instructions!, incomeAccountId: "" },
  });
  assert.throws(
    () => applyCommand(changed, { ...command, expectedRevision: changed.revision }),
    /source or instructions changed/,
  );
  assert.equal(changed.householdTransactions.length, 0);
  assert.equal(accountBalance(changed, "household.bank"), 100000n);
});

test("worker and independent reviewer receive separate income permission and fixed recipient rules", () => {
  const f = fixture();
  const input = {
    instructions: f.item.instructions!.text,
    book: { id: "household", name: "Household" },
    incomeAccount: { id: "household.bank", name: "Checking" },
    incomeRecipientId: f.item.personId,
    sources: [],
    drafts: [f.item.drafts![0]!.proposal],
  };
  const prompt = buildInboxApprovalPrompt(input);
  assert.match(prompt, /separately granted HOUSEHOLD.incomeAccount/);
  assert.match(prompt, /processing fees/);
  assert.match(prompt, /invoice-linked payments/);
  assert.match(prompt, new RegExp(f.item.personId));
  // Existing expense-only prompts have no income grant, even if the document is income.
  const expenseOnly = buildInboxApprovalPrompt({
    ...input,
    incomeAccount: undefined,
    account: { id: "household.bank", name: "Checking" },
  });
  assert(!expenseOnly.includes('"incomeAccount":{'));
  const worker = buildAgentPrompt([], f.item.title, {
    books: [],
    people: [],
    prefill: f.item.drafts![0]!.proposal,
    incomeAccountId: "household.bank",
    incomeRecipientId: f.item.personId,
  });
  assert.match(worker, /Mixed income and expense lists are allowed/);
  assert.match(worker, /do not classify them as income just because they are deposits/);
});

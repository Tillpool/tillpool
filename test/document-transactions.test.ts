import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyCommand,
  createState,
  validateState,
  accountBalance,
  voidFor,
  type State,
  type Command,
  type Receipt,
} from "../src/shared/domain.js";
import {
  documentDrafts,
  revisionTarget,
  secretaryNewEntry,
  type DocumentEntryCommand,
} from "../src/shared/document-transactions.js";
import { intakeDraft } from "../src/shared/secretary.js";
import {
  intakeSource,
  intakeTransactionIds,
  workspaceData,
  type IntakeItem,
} from "../src/shared/workspace.js";
import { encryptBackup, decryptBackup, makeReceipt } from "../src/shared/backup.js";
import { SQLiteStore } from "../src/server/store.js";
import { canonical } from "../src/shared/validation.js";

const at = "2026-10-19T12:00:00.000Z";
const setup = {
  people: ["Alex", "Sam"],
  businesses: [
    { name: "Studio", owner: "Alex", balance: "0", cardBalance: "0" },
    { name: "Workshop", owner: "Sam", balance: "0", cardBalance: "0" },
  ],

  name: "Document entries",

  mainBalance: "1000.00",
  mainCardBalance: "0.00",
};
const inbox = (): IntakeItem => ({
  id: "source",
  title: "Two receipts",
  text: "Two household receipts.",
  kind: "expense",
  bookId: "household",
  personId: "",
  documents: [],
  status: "new",
  transactionIds: [],
  recordedAt: at,
});
const add = (state: State, value: IntakeItem) =>
  applyCommand(state, {
    id: crypto.randomUUID(),
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: { kind: "intake", value },
  });
function fixture(businessCount?: number) {
  let state = createState(
    {
      ...setup,
      ...(businessCount === undefined
        ? {}
        : {
            businesses: Array.from({ length: businessCount }, (_, i) => ({
              name: `Business ${i + 1}`,
              owner: "Alex",
              balance: "0",
              cardBalance: "0",
            })),
          }),
    },
    "documents",
    at,
  );
  const item = inbox();
  const base = intakeDraft(item, state);
  item.drafts = ["one", "two"].map((id, i) => ({
    id,
    transactionId: "",
    proposal: {
      ...base,
      draftId: id,
      payee: i ? "Cafe" : "Stationery Co",
      date: "2026-10-19",
      amount: i ? "12.00" : "42.00",
      category: "Other personal expense",
    },
  }));
  state = add(state, item);
  return { state, item };
}
function save(
  state: State,
  item: IntakeItem,
  draftId: string,
  operation = `save-${draftId}`,
): DocumentEntryCommand {
  const proposal = documentDrafts(item).find((d) => d.id === draftId)!.proposal;
  return {
    id: operation,
    expectedRevision: state.revision,
    type: "document-entry",
    payload: {
      itemId: item.id,
      source: intakeSource(item),
      draftId,
      recordedAt: at,
      actor: "user",
      proposal,
      entry: {
        type: "personal-expense",
        payload: {
          date: proposal.date,
          payee: proposal.payee,
          amount: proposal.amount,
          category: proposal.category,
          memo: proposal.memo,
          fundingAccountId: "household.bank",
        },
      },
    },
  };
}
test("multiple transactions save and link atomically, keep remaining drafts, and retry without duplicating records", async () => {
  const f = fixture();
  const first = save(f.state, f.item, "one");
  let state = applyCommand(f.state, first);
  assert.equal(state.householdTransactions.length, 1);
  assert.equal(accountBalance(state, "household.bank"), 95800n);
  let current = workspaceData(state).inbox[0]!;
  assert.equal(current.status, "new");
  assert.deepEqual(intakeTransactionIds(current), ["save-one.record"]);
  assert.equal(documentDrafts(current).filter((d) => !d.transactionId).length, 1);
  assert.deepEqual(applyCommand(state, first), state);
  assert.throws(
    () => applyCommand(state, save(state, current, "one", "duplicate")),
    /already been saved/,
  );
  state = applyCommand(state, save(state, current, "two"));
  current = workspaceData(state).inbox[0]!;
  assert.equal(current.status, "reviewed");
  assert.deepEqual(intakeTransactionIds(current), ["save-one.record", "save-two.record"]);
  assert.equal(accountBalance(state, "household.bank"), 94600n);
  assert.equal(documentDrafts(current).filter((d) => !d.transactionId).length, 0);
  assert.deepEqual(validateState(state), state);
  assert.deepEqual(
    await decryptBackup(
      await encryptBackup(state, "document test passphrase"),
      "document test passphrase",
    ),
    state,
  );
});
test("failed document entry leaves both the ledger and links unchanged; stale sources and automatic new postings are rejected", () => {
  const { state, item } = fixture();
  const original = structuredClone(state);
  const command = save(state, item, "one");
  assert.throws(
    () =>
      applyCommand(state, {
        ...command,
        payload: {
          ...command.payload,
          entry: {
            ...command.payload.entry!,
            payload: { ...command.payload.entry!.payload, fundingAccountId: "missing" },
          },
        },
      }),
    /account/i,
  );
  assert.deepEqual(state, original);
  const edited = add(state, { ...item, title: "Changed source" });
  assert.throws(
    () => applyCommand(edited, { ...command, expectedRevision: edited.revision }),
    /source or instructions changed/,
  );
  assert.throws(
    () => applyCommand(state, { ...command, payload: { ...command.payload, actor: "secretary" } }),
    /does not authorize this Secretary/,
  );
});
test("document entries require a proposal so every posted draft keeps its duplicate guard", () => {
  const f = fixture();
  const source = inbox();
  const state = add(createState(setup, "unprepared", at), source);
  const command = save(f.state, f.item, "one");
  const { proposal: _proposal, ...payload } = command.payload;
  assert.throws(
    () => applyCommand(state, { ...command, expectedRevision: state.revision, payload } as Command),
    /source-linked transaction proposal/,
  );
  assert.equal(state.householdTransactions.length, 0);
});
test("document entry audit binds the resulting evidence, fields, status and links to its command", () => {
  const f = fixture();
  const saved = applyCommand(f.state, save(f.state, f.item, "one"));
  for (const mutate of [
    (value: IntakeItem) => {
      value.text = "Changed original notes";
    },
    (value: IntakeItem) => {
      value.drafts![0]!.proposal.amount = "99.00";
    },
    (value: IntakeItem) => {
      value.status = "archived";
    },
    (value: IntakeItem) => {
      value.drafts!.pop();
    },
  ]) {
    const changed = structuredClone(saved);
    mutate(changed.workspaceChanges.at(-1)!.value as IntakeItem);
    assert.throws(() => validateState(changed), /Document entry result does not match/);
  }
  assert.deepEqual(validateState(saved), saved);
});
test("document entry recovery rejects commands without audited proposals", () => {
  const f = fixture();
  const source = inbox();
  const state = add(createState(setup, "missing-proposal", at), source);
  const command = { ...save(f.state, f.item, "one"), expectedRevision: state.revision };
  const saved = applyCommand(state, command);
  const history = saved.workspaceChanges.at(-1)!;
  delete (history.documentCommand as Partial<DocumentEntryCommand["payload"]>).proposal;
  delete (history.value as IntakeItem).drafts;
  saved.operations.at(-1)!.fingerprint = canonical({
    type: "document-entry",
    payload: history.documentCommand,
  });
  assert.throws(() => validateState(saved), /Expected a record/);
});
function revisionFixture(
  mode: "suggest" | "apply" = "suggest",
  receipt?: Receipt,
  businessCount?: number,
) {
  let { state, item } = fixture(businessCount);
  const original = save(state, item, "one");
  if (receipt) original.payload.entry!.payload.receipt = receipt;
  state = applyCommand(state, original);
  const target = revisionTarget(state, "save-one.record")!;
  item = {
    ...inbox(),
    id: "revision",
    title: "Corrected final receipt",
    text: "Final total: $45.00",
    instructions: {
      text: "Correct the selected payment to the final receipt total.",
      revisionMode: mode,
      targetIds: [target.id],
    },
  };
  const proposal = {
    ...intakeDraft(item, state),
    draftId: "correction",
    kind: target.kind,
    bookId: target.bookId,
    personId: target.personId,
    payee: target.payee,
    date: target.date,
    category: target.category,
    amount: "45.00",
    revision: {
      targetId: target.id,
      expectedRecord: target.expectedRecord,
      reason: "Final receipt corrects total.",
    },
  };
  item.drafts = [{ id: "correction", proposal, transactionId: "" }];
  state = add(state, item);
  const command: DocumentEntryCommand = {
    id: "correction-save",
    expectedRevision: state.revision,
    type: "document-entry",
    payload: {
      itemId: item.id,
      source: intakeSource(item),
      draftId: "correction",
      actor: "user",
      proposal,
      recordedAt: at,
    },
  };
  return { state, item, command, target };
}
test("document corrections reverse and replace atomically with original history, source links and retry protection", () => {
  const f = revisionFixture();
  const state = applyCommand(f.state, f.command);
  assert.equal(accountBalance(state, "household.bank"), 95500n);
  assert.equal(state.householdTransactions.length, 2);
  assert(voidFor(state, f.target.id));
  assert.equal(
    state.householdTransactions.find((t) => t.id === "correction-save.record")!.cents,
    "4500",
  );
  assert.deepEqual(
    intakeTransactionIds(workspaceData(state).inbox.find((i) => i.id === "revision")!),
    ["correction-save.record"],
  );
  assert.deepEqual(applyCommand(state, f.command), state);
  assert.deepEqual(f.state.householdTransactions[0]!.cents, "4200");
});
test("document correction recovery requires its reserved reversal, target, snapshot and atomic child order", async (t) => {
  const f = revisionFixture();
  // Keep a second eligible target so a wrong-target reversal is otherwise valid.
  const other = save(f.state, workspaceData(f.state).inbox[0]!, "two");
  const before = applyCommand(f.state, other);
  const saved = applyCommand(before, { ...f.command, expectedRevision: before.revision });
  const voidId = `${f.command.id}.void`;
  const recordId = `${f.command.id}.record`;
  const removeReversal = (state: State) => {
    state.voids = state.voids.filter((v) => v.id !== voidId);
    state.entries = state.entries.filter((e) => e.linkId !== voidId);
    state.operations = state.operations.filter((o) => o.id !== voidId);
    state.revision--;
  };
  const corruptions: [string, (state: State) => void][] = [
    ["missing reversal", removeReversal],
    [
      "wrong reversal target",
      (state) => {
        removeReversal(state);
        const otherVoid = applyCommand(before, {
          id: voidId,
          expectedRevision: before.revision,
          type: "void",
          payload: {
            targetId: "save-two.record",
            reason: `Document revision: ${f.command.payload.proposal!.revision!.reason}`,
            recordedAt: at,
          },
        });
        state.voids.push(otherVoid.voids.at(-1)!);
        state.entries.push(...otherVoid.entries.filter((e) => e.linkId === voidId));
        state.operations.splice(-2, 0, otherVoid.operations.at(-1)!);
        state.revision++;
      },
    ],
    [
      "wrong reserved reversal ID",
      (state) => {
        state.voids.find((v) => v.id === voidId)!.id = "unowned-void";
        state.operations.find((o) => o.id === voidId)!.id = "unowned-void";
        for (const e of state.entries.filter((e) => e.linkId === voidId)) {
          e.id = e.id.replace(voidId, "unowned-void");
          e.linkId = "unowned-void";
        }
      },
    ],
    [
      "reversal after replacement",
      (state) => {
        const index = state.operations.findIndex((o) => o.id === voidId);
        const [operation] = state.operations.splice(index, 1);
        state.operations.splice(index + 1, 0, operation!);
      },
    ],
    [
      "reversal after parent",
      (state) => {
        const index = state.operations.findIndex((o) => o.id === voidId);
        state.operations.push(...state.operations.splice(index, 1));
      },
    ],
    [
      "unrelated earlier replacement",
      (state) => {
        const index = state.operations.findIndex((o) => o.id === recordId);
        const [operation] = state.operations.splice(index, 1);
        state.operations.splice(index - 2, 0, operation!);
      },
    ],
    [
      "wrong original snapshot",
      (state) => {
        const history = state.workspaceChanges.find((c) => c.id === f.command.id)!;
        const proposal = history.documentCommand!.proposal as NonNullable<
          DocumentEntryCommand["payload"]["proposal"]
        >;
        proposal.revision!.expectedRecord = "wrong original";
        (history.value as IntakeItem).drafts![0]!.proposal.revision!.expectedRecord =
          "wrong original";
        state.operations.find((o) => o.id === f.command.id)!.fingerprint = canonical({
          type: "document-entry",
          payload: history.documentCommand,
        });
      },
    ],
  ];
  assert.equal(accountBalance(saved, "household.bank"), 94300n);
  assert.deepEqual(validateState(saved), saved);
  for (const [name, corrupt] of corruptions) {
    await t.test(name, () => {
      const changed = structuredClone(saved);
      corrupt(changed);
      if (name === "missing reversal")
        assert.equal(accountBalance(changed, "household.bank"), 90100n);
      assert.throws(() => validateState(changed), /Document entry|Document revision/, name);
    });
  }
  const missingPosting = structuredClone(saved);
  missingPosting.entries = missingPosting.entries.filter((e) => e.linkId !== voidId);
  assert.throws(() => validateState(missingPosting), /Incomplete posting history/);
});
test("new document parents reject occupied child IDs even when their fingerprints match", async (t) => {
  for (const revision of [false, true]) {
    for (const child of revision ? ["record", "void"] : ["record"]) {
      await t.test(`${revision ? "correction" : "new entry"}: ${child}`, () => {
        const f = revision
          ? revisionFixture()
          : (() => {
              const base = fixture();
              return { ...base, command: save(base.state, base.item, "one") };
            })();
        const command = f.command;
        let state = f.state;
        const proposal = command.payload.proposal!;
        const recordEntry = {
          type: "personal-expense" as const,
          payload: {
            date: proposal.date,
            memo: proposal.memo,
            category: proposal.category,
            payee: proposal.payee,
            amount: proposal.amount,
            fundingAccountId: "household.bank",
          },
        };
        state = applyCommand(
          state,
          child === "record"
            ? {
                ...recordEntry,
                id: `${command.id}.record`,
                expectedRevision: state.revision,
              }
            : {
                id: `${command.id}.void`,
                expectedRevision: state.revision,
                type: "void",
                payload: {
                  targetId: command.payload.proposal!.revision!.targetId,
                  reason: `Document revision: ${command.payload.proposal!.revision!.reason}`,
                  recordedAt: at,
                },
              },
        );
        const original = canonical(state);
        assert.throws(
          () => applyCommand(state, { ...command, expectedRevision: state.revision }),
          /Document entry child operation ID already used/,
          `${revision ? "correction" : "new entry"}: ${child}`,
        );
        assert.equal(canonical(state), original);
      });
    }
  }
});
test("user and Secretary corrections retain recovery and completed retry behavior with zero or four businesses", () => {
  for (const count of [0, 4]) {
    for (const actor of ["user", "secretary"] as const) {
      const f = revisionFixture("apply", undefined, count);
      const command = { ...f.command, payload: { ...f.command.payload, actor } };
      const state = applyCommand(f.state, command);
      assert.equal(accountBalance(state, "household.bank"), 95500n);
      assert.deepEqual(applyCommand(state, command), state);
      assert.deepEqual(validateState(JSON.parse(JSON.stringify(state))), state);
    }
  }
});
test("document entry storage verifies receipt checksums and corrections retain original receipt bytes", async () => {
  const receipt = await makeReceipt(
    {
      name: "original.txt",
      type: "text/plain",
      size: 2,
      arrayBuffer: async () => new Uint8Array([65, 66]).buffer,
    },
    "original-receipt",
  );
  const f = revisionFixture("suggest", receipt);
  const store = new SQLiteStore(":memory:");
  try {
    const workspace = await store.restore(f.state, null, null);
    const command = save(f.state, workspaceData(f.state).inbox[0]!, "two", "forged-receipt");
    command.payload.entry!.payload.receipt = { ...receipt, id: "forged", data: "QUM=" };
    await assert.rejects(store.execute(workspace.slotId, command), /Receipt checksum failed/);
    assert.deepEqual((await store.load())!.state, f.state);
    const corrected = await store.execute(workspace.slotId, f.command);
    assert.deepEqual(corrected.state.receipts, [receipt]);
    for (const transactionId of [f.target.id, "correction-save.record"])
      assert.deepEqual(
        corrected.state.householdTransactions.find((t) => t.id === transactionId)!.receiptIds,
        [receipt.id],
      );
    const originalOperation = corrected.state.operations.find((o) => o.id === "save-one")!;
    assert.equal(
      JSON.parse(originalOperation.fingerprint).payload.entry.payload.receipt.data,
      null,
    );
    assert.deepEqual(validateState(corrected.state), corrected.state);
  } finally {
    store.close();
  }
});
test("automatic corrections require per-item selected targets and apply permission, and reject stale or invalid replacements", () => {
  const suggest = revisionFixture();
  assert.throws(
    () =>
      applyCommand(suggest.state, {
        ...suggest.command,
        payload: { ...suggest.command.payload, actor: "secretary" },
      }),
    /does not authorize/,
  );
  const f = revisionFixture("apply");
  const automatic = {
    ...f.command,
    payload: { ...f.command.payload, actor: "secretary" as const },
  };
  assert.equal(accountBalance(applyCommand(f.state, automatic), "household.bank"), 95500n);
  for (const status of ["archived", "reviewed"] as const) {
    const paused = add(f.state, { ...f.item, status });
    assert.throws(
      () => applyCommand(paused, { ...automatic, expectedRevision: paused.revision }),
      /does not authorize/,
    );
    assert.equal(voidFor(paused, f.target.id), undefined);
  }
  const invalid = {
    ...f.command,
    payload: { ...f.command.payload, proposal: { ...f.command.payload.proposal!, amount: "bad" } },
  };
  assert.throws(() => applyCommand(f.state, invalid), /amount/i);
  assert.equal(voidFor(f.state, f.target.id), undefined);
  const stale = {
    ...f.command,
    payload: {
      ...f.command.payload,
      proposal: {
        ...f.command.payload.proposal!,
        revision: { ...f.command.payload.proposal!.revision!, expectedRecord: "stale" },
      },
    },
  };
  assert.throws(() => applyCommand(f.state, stale), /original transaction changed/);
  const moved = {
    ...f.command,
    payload: {
      ...f.command.payload,
      proposal: { ...f.command.payload.proposal!, bookId: "business-a" },
    },
  };
  assert.throws(() => applyCommand(f.state, moved), /cannot change/);
});

test("document revisions preserve business splits and income fees, and cannot bypass repaid or reconciled protections", () => {
  let state = createState(setup, "business-corrections", at);
  state = applyCommand(state, {
    id: "business-expense",
    expectedRevision: state.revision,
    type: "purchase",
    payload: {
      bookId: "business-a",
      date: "2026-10-19",
      payee: "Supplies",
      total: "100.00",
      businessPercent: "75.00",
      category: "Supplies",
      memo: "",
      fundingAccountId: "household.bank",
    },
  });
  state = applyCommand(state, {
    id: "business-income",
    expectedRevision: state.revision,
    type: "income",
    payload: {
      bookId: "business-a",
      date: "2026-10-19",
      payer: "Client",
      gross: "100.00",
      fees: "3.00",
      category: "Services",
      channel: "Client invoice",
      reference: "inv-1",
      memo: "",
      destinationAccountId: "business-a.bank",
    },
  });
  const revise = (input: State, targetId: string, amount: string) => {
    const target = revisionTarget(input, targetId)!;
    const item = { ...inbox(), id: `evidence-${targetId}` };
    const proposal = {
      ...intakeDraft(item, input),
      ...target,
      draftId: "revision",
      amount,
      sourceItemId: item.id,
      revision: { targetId, expectedRecord: target.expectedRecord, reason: "Final document" },
    };
    item.drafts = [{ id: "revision", proposal, transactionId: "" }];
    const next = add(input, item);
    return {
      next,
      command: {
        id: `fix-${targetId}`,
        expectedRevision: next.revision,
        type: "document-entry" as const,
        payload: {
          itemId: item.id,
          source: intakeSource(item),
          draftId: "revision",
          recordedAt: at,
          actor: "user" as const,
          proposal,
        },
      },
    };
  };
  const expense = revise(state, "business-expense", "120.00");
  const corrected = applyCommand(expense.next, expense.command);
  const replacement = corrected.purchases.find((p) => p.id === "fix-business-expense.record")!;
  assert.equal(replacement.businessBasisPoints, 7500);
  assert.equal(replacement.businessCents, "9000");
  assert.equal(replacement.fundingAccountId, "household.bank");
  const archived = applyCommand(corrected, {
    id: "archive-channel",
    expectedRevision: corrected.revision,
    type: "workspace-change",
    payload: {
      kind: "category",
      value: {
        id: "client-channel",
        scope: "channel",
        name: "Client invoice",
        archived: true,
      },
    },
  });
  assert.throws(
    () =>
      applyCommand(archived, {
        id: "new-income-archived-channel",
        expectedRevision: archived.revision,
        type: "income",
        payload: {
          bookId: "business-a",
          date: "2026-10-19",
          payer: "Client",
          gross: "100.00",
          fees: "3.00",
          category: "Services",
          channel: "Client invoice",
          reference: "",
          memo: "",
          destinationAccountId: "business-a.bank",
        },
      }),
    /Select an income channel/,
  );
  const income = revise(archived, "business-income", "110.00");
  const paid = applyCommand(income.next, income.command).incomes.find(
    (i) => i.id === "fix-business-income.record",
  )!;
  assert.equal(paid.feesCents, "300");
  assert.equal(paid.netCents, "10700");
  assert.equal(paid.reference, "inv-1");
  assert.equal(paid.channel, "Client invoice");
  let invoiceLinked = applyCommand(state, {
    id: "invoice",
    expectedRevision: state.revision,
    type: "portfolio-change",
    payload: {
      kind: "invoice",
      value: {
        id: "invoice",
        bookId: "business-a",
        payer: "Client",
        reference: "inv-1",
        issuedDate: "2026-10-19",
        dueDate: "2026-10-31",
        amount: "100.00",
        status: "open",
        notes: "",
      },
    },
  });
  invoiceLinked = applyCommand(invoiceLinked, {
    id: "invoice-allocation",
    expectedRevision: invoiceLinked.revision,
    type: "portfolio-change",
    payload: {
      kind: "invoice-payment",
      value: {
        id: "invoice-allocation",
        invoiceId: "invoice",
        transactionId: "business-income",
        amount: "100.00",
      },
    },
  });
  const allocated = revise(invoiceLinked, "business-income", "110.00");
  assert.throws(
    () => applyCommand(allocated.next, allocated.command),
    /linked to an invoice payment or paycheck/,
  );
  assert.equal(voidFor(allocated.next, "business-income"), undefined);
  const unlinked = applyCommand(invoiceLinked, {
    id: "remove-invoice-allocation",
    expectedRevision: invoiceLinked.revision,
    type: "void",
    payload: {
      targetId: "invoice-allocation",
      reason: "Wrong allocation",
      recordedAt: "2026-10-20T12:00:00.000Z",
    },
  });
  const revisedUnlinked = revise(unlinked, "business-income", "110.00");
  assert.ok(
    voidFor(applyCommand(revisedUnlinked.next, revisedUnlinked.command), "business-income"),
  );
  const repaid = applyCommand(state, {
    id: "repayment",
    expectedRevision: state.revision,
    type: "repayment",
    payload: {
      purchaseId: "business-expense",
      date: "2026-10-19",
      amount: "10.00",
      destinationAccountId: "household.bank",
      sourceAccountId: "business-a.bank",
    },
  });
  const blocked = revise(repaid, "business-expense", "120.00");
  assert.throws(() => applyCommand(blocked.next, blocked.command), /repayments/);
  const f = revisionFixture();
  const reconciled = applyCommand(f.state, {
    id: "statement",
    expectedRevision: f.state.revision,
    type: "reconcile",
    payload: {
      accountId: "household.bank",
      through: "2026-10-19",
      endingBalance: "958.00",
      entryIds: ["save-one.record.household"],
      recordedAt: at,
    },
  });
  assert.throws(
    () => applyCommand(reconciled, { ...f.command, expectedRevision: reconciled.revision }),
    /reconciled/,
  );
});

test("expense filing grants reject absent permission, unsupported entries and invented financial evidence", () => {
  const f = fixture();
  const proposal = f.item.drafts![0]!.proposal;
  assert.throws(() => secretaryNewEntry(f.state, f.item, proposal), /does not authorize/);
  const authorized = {
    ...f.item,
    instructions: {
      text: "File expenses",
      revisionMode: "suggest" as const,
      targetIds: [],
      expenseAccountId: "household.bank",
    },
  };
  assert.throws(() => secretaryNewEntry(f.state, authorized, proposal), /direct source evidence/);
  assert.throws(
    () => secretaryNewEntry(f.state, authorized, { ...proposal, kind: "income" }),
    /does not authorize/,
  );
  assert.throws(
    () => add(f.state, { ...authorized, instructions: { ...authorized.instructions, text: "" } }),
    /requires written instructions/,
  );
  assert.throws(
    () =>
      add(f.state, {
        ...authorized,
        instructions: { ...authorized.instructions, expenseAccountId: "missing" },
      }),
    /payment account/,
  );
  const posted = applyCommand(f.state, save(f.state, f.item, "one"));
  assert.throws(() => secretaryNewEntry(posted, authorized, proposal), /same date and amount/);
  assert.equal(f.state.householdTransactions.length, 0);
});

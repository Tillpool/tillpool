import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import {
  validateState,
  createState,
  applyCommand,
  accountBalance,
  accountBalances,
  DomainError,
  MAX_RECEIPT_BYTES,
  type Command,
} from "../src/shared/domain.js";
import {
  makeReceipt,
  encryptBackup,
  decryptBackup,
  toBase64,
  fromBase64,
  checksum,
  verifyReceipts,
} from "../src/shared/backup.js";
import {
  actualIncome,
  budgetMonth,
  budgetMonths,
  planningRows,
} from "../src/shared/planning-finance.js";
import { invoiceReceipts } from "../src/shared/receivables.js";
import { goalProgress } from "../src/shared/goal-progress.js";
import { summaryCsv } from "../src/shared/reports.js";
import {
  taxContextVersion,
  taxPreparationSnapshot,
  taxSourceAmount,
  taxSourceFingerprint,
} from "../src/shared/tax-finance.js";
import { projectionContext } from "../src/shared/tax-projection.js";
import { findTransactionRecord, transactionRecords } from "../src/shared/transactions.js";
import { canonical, dayNumber, timestamp, validDate } from "../src/shared/validation.js";
import { sourceContainsAmount } from "../src/shared/agent-evidence.js";
import {
  reviewDocuments,
  validateDocumentReviewRule,
  type DocumentProposal,
} from "../src/shared/document-review.js";
import { hasFiledAmountEvidence, secretaryNewEntry } from "../src/shared/document-transactions.js";
import { exportCsv } from "../src/shared/exports.js";
import { addInboxReply, inboxReplyKey } from "../src/shared/inbox-replies.js";
import { inboxApprovalKey } from "../src/shared/inbox-approval.js";
import { remapRecoveryState } from "../src/shared/recovery.js";
import { intakeDraft } from "../src/shared/secretary.js";
import { sourceVersion, statementVersion } from "../src/shared/secretary-bookkeeping.js";
import { secretaryPreparationResult } from "../src/shared/secretary-preparations.js";
import { secretarySettlementContext } from "../src/shared/secretary-settlements.js";
import { secretaryTaskContext } from "../src/shared/secretary-tasks.js";
import { workspaceData, type IntakeItem } from "../src/shared/workspace.js";
const fixture = async () =>
  validateState(JSON.parse(await readFile("test/fixtures/current-state.json", "utf8")));

test("opening balances reject extra expense/debt postings, reversed sides and changed dates", async () => {
  const state = await fixture();
  const extra = structuredClone(state),
    opening = extra.entries.find((e) => e.id === "opening.bank")!;
  opening.postings[1]!.cents = "30100";
  opening.postings.push({ accountId: "household.expense", side: "debit", cents: "100" });
  assert.throws(() => validateState(extra), /opening balance/);
  const reversed = structuredClone(state);
  for (const p of reversed.entries.find((e) => e.id === "opening.bank")!.postings)
    p.side = p.side === "debit" ? "credit" : "debit";
  assert.throws(() => validateState(reversed), /opening balance/);
  const dated = structuredClone(state);
  dated.entries.find((e) => e.id === "opening.bank")!.date = "2026-10-11";
  assert.throws(() => validateState(dated), /opening balance/);
  const withCard = createState(
    {
      people: ["A", "B"],
      businesses: [
        { name: "Studio", owner: "A", balance: "0", cardBalance: "0" },
        { name: "Shop", owner: "B", balance: "0", cardBalance: "0" },
      ],

      name: "Audit",

      mainBalance: "10",
      mainCardBalance: "20",
    },
    "audit",
    "2026-10-13T12:00:00Z",
  );
  assert.equal(accountBalance(withCard, "household.card"), 2000n);
  const altered = structuredClone(withCard),
    card = altered.entries.find((e) => e.id === "opening.card")!;
  card.postings.find((p) => p.side === "debit")!.cents = "2100";
  card.postings.push({ accountId: "household.expense", side: "credit", cents: "100" });
  assert.throws(() => validateState(altered), /opening balance/);
});
test("new repayment dates cannot precede a purchase; same-day repayment remains valid", async () => {
  const state = await fixture();
  const repayment: Command = {
    id: "new-repayment",
    expectedRevision: state.revision,
    type: "repayment",
    payload: {
      purchaseId: state.purchases[0]!.id,
      date: "2026-10-11",
      amount: "1",
      destinationAccountId: "household.bank",
    },
  };
  assert.throws(() => applyCommand(state, repayment), /before its purchase/);
  repayment.payload.date = "2026-10-12";
  assert.equal(applyCommand(state, repayment).purchases[0]?.repaidCents, "1100");
});
test("evidence size is rejected before reading, with byte-length defense for adapters without metadata", async () => {
  let reads = 0;
  for (const size of [0, MAX_RECEIPT_BYTES + 1, -1, NaN])
    await assert.rejects(
      makeReceipt(
        {
          name: "invalid.bin",
          type: "application/octet-stream",
          size,
          arrayBuffer: async () => {
            reads++;
            return new ArrayBuffer(1);
          },
        },
        "invalid",
      ),
      /nonempty.*2 MB/,
    );
  assert.equal(reads, 0);
  await assert.rejects(
    makeReceipt(
      {
        name: "large.bin",
        type: "application/octet-stream",
        arrayBuffer: async () => new ArrayBuffer(MAX_RECEIPT_BYTES + 1),
      },
      "large",
    ),
    /2 MB/,
  );
  const receipt = await makeReceipt(
    {
      name: "valid.txt",
      type: "text/plain",
      size: 2,
      arrayBuffer: async () => new Uint8Array([65, 66]).buffer,
    },
    "valid",
  );
  assert.equal(receipt.size, 2);
  assert.equal(receipt.data, "QUI=");
});

test("restored repayment dates cannot precede their purchases even with consistent postings", async () => {
  const original = await fixture();
  const repayment = original.repayments[0]!;
  repayment.date = "2026-10-01";
  for (const entry of original.entries)
    if (entry.linkId === repayment.id) entry.date = repayment.date;
  assert.throws(() => validateState(original), /before its purchase/);
  await assert.rejects(
    encryptBackup(original, "audit encryption passphrase"),
    /before its purchase/,
  );
});

test("current exports and persisted backups use the current passphrase work factor", async () => {
  const state = await fixture();
  const encrypted = await encryptBackup(state, "audit encryption passphrase");
  const envelope = JSON.parse(encrypted);
  assert.equal(envelope.iterations, 600000);
  assert.deepEqual(await decryptBackup(encrypted, "audit encryption passphrase"), state);
  const persisted = await readFile("test/fixtures/current-backup.tillpool", "utf8");
  assert.equal(JSON.parse(persisted).iterations, 600000);
  assert.deepEqual(await decryptBackup(persisted, "current fixture passphrase"), state);
  for (const iterations of [1, 310001, 599999, 1000000000, "600000"])
    await assert.rejects(
      decryptBackup(JSON.stringify({ ...envelope, iterations }), "audit encryption passphrase"),
      /Unsupported backup format/,
    );
});

test("new-workspace opening dates follow the browser's calendar while preserving the actual creation instant", () => {
  const setup = {
    people: ["A", "B"],
    businesses: [
      { name: "Studio", owner: "A", balance: "0", cardBalance: "0" },
      { name: "Shop", owner: "B", balance: "0", cardBalance: "0" },
    ],

    name: "Timezone test",

    mainBalance: "10",
    mainCardBalance: "20",
  };
  const instant = "2026-10-13T02:30:00.000Z";
  const missouri = createState({ ...setup, utcOffsetMinutes: 300 }, "missouri-test", instant);
  assert.equal(missouri.createdAt, "2026-10-12T21:30:00.000-05:00");
  assert.equal(Date.parse(missouri.createdAt), Date.parse(instant));
  assert.ok(missouri.entries.every((entry) => entry.date === "2026-10-12"));
  assert.equal(accountBalance(missouri, "household.bank", { through: "2026-10-12" }), 1000n);
  assert.equal(accountBalance(missouri, "household.card", { through: "2026-10-12" }), 2000n);
  const east = createState(
    { ...setup, utcOffsetMinutes: -330 },
    "east-test",
    "2026-10-12T21:30:00.000Z",
  );
  assert.equal(east.createdAt, "2026-10-13T03:00:00.000+05:30");
  assert.ok(east.entries.every((entry) => entry.date === "2026-10-13"));
  assert.equal(createState(setup, "default-client", instant).createdAt, instant);
  for (const utcOffsetMinutes of [-841, 841, NaN, 1.5])
    assert.throws(() => createState({ ...setup, utcOffsetMinutes }, "bad-offset", instant));
});

test("core audit regressions: paycheck voiding, zero openings, loan interest, negative settlement availability, excluded workpaper share, archived goals, summary asOf, large households and canonical sorting", () => {
  // 1. Canonical uses locale-independent en-US ordering consistently.
  assert.equal(
    canonical({ year: 1, channel: 2, category: 3, recordScope: 4, recordedAt: 5 }),
    '{"category":3,"channel":2,"recordedAt":5,"recordScope":4,"year":1}',
  );

  // 2. Large household setup stays within the 300-character book owner bound.
  const manyPeople = createState(
    {
      name: "Large Household",
      people: Array.from({ length: 25 }, (_, i) => `Household Member ${i + 1}`),
      businesses: [],
      mainBalance: "0",
      mainCardBalance: "0",
      openingDate: "2026-01-01",
    },
    "large-household",
    "2026-01-01T12:00:00.000Z",
  );
  assert.equal(manyPeople.people.length, 25);
  assert.equal(manyPeople.books[0]!.owner, "Large Household");

  // 3. Paycheck can be voided after its linked take-home deposit is voided, and edited when voided after replacement linking.
  let s = createState(
    {
      name: "Audit Core",
      people: ["Alex"],
      businesses: [
        { name: "Studio", owner: "Alex", balance: "5000", cardBalance: "0" },
        { name: "Shop", owner: "Alex", balance: "5000", cardBalance: "0" },
      ],
      mainBalance: "5000",
      mainCardBalance: "0",
      openingDate: "2026-01-01",
    },
    "audit-core",
    "2026-01-01T12:00:00.000Z",
  );
  s = applyCommand(s, {
    id: "emp-1",
    expectedRevision: s.revision,
    type: "workspace-change",
    payload: {
      kind: "employment",
      value: {
        id: "job-1",
        personId: "person-1",
        employer: "Acme",
        title: "Engineer",
        startDate: "2025-01-01",
        endDate: "",
        annualGross: "30000.00",
        frequency: "monthly",
        notes: "",
      },
    },
  });
  s = applyCommand(s, {
    id: "hh-pay-1",
    expectedRevision: s.revision,
    type: "household-income",
    payload: {
      date: "2026-02-01",
      payer: "Acme",
      recipient: "person-1",
      category: "Take-home pay",
      reference: "",
      memo: "",
      amount: "2000.00",
      destinationAccountId: "household.bank",
    },
  });
  const basePaycheck = {
    id: "pay-1",
    employmentId: "job-1",
    date: "2026-02-01",
    gross: "2500.00",
    withholding: "500.00",
    deductions: "0.00",
    net: "2000.00",
    contributions: [],
    transactionId: "hh-pay-1",
    notes: "",
    voided: false,
  };
  s = applyCommand(s, {
    id: "pc-1",
    expectedRevision: s.revision,
    type: "portfolio-change",
    payload: { kind: "paycheck", value: basePaycheck },
  });
  s = applyCommand(s, {
    id: "void-hh-pay-1",
    expectedRevision: s.revision,
    type: "void",
    payload: {
      targetId: "hh-pay-1",
      reason: "Wrong date",
      recordedAt: "2026-02-02T12:00:00.000Z",
    },
  });
  s = applyCommand(s, {
    id: "pc-1-void",
    expectedRevision: s.revision,
    type: "portfolio-change",
    payload: { kind: "paycheck", value: { ...basePaycheck, voided: true, notes: "Voided" } },
  });
  assert.doesNotThrow(() => validateState(s));

  // 4. Zero-principal debt opening keeps household bookId and respects period-close guards.
  s = applyCommand(s, {
    id: "debt-def",
    expectedRevision: s.revision,
    type: "finance-change",
    payload: {
      kind: "wealth-debt",
      value: {
        id: "line-1",
        beforeVersion: null,
        name: "Credit Line",
        kind: "other",
        lender: "Bank",
        openingDate: "2026-01-15",
        openingPrincipal: "0.00",
        ratePercent: "5.0",
        termMonths: "",
        plannedPayment: "",
        notes: "",
        archived: false,
      },
    },
  });
  s = applyCommand(s, {
    id: "debt-open-0",
    expectedRevision: s.revision,
    type: "finance-change",
    payload: {
      kind: "debt-opening",
      value: {
        id: "debt-open-0",
        debtId: "line-1",
        date: "2026-01-15",
        principal: "0.00",
        memo: "Zero opening",
      },
    },
  });
  assert.deepEqual(transactionRecords(s).find((r) => r.id === "debt-open-0")?.bookIds, [
    "household",
  ]);
  for (const book of ["all", "household"])
    assert(
      exportCsv(s, "transactions", book).includes(
        `"debt-open-0","2026-01-15","${s.name}","Opening debt (no cash)"`,
      ),
    );
  assert.doesNotMatch(exportCsv(s, "transactions", "business-a"), /debt-open-0/);
  const opening: Command = {
    id: "zero-checking",
    expectedRevision: s.revision,
    type: "account-create",
    payload: {
      bookId: "household",
      name: "Savings",
      paymentType: "bank",
      openingDate: "2026-01-20",
      openingBalance: "0.00",
      recordedAt: "2026-02-06T12:00:00.000Z",
    },
  };
  s = applyCommand(s, opening);
  const close: Command = {
    id: "close-2026-01",
    expectedRevision: s.revision,
    type: "finance-change",
    payload: {
      kind: "period-close",
      value: {
        id: "close-2026-01",
        bookId: "household",
        month: "2026-01",
        action: "close",
        recordedAt: "2026-02-05T12:00:00.000Z",
        note: "Reviewed",
        checks: ["statements", "documents", "transactions", "balances"],
      },
    },
  };
  s = applyCommand(s, close);
  assert.throws(
    () =>
      applyCommand(s, {
        ...opening,
        id: "acct-zero-closed",
        expectedRevision: s.revision,
        payload: { ...opening.payload, name: "More Savings" },
      }),
    /month is closed/,
  );
  // Earlier versions allowed these two records after closing because they have no postings.
  const retained = structuredClone(s);
  retained.operations.splice(-2, 0, retained.operations.pop()!);
  retained.financeEvents.splice(-1, 0, retained.financeEvents.pop()!);
  assert.doesNotThrow(() => validateState(retained));
  const closedWithoutDebtOpening = structuredClone(retained);
  const debtOpening = closedWithoutDebtOpening.financeEvents.pop()!;
  closedWithoutDebtOpening.operations.splice(-2, 1);
  closedWithoutDebtOpening.revision--;
  assert.throws(
    () =>
      applyCommand(closedWithoutDebtOpening, {
        id: debtOpening.id,
        expectedRevision: closedWithoutDebtOpening.revision,
        type: "finance-change",
        payload: { kind: debtOpening.type, value: debtOpening.value },
      }),
    /month is closed/,
  );

  // 5. actualIncome includes business-loan interest credited to book income.
  s = applyCommand(s, {
    id: "loan-def",
    expectedRevision: s.revision,
    type: "finance-change",
    payload: {
      kind: "business-loan",
      value: {
        id: "loan-1",
        lenderBookId: "business-a",
        borrowerBookId: "business-b",
        lenderAccountId: "business-a.bank",
        borrowerAccountId: "business-b.bank",
        startDate: "2026-03-01",
        name: "Working capital",
        notes: "",
        archived: false,
      },
    },
  });
  s = applyCommand(s, {
    id: "loan-adv",
    expectedRevision: s.revision,
    type: "finance-change",
    payload: {
      kind: "business-loan-advance",
      value: {
        id: "loan-adv",
        loanId: "loan-1",
        date: "2026-03-01",
        principal: "1000.00",
        lenderAccountId: "business-a.bank",
        borrowerAccountId: "business-b.bank",
        memo: "",
      },
    },
  });
  s = applyCommand(s, {
    id: "loan-rep",
    expectedRevision: s.revision,
    type: "finance-change",
    payload: {
      kind: "business-loan-repayment",
      value: {
        id: "loan-rep",
        loanId: "loan-1",
        advanceId: "loan-adv",
        date: "2026-03-15",
        principal: "100.00",
        interest: "25.00",
        total: "125.00",
        lenderAccountId: "business-a.bank",
        borrowerAccountId: "business-b.bank",
        memo: "",
      },
    },
  });
  assert.equal(actualIncome(s, "business-a", "2026-03"), 2500n);

  // 6. invoiceReceipts clamps negative availability when settlement refunds exceed gross.
  s = applyCommand(s, {
    id: "settle-hold",
    expectedRevision: s.revision,
    type: "portfolio-change",
    payload: {
      kind: "settlement",
      value: {
        id: "settle-hold",
        bookId: "business-a",
        date: "2026-03-10",
        payer: "Marketplace",
        category: "Sales",
        accountId: "business-a.bank",
        gross: "200.00",
        refunds: "0.00",
        fees: "0.00",
        reserveHeld: "50.00",
        reserveReleased: "0.00",
        net: "150.00",
        reference: "SETTLE-0",
        memo: "",
      },
    },
  });
  s = applyCommand(s, {
    id: "settle-neg",
    expectedRevision: s.revision,
    type: "portfolio-change",
    payload: {
      kind: "settlement",
      value: {
        id: "settle-neg",
        bookId: "business-a",
        date: "2026-03-20",
        payer: "Marketplace",
        category: "Sales",
        accountId: "business-a.bank",
        gross: "100.00",
        refunds: "150.00",
        fees: "0.00",
        reserveHeld: "0.00",
        reserveReleased: "50.00",
        net: "0.00",
        reference: "SETTLE-1",
        memo: "",
      },
    },
  });
  assert.equal(invoiceReceipts(s).find((r) => r.id === "settle-neg")?.available, 0n);

  // 7. taxSourceAmount for excluded lines caps to the book's ledger magnitude on split purchases.
  s = applyCommand(s, {
    id: "split-buy",
    expectedRevision: s.revision,
    type: "purchase",
    payload: {
      bookId: "business-a",
      date: "2026-03-21",
      payee: "Hardware",
      category: "Supplies",
      memo: "",
      total: "1000.00",
      businessPercent: "60",
      fundingAccountId: "household.bank",
    },
  });
  assert.equal(taxSourceAmount(s, "split-buy", "business-a", "excluded"), 60000n);

  // 8. Archived goals are never reported overdue.
  s = applyCommand(s, {
    id: "goal-arch",
    expectedRevision: s.revision,
    type: "portfolio-change",
    payload: {
      kind: "goal",
      value: {
        id: "g-1",
        bookId: "household",
        name: "Old Goal",
        kind: "goal",
        target: "500.00",
        reserved: "100.00",
        dueDate: "2026-01-10",
        notes: "",
        archived: true,
      },
    },
  });
  assert.equal(goalProgress(s, "2026-03-25")[0]!.overdue, false);

  // 9. summaryCsv uses explicit local asOf date for ownership snapshots when range.through is omitted.
  s = applyCommand(s, {
    id: "owner-1",
    expectedRevision: s.revision,
    type: "portfolio-change",
    payload: {
      kind: "owner",
      value: { id: "o-alex", name: "Alex", personId: "person-1", archived: false },
    },
  });
  s = applyCommand(s, {
    id: "owner-2",
    expectedRevision: s.revision,
    type: "portfolio-change",
    payload: {
      kind: "owner",
      value: { id: "o-pat", name: "Pat", personId: "", archived: false },
    },
  });
  s = applyCommand(s, {
    id: "own-early",
    expectedRevision: s.revision,
    type: "portfolio-change",
    payload: {
      kind: "ownership",
      value: {
        id: "own-1",
        bookId: "business-a",
        effectiveDate: "2026-01-01",
        shares: [{ ownerId: "o-alex", percent: "100.00" }],
        taxClassification: "Sole proprietor",
        notes: "",
      },
    },
  });
  s = applyCommand(s, {
    id: "own-later",
    expectedRevision: s.revision,
    type: "portfolio-change",
    payload: {
      kind: "ownership",
      value: {
        id: "own-2",
        bookId: "business-a",
        effectiveDate: "2026-07-01",
        shares: [
          { ownerId: "o-alex", percent: "50.00" },
          { ownerId: "o-pat", percent: "50.00" },
        ],
        taxClassification: "Partnership",
        notes: "",
      },
    },
  });
  assert.match(summaryCsv(s, {}, "business-a", "2026-06-30"), /"Alex 100\.00%"/);
  assert.match(summaryCsv(s, {}, "business-a", "2026-07-01"), /"Alex 50\.00% · Pat 50\.00%"/);
});

test("shared data & Secretary audit regressions: evidence, delimiters, exports, scoping, recovery and statement-close", () => {
  // 1. sourceContainsAmount handles zero-padded tokens without throwing and rejects trailing minus / CR.
  assert.equal(sourceContainsAmount("Tax: 00.00 Total: $25.00", "25.00"), true);
  assert.equal(sourceContainsAmount("Credit: $50.00-", "50.00"), false);
  assert.equal(sourceContainsAmount("Credit: $50.00 CR", "50.00"), false);
  assert.equal(sourceContainsAmount("Refund: -$50.00", "50.00"), false);
  assert.equal(sourceContainsAmount("Refund: ($50.00)", "50.00"), false);

  // 2. validateDocumentReviewRule throws DomainError (not generic Error) and reviewDocuments accepts positive amounts near parens/hyphens.
  assert.throws(() => validateDocumentReviewRule(null), DomainError);
  const sampleItem: IntakeItem = {
    id: "in-1",
    title: "Receipt",
    kind: "expense",
    bookId: "household",
    personId: "",
    text: "Payee: Hardware\nDate: 2026-04-01\nTotal (USD) $42.50 (paid)\nAmount Due: $19.95 - Net 30",
    documents: [],
    transactionIds: [],
    status: "new",
    recordedAt: "2026-04-01T12:00:00.000Z",
  };
  const reviewed = reviewDocuments(sampleItem, []);
  const foundAmounts = reviewed.candidates.filter((c) => c.field === "amount").map((c) => c.value);
  assert.deepEqual(foundAmounts, ["42.50", "19.95"]);

  // 3. intakeDraft normalizes net/premium candidates to amount; secretaryNewEntry rejects negative amounts even without fees.
  let s = createState(
    {
      name: "Shared Audit",
      people: ["Alex"],
      businesses: [
        { name: "Studio", owner: "Alex", balance: "5000", cardBalance: "0" },
        { name: "Shop", owner: "Alex", balance: "5000", cardBalance: "0" },
      ],
      mainBalance: "5000",
      mainCardBalance: "0",
      openingDate: "2026-01-01",
    },
    "shared-audit",
    "2026-01-01T12:00:00.000Z",
  );
  const insuranceItem: IntakeItem = {
    ...sampleItem,
    id: "in-ins",
    kind: "insurance",
    text: "Insurer: SafeCo\nDate: 2026-04-02\nAnnual premium: $120.00",
    instructions: {
      text: "File insurance expense",
      revisionMode: "suggest",
      targetIds: [],
      expenseAccountId: "household.bank",
    },
  };
  const insProposal = intakeDraft(insuranceItem, s);
  assert.equal(insProposal.amount, "120.00");
  assert.ok(
    insProposal.reviewedCandidates.some((c) => c.field === "amount" && c.value === "120.00"),
  );
  insProposal.category = "Health";
  assert.doesNotThrow(() => secretaryNewEntry(s, insuranceItem, insProposal));

  const negItem: IntakeItem = {
    ...insuranceItem,
    id: "in-neg",
    kind: "expense",
    text: "Payee: Store\nDate: 2026-04-03\nRefund: -$50.00",
  };
  const negProposal: DocumentProposal = {
    ...insProposal,
    sourceItemId: negItem.id,
    originalNotes: negItem.text,
    payee: "Store",
    date: "2026-04-03",
    amount: "50.00",
    category: "Groceries",
    reviewedCandidates: [
      {
        id: "c1",
        field: "payee",
        value: "Store",
        source: {
          sourceId: "notes:in-neg",
          sourceName: "Notes",
          page: 1,
          line: 1,
          snippet: "Payee: Store",
        },
        uncertainty: "",
      },
      {
        id: "c2",
        field: "date",
        value: "2026-04-03",
        source: {
          sourceId: "notes:in-neg",
          sourceName: "Notes",
          page: 1,
          line: 2,
          snippet: "Date: 2026-04-03",
        },
        uncertainty: "",
      },
      {
        id: "c3",
        field: "amount",
        value: "50.00",
        source: {
          sourceId: "notes:in-neg",
          sourceName: "Notes",
          page: 1,
          line: 3,
          snippet: "Refund: -$50.00",
        },
        uncertainty: "",
      },
    ],
  };
  assert.throws(() => secretaryNewEntry(s, negItem, negProposal), /direct source evidence/);

  // 4. hasFiledAmountEvidence catches overlap inside calculation.inputs.
  const line10 = {
    sourceId: "notes:calc",
    sourceName: "Notes",
    page: 1,
    line: 10,
    snippet: "Item A 10.00",
  };
  const line11 = {
    sourceId: "notes:calc",
    sourceName: "Notes",
    page: 1,
    line: 11,
    snippet: "Item B 20.00",
  };
  const calcItem: IntakeItem = {
    ...sampleItem,
    id: "calc",
    drafts: [
      {
        id: "d1",
        transactionId: "tx-1",
        proposal: {
          ...negProposal,
          draftId: "d1",
          amount: "30.00",
          reviewedCandidates: [
            {
              id: "calc-amt",
              field: "amount",
              value: "30.00",
              source: line10,
              uncertainty: "",
              calculation: {
                operation: "sum",
                explanation: "A + B",
                inputs: [
                  { value: "10.00", source: line10 },
                  { value: "20.00", source: line11 },
                ],
              },
            },
          ],
        },
      },
    ],
  };
  assert.equal(
    hasFiledAmountEvidence(calcItem, {
      ...negProposal,
      draftId: "d2",
      amount: "20.00",
      reviewedCandidates: [
        { id: "line11", field: "amount", value: "20.00", source: line11, uncertainty: "" },
      ],
    }),
    true,
  );

  // 5. addInboxReply keeps draft-specific replies separate from document-wide questions.
  const withPrep: IntakeItem = {
    ...sampleItem,
    preparation: {
      reportId: "rep-prep",
      preparedAt: "2026-04-01T12:00:00.000Z",
      summary: "Summary",
      questions: ["Document-wide question?"],
    },
    drafts: [{ id: "d-no-q", transactionId: "", proposal: { ...negProposal, draftId: "d-no-q" } }],
  };
  const replied = addInboxReply(
    withPrep,
    {
      id: "rep-1",
      itemId: withPrep.id,
      source: inboxReplyKey(withPrep),
      draftId: "d-no-q",
      text: "Answer",
    },
    "2026-04-01T13:00:00.000Z",
  );
  assert.deepEqual(replied.replies![0]!.questions, []);

  // 6. sameImport allows re-importing the same CSV with a different delimiter that has more columns.
  const csvText = "Date,Description,Amount,ID;Extra1;Extra2\n2026-04-01,Store,-10.00,A1;x;y\n";
  const csvHash = createHash("sha256").update(csvText).digest("hex");
  s = applyCommand(s, {
    id: "imp-semi",
    expectedRevision: s.revision,
    type: "import-file",
    payload: {
      accountId: "household.bank",
      fileName: "stmt.csv",
      sourceText: csvText,
      sha256: csvHash,
      mapping: {
        delimiter: ";",
        dateColumn: 0,
        descriptionColumn: 1,
        idColumn: null,
        dateFormat: "iso",
        amountMode: "signed",
        amountColumn: 2,
        increaseColumn: 2,
        decreaseColumn: 2,
        sign: "increase-positive",
      },
      recordedAt: "2026-04-02T12:00:00.000Z",
    },
  });
  s = applyCommand(s, {
    id: "imp-comma",
    expectedRevision: s.revision,
    type: "import-file",
    payload: {
      accountId: "household.bank",
      fileName: "stmt.csv",
      sourceText: csvText,
      sha256: csvHash,
      mapping: {
        delimiter: ",",
        dateColumn: 0,
        descriptionColumn: 1,
        idColumn: 3,
        dateFormat: "iso",
        amountMode: "signed",
        amountColumn: 2,
        increaseColumn: 2,
        decreaseColumn: 2,
        sign: "increase-positive",
      },
      recordedAt: "2026-04-02T12:01:00.000Z",
    },
  });
  assert.equal(s.imports.length, 2);

  // 7. exportCsv respects book filter for paychecks, employment and contributions.
  s = applyCommand(s, {
    id: "emp-export",
    expectedRevision: s.revision,
    type: "workspace-change",
    payload: {
      kind: "employment",
      value: {
        id: "job-exp",
        personId: "person-1",
        employer: "Acme",
        title: "Dev",
        startDate: "2026-01-01",
        endDate: "",
        annualGross: "50000.00",
        frequency: "monthly",
        notes: "",
      },
    },
  });
  s = applyCommand(s, {
    id: "pay-export",
    expectedRevision: s.revision,
    type: "portfolio-change",
    payload: {
      kind: "paycheck",
      value: {
        id: "pay-exp",
        employmentId: "job-exp",
        date: "2026-04-01",
        gross: "4000.00",
        withholding: "1000.00",
        deductions: "0.00",
        net: "3000.00",
        contributions: [],
        transactionId: "",
        notes: "",
        voided: false,
      },
    },
  });
  assert.equal(exportCsv(s, "paychecks", "business-a").trim().split("\n").length, 1);
  assert.equal(exportCsv(s, "employment", "business-a").trim().split("\n").length, 1);
  assert.equal(exportCsv(s, "paychecks", "household").trim().split("\n").length, 2);

  // 8. Single-book Secretary task context omits unrelated business books.
  const taskCtx = secretaryTaskContext(s, {
    requestId: "task-book-scope",
    instructions: "Review studio records",
    bookId: "business-a",
    matchText: "",
    allowTrash: false,
    allowVoid: false,
  });
  assert.deepEqual(
    taskCtx.books.map((b) => b.id),
    ["business-a"],
  );

  // 9. Voiding an income receipt linked to an invoice invalidates the invoice's prepared version.
  s = applyCommand(s, {
    id: "inv-1",
    expectedRevision: s.revision,
    type: "portfolio-change",
    payload: {
      kind: "invoice",
      value: {
        id: "inv-1",
        bookId: "business-a",
        payer: "Client",
        reference: "INV-1",
        issuedDate: "2026-04-01",
        dueDate: "2026-04-30",
        amount: "500.00",
        status: "open",
        notes: "",
      },
    },
  });
  s = applyCommand(s, {
    id: "inc-1",
    expectedRevision: s.revision,
    type: "income",
    payload: {
      bookId: "business-a",
      date: "2026-04-05",
      payer: "Client",
      category: "Services",
      channel: "Client invoice",
      reference: "PMT-1",
      memo: "",
      gross: "200.00",
      fees: "0.00",
      destinationAccountId: "business-a.bank",
    },
  });
  s = applyCommand(s, {
    id: "inv-pay-1",
    expectedRevision: s.revision,
    type: "portfolio-change",
    payload: {
      kind: "invoice-payment",
      value: {
        id: "inv-pay-1",
        invoiceId: "inv-1",
        transactionId: "inc-1",
        amount: "200.00",
      },
    },
  });
  const beforeVoidVersion = secretarySettlementContext(s, ["business-a"], ["inc-1"]).invoices.find(
    (i) => i.id === "inv-1",
  )!.version;
  s = applyCommand(s, {
    id: "void-inc-1",
    expectedRevision: s.revision,
    type: "void",
    payload: {
      targetId: "inc-1",
      reason: "Bounced",
      recordedAt: "2026-04-06T12:00:00.000Z",
    },
  });
  const afterVoidVersion = secretarySettlementContext(s, ["business-a"], []).invoices.find(
    (i) => i.id === "inv-1",
  )!.version;
  assert.notEqual(beforeVoidVersion, afterVoidVersion);

  // 10. Refreshed statement-close proposal after a prior reopen stays pending rather than permanently stale.
  s = applyCommand(s, {
    id: "rec-1",
    expectedRevision: s.revision,
    type: "reconcile",
    payload: {
      accountId: "household.bank",
      through: "2026-04-05",
      endingBalance: "5000.00",
      entryIds: [],
      recordedAt: "2026-04-06T12:00:00.000Z",
    },
  });
  s = applyCommand(s, {
    id: "reopen-1",
    expectedRevision: s.revision,
    type: "reconciliation-reopen",
    payload: {
      reconciliationId: "rec-1",
      reason: "Re-check",
      recordedAt: "2026-04-06T12:01:00.000Z",
    },
  });
  const refreshedClose = {
    kind: "statement-close" as const,
    title: "Close household checking through 2026-04-05",
    expectedVersion: statementVersion(s, "household.bank"),
    payload: {
      bookId: "household",
      accountId: "household.bank",
      date: "2026-04-05",
      amount: "5000.00",
      entryIds: [],
    },
  };
  s = applyCommand(s, {
    id: "msg-close",
    expectedRevision: s.revision,
    type: "workspace-change",
    payload: {
      kind: "secretary-message",
      value: {
        id: "msg-close",
        title: "Refreshed statement close",
        body: "Ready to close.",
        createdAt: "2026-04-06T12:02:00.000Z",
        status: "unread",
        needsReply: false,
        links: [],
        origin: {
          kind: "task",
          id: "req-close",
          instructions: "Check statement",
          bookId: "household",
          matchText: "",
        },
        preparations: [refreshedClose],
      },
    },
  });
  const closeResult = secretaryPreparationResult(s, "msg-close", 0, refreshedClose);
  assert.equal(closeResult.status, "pending");

  // 11. Cross-edition remapRecoveryState updates approval keys and sourceVersion ignores document location.
  const doc = {
    id: "doc-remap-1",
    name: "bill.txt",
    type: "text/plain",
    size: 12,
    sha256: "a".repeat(64),
    storageKey: "doc-remap-1",
    location: "server" as const,
    recordedAt: "2026-04-06T12:00:00.000Z",
  };
  const draftProp: DocumentProposal = {
    ...insProposal,
    draftId: "d-remap",
    sourceItemId: "in-remap",
    documentIds: [doc.id],
    originalNotes: "Insurer: SafeCo\nDate: 2026-04-02\nAnnual premium: $120.00",
  };
  const baseRemapItem: IntakeItem = {
    ...insuranceItem,
    id: "in-remap",
    documents: [doc],
    instructions: {
      text: "File insurance expense",
      revisionMode: "suggest",
      targetIds: [],
      expenseAccountId: "household.bank",
      expenseApproval: "auto",
    },
  };
  const approvalKey = inboxApprovalKey(baseRemapItem, draftProp);
  s = applyCommand(s, {
    id: "in-remap-op",
    expectedRevision: s.revision,
    type: "workspace-change",
    payload: {
      kind: "intake",
      value: {
        ...baseRemapItem,
        drafts: [
          {
            id: "d-remap",
            transactionId: "",
            proposal: draftProp,
            approval: { key: approvalKey, reason: "Approved", runner: "codex" },
          },
        ],
      },
    },
  });
  const remapped = remapRecoveryState(s, "browser");
  const remappedItem = workspaceData(remapped).inbox.find((i) => i.id === "in-remap")!;
  assert.equal(
    remappedItem.drafts![0]!.approval!.key,
    inboxApprovalKey(remappedItem, remappedItem.drafts![0]!.proposal),
  );
  assert.equal(
    sourceVersion(baseRemapItem),
    sourceVersion({ ...baseRemapItem, documents: [{ ...doc, location: "browser" }] }),
  );
});

test("validation fast paths preserve exact calendar, structural, batch budget and balance invariants", async () => {
  // Calendar dates, timestamps and dayNumber match proleptic Gregorian UTC dates across century boundaries.
  for (const ok of ["0000-02-29", "1900-02-28", "2000-02-29", "2024-02-29", "9999-12-31"]) {
    assert.equal(validDate(ok), ok);
    assert.equal(dayNumber(ok), Date.parse(`${ok}T00:00:00Z`) / 86400000);
  }
  for (const bad of ["1900-02-29", "2025-02-29", "2026-00-10", "2026-13-01", "2026-04-31"])
    assert.throws(() => validDate(bad));
  assert.equal(timestamp("2026-02-28T23:59:59.999Z"), "2026-02-28T23:59:59.999Z");
  for (const badTs of [
    "2026-02-29T12:00:00.000Z",
    "2026-06-30T23:59:60.000Z",
    "2026-06-30T24:00:00.000Z",
  ])
    assert.throws(() => timestamp(badTs));

  // Entry and posting structural checks reject unexpected extra fields just like canonical comparison.
  const base = await fixture();
  const extraEntryField = structuredClone(base);
  const nonOpening = extraEntryField.entries.find((e) => e.kind !== "opening")!;
  (nonOpening as unknown as Record<string, unknown>).extra = 1;
  assert.throws(() => validateState(extraEntryField), /does not match/);

  const extraPostingField = structuredClone(base);
  const targetPosting = extraPostingField.entries.find((e) => e.kind !== "opening")!.postings[0]!;
  (targetPosting as unknown as Record<string, unknown>).extra = true;
  assert.throws(() => validateState(extraPostingField), /does not match/);

  const extraOpeningField = structuredClone(base);
  const opening = extraOpeningField.entries.find((e) => e.kind === "opening")!;
  (opening as unknown as Record<string, unknown>).extra = "x";
  assert.throws(() => validateState(extraOpeningField), /opening balance/);

  // accountBalances agrees with accountBalance across asset, liability, income and expense accounts.
  const ids = base.accounts.map((a) => a.id);
  const batched = accountBalances(base, ids, { through: "2026-12-31" });
  for (const id of ids) {
    assert.equal(batched.get(id), accountBalance(base, id, { through: "2026-12-31" }));
  }

  // budgetMonths agrees with budgetMonth across books and rollover modes.
  let s = base;
  s = applyCommand(s, {
    id: "bud-1",
    expectedRevision: s.revision,
    type: "finance-change",
    payload: {
      kind: "category-budget",
      value: {
        id: "b-hh-groceries",
        bookId: "household",
        category: "Groceries",
        startMonth: "2026-01",
        monthlyCents: "50000",
        rollover: "positive",
        archived: false,
        notes: "",
      },
    },
  });
  s = applyCommand(s, {
    id: "bud-2",
    expectedRevision: s.revision,
    type: "finance-change",
    payload: {
      kind: "category-budget",
      value: {
        id: "b-ba-supplies",
        bookId: "business-a",
        category: "Supplies",
        startMonth: "2026-01",
        monthlyCents: "30000",
        rollover: "signed",
        archived: false,
        notes: "",
      },
    },
  });
  const budgets = planningRows(s, "category-budget");
  const many = budgetMonths(s, budgets, "2026-10");
  for (let i = 0; i < budgets.length; i++) {
    const { budget: _b, ...got } = many[i]!;
    assert.deepEqual(got, budgetMonth(s, budgets[i]!, "2026-10"));
  }

  // Failed multi-row import-review leaves the caller's input state untouched.
  const csv =
    "Date,Description,Amount,ID\n2026-10-12,Coffee,-5.00,id-1\n2026-10-13,Tea,-4.00,id-2\n";
  s = applyCommand(s, {
    id: "imp-atom",
    expectedRevision: s.revision,
    type: "import-file",
    payload: {
      accountId: "household.bank",
      fileName: "atom.csv",
      sourceText: csv,
      sha256: createHash("sha256").update(csv).digest("hex"),
      mapping: {
        delimiter: ",",
        dateColumn: 0,
        descriptionColumn: 1,
        idColumn: 3,
        currencyColumn: null,
        dateFormat: "iso",
        amountMode: "signed",
        amountColumn: 2,
        increaseColumn: 2,
        decreaseColumn: 2,
        sign: "increase-positive",
      },
      recordedAt: "2026-10-14T12:00:00.000Z",
    },
  });
  const snapshotBefore = JSON.stringify(s);
  assert.throws(() =>
    applyCommand(s, {
      id: "imp-rev-fail",
      expectedRevision: s.revision,
      type: "import-review",
      payload: {
        batchId: "imp-atom",
        recordedAt: "2026-10-14T12:05:00.000Z",
        actions: [
          {
            rowIndex: 1,
            action: "post",
            additionalReason: "",
            posting: {
              type: "personal-expense",
              payload: {
                date: "2026-10-12",
                amount: "5.00",
                payee: "Coffee",
                category: "Groceries",
                memo: "",
                fundingAccountId: "household.bank",
              },
            },
          },
          {
            rowIndex: 2,
            action: "post",
            additionalReason: "",
            posting: {
              type: "personal-expense",
              payload: {
                date: "2026-10-13",
                amount: "9.99", // Wrong amount: must fail second row atomically
                payee: "Tea",
                category: "Groceries",
                memo: "",
                fundingAccountId: "household.bank",
              },
            },
          },
        ],
      },
    }),
  );
  assert.equal(JSON.stringify(s), snapshotBefore);

  // Import batch structural validation rejects unexpected extra properties.
  const tamperedImport = structuredClone(s);
  (tamperedImport.imports[0] as unknown as Record<string, unknown>).extra = 1;
  assert.throws(() => validateState(tamperedImport), /do not match the CSV/);
});

test("Round 2 optimization regressions: canonical NUL-key safety, base64/verifyReceipts, findTransactionRecord, tax projectionContext parity and incremental debt/tax rejection", async () => {
  // 1. canonical() shape cache never collides on keys containing NUL and preserves en-US ordering.
  assert.equal(canonical({ bookId: 1, booka: 2, BookA: 3 }), '{"booka":2,"BookA":3,"bookId":1}');
  assert.equal(canonical({ "a\0b": 1, c: 2 }), '{"a\\u0000b":1,"c":2}');
  assert.equal(canonical({ a: 1, "b\0c": 2 }), '{"a":1,"b\\u0000c":2}');

  // 2. toBase64 / fromBase64 round-trip across padding lengths & all byte values, strict rejection.
  for (const len of [0, 1, 2, 3, 4, 5, 17, 1024, 65537]) {
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = i & 0xff;
    const encoded = toBase64(bytes);
    assert.equal(encoded, Buffer.from(bytes).toString("base64"));
    const decoded = fromBase64(encoded);
    assert.deepEqual(decoded, bytes);
  }
  assert.throws(() => fromBase64("%%%not-base64%%%"));

  // 3. verifyReceipts checks every batch (>8 items) and reports deterministic failing receipt.
  let s = createState(
    {
      name: "Round 2 Regressions",
      people: ["Alex"],
      businesses: [{ name: "Studio", owner: "Alex", balance: "5000", cardBalance: "0" }],
      mainBalance: "10000",
      mainCardBalance: "0",
      openingDate: "2026-01-01",
    },
    "r2-reg",
    "2026-01-01T12:00:00.000Z",
  );
  const okBytes = new Uint8Array([1, 2, 3, 4, 5]);
  const okB64 = toBase64(okBytes);
  const okSha = await checksum(okBytes);
  const receipts = Array.from({ length: 10 }, (_, i) => ({
    id: `r-${i}`,
    name: `receipt-${i}.bin`,
    type: "application/octet-stream",
    size: okBytes.length,
    sha256: okSha,
    data: okB64,
  }));
  await verifyReceipts({ ...s, receipts });
  const badReceipts = receipts.map((r, i) =>
    i === 9 ? { ...r, data: toBase64(new Uint8Array([9, 8, 7, 6, 5])) } : r,
  );
  await assert.rejects(
    () => verifyReceipts({ ...s, receipts: badReceipts }),
    /Receipt checksum failed: receipt-9\.bin/,
  );

  // 4. findTransactionRecord matches transactionRecords across core + portfolio + finance records.
  const bizId = s.books.find((b) => b.kind === "business")!.id;
  s = applyCommand(s, {
    id: "p-1",
    expectedRevision: s.revision,
    type: "purchase",
    payload: {
      bookId: bizId,
      date: "2026-02-01",
      payee: "Vendor A",
      category: "Supplies",
      total: "120.00",
      businessPercent: "100",
      fundingAccountId: `${bizId}.bank`,
      memo: "Paper",
    },
  });
  s = applyCommand(s, {
    id: "inc-1",
    expectedRevision: s.revision,
    type: "income",
    payload: {
      bookId: bizId,
      date: "2026-02-05",
      payer: "Client A",
      category: "Services",
      channel: "Client invoice",
      reference: "INV-1",
      gross: "800.00",
      fees: "0.00",
      destinationAccountId: `${bizId}.bank`,
      memo: "",
    },
  });
  s = applyCommand(s, {
    id: "hh-1",
    expectedRevision: s.revision,
    type: "personal-expense",
    payload: {
      date: "2026-02-10",
      payee: "Grocery",
      category: "Groceries",
      amount: "55.00",
      fundingAccountId: "household.bank",
      memo: "",
    },
  });
  s = applyCommand(s, {
    id: "debt-def",
    expectedRevision: s.revision,
    type: "finance-change",
    payload: {
      kind: "wealth-debt",
      value: {
        id: "d-1",
        beforeVersion: null,
        name: "Car Loan",
        kind: "vehicle",
        lender: "Bank",
        openingDate: "2026-01-01",
        openingPrincipal: "1000.00",
        ratePercent: "5",
        termMonths: "24",
        plannedPayment: "100.00",
        notes: "",
        archived: false,
      },
    },
  });
  s = applyCommand(s, {
    id: "debt-open",
    expectedRevision: s.revision,
    type: "finance-change",
    payload: {
      kind: "debt-opening",
      value: {
        id: "debt-open",
        debtId: "d-1",
        date: "2026-01-01",
        principal: "1000.00",
        memo: "",
      },
    },
  });
  s = applyCommand(s, {
    id: "debt-pay-1",
    expectedRevision: s.revision,
    type: "finance-change",
    payload: {
      kind: "debt-payment",
      value: {
        id: "debt-pay-1",
        debtId: "d-1",
        date: "2026-02-01",
        principal: "600.00",
        interest: "10.00",
        fees: "0.00",
        total: "610.00",
        accountId: "household.bank",
        memo: "",
      },
    },
  });
  for (const row of transactionRecords(s)) {
    assert.deepEqual(findTransactionRecord(s, row.id), row);
  }
  assert.equal(findTransactionRecord(s, "does-not-exist"), undefined);

  // 5. Incremental wealth debt timeline rejects overpayment after chronological payment.
  assert.throws(() =>
    applyCommand(s, {
      id: "debt-pay-over",
      expectedRevision: s.revision,
      type: "finance-change",
      payload: {
        kind: "debt-payment",
        value: {
          id: "debt-pay-over",
          debtId: "d-1",
          date: "2026-03-01",
          principal: "400.01",
          interest: "0.00",
          fees: "0.00",
          total: "400.01",
          accountId: "household.bank",
          memo: "",
        },
      },
    }),
  );

  // 6. Tax projectionContext with vs without precomputedSnapshot matches byte-for-byte,
  // and tax validation rejects linking a voided transaction after an earlier valid workpaper.
  s = applyCommand(s, {
    id: "ty-op",
    expectedRevision: s.revision,
    type: "finance-change",
    payload: {
      kind: "tax-year",
      value: {
        id: "ty-2026",
        beforeVersion: null,
        year: 2026,
        filingStatus: "single",
        personIds: ["person-1"],
        residency: "full-year-mo",
        notes: "",
        sourceItemId: "",
      },
    },
  });
  s = applyCommand(s, {
    id: "ta-op",
    expectedRevision: s.revision,
    type: "finance-change",
    payload: {
      kind: "tax-activity",
      value: {
        id: "ta-1",
        beforeVersion: null,
        yearId: "ty-2026",
        kind: "business",
        name: "Studio",
        personId: "person-1",
        bookId: bizId,
        classification: "sole-proprietor",
        location: "MO",
        ownership: "100%",
        availableDate: "",
        rentalDays: null,
        personalDays: null,
        priorDepreciationCents: null,
        suspendedLossCents: null,
        archived: false,
        notes: "",
        sourceItemId: "",
      },
    },
  });
  s = applyCommand(s, {
    id: "tw-1",
    expectedRevision: s.revision,
    type: "finance-change",
    payload: {
      kind: "tax-workpaper",
      value: {
        id: "wp-1",
        beforeVersion: null,
        contextVersion: taxContextVersion(s, { activityId: "ta-1" } as never),
        activityId: "ta-1",
        line: "c-supplies",
        amountCents: "12000",
        transactionId: "p-1",
        sourceBookId: bizId,
        sourceFingerprint: taxSourceFingerprint(s, "p-1"),
        status: "reviewed",
        notes: "Paper",
        sourceItemId: "",
      },
    },
  });
  const fullSnap = taxPreparationSnapshot(s, "ty-2026", "2026-12-01T00:00:00.000Z");
  assert.equal(projectionContext(s, "ty-2026"), projectionContext(s, "ty-2026", fullSnap));
  const incFpBeforeVoid = taxSourceFingerprint(s, "inc-1");
  s = applyCommand(s, {
    id: "void-inc-1",
    expectedRevision: s.revision,
    type: "void",
    payload: { targetId: "inc-1", reason: "Cancelled", recordedAt: "2026-02-06T00:00:00.000Z" },
  });
  assert.throws(() =>
    applyCommand(s, {
      id: "tw-2",
      expectedRevision: s.revision,
      type: "finance-change",
      payload: {
        kind: "tax-workpaper",
        value: {
          id: "wp-2",
          beforeVersion: null,
          contextVersion: taxContextVersion(s, { activityId: "ta-1" } as never),
          activityId: "ta-1",
          line: "receipts",
          amountCents: "80000",
          transactionId: "inc-1",
          sourceBookId: bizId,
          sourceFingerprint: incFpBeforeVoid,
          status: "reviewed",
          notes: "Should reject voided source",
          sourceItemId: "",
        },
      },
    }),
  );
  // Ensure validateState passes cleanly on the resulting state.
  validateState(s);
});

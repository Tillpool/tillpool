import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  validateState,
  createState,
  applyCommand,
  accountBalance,
  MAX_RECEIPT_BYTES,
  type Command,
} from "../src/shared/domain.js";
import { makeReceipt, encryptBackup, decryptBackup } from "../src/shared/backup.js";
import { actualIncome } from "../src/shared/planning-finance.js";
import { invoiceReceipts } from "../src/shared/receivables.js";
import { goalProgress } from "../src/shared/goal-progress.js";
import { summaryCsv } from "../src/shared/reports.js";
import { taxSourceAmount } from "../src/shared/tax-finance.js";
import { transactionRecords } from "../src/shared/transactions.js";
import { canonical } from "../src/shared/validation.js";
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
  s = applyCommand(s, {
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
  });
  assert.throws(
    () =>
      applyCommand(s, {
        id: "acct-zero-closed",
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

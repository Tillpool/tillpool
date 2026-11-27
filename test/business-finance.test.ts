import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  applyCommand,
  createState,
  accountBalance,
  validateState,
  type State,
} from "../src/shared/domain.js";
import { canonical } from "../src/shared/validation.js";
import { parseCsv } from "../src/shared/csv.js";
import { transactionRecords } from "../src/shared/transactions.js";
import { type PortfolioCommand, type PortfolioValues } from "../src/shared/portfolio.js";
import {
  advanceOutstanding,
  businessFinanceData,
  businessLoanAccounts,
  businessLoanOutstanding,
  businessReports,
  buildYearEndPackage,
  module,
  ownerStatements,
  reconciliationCoverage,
  tarArchive,
  type BusinessFinanceKind,
  type BusinessFinanceValues,
  type BusinessLoan,
  type BusinessLoanAdvance,
  type BusinessLoanRepayment,
} from "../src/shared/business-finance.js";

const initial = (count = 4) =>
  createState(
    {
      name: "Synthetic household",

      mainBalance: "10000",
      mainCardBalance: "0",
      people: ["Alex", "Sam"],
      businesses: Array.from({ length: count }, (_, i) => ({
        name: `Synthetic business ${i + 1}`,
        owner: "Alex & Sam",
        balance: "1000",
        cardBalance: "0",
      })),
    },
    "business-test",
    "2025-01-01T00:00:00.000Z",
  );
function finance<K extends BusinessFinanceKind>(
  state: State,
  kind: K,
  value: BusinessFinanceValues[K],
): State {
  return applyCommand(state, {
    id: kind === "business-loan" ? `finance-${state.revision}` : value.id,
    expectedRevision: state.revision,
    type: "finance-change",
    payload: { kind, value: { ...value } },
  });
}
function portfolio<K extends keyof PortfolioValues>(
  state: State,
  kind: K,
  value: PortfolioValues[K],
): State {
  return applyCommand(state, {
    id: ["owner-movement", "shared-expense", "interbook-payment", "settlement"].includes(kind)
      ? value.id
      : `portfolio-${state.revision}`,
    expectedRevision: state.revision,
    type: "portfolio-change",
    payload: { kind, value },
  } as PortfolioCommand);
}
const loan: BusinessLoan = {
  id: "loan-a-b",
  name: "Working capital",
  lenderBookId: "business-a",
  borrowerBookId: "business-b",
  lenderAccountId: "business-a.bank",
  borrowerAccountId: "business-b.bank",
  startDate: "2026-01-01",
  archived: false,
  notes: "Synthetic agreement",
};
const advance: BusinessLoanAdvance = {
  id: "advance",
  loanId: loan.id,
  date: "2026-02-01",
  principal: "100.01",
  lenderAccountId: loan.lenderAccountId,
  borrowerAccountId: loan.borrowerAccountId,
  memo: "Actual bank advance",
};
const repayment: BusinessLoanRepayment = {
  ...advance,
  id: "repayment",
  advanceId: advance.id,
  date: "2026-02-02",
  principal: "40.01",
  interest: "2.03",
  total: "42.04",
  memo: "Actual bank repayment",
};
const advanced = () =>
  finance(finance(initial(), "business-loan", loan), "business-loan-advance", advance);
function voidRecord(state: State, targetId: string) {
  return applyCommand(state, {
    id: `void-${state.revision}`,
    expectedRevision: state.revision,
    type: "void",
    payload: { targetId, reason: "Synthetic correction", recordedAt: "2026-12-31T00:00:00.000Z" },
  });
}
function income(
  state: State,
  id: string,
  date: string,
  gross: string,
  fees = "0",
  bookId = "business-a",
) {
  return applyCommand(state, {
    id,
    expectedRevision: state.revision,
    type: "income",
    payload: {
      bookId,
      date,
      payer: "Synthetic customer",
      category: "Services",
      channel: "Client invoice",
      reference: "synthetic-source",
      memo: "",
      gross,
      fees,
      destinationAccountId: `${bookId}.bank`,
    },
  });
}
function owned(state = initial()) {
  state = portfolio(state, "owner", {
    id: "alex",
    name: "Alex",
    personId: "person-1",
    archived: false,
  });
  state = portfolio(state, "owner", {
    id: "outside",
    name: "Outside partner",
    personId: "",
    archived: false,
  });
  return portfolio(state, "ownership", {
    id: "ownership-old",
    bookId: "business-a",
    effectiveDate: "2025-01-01",
    shares: [
      { ownerId: "alex", percent: "60" },
      { ownerId: "outside", percent: "40" },
    ],
    taxClassification: "Partnership",
    notes: "",
  });
}
function forgeFinance(
  state: State,
  target: string,
  change: (value: Record<string, unknown>) => void,
) {
  const s = structuredClone(state),
    event = s.financeEvents.find((e) => e.id === target)!;
  change(event.value);
  s.operations.find((o) => o.id === target)!.fingerprint = canonical({
    type: "finance-change",
    payload: { kind: event.type, value: event.value },
  });
  return s;
}

test("business loans post explicit symmetric principal and optional interest exactly once", () => {
  let s = advanced();
  const [receivable, payable] = businessLoanAccounts(loan);
  assert.equal(accountBalance(s, loan.lenderAccountId), 89999n);
  assert.equal(accountBalance(s, loan.borrowerAccountId), 110001n);
  assert.equal(accountBalance(s, receivable.id), 10001n);
  assert.equal(accountBalance(s, payable.id), 10001n);
  assert.equal(accountBalance(s, "business-a.income"), 0n);
  assert.equal(accountBalance(s, "business-b.expense"), 0n);
  s = finance(s, "business-loan-repayment", repayment);
  assert.equal(advanceOutstanding(s, advance.id), 6000n);
  assert.equal(businessLoanOutstanding(s, loan.id), 6000n);
  assert.equal(accountBalance(s, receivable.id), 6000n);
  assert.equal(accountBalance(s, payable.id), 6000n);
  assert.equal(accountBalance(s, loan.lenderAccountId), 94203n);
  assert.equal(accountBalance(s, loan.borrowerAccountId), 105797n);
  assert.equal(accountBalance(s, "business-a.income"), 203n);
  assert.equal(accountBalance(s, "business-b.expense"), 203n);
  assert.equal(s.entries.filter((e) => e.linkId === repayment.id).length, 2);
  for (const e of s.entries.filter((e) => e.linkId === advance.id || e.linkId === repayment.id)) {
    assert.equal(
      e.postings.reduce((n, p) => n + BigInt(p.cents) * (p.side === "debit" ? 1n : -1n), 0n),
      0n,
    );
    assert.equal(e.kind, "portfolio");
  }
  assert.deepEqual(validateState(JSON.parse(JSON.stringify(s))), s);
  assert.deepEqual(
    transactionRecords(s)
      .find((r) => r.id === advance.id)
      ?.bookIds.sort(),
    ["business-a", "business-b"],
  );
  assert.equal(transactionRecords(s).find((r) => r.id === repayment.id)?.cents, "4204");
  assert.equal(module.records(s).length, 2);
  assert.equal(
    module.accounts(s).every((a) => !a.paymentType),
    true,
  );
});
test("principal-only, interest-only, multiple advances and archived repayments have explicit limits", () => {
  let s = advanced();
  s = finance(s, "business-loan-advance", {
    ...advance,
    id: "second",
    date: "2026-03-01",
    principal: "20",
  });
  s = finance(s, "business-loan", { ...loan, archived: true });
  assert.throws(() => finance(s, "business-loan-advance", { ...advance, id: "closed" }), /Reopen/);
  s = finance(s, "business-loan-repayment", {
    ...repayment,
    principal: "0",
    interest: "0.01",
    total: "0.01",
  });
  s = finance(s, "business-loan-repayment", {
    ...repayment,
    id: "principal-only",
    principal: "100.01",
    interest: "0",
    total: "100.01",
  });
  assert.equal(advanceOutstanding(s, advance.id), 0n);
  assert.equal(businessLoanOutstanding(s, loan.id), 2000n);
  assert.throws(
    () =>
      finance(s, "business-loan-repayment", {
        ...repayment,
        id: "extra-cent",
        principal: "0.01",
        interest: "0",
        total: "0.01",
      }),
    /exceeds/,
  );
  assert.throws(
    () =>
      finance(s, "business-loan-repayment", {
        ...repayment,
        id: "wrong-advance",
        advanceId: "second",
        date: "2026-02-28",
      }),
    /precede/,
  );
});
test("loan admission validates every field, exact sums, explicit bank references, chronology and identity", () => {
  const s = advanced();
  for (const value of [
    { ...repayment, total: "42.03" },
    { ...repayment, interest: "-1" },
    { ...repayment, principal: 1 },
    { ...repayment, memo: false },
    { ...repayment, loanId: null },
    { ...repayment, date: "2026-02-30" },
    { ...repayment, date: "2026-01-31" },
    { ...repayment, advanceId: "unknown" },
    { ...repayment, lenderAccountId: "business-a.card" },
    { ...repayment, borrowerAccountId: "business-a.bank" },
    { ...repayment, unexpected: true },
    { ...repayment, principal: "101", interest: "0", total: "101" },
  ])
    assert.throws(() => finance(s, "business-loan-repayment", value as BusinessLoanRepayment));
  assert.throws(
    () =>
      applyCommand(s, {
        id: "not-the-value",
        expectedRevision: s.revision,
        type: "finance-change",
        payload: { kind: "business-loan-repayment", value: { ...repayment } },
      }),
    /identity/,
  );
  for (const value of [
    { ...loan, id: "bad", borrowerBookId: loan.lenderBookId },
    { ...loan, id: "bad", borrowerBookId: "household", borrowerAccountId: "household.bank" },
    { ...loan, id: "bad", archived: "no" },
    { ...loan, id: "bad", notes: null },
    { ...loan, id: "bad", lenderAccountId: "business-a.card" },
    { ...loan, id: "bad", startDate: "2024-12-31" },
    { ...loan, id: "bad", name: "" },
  ])
    assert.throws(() => finance(s, "business-loan", value as BusinessLoan));
  assert.throws(
    () => finance(s, "business-loan", { ...loan, startDate: "2026-01-02" }),
    /financial history/,
  );
  assert.throws(
    () => finance(s, "business-loan-advance", { ...advance, id: "too-early", date: "2025-12-31" }),
    /precede/,
  );
});
test("void dependencies are strict at every historical operation and recovery cannot hide an illegal advance void", () => {
  let s = finance(advanced(), "business-loan-repayment", repayment);
  assert.throws(() => voidRecord(s, advance.id), /dependent loan repayments/);
  s = voidRecord(s, repayment.id);
  assert.equal(businessLoanOutstanding(s, loan.id), 10001n);
  s = voidRecord(s, advance.id);
  assert.equal(businessLoanOutstanding(s, loan.id), 0n);
  assert.equal(accountBalance(s, loan.lenderAccountId), 100000n);
  assert.equal(accountBalance(s, "business-a.income"), 0n);
  assert.deepEqual(validateState(s), s);
  const bad = structuredClone(s),
    repaymentVoid = bad.operations.findIndex((o) => o.id === s.voids[0]!.id),
    advanceVoid = bad.operations.findIndex((o) => o.id === s.voids[1]!.id);
  [bad.operations[repaymentVoid], bad.operations[advanceVoid]] = [
    bad.operations[advanceVoid]!,
    bad.operations[repaymentVoid]!,
  ];
  assert.throws(() => validateState(bad), /dependent loan repayments/);
  const tampered = forgeFinance(
    finance(advanced(), "business-loan-repayment", repayment),
    repayment.id,
    (v) => {
      v.principal = "200";
      v.total = "202.03";
    },
  );
  assert.throws(() => validateState(tampered), /exceeds/);
});
test("recovery revalidates fields and sources even when forged fingerprints match", () => {
  const state = finance(advanced(), "business-loan-repayment", repayment);
  for (const [key, value] of [
    ["interest", 0],
    ["total", "0"],
    ["advanceId", loan.id],
    ["borrowerAccountId", "household.bank"],
    ["date", "2025-12-31"],
    ["memo", null],
  ] as const) {
    assert.throws(() =>
      validateState(
        forgeFinance(state, repayment.id, (v) => {
          v[key] = value;
        }),
      ),
    );
  }
  assert.throws(() =>
    validateState(
      forgeFinance(state, "finance-1", (v) => {
        v.archived = "false";
      }),
    ),
  );
  const changedPosting = structuredClone(state);
  changedPosting.entries.find((e) => e.linkId === repayment.id)!.postings[0]!.cents = "4205";
  assert.throws(() => validateState(changedPosting), /balance|Posting history/);
});
test("loan definitions project stable value IDs across edits and financial history stays immutable", () => {
  let state = finance(initial(), "business-loan", loan);
  state = finance(state, "business-loan", { ...loan, name: "Renamed agreement" });
  assert.equal(businessFinanceData(state).loans.length, 1);
  assert.equal(businessFinanceData(state).loans[0]?.name, "Renamed agreement");
  assert.notEqual(state.financeEvents[0]?.id, loan.id);
  assert.notEqual(state.financeEvents[0]?.id, state.financeEvents[1]?.id);
  state = finance(state, "business-loan-advance", advance);
  assert.throws(
    () => finance(state, "business-loan-advance", { ...advance, principal: "200" }),
    /different|immutable|already/i,
  );
  assert.equal(module.records(state).length, 1);
});
test("dated ownership allocations retain exact whole-business amounts and separate outside owners", () => {
  let state = owned();
  state = portfolio(state, "ownership", {
    id: "ownership-new",
    bookId: "business-a",
    effectiveDate: "2026-07-01",
    shares: [
      { ownerId: "alex", percent: "25" },
      { ownerId: "outside", percent: "75" },
    ],
    taxClassification: "Partnership",
    notes: "",
  });
  state = income(state, "first-half", "2026-06-30", "100.01", "0.03");
  state = income(state, "second-half", "2026-07-01", "100.01", "0.03");
  const reports = businessReports(state, { from: "2026-01-01", through: "2026-12-31" }),
    report = reports.find((r) => r.bookId === "business-a")!;
  assert.equal(reports.length, 4);
  assert.equal(state.people.length, 2);
  assert.equal(report.incomeCents, "20002");
  assert.equal(report.expenseCents, "6");
  assert.equal(report.netCents, "19996");
  assert.equal(report.householdIncomeCents, "8501");
  assert.equal(report.householdExpenseCents, "3");
  assert.equal(report.householdNetCents, "8498");
  assert.deepEqual(report.missingOwnership, []);
  assert.deepEqual([...new Set(report.allocations.map((a) => a.ownershipId))].sort(), [
    "ownership-new",
    "ownership-old",
  ]);
  for (const record of ["first-half", "second-half"]) {
    const allocations = report.allocations.filter((a) => a.recordId === record);
    assert.equal(
      allocations.reduce((n, a) => n + BigInt(a.incomeCents), 0n),
      10001n,
    );
    assert.equal(
      allocations.reduce((n, a) => n + BigInt(a.expenseCents), 0n),
      3n,
    );
    assert.equal(allocations.find((a) => a.ownerId === "outside")?.personId, "");
  }
  const voided = businessReports(voidRecord(state, "first-half"), {
    from: "2026-01-01",
    through: "2026-12-31",
  }).find((r) => r.bookId === "business-a")!;
  assert.equal(voided.incomeCents, "10001");
  assert.equal(voided.expenseCents, "3");
  assert.equal(voided.householdIncomeCents, "2500");
  assert.equal(voided.householdExpenseCents, "1");
});
test("missing ownership does not infer household shares; shared allocations use each book/date", () => {
  let state = income(initial(), "missing", "2026-02-01", "10");
  let report = businessReports(state).find((r) => r.bookId === "business-a")!;
  assert.equal(report.incomeCents, "1000");
  assert.equal(report.householdIncomeCents, "0");
  assert.equal(report.unallocatedIncomeCents, "1000");
  assert.equal(
    report.missingOwnership.some((m) => m.recordId === "missing"),
    true,
  );
  state = owned(state);
  state = portfolio(state, "shared-expense", {
    id: "shared",
    date: "2026-02-02",
    payee: "Synthetic shared cost",
    fundingAccountId: "household.bank",
    total: "5.01",
    memo: "",
    allocations: [
      { bookId: "business-a", amount: "2.01", category: "Supplies" },
      { bookId: "business-b", amount: "3.00", category: "Supplies" },
    ],
  });
  report = businessReports(state).find((r) => r.bookId === "business-a")!;
  assert.equal(report.expenseCents, "201");
  assert.equal(report.householdExpenseCents, "121");
  assert.equal(
    businessReports(state).find((r) => r.bookId === "business-b")?.unallocatedExpenseCents,
    "300",
  );
});
test("owner statements show period cash and cumulative opening/closing loans and reimbursements", () => {
  let state = owned();
  const movement = (
    id: string,
    date: string,
    kind: PortfolioValues["owner-movement"]["kind"],
    amount: string,
  ) => {
    state = portfolio(state, "owner-movement", {
      id,
      bookId: "business-a",
      ownerId: "alex",
      date,
      kind,
      amount,
      accountId: kind === "expense-paid" ? "" : "business-a.bank",
      householdAccountId: "",
      memo: "Synthetic owner cash",
    });
  };
  movement("loan-before", "2025-12-01", "loan-in", "100.01");
  movement("expense-before", "2025-12-02", "expense-paid", "20.03");
  movement("capital", "2026-01-02", "contribution", "80");
  movement("draw", "2026-01-03", "distribution", "12");
  movement("owner-repay", "2026-02-01", "loan-out", "40");
  movement("owner-reimburse", "2026-02-02", "reimbursement", "5.02");
  const result = ownerStatements(state, { from: "2026-01-01", through: "2026-12-31" }).find(
    (s) => s.ownerId === "alex",
  )!;
  assert.equal(result.openingLoanCents, "10001");
  assert.equal(result.outstandingLoanCents, "6001");
  assert.equal(result.openingReimbursementCents, "2003");
  assert.equal(result.outstandingReimbursementCents, "1501");
  assert.equal(result.contributionCents, "8000");
  assert.equal(result.drawCents, "1200");
  assert.equal(result.loanRepaidCents, "4000");
  assert.equal(result.reimbursementCents, "502");
  assert.deepEqual(result.recordIds.sort(), ["capital", "draw", "owner-reimburse", "owner-repay"]);
  assert.equal(ownerStatements(state).find((s) => s.ownerId === "outside")?.personId, "");
  const voided = ownerStatements(voidRecord(state, "owner-reimburse"), {
    from: "2026-01-01",
    through: "2026-12-31",
  }).find((s) => s.ownerId === "alex")!;
  assert.equal(voided.outstandingReimbursementCents, "2003");
});
function readTar(bytes: Uint8Array) {
  const files = new Map<string, string>(),
    decoder = new TextDecoder();
  let offset = 0;
  while (bytes[offset]) {
    const header = bytes.slice(offset, offset + 512),
      field = (start: number, length: number) =>
        decoder.decode(header.slice(start, start + length)).replace(/\0.*$/s, "");
    assert.equal(field(257, 6), "ustar");
    const stored = parseInt(field(148, 8).trim(), 8);
    header.fill(32, 148, 156);
    assert.equal(
      header.reduce((n, b) => n + b, 0),
      stored,
    );
    const size = parseInt(field(124, 12), 8),
      name = field(0, 100);
    files.set(name, decoder.decode(bytes.slice(offset + 512, offset + 512 + size)));
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  assert.equal(bytes.slice(offset).length, 1024);
  assert.equal(
    bytes.slice(offset).every((b) => b === 0),
    true,
  );
  return files;
}
test("year-end archive contains full cross-book records, exact report CSVs and independently verifiable checksums", async () => {
  let state = finance(owned(), "business-loan", loan);
  state = finance(state, "business-loan-advance", advance);
  state = finance(state, "business-loan-repayment", repayment);
  state = income(state, "receipt", "2026-03-01", "100.01", "0.03");
  const result = await buildYearEndPackage(state, 2026),
    files = readTar(result.archive);
  assert.equal(files.size, result.files.length);
  for (const file of result.files) assert.equal(files.get(file.name), file.content);
  const manifest = JSON.parse(files.get("manifest.json")!);
  assert.equal(manifest.format, "tillpool-accountant-package-1");
  assert.equal(manifest.revision, state.revision);
  assert.equal(manifest.files.length, files.size - 1);
  for (const item of manifest.files) {
    const content = files.get(item.name)!;
    assert.equal(item.bytes, Buffer.byteLength(content));
    assert.equal(item.sha256, createHash("sha256").update(content).digest("hex"));
  }
  const rows = parseCsv(files.get("transactions.csv")!, ",");
  assert.equal(rows.filter((r) => r[0] === advance.id).length, 1);
  assert.equal(rows.find((r) => r[0] === repayment.id)?.[7], "42.04");
  assert.equal(
    rows.find((r) => r[0] === advance.id)?.[4],
    "Synthetic business 1 · Synthetic business 2",
  );
  assert.match(files.get("ledger.csv")!, /business-a.business-loan.loan-a-b.receivable/);
  assert.match(files.get("ownership.csv")!, /2025-01-01/);
  assert.match(files.get("README.txt")!, /No tax-return preparation/);
  assert.match(files.get("business-summary.csv")!, /"102.04","0.03","102.01"/);
  const filtered = await buildYearEndPackage(state, 2026, "business-b");
  const filteredTransactions = parseCsv(
    filtered.files.find((f) => f.name === "transactions.csv")!.content,
    ",",
  );
  const repaymentRow = filteredTransactions.find((r) => r[0] === repayment.id)!;
  assert.equal(repaymentRow[11], "Synthetic business 2");
  assert.equal(repaymentRow[12], "0.00");
  assert.equal(repaymentRow[13], "2.03");
  assert.equal(repaymentRow[14], "-42.04");
  assert.equal(
    parseCsv(filtered.files.find((f) => f.name === "transactions.csv")!.content, ",").some(
      (r) => r[0] === advance.id,
    ),
    true,
  );
  assert.equal(
    parseCsv(filtered.files.find((f) => f.name === "ledger.csv")!.content, ",")
      .slice(1)
      .every((r) => r[3] === "Synthetic business 2"),
    true,
  );
  assert.match(filtered.files.find((f) => f.name === "business-loans.csv")!.content, /"60.00"/);
  assert.deepEqual((await buildYearEndPackage(state, 2026)).archive, result.archive);
});
test("evidence includes original and current source metadata across document edits and replacements", async () => {
  let state = income(owned(), "source-income", "2026-04-01", "25");
  const document = {
    id: "original",
    name: "synthetic-original.pdf",
    type: "application/pdf",
    size: 10,
    sha256: "a".repeat(64),
    location: "server" as const,
    storageKey: "original",
  };
  const item = {
    id: "source-inbox",
    title: "Synthetic invoice",
    text: "Synthetic only",
    kind: "income" as const,
    bookId: "business-a",
    personId: "",
    documents: [document],
    status: "reviewed" as const,
    recordedAt: "2026-04-02T00:00:00.000Z",
    transactionIds: ["source-income"],
  };
  state = applyCommand(state, {
    id: "source-create",
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: { kind: "intake", value: item },
  });
  const replacement = {
    ...document,
    id: "replacement",
    size: 5,
    storageKey: "replacement",
    name: "synthetic-current.jpg",
    type: "image/jpeg",
    sha256: "b".repeat(64),
  };
  state = applyCommand(state, {
    id: "source-replacement",
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: {
      kind: "media",
      value: {
        id: document.id,
        permanent: false,
        updatedAt: "2026-04-03T00:00:00.000Z",
        reason: "Synthetic optimized version",
        replacement,
      },
    },
  });
  state = applyCommand(state, {
    id: "source-unlink",
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: { kind: "intake", value: { ...item, transactionIds: [] } },
  });
  const result = await buildYearEndPackage(state, 2026),
    row = result.evidence.find((r) => r.recordId === "source-income")!;
  assert.equal(row.sourceId, item.id);
  assert.equal(row.documentId, document.id);
  assert.equal(row.filename, document.name);
  assert.equal(row.sha256, document.sha256);
  assert.equal(row.currentDocumentId, replacement.id);
  assert.equal(row.currentFilename, replacement.name);
  assert.equal(row.currentSha256, replacement.sha256);
  assert.equal(row.link, "/api/documents/original");
  assert.equal(row.currentLink, "/api/documents/replacement");
  assert.match(row.status, /historical record link/);
  assert.match(row.status, /replacement recorded/);
  const linked = await buildYearEndPackage(
    state,
    2026,
    "all",
    "https://synthetic-user:synthetic-password@synthetic.example.test/app/?key=synthetic-private#synthetic-fragment",
  );
  assert.equal(
    linked.evidence.find((r) => r.recordId === "source-income")?.currentLink,
    "https://synthetic.example.test/api/documents/replacement",
  );
  for (const file of linked.files)
    assert.doesNotMatch(
      file.content,
      /synthetic-user|synthetic-password|synthetic-private|synthetic-fragment/,
    );
});
test("reconciliation coverage and unresolved package items reflect reopened statements and missing evidence", async () => {
  let state = income(initial(), "uncleared", "2026-03-01", "1");
  assert.equal(
    reconciliationCoverage(state, 2026, "business-a").find((c) => c.accountId === "business-a.bank")
      ?.uncoveredMonths.length,
    12,
  );
  state = applyCommand(state, {
    id: "statement",
    expectedRevision: state.revision,
    type: "reconcile",
    payload: {
      accountId: "business-a.bank",
      through: "2026-03-31",
      endingBalance: "1001",
      entryIds: ["uncleared.business"],
      recordedAt: "2026-04-01T00:00:00.000Z",
    },
  });
  let coverage = reconciliationCoverage(state, 2026, "business-a").find(
    (c) => c.accountId === "business-a.bank",
  )!;
  assert.equal(coverage.uncoveredMonths.length, 9);
  assert.equal(coverage.outstandingEntryIds.length, 0);
  state = applyCommand(state, {
    id: "reopen",
    expectedRevision: state.revision,
    type: "reconciliation-reopen",
    payload: {
      reconciliationId: "statement",
      reason: "Synthetic correction",
      recordedAt: "2026-04-02T00:00:00.000Z",
    },
  });
  coverage = reconciliationCoverage(state, 2026, "business-a").find(
    (c) => c.accountId === "business-a.bank",
  )!;
  assert.equal(coverage.uncoveredMonths.length, 12);
  assert.equal(coverage.outstandingEntryIds.length, 1);
  const result = await buildYearEndPackage(state, 2026);
  assert.equal(
    result.review.some((r) => r.kind === "missing ownership"),
    true,
  );
  assert.equal(
    result.review.some((r) => r.kind === "reconciliation"),
    true,
  );
  assert.equal(
    result.review.some((r) => r.kind === "evidence" && r.sourceId === "uncleared"),
    true,
  );
});
test("zero-business packages are standalone, year validation is strict and TAR filenames cannot escape", async () => {
  const state = initial(0);
  assert.deepEqual(businessReports(state), []);
  assert.deepEqual(ownerStatements(state), []);
  const result = await buildYearEndPackage(state, 2026);
  assert.equal(result.reports.length, 0);
  assert.equal(readTar(result.archive).has("README.txt"), true);
  for (const year of [0, 10000, 2026.1, NaN])
    await assert.rejects(buildYearEndPackage(state, year));
  await assert.rejects(buildYearEndPackage(state, 2026, "absent"));
  assert.throws(() => tarArchive([{ name: "../escape", content: "" }]));
  assert.throws(() =>
    tarArchive([
      { name: "same", content: "a" },
      { name: "same", content: "b" },
    ]),
  );
  assert.equal(
    readTar(tarArchive([{ name: "utf8.txt", content: "Synthetic café — 1.01" }])).get("utf8.txt"),
    "Synthetic café — 1.01",
  );
});

test("current snapshots preserve empty business finance history", async () => {
  const source = JSON.parse(await readFile("test/fixtures/current-state.json", "utf8"));
  assert.deepEqual(source.voids, []);
  const state = validateState(source);
  assert.deepEqual(businessFinanceData(state), { loans: [], advances: [], repayments: [] });
  assert.deepEqual(validateState(state), state);
});

test("unresolved prior-year documents and undated bank rows retain scoped package evidence", async () => {
  let state = initial();
  for (const bookId of ["business-a", "business-b"]) {
    state = applyCommand(state, {
      id: `intake-${bookId}`,
      expectedRevision: state.revision,
      type: "workspace-change",
      payload: {
        kind: "intake",
        value: {
          id: `inbox-${bookId}`,
          title: "Unresolved prior-year source",
          transactionIds: [],
          text: "Synthetic only",
          kind: "expense",
          bookId,
          personId: "",
          status: "new",
          recordedAt: "2025-12-20T00:00:00.000Z",
          documents: [
            {
              id: `document-${bookId}`,
              name: `prior-${bookId}.pdf`,
              type: "application/pdf",
              size: 10,
              sha256: "a".repeat(64),
              location: "server",
              storageKey: `document-${bookId}`,
            },
          ],
        },
      },
    });
    const sourceText =
      "Date,Description,Amount,ID\n,Undated synthetic charge,-12.34,missing-date\n";
    state = applyCommand(state, {
      id: `import-${bookId}`,
      expectedRevision: state.revision,
      type: "import-file",
      payload: {
        accountId: `${bookId}.bank`,
        fileName: `undated-${bookId}.csv`,
        sourceText,
        sha256: createHash("sha256").update(sourceText).digest("hex"),
        recordedAt: "2026-04-01T00:00:00.000Z",
        mapping: {
          delimiter: ",",
          dateColumn: 0,
          descriptionColumn: 1,
          amountColumn: 2,
          increaseColumn: 2,
          decreaseColumn: 3,
          idColumn: 3,
          dateFormat: "iso",
          amountMode: "signed",
          sign: "increase-positive",
        },
      },
    });
  }
  assert.deepEqual(validateState(state), state);
  const result = await buildYearEndPackage(state, 2026, "business-a");
  assert.ok(
    result.review.some((r) => r.kind === "document review" && r.sourceId === "inbox-business-a"),
  );
  assert.ok(result.review.some((r) => r.kind === "import rejected"));
  const prior = result.evidence.find((r) => r.sourceId === "inbox-business-a")!;
  assert.equal(prior.filename, "prior-business-a.pdf");
  assert.equal(prior.sha256, "a".repeat(64));
  assert.equal(prior.currentLink, "/api/documents/document-business-a");
  const bank = result.evidence.find((r) => r.filename === "undated-business-a.csv")!;
  assert.equal(bank.sha256, state.imports[0]!.sha256);
  assert.equal(bank.status, "rejected");
  assert.equal(
    result.evidence.some((r) => /business-b/.test(r.filename)),
    false,
  );
  assert.equal(
    result.review.some((r) => r.bookId === "business-b"),
    false,
  );
  assert.match(
    result.files.find((f) => f.name === "evidence-manifest.csv")!.content,
    /prior-business-a.pdf/,
  );
  assert.match(
    result.files.find((f) => f.name === "evidence-manifest.csv")!.content,
    /undated-business-a.csv/,
  );
});

test("reopened and rematched bank rows preserve historical year-end evidence", async () => {
  let state = initial();
  const purchase = (id: string, date: string) => {
    state = applyCommand(state, {
      id,
      expectedRevision: state.revision,
      type: "purchase",
      payload: {
        bookId: "business-a",
        date,
        payee: "Synthetic supplier",
        total: "100",
        businessPercent: "100",
        category: "Supplies",
        fundingAccountId: "business-a.bank",
        memo: "",
      },
    });
  };
  purchase("prior-year-expense", "2026-12-31");
  purchase("next-year-expense", "2027-01-01");
  const sourceText =
    "Date,Description,Amount,ID\n2027-01-01,Synthetic supplier,-100,cross-year-source\n";
  state = applyCommand(state, {
    id: "cross-year-batch",
    expectedRevision: state.revision,
    type: "import-file",
    payload: {
      accountId: "business-a.bank",
      fileName: "cross-year-bank.csv",
      sourceText,
      sha256: createHash("sha256").update(sourceText).digest("hex"),
      recordedAt: "2027-01-02T00:00:00.000Z",
      mapping: {
        delimiter: ",",
        dateColumn: 0,
        descriptionColumn: 1,
        amountColumn: 2,
        increaseColumn: 2,
        decreaseColumn: 3,
        idColumn: 3,
        dateFormat: "iso",
        amountMode: "signed",
        sign: "increase-positive",
      },
    },
  });
  const entry = (recordId: string) =>
    state.entries.find((e) => e.linkId === recordId && e.bookId === "business-a")!.id;
  const review = (
    action:
      | { rowIndex: number; action: "match"; entryId: string }
      | { rowIndex: number; action: "reopen"; reason: string },
  ) => {
    state = applyCommand(state, {
      id: `review-${state.revision}`,
      expectedRevision: state.revision,
      type: "import-review",
      payload: {
        batchId: "cross-year-batch",
        actions: [action],
        recordedAt: "2027-01-02T00:00:00.000Z",
      },
    });
  };
  const evidence = async (year: number, book = "business-a") =>
    (await buildYearEndPackage(state, year, book)).evidence;
  review({ rowIndex: 1, action: "match", entryId: entry("prior-year-expense") });
  assert.equal(
    (await evidence(2026)).find((r) => r.recordId === "prior-year-expense")!.status,
    "linked",
  );
  review({ rowIndex: 1, action: "reopen", reason: "Recheck source association" });
  for (const rematch of [false, true]) {
    if (rematch) review({ rowIndex: 1, action: "match", entryId: entry("next-year-expense") });
    const rows = await evidence(2026),
      source = rows.find((r) => r.recordId === "prior-year-expense")!;
    assert.equal(source.sourceId, "cross-year-source");
    assert.equal(source.filename, "cross-year-bank.csv");
    assert.equal(source.sha256, state.imports[0]!.sha256);
    assert.equal(source.status, `${rematch ? "linked" : "pending"}; historical record link`);
    assert.equal(
      rows.some((r) => r.recordId === "prior-year-expense" && r.status === "no linked evidence"),
      false,
    );
    assert.equal(
      (await evidence(2026, "business-b")).some((r) => r.filename === "cross-year-bank.csv"),
      false,
    );
  }
  assert.equal(
    (await evidence(2027)).find((r) => r.recordId === "next-year-expense")!.status,
    "linked",
  );
  assert.deepEqual(validateState(state), state);
});

test("business loan advances and repayments with boundary-length memos remain voidable", () => {
  for (const length of [194, 195, 200]) {
    let state = finance(initial(), "business-loan", loan);
    const balances = [
      accountBalance(state, loan.lenderAccountId),
      accountBalance(state, loan.borrowerAccountId),
    ];
    state = finance(state, "business-loan-advance", { ...advance, memo: "a".repeat(length) });
    state = finance(state, "business-loan-repayment", { ...repayment, memo: "r".repeat(length) });
    state = voidRecord(state, repayment.id);
    state = voidRecord(state, advance.id);
    assert.deepEqual(
      [accountBalance(state, loan.lenderAccountId), accountBalance(state, loan.borrowerAccountId)],
      balances,
    );
    assert.ok(state.entries.every((e) => e.memo.length <= 200));
    assert.deepEqual(validateState(state), state);
  }
});

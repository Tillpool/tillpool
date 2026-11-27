import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createState,
  applyCommand,
  validateState,
  type Command,
  type State,
} from "../src/shared/domain.js";
import {
  transactionRecords,
  transactionCategories,
  filterTransactions,
  transactionsCsv,
  transactionEffects,
  transactionEffectTotals,
  type TransactionSort,
} from "../src/shared/transactions.js";
import { parseCsv } from "../src/shared/csv.js";
import type { PortfolioCommand, PortfolioValues } from "../src/shared/portfolio.js";

function fixture() {
  let s = createState(
    {
      name: "Transaction browser",

      mainBalance: "1000",
      mainCardBalance: "0",
      people: ["Alex"],
      businesses: Array.from({ length: 4 }, (_, i) => ({
        name: `Business ${i + 1}`,
        owner: "Alex",
        balance: "1000",
        cardBalance: "0",
      })),
    },
    "browse",
    "2026-01-01T00:00:00.000Z",
  );
  const apply = (command: Omit<Command, "expectedRevision">) => {
    s = applyCommand(s, { ...command, expectedRevision: s.revision } as Command);
  };
  apply({
    id: "purchase",
    type: "purchase",
    payload: {
      bookId: "business-4",
      date: "2026-10-02",
      payee: "Hosting",
      memo: "Annual web service",
      total: "80.01",
      businessPercent: "75",
      category: "Software subscriptions",
      fundingAccountId: "household.bank",
    },
  } as Omit<Command, "expectedRevision">);
  apply({
    id: "repayment",
    type: "repayment",
    payload: {
      purchaseId: "purchase",
      date: "2026-10-03",
      amount: "20",
      destinationAccountId: "household.bank",
    },
  } as Omit<Command, "expectedRevision">);
  apply({
    id: "income",
    type: "income",
    payload: {
      bookId: "business-a",
      date: "2026-10-01",
      payer: "=SUM(1,2)",
      memo: "Project alpha",
      reference: "invoice-123",
      gross: "100.01",
      fees: "2.01",
      destinationAccountId: "business-a.bank",
      category: "Services",
      channel: "Client invoice",
    },
  } as Omit<Command, "expectedRevision">);
  apply({
    id: "personal",
    type: "personal-expense",
    payload: {
      date: "2026-10-04",
      amount: "30",
      payee: "Grocer",
      memo: "weekly",
      category: "Other personal expense",
      fundingAccountId: "household.card",
    },
  } as Omit<Command, "expectedRevision">);
  apply({
    id: "pay",
    type: "household-income",
    payload: {
      date: "2026-10-04",
      amount: "200",
      payer: "Employer",
      category: "Take-home pay",
      recipient: "person-1",
      reference: "pay-123",
      memo: "",
      destinationAccountId: "household.bank",
    },
  } as Omit<Command, "expectedRevision">);
  apply({
    id: "transfer",
    type: "transfer",
    payload: {
      bookId: "household",
      date: "2026-10-05",
      amount: "30",
      type: "card-payment",
      memo: "Pay card",
    },
  } as Omit<Command, "expectedRevision">);
  return s;
}
function portfolio<K extends keyof PortfolioValues>(s: State, kind: K, value: PortfolioValues[K]) {
  return applyCommand(s, {
    id: value.id,
    expectedRevision: s.revision,
    type: "portfolio-change",
    payload: { kind, value },
  } as PortfolioCommand);
}
test("transaction browser groups operations once and matches both books and actual account postings", () => {
  const s = fixture(),
    before = structuredClone(s),
    rows = transactionRecords(s);
  assert.equal(rows.length, 6);
  assert.equal(rows.filter((r) => r.id === "purchase").length, 1);
  assert.deepEqual(rows.find((r) => r.id === "purchase")?.bookIds.sort(), [
    "business-4",
    "household",
  ]);
  assert.deepEqual(
    filterTransactions(s, rows, { account: "household.bank" }).map((r) => r.id),
    ["transfer", "pay", "repayment", "purchase"],
  );
  assert.deepEqual(
    filterTransactions(s, rows, { account: "business-4.bank" }).map((r) => r.id),
    ["repayment"],
  );
  assert.deepEqual(
    filterTransactions(s, rows, { book: "business-4", account: "household.bank" }).map((r) => r.id),
    ["repayment", "purchase"],
  );
  assert.deepEqual(
    filterTransactions(s, rows, { book: "business-4", type: "expense" }).map((r) => r.id),
    ["purchase"],
  );
  assert.equal(rows.find((r) => r.id === "income")?.cents, "10001");
  assert.deepEqual(s, before);
});

test("filtered totals use actual book effects, including fees and cross-book funding", () => {
  const s = fixture(),
    rows = transactionRecords(s),
    before = structuredClone(s);
  const all = transactionEffects(s, rows);
  assert.deepEqual(all.get("income"), { income: 10001n, expense: 201n, bank: 9800n, account: 0n });
  assert.deepEqual(all.get("purchase"), { income: 0n, expense: 8001n, bank: -8001n, account: 0n });
  assert.deepEqual(all.get("repayment"), { income: 0n, expense: 0n, bank: 0n, account: 0n });
  assert.deepEqual(all.get("transfer"), { income: 0n, expense: 0n, bank: -3000n, account: 0n });
  assert.deepEqual(transactionEffectTotals(all), {
    income: 30001n,
    expense: 11202n,
    bank: 18799n,
    account: 0n,
  });
  const scope = { book: "business-4", account: "household.bank" };
  const business = transactionEffects(s, filterTransactions(s, rows, scope), scope);
  assert.deepEqual(business.get("purchase"), {
    income: 0n,
    expense: 6001n,
    bank: 0n,
    account: -8001n,
  });
  assert.deepEqual(business.get("repayment"), {
    income: 0n,
    expense: 0n,
    bank: -2000n,
    account: 2000n,
  });
  assert.deepEqual(transactionEffectTotals(business), {
    income: 0n,
    expense: 6001n,
    bank: -2000n,
    account: -6001n,
  });
  assert.equal(transactionEffects(s, rows, { book: "household" }).get("purchase")!.expense, 2000n);
  const accountOnly = filterTransactions(s, rows, { account: "business-a.bank" });
  assert.deepEqual(
    transactionEffectTotals(transactionEffects(s, accountOnly, { account: "business-a.bank" })),
    { income: 10001n, expense: 201n, bank: 9800n, account: 9800n },
  );
  assert.deepEqual(s, before);
});

test("card changes distinguish purchases, payments, refunds and voided records", () => {
  let s = fixture();
  s = applyCommand(s, {
    id: "card-refund",
    expectedRevision: s.revision,
    type: "finance-change",
    payload: {
      kind: "refund",
      value: {
        id: "card-refund",
        targetId: "personal",
        date: "2026-10-06",
        amount: "10",
        accountId: "household.card",
        reason: "Synthetic return",
      },
    },
  });
  let rows = filterTransactions(s, transactionRecords(s), { account: "household.card" });
  let effects = transactionEffects(s, rows, { account: "household.card" });
  assert.equal(effects.get("personal")!.account, 3000n);
  assert.equal(effects.get("transfer")!.account, -3000n);
  assert.deepEqual(effects.get("card-refund"), {
    income: 0n,
    expense: -1000n,
    bank: 0n,
    account: -1000n,
  });
  assert.deepEqual(transactionEffectTotals(effects), {
    income: 0n,
    expense: 2000n,
    bank: -3000n,
    account: -1000n,
  });
  s = applyCommand(s, {
    id: "void-refund",
    expectedRevision: s.revision,
    type: "void",
    payload: {
      targetId: "card-refund",
      reason: "Synthetic correction",
      recordedAt: "2026-10-24T12:00:00.000Z",
    },
  });
  rows = filterTransactions(s, transactionRecords(s), {
    account: "household.card",
    activity: "all",
  });
  effects = transactionEffects(s, rows, { account: "household.card" });
  assert.deepEqual(effects.get("card-refund"), { income: 0n, expense: 0n, bank: 0n, account: 0n });
  assert.deepEqual(transactionEffectTotals(effects), {
    income: 0n,
    expense: 3000n,
    bank: -3000n,
    account: 0n,
  });
  const voidedOnly = filterTransactions(s, transactionRecords(s), { activity: "voided" });
  assert.deepEqual(transactionEffectTotals(transactionEffects(s, voidedOnly)), {
    income: 0n,
    expense: 0n,
    bank: 0n,
    account: 0n,
  });
  assert.deepEqual(validateState(s), s);
});

test("bank transfers have no income or spending and cancel only inside the selected scope", () => {
  let s = fixture();
  s = applyCommand(s, {
    id: "owner-transfer",
    expectedRevision: s.revision,
    type: "transfer",
    payload: {
      bookId: "business-4",
      type: "owner-funding",
      date: "2026-10-06",
      amount: "19.03",
      memo: "Synthetic funding",
    },
  });
  const rows = filterTransactions(s, transactionRecords(s), { record: "owner-transfer" });
  assert.deepEqual(transactionEffectTotals(transactionEffects(s, rows)), {
    income: 0n,
    expense: 0n,
    bank: 0n,
    account: 0n,
  });
  assert.deepEqual(
    transactionEffectTotals(
      transactionEffects(s, rows, { book: "business-4", account: "household.bank" }),
    ),
    { income: 0n, expense: 0n, bank: 1903n, account: -1903n },
  );
  assert.deepEqual(
    transactionEffectTotals(
      transactionEffects(s, rows, { book: "household", account: "business-4.bank" }),
    ),
    { income: 0n, expense: 0n, bank: -1903n, account: 1903n },
  );
});

test("refund CSV amounts stay numeric while source text remains formula-safe", () => {
  let s = fixture();
  s = applyCommand(s, {
    id: "income-return",
    expectedRevision: s.revision,
    type: "finance-change",
    payload: {
      kind: "refund",
      value: {
        id: "income-return",
        targetId: "income",
        date: "2026-10-07",
        amount: "20.01",
        accountId: "business-a.bank",
        reason: "-Corrected receipt, with refund",
      },
    },
  });
  const scope = { book: "business-a", account: "business-a.bank" };
  const matches = filterTransactions(s, transactionRecords(s), { ...scope, type: "income" });
  const csv = parseCsv(transactionsCsv(s, matches, scope), ",");
  const columns = csv[0]!,
    row = (id: string) =>
      Object.fromEntries(csv.find((r) => r[0] === id)!.map((v, i) => [columns[i]!, v]));
  const refund = row("income-return"),
    original = row("income");
  assert.equal(refund["Amount USD (gross / total)"], "-20.01");
  assert.equal(refund["Income effect USD"], "-20.01");
  assert.equal(refund["Net bank change USD"], "-20.01");
  assert.equal(refund["Selected account change USD"], "-20.01");
  assert.equal(refund.Description, "'=SUM(1,2)");
  assert.equal(refund.Memo, "'-Corrected receipt, with refund");
  assert.equal(refund["Effect book scope"], "Business 1");
  assert.equal(refund["Selected account ID"], "business-a.bank");
  assert.equal(original["Amount USD (gross / total)"], "100.01");
  assert.equal(original["Expense effect USD"], "2.01");
  assert.equal(original["Net bank change USD"], "98.00");
  assert.equal(csv.length, 3);
  assert.ok(csv.every((row) => row.length === 18));
});

test("totals and CSV exports cover every match beyond a displayed page", () => {
  let s = fixture();
  for (let i = 0; i < 55; i++)
    s = applyCommand(s, {
      id: `cent-${i}`,
      expectedRevision: s.revision,
      type: "personal-expense",
      payload: {
        date: "2026-10-08",
        amount: "0.01",
        payee: "Synthetic cent",
        category: "Other personal expense",
        memo: "",
        fundingAccountId: "household.bank",
      },
    });
  const rows = filterTransactions(s, transactionRecords(s), {
    search: "Synthetic cent",
    account: "household.bank",
  });
  const totals = transactionEffectTotals(
    transactionEffects(s, rows, { account: "household.bank" }),
  );
  assert.equal(rows.length, 55);
  assert.equal(totals.expense, 55n);
  assert.equal(totals.account, -55n);
  assert.equal(parseCsv(transactionsCsv(s, rows, { account: "household.bank" }), ",").length, 56);
  assert.deepEqual(transactionEffectTotals(transactionEffects(s, [])), {
    income: 0n,
    expense: 0n,
    bank: 0n,
    account: 0n,
  });
});
test("transaction filters combine dates, categories, text and status with stable numeric sorting", () => {
  let s = fixture();
  s = applyCommand(s, {
    id: "void-personal",
    expectedRevision: s.revision,
    type: "void",
    payload: { targetId: "personal", reason: "Duplicate", recordedAt: "2026-10-20T12:00:00.000Z" },
  });
  const rows = transactionRecords(s);
  assert.equal(rows.length, 6);
  assert.equal(filterTransactions(s, rows, {}).length, 5);
  assert.deepEqual(
    filterTransactions(s, rows, { activity: "voided" }).map((r) => r.id),
    ["personal"],
  );
  assert.deepEqual(
    filterTransactions(s, rows, {
      from: "2026-10-02",
      through: "2026-10-03",
      category: "Software subscriptions",
      search: "WEB",
    }).map((r) => r.id),
    ["purchase"],
  );
  assert.deepEqual(
    filterTransactions(s, rows, { search: "invoice-123" }).map((r) => r.id),
    ["income"],
  );
  assert.deepEqual(
    filterTransactions(s, rows, { sort: "amount-asc" }).map((r) => r.id),
    ["repayment", "transfer", "purchase", "income", "pay"],
  );
  assert.deepEqual(
    filterTransactions(s, rows, { record: "personal", activity: "all" }).map((r) => r.id),
    ["personal"],
  );
  assert.equal(filterTransactions(s, rows, { account: "missing" }).length, 0);
});
test("search and CSV use current account labels across revisions without changing ledger effects", () => {
  const original = fixture(),
    rows = transactionRecords(original),
    renamed = applyCommand(original, {
      id: "rename-checking",
      expectedRevision: original.revision,
      type: "account-rename",
      payload: {
        accountId: "household.bank",
        name: '=Reserve, "cash"',
        recordedAt: "2026-10-20T12:00:00.000Z",
      },
    }),
    before = structuredClone(renamed),
    scope = { book: "household", account: "household.bank" };
  assert.deepEqual(
    filterTransactions(renamed, rows, { search: "RESERVE" }).map((r) => r.id),
    ["transfer", "pay", "repayment", "purchase"],
  );
  assert.equal(filterTransactions(original, rows, { search: "reserve" }).length, 0);
  assert.deepEqual(
    filterTransactions(renamed, rows, { search: "Business 4" }).map((r) => r.id),
    ["repayment", "purchase"],
  );
  assert.ok(
    filterTransactions(renamed, rows, { search: "Operating expenses" }).some(
      (r) => r.id === "purchase",
    ),
  );
  const csv = parseCsv(transactionsCsv(renamed, rows, scope), ","),
    purchase = Object.fromEntries(
      csv.find((r) => r[0] === "purchase")!.map((value, i) => [csv[0]![i]!, value]),
    );
  assert.equal(purchase.Books, "Transaction browser · Business 4");
  assert.equal(purchase.Accounts, '\'=Reserve, "cash"');
  assert.equal(purchase["Selected account name"], '\'=Reserve, "cash"');
  assert.equal(purchase["Amount USD (gross / total)"], "80.01");
  assert.equal(purchase["Expense effect USD"], "20.00");
  assert.equal(purchase["Net bank change USD"], "-80.01");
  assert.equal(purchase["Selected account change USD"], "-80.01");
  assert.deepEqual(
    transactionEffects(renamed, rows, scope),
    transactionEffects(original, rows, scope),
  );
  assert.deepEqual(transactionRecords(renamed), rows);
  assert.deepEqual(renamed, before);
  assert.deepEqual(validateState(renamed), renamed);
});
test("voided repayments retain their purchase label and audit order without hiding the purchase", () => {
  const original = fixture(),
    corrected = applyCommand(original, {
      id: "void-repayment",
      expectedRevision: original.revision,
      type: "void",
      payload: {
        targetId: "repayment",
        reason: "Synthetic correction",
        recordedAt: "2026-10-20T12:00:00.000Z",
      },
    }),
    rows = transactionRecords(corrected),
    voided = filterTransactions(corrected, rows, { activity: "voided" });
  assert.equal(rows.length, 6);
  assert.deepEqual(
    voided.map((r) => r.id),
    ["repayment"],
  );
  assert.equal(voided[0]!.description, "Hosting");
  assert.equal(voided[0]!.reference, "purchase");
  assert.equal(
    voided[0]!.saved,
    transactionRecords(original).find((r) => r.id === "repayment")!.saved,
  );
  assert.ok(filterTransactions(corrected, rows, {}).some((r) => r.id === "purchase"));
  assert.equal(transactionRecords(original).find((r) => r.id === "repayment")!.voided, false);
  assert.deepEqual(transactionEffectTotals(transactionEffects(corrected, voided)), {
    income: 0n,
    expense: 0n,
    bank: 0n,
    account: 0n,
  });
  const csv = parseCsv(transactionsCsv(corrected, voided), ",");
  assert.equal(csv[1]![3], "Hosting");
  assert.equal(csv[1]![8], "Voided");
  assert.deepEqual(validateState(corrected), corrected);
});
test("all transaction sorts keep exact signed cents and deterministic ties without reordering input", () => {
  const state = fixture(),
    template = transactionRecords(state)[0]!,
    rows = [
      { ...template, id: "large", cents: "9007199254740993", saved: 0, description: "Alpha" },
      { ...template, id: "small", cents: "9007199254740992", saved: 1, description: "Beta" },
      { ...template, id: "refund-b", cents: "-1", saved: 2, description: "Refund" },
      { ...template, id: "refund-a", cents: "-1", saved: 2, description: "Refund" },
      { ...template, id: "zero", cents: "0", saved: 3, description: "Zero" },
    ],
    before = structuredClone(rows),
    saved = ["zero", "refund-a", "refund-b", "small", "large"],
    expected: Record<TransactionSort, string[]> = {
      "amount-asc": ["refund-a", "refund-b", "zero", "small", "large"],
      "amount-desc": ["large", "small", "zero", "refund-a", "refund-b"],
      description: ["large", "small", "refund-a", "refund-b", "zero"],
      "saved-desc": saved,
      "date-asc": saved,
      "date-desc": saved,
    };
  for (const sort of Object.keys(expected) as TransactionSort[])
    assert.deepEqual(
      filterTransactions(state, rows, { sort }).map((r) => r.id),
      expected[sort],
    );
  assert.deepEqual(rows, before);
});
test("shared expenses, owner movements, settlements and interbook repayments are browsable", () => {
  let s = fixture();
  s = portfolio(s, "owner", { id: "alex", name: "Alex", personId: "person-1", archived: false });
  s = portfolio(s, "owner-movement", {
    id: "owner-payment",
    bookId: "business-4",
    ownerId: "alex",
    date: "2026-10-06",
    kind: "contribution",
    amount: "40.01",
    accountId: "business-4.bank",
    householdAccountId: "household.bank",
    memo: "Capital",
  });
  s = portfolio(s, "shared-expense", {
    id: "shared",
    date: "2026-10-07",
    payee: "Shared provider",
    fundingAccountId: "household.bank",
    total: "60.01",
    memo: "Shared invoice",
    allocations: [
      { bookId: "business-a", amount: "30", category: "Software subscriptions" },
      { bookId: "business-4", amount: "30.01", category: "Software subscriptions" },
    ],
  });
  s = portfolio(s, "interbook-payment", {
    id: "shared-repayment",
    expenseId: "shared",
    bookId: "business-4",
    date: "2026-10-08",
    amount: "10",
    fromAccountId: "business-4.bank",
    toAccountId: "household.bank",
    memo: "Partial",
  });
  s = portfolio(s, "settlement", {
    id: "settlement",
    bookId: "business-b",
    date: "2026-10-09",
    payer: "Marketplace",
    reference: "batch-1",
    category: "Sales",
    gross: "200",
    refunds: "10",
    fees: "5",
    reserveHeld: "0",
    reserveReleased: "0",
    net: "185",
    accountId: "business-b.bank",
    memo: "Payout",
  });
  const rows = transactionRecords(s);
  assert.equal(rows.length, 10);
  assert.equal(rows.find((r) => r.id === "shared")?.cents, "6001");
  assert.equal(rows.find((r) => r.id === "owner-payment")?.type, "owner");
  assert.equal(rows.find((r) => r.id === "settlement")?.cents, "20000");
  assert.deepEqual(
    filterTransactions(s, rows, { book: "business-4", type: "repayment" }).map((r) => r.id),
    ["shared-repayment", "repayment"],
  );
});
test("filtered transaction CSV exports full matches and neutralizes spreadsheet formulas", () => {
  const s = fixture(),
    rows = filterTransactions(s, transactionRecords(s), { type: "income", search: "invoice-123" });
  const csv = transactionsCsv(s, rows);
  assert.match(csv, /"'=SUM\(1,2\)"/);
  assert.match(csv, /"100.01"/);
  assert.match(csv, /"invoice-123"/);
  assert.doesNotMatch(csv, /Hosting/);
  assert.equal(csv.split("\r\n").length, 3);
});

function categoryFixture() {
  let s = fixture();
  const expenses = [
    {
      id: "mixed",
      fundingAccountId: "household.bank",
      total: "60.01",
      allocations: [
        { bookId: "business-a", amount: "30", category: "Software" },
        { bookId: "business-4", amount: "30.01", category: "Advertising" },
      ],
    },
    {
      id: "literal",
      fundingAccountId: "business-b.bank",
      total: "0.01",
      allocations: [{ bookId: "business-4", amount: "0.01", category: "Software · Advertising" }],
    },
    {
      id: "same-category",
      fundingAccountId: "household.bank",
      total: "20.02",
      allocations: [
        { bookId: "business-a", amount: "10.01", category: "Software" },
        { bookId: "business-4", amount: "10.01", category: "Software" },
      ],
    },
    {
      id: "funding-allocation",
      fundingAccountId: "household.bank",
      total: "5.03",
      allocations: [
        { bookId: "household", amount: "2.01", category: "Home" },
        { bookId: "business-4", amount: "3.02", category: "Advertising" },
      ],
    },
  ];
  for (const expense of expenses)
    s = portfolio(s, "shared-expense", {
      ...expense,
      date: "2026-10-07",
      payee: `Provider ${expense.id}`,
      memo: "",
    });
  return s;
}

test("shared categories match atomic allocations in all books and the selected book only", () => {
  const s = categoryFixture(),
    before = structuredClone(s),
    rows = transactionRecords(s);
  const matches = (record: string, category: string, book?: string) =>
    filterTransactions(s, rows, { record, category, book }).map((r) => r.id);
  for (const book of [undefined, "all", "business-a"])
    assert.deepEqual(matches("mixed", "Software", book), ["mixed"]);
  assert.deepEqual(matches("mixed", "Advertising", "business-4"), ["mixed"]);
  assert.deepEqual(matches("mixed", "Software", "business-4"), []);
  assert.deepEqual(matches("mixed", "Advertising", "business-a"), []);
  assert.deepEqual(matches("mixed", "Software", "household"), []);
  assert.deepEqual(matches("mixed", "Advertising", "household"), []);
  assert.deepEqual(matches("mixed", "Software · Advertising"), []);
  assert.deepEqual(matches("literal", "Software · Advertising"), ["literal"]);
  assert.deepEqual(matches("literal", "Software · Advertising", "business-4"), ["literal"]);
  assert.deepEqual(matches("literal", "Software · Advertising", "business-b"), []);
  assert.deepEqual(matches("literal", "Software"), []);
  assert.deepEqual(matches("literal", "Advertising"), []);
  assert.deepEqual(matches("same-category", "Software", "business-a"), ["same-category"]);
  assert.deepEqual(matches("same-category", "Software", "business-4"), ["same-category"]);
  assert.deepEqual(matches("funding-allocation", "Home", "household"), ["funding-allocation"]);
  assert.deepEqual(matches("funding-allocation", "Advertising", "household"), []);
  assert.deepEqual(matches("funding-allocation", "Home", "business-4"), []);
  for (const book of [undefined, "all", "business-4"])
    assert.deepEqual(matches("purchase", "Software subscriptions", book), ["purchase"]);
  assert.deepEqual(matches("purchase", "Software subscriptions", "household"), []);
  assert.deepEqual(matches("purchase", "Other personal expense", "household"), ["purchase"]);
  assert.deepEqual(
    filterTransactions(s, rows, {
      book: "business-4",
      account: "household.bank",
      category: "Advertising",
    })
      .map((r) => r.id)
      .sort(),
    ["funding-allocation", "mixed"],
  );
  assert.equal(rows.length, 10);
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length);
  assert.deepEqual(s, before);
});

test("category choices preserve literal separators and follow shared allocation books", () => {
  const rows = transactionRecords(categoryFixture());
  const mixed = rows.find((r) => r.id === "mixed")!;
  assert.deepEqual(mixed.categoryAllocations, [
    { bookId: "business-a", category: "Software" },
    { bookId: "business-4", category: "Advertising" },
  ]);
  assert.deepEqual(transactionCategories(mixed), ["Software", "Advertising"]);
  assert.deepEqual(transactionCategories(mixed, "all"), ["Software", "Advertising"]);
  assert.deepEqual(transactionCategories(mixed, "business-4"), ["Advertising"]);
  assert.deepEqual(transactionCategories(mixed, "household"), []);
  assert.deepEqual(transactionCategories(rows.find((r) => r.id === "literal")!), [
    "Software · Advertising",
  ]);
  assert.deepEqual(transactionCategories(rows.find((r) => r.id === "same-category")!), [
    "Software",
  ]);
  assert.deepEqual(transactionCategories(rows.find((r) => r.id === "transfer")!), []);
});

test("category-filtered CSV keeps one full payment and every displayed allocation category", () => {
  const s = categoryFixture(),
    rows = transactionRecords(s);
  for (const [category, book, id, cents, display, dollars] of [
    ["Software", "business-a", "mixed", "6001", "Software · Advertising", "60.01"],
    ["Software · Advertising", "business-4", "literal", "1", "Software · Advertising", "0.01"],
    ["Software", "business-4", "same-category", "2002", "Software", "20.02"],
  ]) {
    const matches = filterTransactions(s, rows, { category, book, record: id });
    assert.equal(matches.length, 1);
    assert.equal(matches[0]?.cents, cents);
    assert.equal(matches[0]?.category, display);
    const csv = transactionsCsv(s, matches);
    assert.equal(csv.split("\r\n").length, 3);
    assert.ok(csv.includes(`"${id}"`));
    assert.ok(csv.includes(`"${display}"`));
    assert.ok(csv.includes(`"${dollars}"`));
  }
});

test("owner movements expose resolved owner names in search and CSV after archival", () => {
  let s = fixture();
  const owner = {
    id: "6ba7b810-9dad-41d1-80b4-00c04fd430c8",
    name: "Jordan Rivera",
    personId: "person-1",
    archived: false,
  };
  s = portfolio(s, "owner", owner);
  for (const kind of ["contribution", "loan-in"] as const)
    s = portfolio(s, "owner-movement", {
      id: `movement-${kind}`,
      bookId: "business-4",
      ownerId: owner.id,
      date: "2026-10-06",
      kind,
      amount: "40.01",
      accountId: "business-4.bank",
      householdAccountId: "household.bank",
      memo: "",
    });
  assert.equal(
    transactionRecords(s).find((r) => r.id === "movement-contribution")?.description,
    "Jordan Rivera · contribution",
  );
  s = applyCommand(s, {
    id: "archive-owner",
    expectedRevision: s.revision,
    type: "portfolio-change",
    payload: { kind: "owner", value: { ...owner, name: "Jordan Morgan", archived: true } },
  });
  const before = structuredClone(s),
    rows = transactionRecords(s),
    matches = filterTransactions(s, rows, { type: "owner", search: "JORDAN MORGAN" });
  assert.equal(rows.length, 8);
  assert.equal(matches.length, 2);
  assert.equal(new Set(matches.map((r) => r.id)).size, 2);
  for (const row of matches) {
    assert.equal(row.reference, owner.id);
    assert.equal(row.cents, "4001");
    assert.deepEqual(row.bookIds.sort(), ["business-4", "household"]);
    assert.equal(row.description, `Jordan Morgan · ${row.id.slice(9).replaceAll("-", " ")}`);
  }
  assert.equal(filterTransactions(s, rows, { type: "owner", search: owner.id }).length, 2);
  assert.equal(filterTransactions(s, rows, { type: "owner", search: "loan in" }).length, 1);
  const csv = transactionsCsv(s, matches);
  assert.match(csv, /"Jordan Morgan · contribution"/);
  assert.match(csv, /"Jordan Morgan · loan in"/);
  assert.ok(csv.includes(`"${owner.id}"`));
  assert.match(csv, /"movement-contribution"/);
  assert.match(csv, /"movement-loan-in"/);
  assert.equal(csv.split("\r\n").length, 4);
  assert.deepEqual(s, before);
});

test("mixed purchases and returns appear in their household budget's category activity", async () => {
  const { categorySpend } = await import("../src/shared/planning-finance.js");
  for (const fundingAccountId of ["household.bank", "business-4.bank"]) {
    let state = fixture();
    const apply = (command: Omit<Command, "expectedRevision">) => {
      state = applyCommand(state, { ...command, expectedRevision: state.revision } as Command);
    };
    apply({
      id: "mixed-budget-purchase",
      type: "purchase",
      payload: {
        bookId: "business-4",
        date: "2026-10-08",
        payee: "Mixed supplier",
        memo: "",
        total: "100",
        businessPercent: "60",
        category: "Supplies",
        fundingAccountId,
      },
    } as Omit<Command, "expectedRevision">);
    const rows = transactionRecords(state),
      purchase = rows.find((r) => r.id === "mixed-budget-purchase")!;
    assert.deepEqual(transactionCategories(purchase, "household"), ["Other personal expense"]);
    assert.deepEqual(transactionCategories(purchase, "business-4"), ["Supplies"]);
    assert.equal(categorySpend(state, "household", "Other personal expense", "2026-10"), 9000n);
    for (const [book, category] of [
      ["household", "Other personal expense"],
      ["business-4", "Supplies"],
    ]) {
      const activity = filterTransactions(state, rows, {
        book,
        category,
        record: purchase.id,
        type: "expense",
      });
      assert.deepEqual(
        activity.map((r) => r.id),
        [purchase.id],
      );
      assert.match(transactionsCsv(state, activity), /mixed-budget-purchase/);
    }
    assert.deepEqual(
      filterTransactions(state, rows, {
        book: "household",
        category: "Supplies",
        record: purchase.id,
      }),
      [],
    );
    apply({
      id: "mixed-budget-return",
      type: "finance-change",
      payload: {
        kind: "refund",
        value: {
          id: "mixed-budget-return",
          targetId: purchase.id,
          date: "2026-10-09",
          amount: "25",
          accountId: fundingAccountId,
          reason: "Synthetic return",
        },
      },
    } as Omit<Command, "expectedRevision">);
    const activity = filterTransactions(state, transactionRecords(state), {
      book: "household",
      category: "Other personal expense",
      type: "expense",
      search: "Mixed supplier",
    });
    assert.deepEqual(
      new Set(activity.map((r) => r.id)),
      new Set([purchase.id, "mixed-budget-return"]),
    );
    assert.equal(categorySpend(state, "household", "Other personal expense", "2026-10"), 8000n);
    assert.deepEqual(validateState(state), state);
    for (const [percent, book, expected] of [["100", "household", []]] as const) {
      apply({
        id: `one-sided-${percent}`,
        type: "purchase",
        payload: {
          bookId: "business-4",
          date: "2026-10-08",
          payee: "One-sided supplier",
          memo: "",
          total: "1",
          businessPercent: percent,
          category: "Supplies",
          fundingAccountId,
        },
      } as Omit<Command, "expectedRevision">);
      assert.deepEqual(
        transactionCategories(
          transactionRecords(state).find((r) => r.id === `one-sided-${percent}`)!,
          book,
        ),
        expected,
      );
    }
  }
});

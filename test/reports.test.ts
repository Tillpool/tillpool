import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  accountBalance,
  createState,
  purchaseOutstanding,
  applyCommand,
  validateState,
  validateRange,
  type Command,
} from "../src/shared/domain.js";
import { financialTotals, summaryCsv } from "../src/shared/reports.js";
const fixture = async () =>
  validateState(JSON.parse(await readFile("test/fixtures/current-state.json", "utf8")));
test("period movements use inclusive dates while end balances include earlier entries", async () => {
  let state = await fixture();
  state = applyCommand(state, {
    id: "november",
    expectedRevision: state.revision,
    type: "income",
    payload: {
      bookId: "business-b",
      date: "2026-11-01",
      payer: "Later",
      category: "Product sales",
      channel: "Physical sale",
      reference: "",
      memo: "",
      gross: "50",
      fees: "0",
      destinationAccountId: "business-b.bank",
    },
  });
  const october = { from: "2026-10-01", through: "2026-10-31" };
  const purchase = state.purchases[0]!;
  assert.equal(purchaseOutstanding(state, purchase, "2026-10-01"), 0n);
  assert.equal(purchaseOutstanding(state, purchase, "2026-10-31"), 5000n);
  state = applyCommand(state, {
    id: "november-repayment",
    expectedRevision: state.revision,
    type: "repayment",
    payload: {
      purchaseId: purchase.id,
      date: "2026-11-01",
      amount: "10",
      destinationAccountId: "household.bank",
    },
  });
  assert.equal(purchaseOutstanding(state, state.purchases[0]!, "2026-10-31"), 5000n);
  assert.equal(purchaseOutstanding(state, state.purchases[0]!), 4000n);

  assert.equal(accountBalance(state, "business-a.income", october), 12000n);
  assert.equal(accountBalance(state, "business-b.income", october), 0n);
  assert.equal(accountBalance(state, "business-b.bank", { through: october.through }), 0n);
  assert.equal(
    accountBalance(state, "business-b.income", { from: "2026-11-01", through: "2026-11-01" }),
    5000n,
  );
  assert.equal(accountBalance(state, "household.bank", { from: "2026-10-13" }), 1000n);
  assert.equal(accountBalance(state, "household.bank", { through: "2026-10-13" }), 30000n);
  assert.throws(() => validateRange({ from: "2026-11-01", through: "2026-10-31" }), /Start date/);
  assert.throws(() => validateRange({ from: "2026-02-30" }), /date/i);
});
test("a correction posted later restates its original period and CSV matches the ledger", async () => {
  const original = await fixture();
  const state = applyCommand(original, {
    id: "void-income",
    expectedRevision: original.revision,
    type: "void",
    payload: { targetId: "v2-income", reason: "Mistake", recordedAt: "2026-11-01T12:00:00.000Z" },
  });
  const range = { from: "2026-10-01", through: "2026-10-31" };
  assert.equal(accountBalance(state, "business-a.income", range), 0n);
  const csv = summaryCsv(state, range, "business-a");
  assert.equal(csv.split("\r\n").length, 3);
  assert.ok(csv.includes('"0.00","60.00","-60.00","-10.00","0.00","50.00"'));
  assert.ok(!csv.includes("Legacy shop"));
});
test("summary export escapes labels and formulas without changing exact signed amounts", async () => {
  const state = await fixture();
  state.books[1]!.name = ' =HYPERLINK("bad")';
  state.books[1]!.owner = 'Person, "One"\nOwner';
  const csv = summaryCsv(state, {}, "business-a");
  assert.ok(csv.includes('"\' =HYPERLINK(""bad"")"'));
  assert.ok(csv.includes('"Person, ""One""\nOwner"'));
  assert.ok(csv.includes('"120.00","65.00","55.00","105.00","0.00","50.00"'));
});
test("overview totals combine all four businesses and household with scoped refunds and reversals", () => {
  let state = createState(
    {
      name: "Synthetic overview",

      mainBalance: "1000",
      mainCardBalance: "0",
      openingDate: "2026-01-01",
      people: ["Alex"],
      businesses: Array.from({ length: 4 }, (_, i) => ({
        name: `Business ${i + 1}`,
        owner: "Alex",
        balance: "1000",
        cardBalance: "0",
      })),
    },
    "overview",
    "2026-01-01T12:00:00.000Z",
  );
  function post(id: string, type: Command["type"], payload: unknown) {
    state = applyCommand(state, { id, expectedRevision: state.revision, type, payload } as Command);
  }
  post("mixed", "purchase", {
    bookId: "business-4",
    date: "2026-10-02",
    payee: "Hosting",
    memo: "",
    total: "80.01",
    businessPercent: "75",
    category: "Software subscriptions",
    fundingAccountId: "household.bank",
  });
  post("repay", "repayment", {
    purchaseId: "mixed",
    date: "2026-10-03",
    amount: "20",
    destinationAccountId: "household.bank",
  });
  post("income", "income", {
    bookId: "business-a",
    date: "2026-10-01",
    payer: "Client",
    memo: "",
    reference: "",
    gross: "100.01",
    fees: "2.01",
    destinationAccountId: "business-a.bank",
    category: "Services",
    channel: "Client invoice",
  });
  post("pay", "household-income", {
    date: "2026-10-04",
    amount: "200",
    payer: "Employer",
    category: "Take-home pay",
    recipient: "person-1",
    reference: "",
    memo: "",
    destinationAccountId: "household.bank",
  });
  post("personal", "personal-expense", {
    date: "2026-10-04",
    amount: "30",
    payee: "Grocer",
    memo: "",
    category: "Other personal expense",
    fundingAccountId: "household.card",
  });
  for (const value of [
    {
      id: "expense-refund",
      targetId: "personal",
      date: "2026-10-06",
      amount: "10",
      accountId: "household.card",
      reason: "Return",
    },
    {
      id: "income-return",
      targetId: "income",
      date: "2026-10-07",
      amount: "20.01",
      accountId: "business-a.bank",
      reason: "Return",
    },
  ])
    post(value.id, "finance-change", { kind: "refund", value });
  post("owner-funding", "transfer", {
    bookId: "business-4",
    type: "owner-funding",
    date: "2026-10-08",
    amount: "19.03",
    memo: "",
  });
  const range = { from: "2026-10-01", through: "2026-10-31" };
  assert.deepEqual(financialTotals(state, range, "all"), { income: 28000n, expense: 10202n });
  assert.deepEqual(financialTotals(state, range, "household"), { income: 20000n, expense: 4000n });
  assert.deepEqual(financialTotals(state, range, "business-a"), { income: 8000n, expense: 201n });
  assert.deepEqual(financialTotals(state, range, "business-4"), { income: 0n, expense: 6001n });
  assert.deepEqual(financialTotals(state, { ...range, through: "2026-10-01" }, "all"), {
    income: 10001n,
    expense: 201n,
  });
  assert.deepEqual(financialTotals(state, { from: "2026-11-01" }, "all"), {
    income: 0n,
    expense: 0n,
  });
  assert.ok(summaryCsv(state, range, "household").includes('"200.00","40.00","160.00"'));
  assert.ok(summaryCsv(state, range, "business-4").includes('"0.00","60.01","-60.01"'));
  for (const targetId of ["income-return", "income"])
    post(`void-${targetId}`, "void", {
      targetId,
      reason: "Correction",
      recordedAt: "2026-11-01T12:00:00.000Z",
    });
  assert.deepEqual(
    financialTotals(validateState(JSON.parse(JSON.stringify(state))), range, "all"),
    { income: 20000n, expense: 10001n },
  );
  assert.throws(
    () => financialTotals(state, { from: "2026-11-01", through: "2026-10-31" }, "all"),
    /Start date/,
  );
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { secretaryAdviceFixture } from "./support/secretary-advice-fixture.js";
import { applyCommand } from "../src/shared/domain.js";
import { categorySpend } from "../src/shared/planning-finance.js";
import {
  secretaryTaskContext,
  secretaryTaskScope,
  buildSecretaryTaskPrompt,
  type SecretaryTaskRequest,
} from "../src/shared/secretary-tasks.js";

const request: SecretaryTaskRequest = {
  instructions: "Explain my recorded spending and suggest useful next steps. Make no changes.",
  bookId: "",
  matchText: "",
  allowTrash: false,
  allowVoid: false,
  recordScope: { from: "2026-10-01", to: "2026-10-31" },
};

test("Secretary advice uses exact scoped ledger effects, not gross transaction amounts or opening balances", () => {
  const state = secretaryAdviceFixture(),
    before = structuredClone(state);
  const context = secretaryTaskContext(state, request),
    review = context.financialReview!;
  assert.equal(review.revision, state.revision);
  assert.equal(review.scope.transactionCount, 8);
  assert.equal(review.scope.firstDate, "2026-10-01");
  assert.equal(review.scope.lastDate, "2026-10-08");
  assert.deepEqual(review.totals, {
    incomeCents: "30001",
    expenseCents: "10202",
    incomeLessExpensesCents: "19799",
    bankChangeCents: "18799",
  });
  assert.deepEqual(review.months, [{ month: "2026-10", transactionCount: 8, ...review.totals }]);
  assert.equal(
    review.expenseAccounts.reduce((sum, a) => sum + BigInt(a.netExpenseCents), 0n),
    10202n,
  );
  assert.deepEqual([...new Set(review.expenseAccounts.flatMap((a) => a.transactionIds))].sort(), [
    "income",
    "personal",
    "purchase",
    "refund",
  ]);
  assert.deepEqual(state, before);
});

test("advice book scope keeps cross-book splits, refunds and internal movements distinct", () => {
  const state = secretaryAdviceFixture();
  const business = secretaryTaskContext(state, {
    ...request,
    bookId: "business-a",
  }).financialReview!;
  assert.deepEqual(business.totals, {
    incomeCents: "10001",
    expenseCents: "6202",
    incomeLessExpensesCents: "3799",
    bankChangeCents: "17800",
  });
  assert.deepEqual(business.scope.bookIds, ["business-a"]);
  assert(business.expenseAccounts.every((a) => a.bookId === "business-a"));
  const household = secretaryTaskContext(state, {
    ...request,
    bookId: "household",
  }).financialReview!;
  assert.deepEqual(household.totals, {
    incomeCents: "20000",
    expenseCents: "4000",
    incomeLessExpensesCents: "16000",
    bankChangeCents: "999",
  });
  assert(household.expenseAccounts.every((a) => a.bookId === "household"));
});

test("advice respects date, matching text, selected IDs, empty results and fixed continuation admission", () => {
  const state = secretaryAdviceFixture();
  const matched = secretaryTaskContext(state, { ...request, matchText: "hosting" });
  assert.equal(matched.financialReview!.scope.matchText, "hosting");
  assert.deepEqual(matched.transactions.map((t) => t.id).sort(), ["purchase", "repayment"]);
  assert.equal(matched.financialReview!.totals.expenseCents, "8001");
  const selected = secretaryTaskContext(state, {
    ...request,
    recordScope: {
      from: "2026-10-01",
      to: "2026-10-31",
      selection: { transactions: ["personal", "refund", "earlier"], inbox: [], media: [] },
    },
  });
  assert.equal(selected.financialReview!.totals.expenseCents, "2000");
  assert.equal(selected.financialReview!.scope.transactionCount, 2);
  assert.equal(selected.financialReview!.scope.selectedRecords, true);
  const empty = secretaryTaskContext(state, {
    ...request,
    matchText: "No matching records",
  }).financialReview!;
  assert.equal(empty.scope.transactionCount, 0);
  assert.equal(empty.scope.firstDate, "");
  assert.deepEqual(empty.months, []);
  assert.deepEqual(empty.expenseAccounts, []);
  assert.deepEqual(empty.expenseCategories, []);
  assert.deepEqual(empty.expenseOutsideCategories, []);
  assert.equal(empty.expenseOutsideCategoriesCents, "0");
  assert.equal(empty.totals.expenseCents, "0");
  const refreshed = secretaryTaskContext(state, request, secretaryTaskScope(matched));
  assert.equal(refreshed.financialReview!.scope.fixedAdmission, true);
  assert.deepEqual(refreshed.financialReview!.totals, matched.financialReview!.totals);
  assert.deepEqual(
    refreshed.transactions.map((t) => t.id),
    matched.transactions.map((t) => t.id),
  );
});

test("advice month groups use recorded periods without inventing activity in missing months", () => {
  const context = secretaryTaskContext(secretaryAdviceFixture(), {
    ...request,
    recordScope: { from: "", to: "" },
  });
  assert.deepEqual(
    context.financialReview!.months.map((m) => [m.month, m.incomeCents, m.expenseCents]),
    [
      ["2026-09", "999", "0"],
      ["2026-10", "30001", "10202"],
      ["2026-11", "0", "999"],
    ],
  );
  const gaps = secretaryTaskContext(secretaryAdviceFixture(), {
    ...request,
    recordScope: {
      from: "",
      to: "",
      selection: { transactions: ["earlier", "later"], inbox: [], media: [] },
    },
  });
  assert.deepEqual(
    gaps.financialReview!.months.map((m) => m.month),
    ["2026-09", "2026-11"],
  );
  const prompt = buildSecretaryTaskPrompt(request, context);
  assert(prompt.includes("CONTEXT.financialReview"));
  assert(prompt.includes("NOT a current or opening balance"));
  assert(prompt.includes("Missing months mean no admitted records"));
  assert(prompt.includes("message.body"));
  assert(prompt.includes("Advice and feedback never authorize changes"));
});

test("refund-only and explicitly empty advice scopes do not expose unselected operation effects", () => {
  const state = secretaryAdviceFixture();
  const selected = (transactions: string[]) =>
    secretaryTaskContext(state, {
      ...request,
      recordScope: { from: "", to: "", selection: { transactions, inbox: [], media: [] } },
    }).financialReview!;
  const refund = selected(["refund"]);
  assert.equal(refund.totals.expenseCents, "-1000");
  assert.deepEqual(
    refund.expenseAccounts.flatMap((a) => a.transactionIds),
    ["refund"],
  );
  const empty = selected([]);
  assert.equal(empty.scope.selectedRecords, true);
  assert.equal(empty.scope.transactionCount, 0);
  assert.deepEqual(empty.expenseAccounts, []);
  assert.deepEqual(empty.months, []);
});

test("a general advice summary is not supplied as a tax workpaper or projection", () => {
  const context = secretaryTaskContext(secretaryAdviceFixture(), {
    ...request,
    bookId: "",
    recordScope: undefined,
    taxReview: { year: 2026, activityId: "" },
  });
  assert.ok(context.taxReview);
  assert.equal(context.financialReview, undefined);
});

test("refreshed advice removes voided effects without admitting newly arrived records", () => {
  let state = secretaryAdviceFixture();
  const original = secretaryTaskContext(state, request),
    admitted = secretaryTaskScope(original);
  state = applyCommand(state, {
    id: "void-income-after-review",
    expectedRevision: state.revision,
    type: "void",
    payload: {
      targetId: "income",
      reason: "Synthetic correction after the first review",
      recordedAt: "2026-11-01T00:00:00.000Z",
    },
  });
  state = applyCommand(state, {
    id: "new-arrival",
    expectedRevision: state.revision,
    type: "personal-expense",
    payload: {
      date: "2026-10-15",
      amount: "20.00",
      payee: "Synthetic late record",
      memo: "",
      category: "Other personal expense",
      fundingAccountId: "household.bank",
    },
  });
  const before = structuredClone(state);
  const fixed = secretaryTaskContext(state, request, admitted).financialReview!;
  assert.equal(fixed.revision, state.revision);
  assert.equal(fixed.scope.fixedAdmission, true);
  assert.equal(fixed.scope.transactionCount, 7);
  assert.equal(fixed.scope.lastDate, "2026-10-08");
  assert.deepEqual(fixed.totals, {
    incomeCents: "20000",
    expenseCents: "10001",
    incomeLessExpensesCents: "9999",
    bankChangeCents: "8999",
  });
  assert(!fixed.expenseAccounts.flatMap((a) => a.transactionIds).includes("income"));
  assert.equal(fixed.expenseOutsideCategoriesCents, "0");
  assert.deepEqual(fixed.expenseOutsideCategories, []);
  assert(
    !fixed.expenseCategories
      .flatMap((c) => c.contributions)
      .some((c) => c.transactionId === "new-arrival"),
  );
  const fresh = secretaryTaskContext(state, request).financialReview!;
  assert.equal(fresh.totals.expenseCents, "12001");
  assert.equal(fresh.totals.bankChangeCents, "6999");
  assert.equal(fresh.scope.lastDate, "2026-10-15");
  assert.equal(original.financialReview!.totals.incomeCents, "30001");
  assert.deepEqual(state, before);
});

test("advice category totals use each book's expense allocation and separate processing fees", () => {
  const state = secretaryAdviceFixture(),
    before = structuredClone(state),
    context = secretaryTaskContext(state, request),
    review = context.financialReview!;
  assert.deepEqual(review.expenseCategories, [
    {
      bookId: "business-a",
      category: "Software subscriptions",
      netExpenseCents: "6001",
      contributions: [{ transactionId: "purchase", date: "2026-10-02", netExpenseCents: "6001" }],
      months: [{ month: "2026-10", netExpenseCents: "6001" }],
    },
    {
      bookId: "household",
      category: "Other personal expense",
      netExpenseCents: "4000",
      contributions: [
        { transactionId: "personal", date: "2026-10-04", netExpenseCents: "3000" },
        { transactionId: "purchase", date: "2026-10-02", netExpenseCents: "2000" },
        { transactionId: "refund", date: "2026-10-06", netExpenseCents: "-1000" },
      ],
      months: [{ month: "2026-10", netExpenseCents: "4000" }],
    },
  ]);
  assert.equal(review.expenseOutsideCategoriesCents, "201");
  assert.deepEqual(review.expenseOutsideCategories, [
    {
      accountId: "business-a.expense",
      bookId: "business-a",
      name: "Operating expenses",
      netExpenseCents: "201",
      contributions: [{ transactionId: "income", date: "2026-10-01", netExpenseCents: "201" }],
    },
  ]);
  assert.equal(
    review.expenseCategories.reduce((sum, c) => sum + BigInt(c.netExpenseCents), 0n) +
      BigInt(review.expenseOutsideCategoriesCents),
    BigInt(review.totals.expenseCents),
  );
  for (const category of review.expenseCategories)
    assert.equal(
      BigInt(category.netExpenseCents),
      categorySpend(state, category.bookId, category.category, "2026-10", context.transactions),
    );
  assert.deepEqual(state, before);
});

test("category advice retains book, text, date and exact-record limits, including refund-only scopes", () => {
  const state = secretaryAdviceFixture();
  const business = secretaryTaskContext(state, {
    ...request,
    bookId: "business-a",
  }).financialReview!;
  assert.deepEqual(
    business.expenseCategories.map((c) => [c.bookId, c.netExpenseCents]),
    [["business-a", "6001"]],
  );
  assert.equal(business.expenseOutsideCategoriesCents, "201");
  const matched = secretaryTaskContext(state, {
    ...request,
    bookId: "household",
    matchText: "hosting",
  }).financialReview!;
  assert.deepEqual(matched.expenseCategories, [
    {
      bookId: "household",
      category: "Other personal expense",
      netExpenseCents: "2000",
      contributions: [{ transactionId: "purchase", date: "2026-10-02", netExpenseCents: "2000" }],
      months: [{ month: "2026-10", netExpenseCents: "2000" }],
    },
  ]);
  assert.equal(matched.expenseOutsideCategoriesCents, "0");
  assert.deepEqual(matched.expenseOutsideCategories, []);
  const refund = secretaryTaskContext(state, {
    ...request,
    recordScope: {
      from: "2026-10-06",
      to: "2026-10-06",
      selection: { transactions: ["personal", "refund"], inbox: [], media: [] },
    },
  }).financialReview!;
  assert.deepEqual(refund.expenseCategories, [
    {
      bookId: "household",
      category: "Other personal expense",
      netExpenseCents: "-1000",
      contributions: [{ transactionId: "refund", date: "2026-10-06", netExpenseCents: "-1000" }],
      months: [{ month: "2026-10", netExpenseCents: "-1000" }],
    },
  ]);
  assert.equal(refund.expenseOutsideCategoriesCents, "0");
});

test("monthly category evidence preserves literal names and shared refund allocations on their saved dates", () => {
  let state = secretaryAdviceFixture();
  state = applyCommand(state, {
    id: "category-shared",
    expectedRevision: state.revision,
    type: "portfolio-change",
    payload: {
      kind: "shared-expense",
      value: {
        id: "category-shared",
        date: "2026-10-20",
        payee: "Synthetic shared service",
        fundingAccountId: "household.bank",
        total: "10.00",
        memo: "",
        allocations: [
          { bookId: "household", category: "Utilities · Internet", amount: "4.00" },
          { bookId: "business-a", category: "Software subscriptions", amount: "6.00" },
        ],
      },
    },
  });
  state = applyCommand(state, {
    id: "category-return",
    expectedRevision: state.revision,
    type: "finance-change",
    payload: {
      kind: "refund",
      value: {
        id: "category-return",
        targetId: "category-shared",
        date: "2026-11-03",
        amount: "2.50",
        accountId: "household.bank",
        reason: "Synthetic partial service refund",
      },
    },
  });
  const selected: SecretaryTaskRequest = {
    ...request,
    recordScope: {
      from: "2026-10-01",
      to: "2026-11-30",
      selection: { transactions: ["category-shared", "category-return"], inbox: [], media: [] },
    },
  };
  const context = secretaryTaskContext(state, selected),
    review = context.financialReview!;
  assert.deepEqual(review.expenseCategories, [
    {
      bookId: "business-a",
      category: "Software subscriptions",
      netExpenseCents: "450",
      contributions: [
        { transactionId: "category-return", date: "2026-11-03", netExpenseCents: "-150" },
        { transactionId: "category-shared", date: "2026-10-20", netExpenseCents: "600" },
      ],
      months: [
        { month: "2026-10", netExpenseCents: "600" },
        { month: "2026-11", netExpenseCents: "-150" },
      ],
    },
    {
      bookId: "household",
      category: "Utilities · Internet",
      netExpenseCents: "300",
      contributions: [
        { transactionId: "category-return", date: "2026-11-03", netExpenseCents: "-100" },
        { transactionId: "category-shared", date: "2026-10-20", netExpenseCents: "400" },
      ],
      months: [
        { month: "2026-10", netExpenseCents: "400" },
        { month: "2026-11", netExpenseCents: "-100" },
      ],
    },
  ]);
  assert.equal(review.totals.expenseCents, "750");
  assert.equal(review.expenseOutsideCategoriesCents, "0");
  for (const category of review.expenseCategories)
    for (const month of category.months)
      assert.equal(
        BigInt(month.netExpenseCents),
        categorySpend(state, category.bookId, category.category, month.month, context.transactions),
      );
  state = applyCommand(state, {
    id: "void-category-return",
    expectedRevision: state.revision,
    type: "void",
    payload: {
      targetId: "category-return",
      reason: "Synthetic refund correction",
      recordedAt: "2026-11-04T00:00:00.000Z",
    },
  });
  const refreshed = secretaryTaskContext(
    state,
    selected,
    secretaryTaskScope(context),
  ).financialReview!;
  assert.deepEqual(
    refreshed.expenseCategories.map((c) => c.netExpenseCents),
    ["600", "400"],
  );
  assert(refreshed.expenseCategories.every((c) => c.months.length === 1));
  assert(
    !refreshed.expenseCategories
      .flatMap((c) => c.contributions)
      .some((c) => c.transactionId === "category-return"),
  );
});

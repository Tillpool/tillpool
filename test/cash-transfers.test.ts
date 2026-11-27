import assert from "node:assert/strict";
import { test } from "node:test";
import { createState, applyCommand, type State } from "../src/shared/domain.js";
import { fundingSuggestions } from "../src/shared/cash-transfers.js";
function initial() {
  return createState(
    {
      name: "Synthetic transfer planning",
      mainBalance: "100",
      mainCardBalance: "0",
      openingDate: "2026-01-01",
      people: ["Alex"],
      businesses: [{ name: "Studio", owner: "Alex", balance: "10000", cardBalance: "0" }],
    },
    "transfer-planning",
    "2026-01-01T00:00:00.000Z",
  );
}
function account(s: State, id: string, balance: string) {
  return applyCommand(s, {
    id,
    type: "account-create",
    expectedRevision: s.revision,
    payload: {
      bookId: "household",
      name: id,
      paymentType: "bank",
      openingDate: "2026-01-01",
      openingBalance: balance,
      recordedAt: "2026-01-01T00:00:00.000Z",
    },
  });
}
function expense(s: State, id: string, accountId: string, amount: string, date = "2026-01-10") {
  return applyCommand(s, {
    id,
    type: "personal-expense",
    expectedRevision: s.revision,
    payload: {
      date,
      amount,
      payee: "Synthetic",
      category: "Groceries",
      memo: "",
      fundingAccountId: accountId,
    },
  });
}
const options = { asOf: "2026-01-01", days: 30, scenario: "base" as const };
test("funding plans preserve cents and stay within one book, without posting cash", () => {
  let s = account(initial(), "savings", "50.01");
  s = expense(s, "bill", "household.bank", "125.01");
  const before = JSON.stringify(s);
  const [suggestion] = fundingSuggestions(s, options);
  assert.equal(suggestion?.needed, 2501n);
  assert.deepEqual(suggestion?.transfers, [
    {
      fromAccountId: "household.account.savings",
      toAccountId: "household.bank",
      cents: 2501n,
      by: "2026-01-10",
    },
  ]);
  assert.equal(JSON.stringify(s), before);
});
test("donor room is allocated once across shortfall accounts and never borrows business funds", () => {
  let s = account(initial(), "savings", "0");
  s = expense(s, "main-bill", "household.bank", "101");
  let [suggestion] = fundingSuggestions(s, options);
  assert.equal(suggestion?.transfers.length, 0);
  s = account(s, "reserve", "50");
  s = expense(s, "savings-bill", "household.account.savings", "30");
  s = expense(s, "more-main", "household.bank", "30");
  const plans = fundingSuggestions(s, options);
  assert(plans.every((p) => p.transfers.length === 0)); // Book itself is short $11.
  assert(plans.every((p) => p.reason.includes("book has a projected shortfall")));
});
test("book earmarks can make account transfers insufficient even with positive aggregate cash", () => {
  let s = account(initial(), "savings", "50");
  s = expense(s, "bill", "household.bank", "125");
  s = applyCommand(s, {
    id: "goal-op",
    type: "portfolio-change",
    expectedRevision: s.revision,
    payload: {
      kind: "goal",
      value: {
        id: "goal",
        bookId: "household",
        name: "Emergency",
        target: "50",
        reserved: "50",
        dueDate: "2026-12-01",
        kind: "reserve",
        archived: false,
        notes: "",
      },
    },
  });
  assert.equal(fundingSuggestions(s, options)[0]?.transfers.length, 0);
});

test("covering transfer is due before the first deficit, rather than the later low point", () => {
  let s = account(initial(), "savings", "200");
  s = expense(s, "early", "household.bank", "150");
  s = expense(s, "late", "household.bank", "50", "2026-01-20");
  const [plan] = fundingSuggestions(s, options);
  assert.equal(plan?.needed, 10000n);
  assert.equal(plan?.by, "2026-01-10");
  assert.equal(plan?.transfers[0]?.by, "2026-01-10");
});
test("actionable suggestions never allocate a donor's minimum cash twice", () => {
  let s = account(initial(), "savings", "0");
  s = account(s, "reserve", "50");
  s = expense(s, "main-low", "household.bank", "125");
  s = expense(s, "savings-low", "household.account.savings", "30", "2026-01-20");
  s = applyCommand(s, {
    id: "payday",
    expectedRevision: s.revision,
    type: "workspace-change",
    payload: {
      kind: "recurring",
      value: {
        id: "payday",
        bookId: "household",
        personId: "",
        name: "Synthetic payday",
        payee: "Employer",
        amount: "30",
        frequency: "monthly",
        nextDate: "2026-01-15",
        category: "Take-home pay",
        accountId: "household.bank",
        kind: "income",
        status: "active",
        notes: "",
      },
    },
  });
  const plans = fundingSuggestions(s, options);
  assert.equal(plans.length, 2);
  assert.equal(plans[0]?.transfers[0]?.cents, 2500n);
  assert.equal(plans[1]?.transfers.length, 0);
  assert.match(plans[1]!.reason, /do not have enough/);
});
test("successful plans split funding across donors and preserve remaining room for later deficits", () => {
  let s = account(initial(), "savings", "0");
  s = account(s, "reserve-a", "40.01");
  s = account(s, "reserve-b", "30.02");
  s = expense(s, "main-low", "household.bank", "150.02");
  s = expense(s, "savings-low", "household.account.savings", "15.01", "2026-01-20");
  const before = JSON.stringify(s);
  const plans = fundingSuggestions(s, options);
  assert.deepEqual(
    plans.map((p) => p.transfers),
    [
      [
        {
          fromAccountId: "household.account.reserve-a",
          toAccountId: "household.bank",
          cents: 4001n,
          by: "2026-01-10",
        },
        {
          fromAccountId: "household.account.reserve-b",
          toAccountId: "household.bank",
          cents: 1001n,
          by: "2026-01-10",
        },
      ],
      [
        {
          fromAccountId: "household.account.reserve-b",
          toAccountId: "household.account.savings",
          cents: 1501n,
          by: "2026-01-20",
        },
      ],
    ],
  );
  assert.equal(JSON.stringify(s), before);
});

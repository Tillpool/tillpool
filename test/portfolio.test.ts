import { canonical } from "../src/shared/validation.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createState,
  applyCommand,
  accountBalance,
  validateState,
  type State,
} from "../src/shared/domain.js";
import {
  portfolioData,
  ownershipAt,
  allocateAmount,
  sharedOutstanding,
  invoiceOutstanding,
  type PortfolioCommand,
  type PortfolioValues,
} from "../src/shared/portfolio.js";
const initial = () =>
  createState(
    {
      name: "Household",

      mainBalance: "10000",
      mainCardBalance: "0",
      people: ["Alex", "Sam"],
      businesses: Array.from({ length: 4 }, (_, i) => ({
        name: `Business ${i + 1}`,
        owner: "Alex & Sam",
        balance: "1000",
        cardBalance: "0",
      })),
    },
    "test",
    "2026-01-01T00:00:00.000Z",
  );
function change<K extends keyof PortfolioValues>(
  s: State,
  kind: K,
  value: PortfolioValues[K],
): State {
  return applyCommand(s, {
    id: [
      "owner-movement",
      "shared-expense",
      "interbook-payment",
      "settlement",
      "invoice-payment",
    ].includes(kind)
      ? value.id
      : `op-${s.revision}`,
    expectedRevision: s.revision,
    type: "portfolio-change",
    payload: { kind, value },
  } as PortfolioCommand);
}
function voidRecord(s: State, targetId: string): State {
  return applyCommand(s, {
    id: `void-${s.revision}`,
    expectedRevision: s.revision,
    type: "void",
    payload: { targetId, reason: "Correction", recordedAt: "2026-06-01T00:00:00.000Z" },
  });
}
test("joint ownership has dated snapshots independent of membership and requires exactly 100%", () => {
  let s = initial();
  s = change(s, "owner", { id: "alex", name: "Alex", personId: "person-1", archived: false });
  s = change(s, "owner", { id: "partner", name: "Outside partner", personId: "", archived: false });
  const ownership = {
    id: "first",
    bookId: "business-4",
    effectiveDate: "2026-01-01",
    shares: [
      { ownerId: "alex", percent: "60" },
      { ownerId: "partner", percent: "40" },
    ],
    taxClassification: "Partnership",
    notes: "",
  };
  s = change(s, "ownership", ownership);
  s = change(s, "ownership", {
    ...ownership,
    id: "next",
    effectiveDate: "2026-06-01",
    shares: [
      { ownerId: "alex", percent: "50" },
      { ownerId: "partner", percent: "50" },
    ],
  });
  assert.equal(ownershipAt(s, "business-4", "2026-05-31")?.shares[0]?.percent, "60");
  assert.equal(ownershipAt(s, "business-4", "2026-06-01")?.shares[0]?.percent, "50");
  assert.throws(
    () =>
      change(s, "ownership", {
        ...ownership,
        id: "bad",
        effectiveDate: "2026-07-01",
        shares: [{ ownerId: "alex", percent: "50" }],
      }),
    /100%/,
  );
  assert.throws(() => change(s, "ownership", ownership), /append-only/);
  assert.equal(s.people.length, 2);
  assert.equal(portfolioData(s).owners.length, 2);
});
test("shared expenses allocate across household and four businesses; repayment clears the paired balance only", () => {
  let s = initial();
  const expense = {
    id: "bill",
    date: "2026-02-01",
    payee: "Shared internet",
    fundingAccountId: "household.card",
    total: "100",
    memo: "",
    allocations: s.books.map((b) => ({ bookId: b.id, amount: "20", category: "Internet" })),
  };
  s = change(s, "shared-expense", expense);
  assert.equal(accountBalance(s, "household.card"), 10000n);
  for (const b of s.books) {
    assert.equal(accountBalance(s, `${b.id}.expense`), 2000n);
    if (b.id !== "household") {
      assert.equal(accountBalance(s, `${b.id}.owner-due`), 2000n);
      assert.equal(sharedOutstanding(s, "bill", b.id), 2000n);
    }
  }
  s = change(s, "interbook-payment", {
    id: "pay",
    expenseId: "bill",
    bookId: "business-4",
    date: "2026-02-02",
    amount: "12",
    fromAccountId: "business-4.bank",
    toAccountId: "household.bank",
    memo: "",
  });
  assert.equal(sharedOutstanding(s, "bill", "business-4"), 800n);
  assert.equal(accountBalance(s, "business-4.expense"), 2000n);
  assert.throws(() => voidRecord(s, "bill"), /Void all shared/);
  assert.throws(
    () =>
      change(s, "interbook-payment", {
        id: "too-much",
        expenseId: "bill",
        bookId: "business-4",
        date: "2026-02-03",
        amount: "9",
        fromAccountId: "business-4.bank",
        toAccountId: "household.bank",
        memo: "",
      }),
    /exceeds/,
  );
  s = voidRecord(s, "pay");
  s = voidRecord(s, "bill");
  assert.equal(accountBalance(s, "household.card"), 0n);
  assert.equal(accountBalance(s, "business-4.expense"), 0n);
  assert.deepEqual(validateState(s), s);
});
test("one business can pay expenses allocated to another business and household", () => {
  let s = initial();
  s = change(s, "shared-expense", {
    id: "bill",
    date: "2026-02-01",
    payee: "Office",
    fundingAccountId: "business-a.bank",
    total: "100",
    memo: "",
    allocations: [
      { bookId: "household", amount: "25", category: "Home" },
      { bookId: "business-4", amount: "75", category: "Office" },
    ],
  });
  assert.equal(accountBalance(s, "business-a.expense"), 0n);
  assert.equal(accountBalance(s, "business-a.due-from.household"), 2500n);
  assert.equal(accountBalance(s, "business-4.due-to.business-a"), 7500n);
  assert.equal(accountBalance(s, "household.expense"), 2500n);
});
test("percentage templates conserve cents using largest remainders", () => {
  const a = allocateAmount("0.05", [
    { bookId: "a", percent: "33.33", category: "x" },
    { bookId: "b", percent: "33.33", category: "x" },
    { bookId: "c", percent: "33.34", category: "x" },
  ]);
  assert.deepEqual(
    a.map((a) => a.amount),
    ["0.02", "0.01", "0.02"],
  );
});
test("owner loans and reimbursements are distinct from profit and enforce remaining debt", () => {
  let s = change(initial(), "owner", {
    id: "alex",
    name: "Alex",
    personId: "person-1",
    archived: false,
  });
  const movement = {
    id: "loan",
    bookId: "business-4",
    ownerId: "alex",
    date: "2026-02-01",
    kind: "loan-in" as const,
    amount: "100",
    accountId: "business-4.bank",
    householdAccountId: "household.bank",
    memo: "",
  };
  s = change(s, "owner-movement", movement);
  assert.equal(accountBalance(s, "business-4.o.alex.loan"), 10000n);
  s = change(s, "owner-movement", {
    ...movement,
    id: "repay",
    date: "2026-02-02",
    kind: "loan-out",
    amount: "30",
  });
  assert.equal(accountBalance(s, "business-4.o.alex.loan"), 7000n);
  assert.equal(accountBalance(s, "business-4.income"), 0n);
  assert.throws(
    () =>
      change(s, "owner-movement", {
        ...movement,
        id: "over",
        date: "2026-02-03",
        kind: "loan-out",
        amount: "71",
      }),
    /exceeds/,
  );
});
test("settlements preserve gross, refunds, fees and processor reserves without overstating income", () => {
  let s = initial();
  const settlement = {
    id: "settle",
    bookId: "business-4",
    date: "2026-02-01",
    payer: "Marketplace",
    reference: "January",
    category: "Product sales",
    gross: "1000",
    refunds: "100",
    fees: "50",
    reserveHeld: "200",
    reserveReleased: "0",
    net: "650",
    accountId: "business-4.bank",
    memo: "",
  };
  s = change(s, "settlement", settlement);
  assert.equal(accountBalance(s, "business-4.income"), 90000n);
  assert.equal(accountBalance(s, "business-4.expense"), 5000n);
  assert.equal(accountBalance(s, "business-4.settlement-reserve"), 20000n);
  s = change(s, "settlement", {
    ...settlement,
    id: "release",
    date: "2026-03-01",
    gross: "0",
    refunds: "0",
    fees: "0",
    reserveHeld: "0",
    reserveReleased: "200",
    net: "200",
  });
  assert.equal(accountBalance(s, "business-4.settlement-reserve"), 0n);
  assert.throws(
    () => change(s, "settlement", { ...settlement, id: "bad", net: "700" }),
    /Net deposit/,
  );
});
test("invoice partial payments link to actual income once without a second bank posting", () => {
  let s = change(initial(), "invoice", {
    id: "invoice",
    bookId: "business-4",
    payer: "Client",
    reference: "INV-1",
    issuedDate: "2026-01-01",
    dueDate: "2026-02-01",
    amount: "1000",
    status: "open",
    notes: "",
  });
  s = applyCommand(s, {
    id: "income",
    expectedRevision: s.revision,
    type: "income",
    payload: {
      bookId: "business-4",
      date: "2026-02-01",
      payer: "Client",
      category: "Services",
      channel: "Client invoice",
      reference: "INV-1",
      memo: "",
      gross: "400",
      fees: "0",
      destinationAccountId: "business-4.bank",
    },
  });
  const before = accountBalance(s, "business-4.bank");
  s = change(s, "invoice-payment", {
    id: "link",
    invoiceId: "invoice",
    transactionId: "income",
    amount: "400",
  });
  assert.equal(invoiceOutstanding(s, "invoice"), 60000n);
  assert.equal(accountBalance(s, "business-4.bank"), before);
  assert.throws(
    () =>
      change(s, "invoice-payment", {
        id: "double",
        invoiceId: "invoice",
        transactionId: "income",
        amount: "1",
      }),
    /exceeds/,
  );
  s = voidRecord(s, "income");
  assert.equal(invoiceOutstanding(s, "invoice"), 100000n);
});
test("canonical validation rejects changed allocations and unsupported portfolio fields", () => {
  let s = initial();
  s = change(s, "shared-expense", {
    id: "bill",
    date: "2026-02-01",
    payee: "Office",
    fundingAccountId: "household.bank",
    total: "20",
    memo: "",
    allocations: [{ bookId: "business-4", amount: "20", category: "Office" }],
  });
  const bad = structuredClone(s);
  const e = bad.portfolioEvents[0]!;
  if (e.type === "shared-expense") e.value.allocations[0]!.category = "Changed";
  assert.throws(() => validateState(bad), /fingerprint/);
});

test("voiding a loan or reserve funding requires correcting its dependent payout first", () => {
  let s = change(initial(), "owner", {
    id: "alex",
    name: "Alex",
    personId: "person-1",
    archived: false,
  });
  const movement = {
    id: "loan",
    bookId: "business-4",
    ownerId: "alex",
    date: "2026-02-01",
    kind: "loan-in" as const,
    amount: "100",
    accountId: "business-4.bank",
    householdAccountId: "household.bank",
    memo: "",
  };
  s = change(s, "owner-movement", movement);
  s = change(s, "owner-movement", {
    ...movement,
    id: "repay",
    date: "2026-02-02",
    kind: "loan-out",
    amount: "30",
  });
  assert.throws(() => voidRecord(s, "loan"), /dependent payments/);
  s = voidRecord(s, "repay");
  s = voidRecord(s, "loan");
  assert.equal(accountBalance(s, "business-4.o.alex.loan"), 0n);
});

test("new cash movements can be reconciled and reconciled shared expenses cannot be voided", async () => {
  const { statementEntries } = await import("../src/shared/reconciliation.js");
  let s = change(initial(), "shared-expense", {
    id: "bill",
    date: "2026-02-01",
    payee: "Office",
    fundingAccountId: "household.bank",
    total: "20",
    memo: "",
    allocations: [{ bookId: "business-4", amount: "20", category: "Office" }],
  });
  const entries = statementEntries(s, "household.bank", "2026-02-28");
  assert.equal(entries.length, 1);
  assert.equal(entries[0]?.linkId, "bill");
  s = applyCommand(s, {
    id: "statement",
    expectedRevision: s.revision,
    type: "reconcile",
    payload: {
      accountId: "household.bank",
      through: "2026-02-28",
      endingBalance: "9980",
      entryIds: entries.map((e) => e.id),
      recordedAt: "2026-03-01T00:00:00.000Z",
    },
  });
  assert.throws(() => voidRecord(s, "bill"), /Reopen the reconciled/);
});

const ownerState = () =>
  change(initial(), "owner", {
    id: "alex",
    name: "Alex",
    personId: "person-1",
    archived: false,
  });
const loan = {
  id: "loan",
  bookId: "business-4",
  ownerId: "alex",
  date: "2026-02-01",
  kind: "loan-in" as const,
  amount: "100",
  accountId: "business-4.bank",
  householdAccountId: "household.bank",
  memo: "",
};
const reserve = {
  id: "held",
  bookId: "business-4",
  date: "2026-02-01",
  payer: "Processor",
  reference: "",
  category: "Sales",
  gross: "100",
  refunds: "0",
  fees: "0",
  reserveHeld: "100",
  reserveReleased: "0",
  net: "0",
  accountId: "business-4.bank",
  memo: "",
};
function swapLastOperations(s: State) {
  const bad = structuredClone(s),
    n = bad.operations.length;
  [bad.operations[n - 2], bad.operations[n - 1]] = [bad.operations[n - 1]!, bad.operations[n - 2]!];
  return bad;
}
test("restore checks every operation prefix for loans, owner dues and processor reserves", () => {
  for (const kind of ["loan", "due", "reserve"] as const) {
    let s = ownerState();
    if (kind === "reserve") {
      s = change(s, "settlement", reserve);
      s = change(s, "settlement", {
        ...reserve,
        id: "paid",
        date: "2026-02-02",
        gross: "0",
        reserveHeld: "0",
        reserveReleased: "100",
        net: "100",
      });
    } else {
      s = change(
        s,
        "owner-movement",
        kind === "loan"
          ? loan
          : {
              ...loan,
              id: "held",
              kind: "expense-paid",
              accountId: "",
              householdAccountId: "",
            },
      );
      s = change(s, "owner-movement", {
        ...loan,
        id: "paid",
        date: "2026-02-02",
        kind: kind === "loan" ? "loan-out" : "reimbursement",
        householdAccountId: kind === "loan" ? "household.bank" : "",
      });
    }
    const funding = kind === "loan" ? "loan" : "held";
    assert.throws(() => voidRecord(s, funding), /dependent payments/);
    s = voidRecord(voidRecord(s, "paid"), funding);
    assert.deepEqual(validateState(s), s);
    const bad = swapLastOperations(s),
      before = structuredClone(bad);
    assert.throws(() => validateState(bad), /dependent payments/);
    assert.deepEqual(bad, before);
    assert.deepEqual(validateState(s), s);
  }
});

test("restore rejects zero-net settlements using a future custom account", () => {
  let s = change(initial(), "settlement", { ...reserve, reserveHeld: "0", fees: "100" });
  s = applyCommand(s, {
    id: "later-bank",
    expectedRevision: s.revision,
    type: "account-create",
    payload: {
      bookId: "business-4",
      name: "Later bank",
      paymentType: "bank",
      openingDate: "2026-01-01",
      openingBalance: "0",
      recordedAt: "2026-06-01T00:00:00.000Z",
    },
  });
  const bad = structuredClone(s),
    event = bad.portfolioEvents[0]!;
  assert.equal(event.type, "settlement");
  if (event.type !== "settlement") return;
  event.value.accountId = "business-4.account.later-bank";
  bad.operations.find((o) => o.id === event.id)!.fingerprint = canonical({
    type: "portfolio-change",
    payload: { kind: event.type, value: event.value },
  });
  assert.throws(() => validateState(bad), /bank\/card/);
  assert.deepEqual(validateState(s), s);
});

test("portfolio references follow book creation and survive later account renames", () => {
  let s = applyCommand(initial(), {
    id: "new-book",
    expectedRevision: 1,
    type: "workspace-change",
    payload: {
      kind: "book",
      value: { id: "business-future", name: "New business", owner: "Alex" },
    },
  });
  s = change(s, "settlement", {
    ...reserve,
    bookId: "business-future",
    accountId: "business-future.bank",
  });
  assert.deepEqual(validateState(s), s);
  assert.throws(() => validateState(swapLastOperations(s)), /existing business/);
  s = applyCommand(s, {
    id: "rename",
    expectedRevision: s.revision,
    type: "account-rename",
    payload: {
      accountId: "business-future.bank",
      name: "Renamed bank",
      recordedAt: "2026-06-01T00:00:00.000Z",
    },
  });
  assert.deepEqual(validateState(s), s);
});

test("owner loan routes stay consistent through partial repayments, backdates and voids", () => {
  for (const householdAccountId of ["household.bank", ""]) {
    let s = change(ownerState(), "owner-movement", { ...loan, householdAccountId });
    const opposite = householdAccountId ? "" : "household.bank";
    assert.throws(
      () => change(s, "owner-movement", { ...loan, id: "mixed", householdAccountId: opposite }),
      /route consistent/,
    );
    assert.throws(
      () =>
        change(s, "owner-movement", {
          ...loan,
          id: "wrong-repay",
          kind: "loan-out",
          householdAccountId: opposite,
        }),
      /route consistent/,
    );
    s = change(s, "owner-movement", {
      ...loan,
      id: "partial",
      date: "2026-02-02",
      kind: "loan-out",
      amount: "30",
      householdAccountId,
    });
    assert.deepEqual(validateState(s), s);
    s = change(s, "owner-movement", {
      ...loan,
      id: "rest",
      date: "2026-02-03",
      kind: "loan-out",
      amount: "70",
      householdAccountId,
    });
    s = change(s, "owner-movement", {
      ...loan,
      id: "round-two",
      date: "2026-03-01",
      householdAccountId: opposite,
    });
    assert.deepEqual(validateState(s), s);
    assert.throws(() => voidRecord(s, "rest"), /route consistent/);
    assert.throws(
      () =>
        change(s, "owner-movement", {
          ...loan,
          id: "backdated",
          date: "2026-02-04",
          householdAccountId,
        }),
      /route consistent/,
    );
  }
});

test("a household loan may be repaid to another household bank", () => {
  let s = change(ownerState(), "owner-movement", loan);
  s = applyCommand(s, {
    id: "other-bank",
    expectedRevision: s.revision,
    type: "account-create",
    payload: {
      bookId: "household",
      name: "Other bank",
      paymentType: "bank",
      openingDate: "2026-01-01",
      openingBalance: "0",
      recordedAt: "2026-06-01T00:00:00.000Z",
    },
  });
  s = change(s, "owner-movement", {
    ...loan,
    id: "repay-other",
    kind: "loan-out",
    householdAccountId: "household.account.other-bank",
  });
  assert.equal(accountBalance(s, "household.loan.business-4.alex"), 0n);
  assert.deepEqual(validateState(s), s);
});

test("dated prefixes reject removing earlier funding despite sufficient later balances", () => {
  let s = change(ownerState(), "owner-movement", loan);
  s = change(s, "owner-movement", { ...loan, id: "later", date: "2026-04-01" });
  s = change(s, "owner-movement", { ...loan, id: "paid", date: "2026-02-02", kind: "loan-out" });
  assert.throws(() => voidRecord(s, "loan"), /dependent payments/);
  assert.deepEqual(validateState(s), s);
  let r = change(initial(), "settlement", reserve);
  r = change(r, "settlement", { ...reserve, id: "later", date: "2026-04-01" });
  r = change(r, "settlement", {
    ...reserve,
    id: "paid",
    date: "2026-02-02",
    gross: "0",
    reserveHeld: "0",
    reserveReleased: "100",
    net: "100",
  });
  assert.throws(() => voidRecord(r, "held"), /dependent payments/);
  assert.deepEqual(validateState(r), r);
});

test("restore rejects a canonical repayment that drops its household mirror", () => {
  let s = change(ownerState(), "owner-movement", loan);
  s = change(s, "owner-movement", { ...loan, id: "paid", kind: "loan-out", amount: "30" });
  const bad = structuredClone(s),
    event = bad.portfolioEvents.at(-1)!;
  if (event.type !== "owner-movement") throw new Error("Expected movement");
  event.value.householdAccountId = "";
  bad.entries = bad.entries.filter((e) => !(e.linkId === "paid" && e.bookId === "household"));
  bad.operations.at(-1)!.fingerprint = canonical({
    type: "portfolio-change",
    payload: { kind: event.type, value: event.value },
  });
  assert.throws(() => validateState(bad), /route consistent/);
  assert.deepEqual(validateState(s), s);
});

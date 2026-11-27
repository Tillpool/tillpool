import { test } from "node:test";
import assert from "node:assert/strict";
import { applyCommand, createState, type State } from "../src/shared/domain.js";
import { forecast, accountForecast, affordability } from "../src/shared/forecast.js";
import type { PortfolioCommand, PortfolioValues } from "../src/shared/portfolio.js";

function initial() {
  return createState(
    {
      name: "Home",

      mainBalance: "100",
      mainCardBalance: "50",
      people: ["Alex"],
      businesses: Array.from({ length: 4 }, (_, i) => ({
        name: `Business ${i + 1}`,
        owner: "Alex",
        balance: "20",
        cardBalance: "0",
      })),
    },
    "test",
    "2026-01-01T00:00:00.000Z",
  );
}
function change<K extends keyof PortfolioValues>(s: State, kind: K, value: PortfolioValues[K]) {
  return applyCommand(s, {
    id: kind === "invoice-payment" || kind === "settlement" ? value.id : `op-${s.revision}`,
    expectedRevision: s.revision,
    type: "portfolio-change",
    payload: { kind, value },
  } as PortfolioCommand);
}
const options = { asOf: "2026-01-01", days: 90, scenario: "base" as const };
test("isolates household and four business cash books, excludes credit cards, and preserves cents", () => {
  let s = initial();
  s = change(s, "forecast-event", {
    id: "cost",
    bookId: "business-4",
    name: "Supplies",
    date: "2026-01-02",
    amount: "0.03",
    direction: "out",
    scenario: "base",
    active: true,
  });
  s = change(s, "forecast-event", {
    id: "receipt",
    bookId: "household",
    name: "Cash",
    date: "2026-01-03",
    amount: "0.01",
    direction: "in",
    scenario: "base",
    active: true,
  });
  const f = forecast(s, options);
  assert.equal(f.books.length, 5);
  assert.equal(f.household.end, 10001n);
  assert.equal(f.business.end, 7997n);
  assert.equal(f.books.find((b) => b.bookId === "business-4")?.end, 1997n);
  assert.equal(f.books.find((b) => b.bookId === "business-4")?.lowDate, "2026-01-02");
});
test("earmarks persist past due dates, subtract once, and targets never become saved cash", () => {
  let s = initial();
  const goal = {
    id: "tax",
    bookId: "household",
    name: "Tax",
    target: "5000",
    reserved: "10.01",
    dueDate: "2025-12-31",
    kind: "tax" as const,
    archived: false,
    notes: "",
  };
  s = change(s, "goal", goal);
  const entries = s.entries.length;
  let f = forecast(s, options);
  assert.equal(f.household.end, 10000n);
  assert.equal(f.household.available, 8999n);
  assert.equal(s.entries.length, entries);
  s = change(s, "goal", { ...goal, archived: true });
  f = forecast(s, options);
  assert.equal(f.household.available, 10000n);
  assert.equal(s.portfolioEvents.length, 2);
});
test("scenario selection adds only base and the chosen scenario; omissions resolve duplicate estimates", () => {
  let s = initial();
  for (const [i, scenario] of (["base", "optimistic", "conservative"] as const).entries())
    s = change(s, "forecast-event", {
      id: `e${i}`,
      bookId: "household",
      name: scenario,
      date: "2026-01-04",
      amount: "1",
      direction: "in",
      scenario,
      active: true,
    });
  assert.equal(forecast(s, options).household.end, 10100n);
  assert.equal(forecast(s, { ...options, scenario: "optimistic" }).household.end, 10200n);
  assert.deepEqual(
    forecast(s, { ...options, scenario: "conservative" }).events.map((e) => e.id),
    ["manual:e0", "manual:e2"],
  );
  assert.equal(
    forecast(s, { ...options, scenario: "optimistic", exclude: ["manual:e1"] }).household.end,
    10100n,
  );
});
function recurring(s: State, id: string, nextDate: string, accountId = "household.bank") {
  return applyCommand(s, {
    id: `rec-${id}`,
    expectedRevision: s.revision,
    type: "workspace-change",
    payload: {
      kind: "recurring",
      value: {
        id,
        bookId: "household",
        personId: "",
        name: id,
        payee: "Utility",
        amount: "0.01",
        frequency: "monthly",
        nextDate,
        category: "Utilities",
        accountId,
        kind: "utilities",
        status: "active",
        notes: "",
      },
    },
  });
}
test("forecast boundaries reject unsupported horizons and retain the final recurring payment", () => {
  const s = recurring(initial(), "last-month", "9999-12-15");
  assert.throws(
    () => forecast(s, { asOf: "9999-12-25", days: 30, scenario: "base" }),
    /valid date/,
  );
  const f = forecast(s, { asOf: "9999-12-01", days: 30, scenario: "base" });
  assert.equal(f.end, "9999-12-31");
  assert.deepEqual(
    f.events.map((e) => [e.id, e.date, e.cents]),
    [["recurring:last-month", "9999-12-15", -1n]],
  );
  assert.equal(f.household.end, f.household.starting - 1n);
});
test("monthly occurrences clamp using the existing calendar utility and remain bounded", () => {
  const s = recurring(initial(), "monthly", "2026-01-31");
  const f = forecast(s, options);
  assert.deepEqual(
    f.events.map((e) => e.date),
    ["2026-01-31", "2026-02-28", "2026-03-28"],
  );
  assert.equal(f.household.end, 9997n);
});
test("overdue invoices and stale recurring templates are listed once without catchup or cash impact", () => {
  let s = recurring(initial(), "stale", "2000-01-01");
  s = change(s, "invoice", {
    id: "overdue",
    bookId: "business-4",
    payer: "Client",
    reference: "INV",
    issuedDate: "2025-01-01",
    dueDate: "2025-12-31",
    amount: "10",
    status: "open",
    notes: "",
  });
  const f = forecast(s, options);
  assert.equal(f.overdue.length, 2);
  assert.equal(f.events.length, 0);
  assert.equal(f.household.end, 10000n);
});
test("paid invoice links avoid double deposits; a voided actual receipt reopens its estimate", () => {
  let s = change(initial(), "invoice", {
    id: "inv",
    bookId: "business-4",
    payer: "Client",
    reference: "INV",
    issuedDate: "2026-01-01",
    dueDate: "2026-01-10",
    amount: "10",
    status: "open",
    notes: "",
  });
  s = applyCommand(s, {
    id: "income",
    expectedRevision: s.revision,
    type: "income",
    payload: {
      bookId: "business-4",
      date: "2026-01-10",
      payer: "Client",
      category: "Services",
      channel: "Client invoice",
      reference: "INV",
      memo: "",
      gross: "10",
      fees: "0",
      destinationAccountId: "business-4.bank",
    },
  });
  s = change(s, "invoice-payment", {
    id: "link",
    invoiceId: "inv",
    transactionId: "income",
    amount: "10",
  });
  let f = forecast(s, options);
  assert.equal(f.events.length, 1);
  assert.equal(f.events[0]?.source, "recorded");
  assert.equal(f.books.find((b) => b.bookId === "business-4")?.end, 3000n);
  s = applyCommand(s, {
    id: "void-income",
    expectedRevision: s.revision,
    type: "void",
    payload: { targetId: "income", reason: "Correction", recordedAt: "2026-01-11T00:00:00.000Z" },
  });
  f = forecast(s, options);
  assert.equal(f.events.filter((e) => e.source === "invoice").length, 1);
  assert.equal(f.books.find((b) => b.bookId === "business-4")?.end, 3000n);
  assert.equal(forecast(s, { ...options, asOf: "2026-01-11" }).overdue.length, 1);
});
test("future recorded cash is scheduled once and same-day as-of cash belongs to starting balance", () => {
  const s = applyCommand(initial(), {
    id: "income",
    expectedRevision: 1,
    type: "income",
    payload: {
      bookId: "business-4",
      date: "2026-01-02",
      payer: "Client",
      category: "Services",
      channel: "Client invoice",
      reference: "",
      memo: "",
      gross: "1.01",
      fees: "0",
      destinationAccountId: "business-4.bank",
    },
  });
  assert.equal(forecast(s, options).books.find((b) => b.bookId === "business-4")?.end, 2101n);
  const f = forecast(s, { ...options, asOf: "2026-01-02" });
  assert.equal(f.events.length, 0);
  assert.equal(f.books.find((b) => b.bookId === "business-4")?.starting, 2101n);
});

test("negative day-end cash and available lows include current earmarks only once", () => {
  let s = change(initial(), "goal", {
    id: "reserve",
    bookId: "business-4",
    name: "Buffer",
    target: "100",
    reserved: "5",
    dueDate: "",
    kind: "reserve",
    archived: false,
    notes: "",
  });
  s = change(s, "forecast-event", {
    id: "out",
    bookId: "business-4",
    name: "Bill",
    date: "2026-01-02",
    amount: "25.01",
    direction: "out",
    scenario: "base",
    active: true,
  });
  s = change(s, "forecast-event", {
    id: "in",
    bookId: "business-4",
    name: "Receipt",
    date: "2026-01-03",
    amount: "10",
    direction: "in",
    scenario: "base",
    active: true,
  });
  const b = forecast(s, options).books.find((b) => b.bookId === "business-4")!;
  assert.equal(b.low, -501n);
  assert.equal(b.lowAvailable, -1001n);
  assert.equal(b.end, 499n);
  assert.equal(b.available, -1n);
  assert.equal(b.lowDate, "2026-01-02");
});
test("card-funded, paused and cancelled recurring templates do not become bank outflows", () => {
  let s = recurring(initial(), "card", "2026-01-03", "household.card");
  for (const status of ["paused", "cancelled"] as const)
    s = applyCommand(s, {
      id: `${status}-op`,
      expectedRevision: s.revision,
      type: "workspace-change",
      payload: {
        kind: "recurring",
        value: {
          id: status,
          bookId: "household",
          personId: "",
          name: status,
          payee: "Utility",
          amount: "10",
          frequency: "monthly",
          nextDate: "2026-01-02",
          category: "Utilities",
          accountId: "household.bank",
          kind: "utilities",
          status,
          notes: "",
        },
      },
    });
  const f = forecast(s, options);
  assert.equal(f.events.length, 0);
  assert.equal(f.household.end, 10000n);
});

function secondBank(s: State) {
  return applyCommand(s, {
    id: "savings",
    expectedRevision: s.revision,
    type: "account-create",
    payload: {
      bookId: "household",
      name: "Savings",
      paymentType: "bank",
      openingDate: "2026-01-01",
      openingBalance: "0",
      recordedAt: "2026-01-01T00:00:00.000Z",
    },
  });
}

test("account forecast retains transfer legs and reversals while book cash nets to zero", () => {
  let s = secondBank(initial());
  s = applyCommand(s, {
    id: "move",
    expectedRevision: s.revision,
    type: "transfer",
    payload: {
      bookId: "household",
      type: "bank-transfer",
      date: "2026-01-05",
      amount: "30.01",
      memo: "Move to savings",
      fromAccountId: "household.bank",
      toAccountId: "household.account.savings",
    },
  });
  const before = structuredClone(s);
  const f = accountForecast(s, options);
  assert.equal(f.events.length, 2);
  assert.equal(
    f.events.reduce((n, e) => n + e.cents, 0n),
    0n,
  );
  assert.equal(f.accounts.find((a) => a.accountId === "household.bank")?.end, 6999n);
  assert.equal(f.accounts.find((a) => a.accountId === "household.account.savings")?.end, 3001n);
  assert.equal(forecast(s, options).household.end, 10000n);
  assert.deepEqual(s, before);
  s = applyCommand(s, {
    id: "undo",
    expectedRevision: s.revision,
    type: "void",
    payload: { targetId: "move", reason: "Correction", recordedAt: "2026-01-06T00:00:00.000Z" },
  });
  assert.equal(
    accountForecast(s, options).accounts.find((a) => a.accountId === "household.bank")?.end,
    10000n,
  );
  assert.equal(accountForecast(s, { ...options, asOf: "2026-01-05" }).events.length, 0);
});

test("account projections assign recurring only; invoices and manual sources remain unknown", () => {
  let s = recurring(initial(), "known", "2026-01-03");
  s = change(s, "forecast-event", {
    id: "unknown",
    bookId: "household",
    name: "Estimate",
    date: "2026-01-04",
    amount: "0.03",
    direction: "in",
    scenario: "base",
    active: true,
  });
  s = change(s, "invoice", {
    id: "unknown-invoice",
    bookId: "business-4",
    payer: "Client",
    reference: "INV",
    issuedDate: "2026-01-01",
    dueDate: "2026-01-05",
    amount: "0.02",
    status: "open",
    notes: "",
  });
  const f = accountForecast(s, options);
  assert.equal(f.accounts.find((a) => a.accountId === "household.bank")?.end, 9997n);
  assert.equal(f.unassigned.length, 2);
  assert.ok(f.unassigned.every((e) => e.accountId === null));
  assert.ok(
    f.events.filter((e) => e.source === "recurring").every((e) => e.accountId === "household.bank"),
  );
  const excluded = accountForecast(s, {
    ...options,
    exclude: ["recurring:known", "manual:unknown"],
  });
  assert.equal(excluded.events.length, 1);
  assert.equal(excluded.events[0]?.source, "invoice");
  assert.equal(forecast(s, options).household.end, 10000n);
});

const purchase = {
  bookId: "household",
  accountId: "household.bank",
  date: "2026-01-02",
  amount: "90.01",
};
test("affordability uses exact cents, book earmarks, earliest day-end lows and never posts", () => {
  let s = change(initial(), "goal", {
    id: "reserve",
    bookId: "household",
    name: "Buffer",
    target: "10",
    reserved: "10",
    dueDate: "",
    kind: "reserve",
    archived: false,
    notes: "",
  });
  s = change(s, "forecast-event", {
    id: "later",
    bookId: "household",
    name: "Later receipt",
    date: "2026-01-03",
    amount: "20",
    direction: "in",
    scenario: "base",
    active: true,
  });
  const original = structuredClone(s),
    p = affordability(s, options, purchase);
  assert.equal(p.book.before.lowAvailable, 9000n);
  assert.equal(p.book.after.lowAvailable, -1n);
  assert.equal(p.book.after.lowDate, "2026-01-02");
  assert.equal(p.account?.after.low, 999n);
  assert.equal(p.coversPurchase, false);
  assert.equal(p.unassigned.length, 1);
  assert.deepEqual(s, original);
  const exact = affordability(s, options, { ...purchase, amount: "90.00" });
  assert.equal(exact.book.after.lowAvailable, 0n);
  assert.equal(exact.coversPurchase, true);
  assert.equal(
    affordability(s, options, { ...purchase, date: options.asOf }).book.after.lowDate,
    options.asOf,
  );
  assert.equal(
    affordability(s, options, { ...purchase, date: "2026-04-01" }).book.after.lowAvailable,
    1999n,
  );
});

test("book cash cannot fund a purchase from a different empty bank; unknown funding is explicit", () => {
  const s = secondBank(initial());
  const p = affordability(s, options, {
    ...purchase,
    accountId: "household.account.savings",
    amount: "0.01",
  });
  assert.equal(p.book.after.lowAvailable, 9999n);
  assert.equal(p.account?.after.low, -1n);
  assert.equal(p.coversPurchase, false);
  const unknown = affordability(s, options, { ...purchase, accountId: undefined });
  assert.equal(unknown.account, null);
  assert.equal(unknown.coversPurchase, false);
});

test("purchase preview respects same-day netting, overdue estimates and inclusive horizon", () => {
  let s = recurring(initial(), "overdue", "2025-12-31");
  s = change(s, "forecast-event", {
    id: "same-day",
    bookId: "household",
    name: "Estimate",
    date: "2026-01-02",
    amount: "20",
    direction: "in",
    scenario: "base",
    active: true,
  });
  const p = affordability(s, options, { ...purchase, amount: "110" });
  assert.equal(p.book.after.low, 1000n);
  assert.equal(p.account?.after.low, -1000n);
  assert.equal(p.overdue.length, 1);
  assert.equal(p.overdue[0]?.accountId, "household.bank");
  assert.equal(
    affordability(s, options, { ...purchase, date: "2026-04-01", amount: "110" }).book.after
      .lowDate,
    "2026-04-01",
  );
});

test("purchase inputs reject precision loss, invalid dates, horizons and foreign accounts", () => {
  const s = initial();
  for (const amount of ["0", "-1", "0.001", "1e2", "NaN", "9999999999999"])
    assert.throws(() => affordability(s, options, { ...purchase, amount }));
  for (const date of ["2025-12-31", "2026-04-02", "2026-02-30", "invalid"])
    assert.throws(() => affordability(s, options, { ...purchase, date }));
  for (const accountId of ["missing", "household.card", "business-4.bank"])
    assert.throws(() => affordability(s, options, { ...purchase, accountId }));
  assert.throws(() => affordability(s, options, { ...purchase, bookId: "missing" }));
  assert.throws(() => affordability(s, { ...options, days: 0 }, purchase));
  assert.throws(() => accountForecast(s, { ...options, days: 3661 }));
  const large = affordability(s, options, { ...purchase, amount: "999999999999.99" });
  assert.equal(large.purchase.cents, 99999999999999n);
});

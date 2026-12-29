import assert from "node:assert/strict";
import { test } from "node:test";
import { createState, applyCommand, type State, type Command } from "../src/shared/domain.js";
import {
  attentionItems,
  financialCalendar,
  calendarIcs,
  calendarEnd,
} from "../src/shared/attention.js";
import { monthlyInsights } from "../src/shared/monthly-insights.js";
import { forecast } from "../src/shared/forecast.js";
import { todaySummary } from "../src/shared/today-summary.js";
import { readRoute, reviewSourceRoute, routeHref } from "../src/web/routes.js";
import { checksum } from "../src/shared/backup.js";
import { inferMapping } from "../src/shared/csv.js";

const stamp = "2026-01-01T00:00:00.000Z";
function initial(withBusiness = false) {
  return createState(
    {
      name: "Synthetic planning",
      mainBalance: "1000",
      mainCardBalance: "0",
      openingDate: "2026-01-01",
      people: ["Alex"],
      businesses: withBusiness
        ? [{ name: "Studio", owner: "Alex", balance: "0", cardBalance: "0" }]
        : [],
    },
    "attention-test",
    stamp,
  );
}
function command(s: State, id: string, type: Command["type"], payload: unknown) {
  return applyCommand(s, { id, type, payload, expectedRevision: s.revision } as Command);
}
function recurring(s: State, id = "bill", nextDate = "2026-01-10") {
  return command(s, `template-${s.revision}`, "workspace-change", {
    kind: "recurring",
    value: {
      id,
      bookId: "household",
      personId: "",
      name: "Utility",
      payee: "Utility",
      amount: "10.01",
      frequency: "monthly",
      nextDate,
      category: "Utilities",
      accountId: "household.bank",
      kind: "utilities",
      status: "active",
      notes: "",
    },
  });
}
function expense(s: State, id: string, date: string, amount = "10.01") {
  return command(s, id, "personal-expense", {
    date,
    amount,
    payee: "Utility",
    category: "Utilities",
    memo: "",
    fundingAccountId: "household.bank",
  });
}

test("calendar expands bounded schedules and exact amounts without fabricating overdue catch-up", () => {
  let s = recurring(initial(), "current", "2026-01-31");
  s = recurring(s, "stale", "2025-12-10");
  const before = JSON.stringify(s),
    items = financialCalendar(s, "2026-01-01", "2026-03-31");
  assert.deepEqual(
    items.map((i) => i.date),
    ["2026-01-31", "2026-02-28", "2026-03-28"],
  );
  assert(items.every((i) => i.cents === 1001n));
  assert.equal(JSON.stringify(s), before);
  assert.equal(financialCalendar(s, "2026-01-01", "2026-03-31", "missing").length, 0);
  assert(attentionItems(s, "2026-01-01").some((i) => i.sourceId === "stale"));
  assert.throws(() => financialCalendar(s, "2026-01-01", "2027-02-01"), /366 days/);
  assert.throws(() => calendarEnd("9999-12-25", 30), /valid date/);
  assert.equal(calendarEnd("2028-02-28", 3), "2028-03-01");
});
test("matched bills disappear from calendar but stale next-date tasks remain; void releases match", () => {
  let s = expense(recurring(initial()), "payment", "2026-01-10");
  s = command(s, "link-op", "finance-change", {
    kind: "recurring-link",
    value: {
      id: "link",
      templateId: "bill",
      dueDate: "2026-01-10",
      transactionId: "payment",
      expectedCents: "1001",
    },
  });
  assert.equal(financialCalendar(s, "2026-01-01", "2026-01-31").length, 0);
  assert.match(
    attentionItems(s, "2026-01-11").find((i) => i.kind === "recurring")!.detail,
    /Payment matched/,
  );
  s = command(s, "void-payment", "void", {
    targetId: "payment",
    reason: "Synthetic correction",
    recordedAt: stamp,
  });
  assert.equal(financialCalendar(s, "2026-01-01", "2026-01-31").length, 1);
});
function paidBill() {
  const s = expense(recurring(initial()), "paid", "2026-01-09", "10.02");
  return command(s, "confirm", "finance-change", {
    kind: "recurring-link",
    value: {
      id: "january",
      templateId: "bill",
      dueDate: "2026-01-10",
      transactionId: "paid",
      expectedCents: "1001",
    },
  });
}

test("a stale paid date cannot hide the next unconfirmed bill from Today and attention", () => {
  const s = paidBill();
  const reviews = (asOf: string) =>
    todaySummary(s, asOf, "household").attention.filter((i) => i.kind === "recurring");
  assert.deepEqual(reviews("2026-01-09"), []);
  assert.match(reviews("2026-01-10")[0]!.detail, /Payment matched/);
  assert.deepEqual(reviewSourceRoute(reviews("2026-01-10")[0]!), {
    page: "recurring",
    book: "household",
    record: "bill",
  });
  assert.equal(reviews("2026-01-10")[0]!.cents, undefined);
  assert.deepEqual(
    reviews("2026-02-10").map((i) => [i.date, i.cents]),
    [["2026-02-10", 1001n]],
  );
  assert.doesNotMatch(reviews("2026-03-22")[0]!.detail, /Payment matched/);
  assert.equal(reviews("2026-03-22")[0]?.date, "2026-02-10");
});

test("voided links keep their original expectation and stay reviewable after advancement", () => {
  let s = command(paidBill(), "new-expectation", "finance-change", {
    kind: "recurring-metadata",
    value: { id: "bill", renewalDate: "", cancelBy: "", expectedCents: "2301", notes: "" },
  });
  s = command(s, "void-paid", "void", {
    targetId: "paid",
    reason: "Correction",
    recordedAt: stamp,
  });
  assert.deepEqual(
    financialCalendar(s, "2026-01-10", "2026-02-10").map((e) => e.cents),
    [1001n, 2301n],
  );
  const cash = forecast(s, { asOf: "2026-01-09", days: 45, scenario: "base" });
  assert.deepEqual(
    cash.events.map((e) => e.cents),
    [-1001n, -2301n],
  );
  assert.deepEqual(
    attentionItems(s, "2026-01-10")
      .filter((i) => i.kind === "recurring")
      .map((i) => i.cents),
    [1001n],
  );
  s = recurring(s, "bill", "2026-02-10");
  const tasks = () =>
    attentionItems(s, "2026-02-10", "household").filter((i) => i.kind === "recurring");
  assert.deepEqual(
    tasks().map((i) => i.date),
    ["2026-01-10", "2026-02-10"],
  );
  assert.match(tasks()[0]!.detail, /voided/i);
  assert.deepEqual(reviewSourceRoute(tasks()[0]!), {
    page: "recurring-tracking",
    book: "household",
    record: "bill",
    from: "2026-01-01",
  });
  assert.deepEqual(attentionItems(s, "2026-02-10", "business-a"), []);
  assert.deepEqual(
    financialCalendar(s, "2026-01-10", "2026-02-10").map((e) => e.cents),
    [2301n],
  );
  s = command(s, "clear", "finance-change", {
    kind: "recurring-link",
    value: {
      id: "january",
      templateId: "bill",
      dueDate: "2026-01-10",
      transactionId: "",
      expectedCents: "1001",
    },
  });
  assert.deepEqual(
    tasks().map((i) => i.date),
    ["2026-02-10"],
  );
});

test("renewal deadlines and amount overrides share tracked definitions", () => {
  let s = recurring(initial());
  s = command(s, "metadata", "finance-change", {
    kind: "recurring-metadata",
    value: {
      id: "bill",
      renewalDate: "2026-02-01",
      cancelBy: "2026-01-20",
      expectedCents: "999",
      notes: "",
    },
  });
  const items = financialCalendar(s, "2026-01-01", "2026-02-01");
  assert.equal(items.find((i) => i.kind === "bill")?.cents, 999n);
  assert(items.some((i) => i.kind === "cancellation"));
  assert(items.some((i) => i.kind === "renewal"));
  assert(attentionItems(s, "2026-01-20").some((i) => i.kind === "cancellation"));
});
test("paid and cancelled invoices do not become calendar receipts; due today is not overdue", () => {
  let s = initial(true);
  s = command(s, "invoice-op", "portfolio-change", {
    kind: "invoice",
    value: {
      id: "invoice",
      bookId: "business-a",
      payer: "Synthetic client",
      reference: "INV1",
      issuedDate: "2026-01-01",
      dueDate: "2026-01-10",
      amount: "5.01",
      status: "open",
      notes: "",
    },
  });
  assert.equal(financialCalendar(s, "2026-01-01", "2026-01-31")[0]?.cents, 501n);
  assert(!attentionItems(s, "2026-01-10").some((i) => i.kind === "invoice"));
  assert(attentionItems(s, "2026-01-11").some((i) => i.kind === "invoice"));
  s = command(s, "cancel-invoice", "portfolio-change", {
    kind: "invoice",
    value: {
      id: "invoice",
      bookId: "business-a",
      payer: "Synthetic client",
      reference: "INV1",
      issuedDate: "2026-01-01",
      dueDate: "2026-01-10",
      amount: "5.01",
      status: "cancelled",
      notes: "",
    },
  });
  assert.equal(financialCalendar(s, "2026-01-01", "2026-01-31").length, 0);
});
test("statement coverage is explicit and unrelated future accounts need no prior-month review", () => {
  const s = initial();
  assert(!attentionItems(s, "2026-01-10").some((i) => i.kind === "reconcile"));
  assert.equal(attentionItems(s, "2026-02-01").filter((i) => i.kind === "reconcile").length, 2);
  assert.equal(attentionItems(s, "2026-02-01", "missing").length, 0);
});
test("pending import tasks retain each source file and account without changing records", async () => {
  let s = initial();
  for (const id of ["older", "newer"]) {
    const sourceText = `Date,Description,Amount,ID\n2026-01-10,Synthetic ${id},-1.01,${id}`;
    s = command(s, id, "import-file", {
      accountId: "household.bank",
      fileName: `${id}.csv`,
      sourceText,
      sha256: await checksum(new TextEncoder().encode(sourceText)),
      mapping: inferMapping(["Date", "Description", "Amount", "ID"], ","),
      recordedAt: stamp,
    });
  }
  const before = JSON.stringify(s);
  const tasks = attentionItems(s, "2026-02-01", "household").filter((i) => i.kind === "import");
  assert.equal(tasks.length, 2);
  for (const id of ["older", "newer"]) {
    const task = tasks.find((i) => i.id === `import:${id}`)!;
    assert.equal(task.sourceId, id);
    assert.equal(task.accountId, "household.bank");
    assert.match(task.title, new RegExp(`${id}\\.csv`));
  }
  assert.equal(attentionItems(s, "2026-02-01", "missing").length, 0);
  assert.equal(JSON.stringify(s), before);
});
test("ICS escapes content, folds UTF-8 lines, retains stable unique IDs and opt-in alarms", () => {
  const item = {
    id: "test",
    kind: "bill" as const,
    bookId: "household",
    sourceId: "bill",
    title: "é".repeat(90) + ",;\\\nBEGIN:VALARM",
    date: "2026-01-10",
  };
  const content = calendarIcs("dataset", [item], stamp);
  assert(!content.includes("\r\nBEGIN:VALARM"));
  assert(content.includes("\\,\\;\\\\\\nBEGIN:VALARM"));
  assert(content.split("\r\n").every((line) => new TextEncoder().encode(line).length <= 75));
  assert(calendarIcs("dataset", [item], stamp, true).includes("\r\nBEGIN:VALARM\r\n"));
  const uid = (text: string) => text.replace(/\r\n /g, "").match(/UID:(.*)\r\n/)![1];
  assert.equal(uid(content), uid(calendarIcs("dataset", [item], "2026-02-01T00:00:00.000Z")));
  assert.notEqual(uid(content), uid(calendarIcs("another", [item], stamp)));
});
test("monthly differences use exact recorded cents and category evidence with no state changes", () => {
  let s = expense(initial(), "jan", "2026-01-10", "10.01");
  s = expense(s, "feb", "2026-02-10", "12.03");
  const before = JSON.stringify(s),
    result = monthlyInsights(s, "household", "2026-02");
  assert.equal(result.prior?.expense, 1001n);
  assert.equal(result.current.expense, 1203n);
  assert.deepEqual(result.changes, [
    { category: "Utilities", current: 1203n, previous: 1001n, change: 202n },
  ]);
  assert.equal(JSON.stringify(s), before);
  assert.throws(() => monthlyInsights(s, "missing", "2026-02"), /existing book/);
});
test("attention book and review date survive route reload; unrelated filters are discarded", () => {
  const base = new URL("https://example.invalid/?page=overview");
  const route = { page: "attention" as const, book: "household", from: "2026-01-10" };
  assert.deepEqual(readRoute(new URL(routeHref(route, base), base)), route);
});

test("monthly category reports preserve supported financial dates at the 1900 boundary", () => {
  for (const month of ["1899-12", "1900-01", "1900-02"]) {
    let s = createState(
      {
        name: "Synthetic historical report",
        openingDate: "1899-01-01",
        mainBalance: "100",
        mainCardBalance: "0",
        people: ["Alex"],
        businesses: [],
      },
      "old-report",
      stamp,
    );
    assert.deepEqual(monthlyInsights(s, "household", month).changes, []);
    s = expense(s, "historical", `${month}-10`, "1.01");
    assert.equal(monthlyInsights(s, "household", month).changes[0]?.current, 101n);
  }
  assert.equal(monthlyInsights(initial(), "household", "0000-01").prior, undefined);
});
test("standalone calendar is a method-free component tree with unique dated events", () => {
  const items = financialCalendar(recurring(initial()), "2026-01-01", "2026-03-31");
  const content = calendarIcs("dataset", items, stamp, true).replace(/\r\n /g, "");
  const lines = content.trim().split("\r\n");
  assert(!lines.some((line) => line.startsWith("METHOD:")));
  const stack: string[] = [],
    uids: string[] = [];
  for (const line of lines) {
    if (line.startsWith("BEGIN:")) stack.push(line.slice(6));
    else if (line.startsWith("END:")) assert.equal(stack.pop(), line.slice(4));
    else if (line.startsWith("UID:")) uids.push(line.slice(4));
  }
  assert.deepEqual(stack, []);
  assert.equal(new Set(uids).size, items.length);
  assert.equal(lines.filter((line) => line.startsWith("DTSTART;VALUE=DATE:")).length, items.length);
});

test("refund-only comparisons retain original categories and each shared book's actual cents", () => {
  let s = initial(true);
  s = command(s, "shared-source", "portfolio-change", {
    kind: "shared-expense",
    value: {
      id: "shared-source",
      date: "2026-01-10",
      payee: "Shared synthetic utility",
      fundingAccountId: "household.bank",
      total: "0.03",
      memo: "",
      allocations: [
        { bookId: "household", category: "Utilities", amount: "0.01" },
        { bookId: "business-a", category: "Network", amount: "0.02" },
      ],
    },
  });
  s = command(s, "shared-return", "finance-change", {
    kind: "refund",
    value: {
      id: "shared-return",
      targetId: "shared-source",
      date: "2026-03-01",
      amount: "0.03",
      accountId: "household.bank",
      reason: "Synthetic return",
    },
  });
  assert.deepEqual(monthlyInsights(s, "household", "2026-03").changes, [
    { category: "Utilities", current: -1n, previous: 0n, change: -1n },
  ]);
  assert.deepEqual(monthlyInsights(s, "business-a", "2026-03").changes, [
    { category: "Network", current: -2n, previous: 0n, change: -2n },
  ]);
});

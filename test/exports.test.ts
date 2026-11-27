import { test } from "node:test";
import assert from "node:assert/strict";
import {
  accountBalance,
  applyCommand,
  createState,
  validateState,
  type State,
} from "../src/shared/domain.js";
import { exportCsv } from "../src/shared/exports.js";
import { parseCsv } from "../src/shared/csv.js";
import { parseMoney } from "../src/shared/money.js";
import { type PortfolioCommand, type PortfolioValues } from "../src/shared/portfolio.js";
import {
  filterTransactions,
  transactionRecords,
  transactionsCsv,
} from "../src/shared/transactions.js";

function portfolio<K extends keyof PortfolioValues>(
  s: State,
  kind: K,
  value: PortfolioValues[K],
): State {
  return applyCommand(s, {
    id: kind === "owner" ? `owner-${s.revision}` : value.id,
    expectedRevision: s.revision,
    type: "portfolio-change",
    payload: { kind, value },
  } as PortfolioCommand);
}

function initial() {
  return createState(
    {
      name: "Synthetic household",

      mainBalance: "1000",
      mainCardBalance: "0",
      people: ["Jordan Rivera"],
      businesses: Array.from({ length: 4 }, (_, i) => ({
        name: `Synthetic business ${i + 1}`,
        owner: "Jordan Rivera",
        balance: "100",
        cardBalance: "0",
      })),
    },
    "exports",
    "2026-10-01T00:00:00.000Z",
  );
}

function fixture() {
  let s = initial();
  for (const [id, type, date, amount] of [
    ["funding", "owner-funding", "2026-10-01", "100"],
    ["withdrawal", "owner-withdrawal", "2026-10-02", "25"],
  ] as const)
    s = applyCommand(s, {
      id,
      expectedRevision: s.revision,
      type: "transfer",
      payload: { bookId: "business-a", type, date, amount, memo: "Owner cash" },
    });
  s = applyCommand(s, {
    id: "purchase",
    expectedRevision: s.revision,
    type: "purchase",
    payload: {
      bookId: "business-b",
      date: "2026-10-03",
      payee: "Supplies vendor",
      category: "Supplies",
      total: "60",
      businessPercent: "75",
      fundingAccountId: "household.bank",
      memo: "Mixed use",
    },
  });
  s = applyCommand(s, {
    id: "repayment",
    expectedRevision: s.revision,
    type: "repayment",
    payload: {
      purchaseId: "purchase",
      date: "2026-10-04",
      amount: "10",
      destinationAccountId: "household.bank",
    },
  });
  s = portfolio(s, "owner", {
    id: "jordan",
    name: "Jordan Rivera",
    personId: "person-1",
    archived: false,
  });
  s = portfolio(s, "owner-movement", {
    id: "named-owner",
    bookId: "business-3",
    ownerId: "jordan",
    date: "2026-10-05",
    kind: "contribution",
    amount: "50",
    accountId: "business-3.bank",
    householdAccountId: "household.bank",
    memo: "Named contribution",
  });
  return portfolio(s, "shared-expense", {
    id: "shared",
    date: "2026-10-06",
    payee: "Shared vendor",
    fundingAccountId: "household.bank",
    total: "40",
    memo: "Two business shares",
    allocations: [
      { bookId: "business-a", amount: "24.99", category: "Software" },
      { bookId: "business-4", amount: "15.01", category: "Advertising" },
    ],
  });
}

function rows(source: string): string[][] {
  // The import parser intentionally requires a data row; exports may be header-only.
  return source.indexOf("\r\n") === source.length - 2 ? [] : parseCsv(source, ",").slice(1);
}

function sharedRepayment(s: State) {
  return portfolio(s, "interbook-payment", {
    id: "shared-repayment",
    expenseId: "shared",
    bookId: "business-4",
    date: "2026-10-07",
    amount: "5.01",
    fromAccountId: "business-4.bank",
    toAccountId: "household.bank",
    memo: "Partial repayment",
  });
}

test("household export includes all six ledger operations behind a 1000 to 785 bank movement", () => {
  const s = fixture(),
    before = structuredClone(s);
  assert.equal(accountBalance(s, "household.bank"), 78500n);
  assert.deepEqual(validateState(s), s);
  const browserRows = filterTransactions(s, transactionRecords(s), { book: "household" });
  assert.equal(browserRows.length, 6);
  const exported = rows(exportCsv(s, "transactions", "household"));
  assert.deepEqual(exported, [
    [
      "funding",
      "2026-10-01",
      "Synthetic business 1",
      "owner-funding",
      "",
      "",
      "100.00",
      "0.00",
      "100.00",
      "household.bank → business-a.bank",
      "",
      "Owner cash",
      "active",
    ],
    [
      "withdrawal",
      "2026-10-02",
      "Synthetic business 1",
      "owner-withdrawal",
      "",
      "",
      "25.00",
      "0.00",
      "25.00",
      "business-a.bank → household.bank",
      "",
      "Owner cash",
      "active",
    ],
    [
      "purchase",
      "2026-10-03",
      "Synthetic business 2",
      "Business expense",
      "Supplies vendor",
      "Supplies",
      "60.00",
      "0.00",
      "45.00",
      "household.bank",
      "",
      "Mixed use",
      "active",
    ],
    [
      "repayment",
      "2026-10-04",
      "Synthetic business 2",
      "Reimbursement",
      "Supplies vendor",
      "",
      "10.00",
      "0.00",
      "10.00",
      "business-b.bank → household.bank",
      "",
      "",
      "active",
    ],
    [
      "named-owner",
      "2026-10-05",
      "Synthetic business 3",
      "Owner contribution",
      "Jordan Rivera",
      "",
      "50.00",
      "0.00",
      "50.00",
      "business-3.bank",
      "jordan",
      "Named contribution",
      "active",
    ],
    [
      "shared",
      "2026-10-06",
      "Synthetic household",
      "Shared expense funding",
      "Shared vendor",
      "",
      "0.00",
      "0.00",
      "40.00",
      "household.bank",
      "",
      "Two business shares",
      "active",
    ],
  ]);
  assert.equal(new Set(exported.map((r) => r[0])).size, 6);
  assert.deepEqual(s, before);
});

test("filtered full and individual record exports agree on ledger participation and retain distinct schemas", () => {
  const s = sharedRepayment(fixture());
  assert.equal(accountBalance(s, "household.bank"), 79001n);
  const records = transactionRecords(s);
  for (const book of s.books) {
    const matches = filterTransactions(s, records, { book: book.id }),
      detailed = rows(exportCsv(s, "transactions", book.id)),
      filtered = rows(transactionsCsv(s, matches));
    assert.deepEqual(
      [...new Set(detailed.map((r) => r[0]))].sort(),
      matches.map((r) => r.id).sort(),
      book.id,
    );
    assert.equal(filtered.length, matches.length);
    for (const record of matches) {
      const targeted = rows(
        transactionsCsv(
          s,
          filterTransactions(s, records, {
            book: book.id,
            record: record.id,
          }),
        ),
      );
      assert.equal(targeted.length, 1, `${book.id}: ${record.id}`);
      assert.deepEqual(
        targeted[0],
        filtered.find((r) => r[0] === record.id),
      );
      assert.equal(parseMoney(targeted[0]![7]!), BigInt(record.cents));
      for (const id of record.bookIds)
        assert.ok(targeted[0]![4]!.includes(s.books.find((b) => b.id === id)!.name));
    }
  }
  const household = rows(exportCsv(s, "transactions", "household"));
  assert.deepEqual(
    household.find((r) => r[0] === "shared-repayment"),
    [
      "shared-repayment",
      "2026-10-07",
      "Synthetic business 4",
      "Shared expense repayment",
      "",
      "",
      "5.01",
      "0.00",
      "5.01",
      "business-4.bank → household.bank",
      "",
      "Partial repayment",
      "active",
    ],
  );
  const all = rows(exportCsv(s, "transactions")),
    allocations = all.filter((r) => r[0] === "shared");
  assert.equal(all.length, 8);
  assert.deepEqual(
    allocations.map((r) => r.slice(2, 9)),
    [
      [
        "Synthetic business 1",
        "Shared expense allocation",
        "Shared vendor",
        "Software",
        "24.99",
        "0.00",
        "24.99",
      ],
      [
        "Synthetic business 4",
        "Shared expense allocation",
        "Shared vendor",
        "Advertising",
        "15.01",
        "0.00",
        "15.01",
      ],
    ],
  );
  assert.equal(
    allocations.reduce((sum, r) => sum + parseMoney(r[6]!), 0n),
    4000n,
  );
  assert.ok(!all.some((r) => r[3] === "Shared expense funding"));
});

test("shared funding without a share is explicit; funders with a share retain only their exact allocation", () => {
  for (const fundingBook of ["household", "business-3"]) {
    for (const ownShare of [false, true]) {
      const s = portfolio(initial(), "shared-expense", {
        id: "split-cents",
        date: "2026-10-10",
        payee: ' =HYPERLINK("unsafe")',
        fundingAccountId: `${fundingBook}.card`,
        total: "0.05",
        memo: 'Vendor, "quoted"\nSecond line',
        allocations: [
          {
            bookId: ownShare ? fundingBook : "business-a",
            amount: "0.02",
            category: "First share",
          },
          { bookId: "business-4", amount: "0.03", category: "Second share" },
        ],
      });
      const funded = rows(exportCsv(s, "transactions", fundingBook));
      assert.equal(funded.length, 1);
      assert.equal(funded[0]![0], "split-cents");
      assert.equal(funded[0]![2], s.books.find((b) => b.id === fundingBook)!.name);
      assert.equal(
        funded[0]![3],
        ownShare ? "Shared expense allocation" : "Shared expense funding",
      );
      assert.equal(funded[0]![4], '\' =HYPERLINK("unsafe")');
      assert.deepEqual(
        funded[0]!.slice(6, 9),
        ownShare ? ["0.02", "0.00", "0.02"] : ["0.00", "0.00", "0.05"],
      );
      assert.equal(funded[0]![11], 'Vendor, "quoted"\nSecond line');
      const all = rows(exportCsv(s, "transactions"));
      assert.equal(all.length, 2);
      assert.equal(
        all.reduce((sum, r) => sum + parseMoney(r[6]!), 0n),
        5n,
      );
      assert.equal(
        all.reduce((sum, r) => sum + parseMoney(r[8]!), 0n),
        5n,
      );
      assert.deepEqual(rows(exportCsv(s, "transactions", "business-b")), []);
    }
  }
});

test("ledger participation includes personal use paid by a business but excludes movements outside tracked household accounts", () => {
  let s = initial();
  for (const businessPercent of ["75", "100"])
    s = applyCommand(s, {
      id: `purchase-${businessPercent}`,
      expectedRevision: s.revision,
      type: "purchase",
      payload: {
        bookId: "business-a",
        date: "2026-10-01",
        payee: "Business-funded vendor",
        category: "Supplies",
        total: "12.37",
        businessPercent,
        fundingAccountId: "business-a.bank",
        memo: "",
      },
    });
  s = portfolio(s, "owner", {
    id: "outside",
    name: "Outside owner",
    personId: "",
    archived: false,
  });
  for (const kind of ["contribution", "expense-paid"] as const)
    s = portfolio(s, "owner-movement", {
      id: `outside-${kind}`,
      bookId: "business-b",
      ownerId: "outside",
      date: "2026-10-01",
      kind,
      amount: "9.99",
      accountId: kind === "expense-paid" ? "" : "business-b.bank",
      householdAccountId: "",
      memo: "",
    });
  assert.equal(accountBalance(s, "household.bank"), 100000n);
  const household = rows(exportCsv(s, "transactions", "household"));
  assert.equal(household.length, 1);
  assert.equal(household[0]![0], "purchase-75");
  assert.deepEqual(household[0]!.slice(6, 9), ["12.37", "0.00", "9.28"]);
  assert.equal(rows(exportCsv(s, "transactions")).length, 4);
  assert.equal(rows(exportCsv(s, "transactions", "business-b")).length, 2);
});

test("named-owner return and loan routes retain the business and archived owner identity", () => {
  let s = portfolio(initial(), "owner", {
    id: "jordan",
    name: "Jordan Rivera",
    personId: "person-1",
    archived: false,
  });
  const movement = {
    bookId: "business-3",
    ownerId: "jordan",
    date: "2026-10-01",
    amount: "12.37",
    accountId: "business-3.bank",
    householdAccountId: "household.bank",
    memo: "",
  };
  for (const kind of [
    "contribution",
    "distribution",
    "loan-in",
    "loan-out",
    "expense-paid",
    "reimbursement",
  ] as const)
    s = portfolio(s, "owner-movement", {
      ...movement,
      id: kind,
      kind,
      ...(kind === "expense-paid" ? { accountId: "", householdAccountId: "" } : {}),
    });
  s = portfolio(s, "owner", {
    id: "jordan",
    name: "Jordan Morgan",
    personId: "person-1",
    archived: true,
  });
  const household = rows(exportCsv(s, "transactions", "household"));
  assert.deepEqual(
    household.map((r) => r[0]),
    ["contribution", "distribution", "loan-in", "loan-out", "reimbursement"],
  );
  for (const row of household) {
    assert.equal(row[2], "Synthetic business 3");
    assert.equal(row[4], "Jordan Morgan");
    assert.equal(row[10], "jordan");
    assert.deepEqual(row.slice(6, 9), ["12.37", "0.00", "12.37"]);
    const targeted = rows(
      transactionsCsv(
        s,
        filterTransactions(s, transactionRecords(s), {
          book: "household",
          record: row[0],
        }),
      ),
    );
    assert.equal(targeted.length, 1);
    assert.ok(targeted[0]![3]!.startsWith("Jordan Morgan · "));
    assert.equal(targeted[0]![7], "12.37");
    assert.equal(targeted[0]![9], "jordan");
  }
  assert.equal(rows(exportCsv(s, "transactions", "business-3")).length, 6);
  assert.equal(rows(exportCsv(s, "transactions", "business-a")).length, 0);
});

test("inclusive dates and void labels retain original participants and allocation amounts", () => {
  let s = sharedRepayment(fixture());
  for (const targetId of [
    "shared-repayment",
    "repayment",
    "purchase",
    "funding",
    "withdrawal",
    "named-owner",
    "shared",
  ])
    s = applyCommand(s, {
      id: `void-${targetId}`,
      expectedRevision: s.revision,
      type: "void",
      payload: { targetId, reason: "Synthetic correction", recordedAt: "2026-11-01T00:00:00.000Z" },
    });
  assert.equal(accountBalance(s, "household.bank"), 100000n);
  const original = rows(exportCsv(sharedRepayment(fixture()), "transactions", "household")),
    voided = rows(
      exportCsv(s, "transactions", "household", { from: "2026-10-01", through: "2026-10-07" }),
    );
  assert.deepEqual(
    voided,
    original.map((r) => [...r.slice(0, -1), "void"]),
  );
  for (const row of voided) {
    assert.deepEqual(
      rows(exportCsv(s, "transactions", "household", { from: row[1], through: row[1] })),
      [row],
    );
    const targeted = rows(
      transactionsCsv(
        s,
        filterTransactions(s, transactionRecords(s), {
          book: "household",
          record: row[0],
          activity: "all",
        }),
      ),
    );
    assert.equal(targeted.length, 1);
    assert.equal(targeted[0]![8], "Voided");
  }
  assert.deepEqual(rows(exportCsv(s, "transactions", "household", { from: "2026-11-01" })), []);
  assert.deepEqual(rows(exportCsv(s, "transactions", "household", { through: "2026-09-30" })), []);
  assert.ok(rows(exportCsv(s, "transactions")).every((r) => r[12] === "void"));
  const postings = rows(exportCsv(s, "postings", "household"));
  assert.ok(postings.some((r) => r[4] === "void"));
  assert.ok(postings.every((r) => r[3] === "Synthetic household"));
  assert.throws(
    () => exportCsv(s, "transactions", "household", { from: "2026-10-07", through: "2026-10-01" }),
    /Start date/,
  );
});

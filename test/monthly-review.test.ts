import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyCommand,
  createState,
  validateState,
  type Command,
  type State,
} from "../src/shared/domain.js";
import { checksum } from "../src/shared/backup.js";
import type { CsvMapping } from "../src/shared/csv.js";
import { adjacentReviewMonth, monthlyReviewSummary } from "../src/shared/monthly-review.js";

const recordedAt = "2026-01-24T12:00:00.000Z";
function fixture() {
  return createState(
    {
      name: "Synthetic month review",

      openingDate: "2026-01-01",
      mainBalance: "1000",
      mainCardBalance: "0",
      people: ["Alex", "Riley"],
      businesses: Array.from({ length: 4 }, (_, i) => ({
        name: `Business ${i + 1}`,
        owner: "Alex",
        balance: "1000",
        cardBalance: "0",
      })),
    },
    "monthly-review-tests",
    recordedAt,
  );
}
function post(s: State, id: string, type: Command["type"], payload: unknown) {
  return applyCommand(s, { id, expectedRevision: s.revision, type, payload } as Command);
}
function account(s: State, id: string, date: string, balance = "0") {
  return post(s, id, "account-create", {
    bookId: "household",
    name: id,
    paymentType: "bank",
    openingDate: date,
    openingBalance: balance,
    recordedAt,
  });
}
const mapping: CsvMapping = {
  delimiter: ",",
  dateColumn: 0,
  descriptionColumn: 1,
  amountColumn: 2,
  idColumn: 3,
  increaseColumn: 2,
  decreaseColumn: 3,
  dateFormat: "iso",
  amountMode: "signed",
  sign: "increase-positive",
};
async function file(s: State, id: string, sourceText: string, accountId: string) {
  return post(s, id, "import-file", {
    accountId,
    fileName: `${id}.csv`,
    sourceText,
    sha256: await checksum(new TextEncoder().encode(sourceText)),
    mapping,
    recordedAt,
  });
}

test("monthly review reports a voided import link again and assigns unresolved rows to their actual account", async () => {
  let s = account(fixture(), "savings", "2026-01-01", "100");
  const accountId = "household.account.savings";
  s = post(s, "expense", "personal-expense", {
    date: "2026-01-10",
    amount: "20",
    payee: "Shop",
    category: "Groceries",
    memo: "",
    fundingAccountId: accountId,
  });
  s = await file(
    s,
    "bank-file",
    "Date,Description,Amount,ID\n2026-01-10,Shop,-20,row1\ninvalid,Unclear,-5,row2",
    accountId,
  );
  s = post(s, "match", "import-review", {
    batchId: "bank-file",
    actions: [
      { rowIndex: 1, action: "match", entryId: s.entries.find((e) => e.linkId === "expense")!.id },
    ],
    recordedAt,
  });
  s = await file(
    s,
    "duplicate-file",
    "Date,Description,Amount,ID\n2026-01-10,Shop,-20,row1",
    accountId,
  );
  let summary = monthlyReviewSummary(s, "household", "2026-01");
  assert.equal(summary.pendingImports, 2); // Invalid date plus unresolved duplicate.
  assert.equal(summary.accounts.find((a) => a.account.id === "household.bank")!.pendingImports, 0);
  assert.equal(summary.accounts.find((a) => a.account.id === accountId)!.pendingImports, 2);
  assert.equal(monthlyReviewSummary(s, "business-4", "2026-01").pendingImports, 0);
  const skippedDuplicate = post(s, "acknowledge-duplicate", "import-review", {
    batchId: "duplicate-file",
    actions: [{ rowIndex: 1, action: "skip", reason: "Already linked from the original file" }],
    recordedAt,
  });
  assert.equal(monthlyReviewSummary(skippedDuplicate, "household", "2026-01").pendingImports, 1);
  assert.deepEqual(skippedDuplicate.entries, s.entries);
  s = post(s, "void-expense", "void", {
    targetId: "expense",
    date: "2026-01-10",
    reason: "Wrong account",
    recordedAt,
  });
  summary = monthlyReviewSummary(s, "household", "2026-01");
  assert.equal(summary.pendingImports, 3); // The prior decision no longer resolves its voided source.
  assert.equal(summary.accounts.find((a) => a.account.id === accountId)!.unclearedCount, 0);
  s = post(s, "skip-original", "import-review", {
    batchId: "bank-file",
    actions: [1, 2].map((rowIndex) => ({
      rowIndex,
      action: "skip",
      reason: "Reviewed duplicate or invalid evidence",
    })),
    recordedAt,
  });
  s = post(s, "skip-duplicate", "import-review", {
    batchId: "duplicate-file",
    actions: [{ rowIndex: 1, action: "skip", reason: "Duplicate" }],
    recordedAt,
  });
  assert.equal(monthlyReviewSummary(s, "household", "2026-01").pendingImports, 0);
  assert.equal(monthlyReviewSummary(s, "household", "2026-02").pendingImports, 0);
  assert.deepEqual(
    monthlyReviewSummary(validateState(JSON.parse(JSON.stringify(s))), "household", "2026-01"),
    monthlyReviewSummary(s, "household", "2026-01"),
  );
});

test("monthly review distinguishes partial, reopened, midmonth opening and future account coverage", () => {
  let s = post(fixture(), "first-statement", "reconcile", {
    accountId: "household.bank",
    through: "2026-01-15",
    endingBalance: "1000",
    entryIds: [],
    recordedAt,
  });
  const bank = (state: State, id = "household.bank") =>
    monthlyReviewSummary(state, "household", "2026-01").accounts.find((a) => a.account.id === id)!;
  assert.equal(bank(s).coverage, "partial");
  s = post(s, "second-statement", "reconcile", {
    accountId: "household.bank",
    through: "2026-01-31",
    endingBalance: "1000",
    entryIds: [],
    recordedAt,
  });
  assert.equal(bank(s).coverage, "complete");
  s = post(s, "late-expense", "personal-expense", {
    date: "2026-01-25",
    amount: "5",
    payee: "Late receipt",
    category: "Groceries",
    memo: "",
    fundingAccountId: "household.bank",
  });
  assert.equal(bank(s).coverage, "complete");
  assert.equal(bank(s).unclearedCount, 1); // Coverage alone never claims all movements are cleared.
  s = post(s, "reopen-statement", "reconciliation-reopen", {
    reconciliationId: "second-statement",
    reason: "Review late receipt",
    recordedAt,
  });
  assert.equal(bank(s).coverage, "partial");
  s = account(s, "future", "2026-02-01");
  s = post(s, "future-statement", "reconcile", {
    accountId: "household.account.future",
    through: "2026-02-28",
    endingBalance: "0",
    entryIds: [],
    recordedAt,
  });
  assert.equal(bank(s, "household.account.future").coverage, "not-open");
  s = account(s, "midmonth", "2026-01-20", "10");
  s = post(s, "midmonth-statement", "reconcile", {
    accountId: "household.account.midmonth",
    through: "2026-01-31",
    endingBalance: "10",
    entryIds: [],
    recordedAt,
  });
  assert.equal(bank(s, "household.account.midmonth").coverage, "complete");
  assert.equal(bank(s, "household.account.midmonth").openingDate, "2026-01-20");
  assert.equal(
    monthlyReviewSummary(s, "household", "2026-02").accounts.find(
      (a) => a.account.id === "household.bank",
    )!.coverage,
    "none",
  );
  validateState(s);
});

test("monthly totals use selected-book ledger effects and exclude openings, voids and unrelated months", () => {
  let s = post(fixture(), "mixed", "purchase", {
    bookId: "business-4",
    date: "2026-01-10",
    total: "80.01",
    businessPercent: "75",
    payee: "Hosting",
    category: "Software subscriptions",
    memo: "",
    funding: "household",
    fundingAccountId: "household.bank",
  });
  s = post(s, "pay", "household-income", {
    date: "2026-01-11",
    amount: "200",
    payer: "Employer",
    category: "Take-home pay",
    memo: "",
    reference: "",
    destinationAccountId: "household.bank",
    recipient: "person-1",
  });
  s = post(s, "wrong", "personal-expense", {
    date: "2026-01-12",
    amount: "99",
    payee: "Duplicate",
    category: "Groceries",
    memo: "",
    fundingAccountId: "household.bank",
  });
  s = post(s, "void-wrong", "void", {
    targetId: "wrong",
    date: "2026-01-12",
    reason: "Duplicate",
    recordedAt,
  });
  const household = monthlyReviewSummary(s, "household", "2026-01");
  assert.equal(household.activeCount, 2);
  assert.equal(household.voidedCount, 1);
  assert.deepEqual(household.totals, { income: 20000n, expense: 2000n, bank: 11999n, account: 0n });
  assert.deepEqual(monthlyReviewSummary(s, "business-4", "2026-01").totals, {
    income: 0n,
    expense: 6001n,
    bank: 0n,
    account: 0n,
  });
  assert.deepEqual(monthlyReviewSummary(s, "household", "2026-02").totals, {
    income: 0n,
    expense: 0n,
    bank: 0n,
    account: 0n,
  });
});

test("month navigation handles leap years, year boundaries and supported date limits", () => {
  assert.equal(adjacentReviewMonth("2026-01", -1), "2025-12");
  assert.equal(adjacentReviewMonth("2026-12", 1), "2027-01");
  assert.equal(adjacentReviewMonth("2024-02", 1), "2024-03");
  assert.equal(adjacentReviewMonth("0000-01", -1), undefined);
  assert.equal(adjacentReviewMonth("9999-12", 1), undefined);
  assert.throws(() => adjacentReviewMonth("2026-13", 1), /valid month/);
});

test("monthly inbox counts distinguish the selected book's current backlog from unassigned notes", () => {
  let s = fixture();
  for (const [id, bookId, status] of [
    ["household-note", "household", "new"],
    ["business-note", "business-4", "new"],
    ["general-note", "", "new"],
    ["filed-note", "household", "reviewed"],
    ["trash-note", "", "trashed"],
  ])
    s = post(s, `save-${id}`, "workspace-change", {
      kind: "intake",
      value: {
        id,
        bookId,
        status,
        title: id,
        text: "Synthetic supporting note",
        kind: "other",
        personId: "",
        documents: [],
        transactionIds: [],
        recordedAt,
      },
    });
  const household = monthlyReviewSummary(s, "household", "2026-02");
  assert.equal(household.inboxCount, 1);
  assert.equal(household.unassignedInboxCount, 1);
  assert.equal(monthlyReviewSummary(s, "business-4", "2026-02").inboxCount, 1);
  assert.equal(monthlyReviewSummary(s, "business-a", "2026-02").inboxCount, 0);
});

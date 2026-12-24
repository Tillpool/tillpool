import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { performance } from "node:perf_hooks";
import { once } from "node:events";
import { appServer } from "../src/server/http.js";
import {
  createState,
  applyCommand,
  accountBalance,
  validateState,
  type State,
  type Command,
} from "../src/shared/domain.js";
import { normalizeCsv, parseCsv, csvMoney, csvDate, type CsvMapping } from "../src/shared/csv.js";
import {
  rowStatus,
  unresolvedImportCounts,
  candidateEntries,
  queuedMatchDecisions,
  type ImportCommand,
  type ImportReviewAction,
  type ImportPosting,
} from "../src/shared/imports.js";
import { checksum, encryptBackup, decryptBackup } from "../src/shared/backup.js";
import { importReviewCsv } from "../src/shared/import-report.js";
import { statementEntries } from "../src/shared/reconciliation.js";
import { SQLiteStore } from "../src/server/store.js";
import { canonical } from "../src/shared/validation.js";
import { suggestImportReview } from "../src/shared/import-suggestions.js";
const initial = () =>
  createState(
    {
      people: ["Alex", "Sam"],
      businesses: [
        { name: "Studio", owner: "Alex", balance: "0", cardBalance: "0" },
        { name: "Shop", owner: "Sam", balance: "0", cardBalance: "0" },
      ],

      name: "Import test",

      mainBalance: "1000",
      mainCardBalance: "0",
      openingDate: "2026-01-01",
    },
    "import-test",
    "2026-10-13T12:00:00Z",
  );
const mapping: CsvMapping = {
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
};
const date = "2026-10-13T12:00:00.000Z";
async function file(
  s: State,
  csv: string,
  accountId = "household.bank",
  id = "file-1",
  map = mapping,
): Promise<Extract<ImportCommand, { type: "import-file" }>> {
  return {
    id,
    expectedRevision: s.revision,
    type: "import-file",
    payload: {
      accountId,
      fileName: "bank.csv",
      sourceText: csv,
      sha256: await checksum(new TextEncoder().encode(csv)),
      mapping: map,
      recordedAt: date,
    },
  };
}
const review = (
  s: State,
  batchId: string,
  actions: ImportReviewAction[],
  id = "review-1",
): Extract<ImportCommand, { type: "import-review" }> => ({
  id,
  expectedRevision: s.revision,
  type: "import-review",
  payload: { batchId, actions, recordedAt: date },
});
const post = (
  rowIndex: number,
  posting: ImportPosting,
  additionalReason = "",
): ImportReviewAction => ({ rowIndex, action: "post", posting, additionalReason });
const personal = (amount = "12.50"): ImportPosting => ({
  type: "personal-expense",
  payload: {
    date: "2026-10-01",
    amount,
    payee: "Grocer",
    category: "Groceries",
    memo: "",
    fundingAccountId: "household.bank",
  },
});

test("bulk review suggests only exact unclaimed links and confirmed duplicates", async () => {
  let state = initial();
  for (const [id, amount] of [
    ["one", "15.00"],
    ["competing", "25.00"],
    ["repeat-a", "30.00"],
    ["repeat-b", "30.00"],
  ] as const)
    state = applyCommand(state, {
      ...personal(amount),
      id,
      expectedRevision: state.revision,
    });
  state = applyCommand(
    state,
    await file(
      state,
      "Date,Description,Amount,ID\n2026-10-01,Prior,-10,USED",
      "household.bank",
      "prior",
    ),
  );
  state = applyCommand(state, review(state, "prior", [post(1, personal("10"))], "prior-review"));
  state = applyCommand(
    state,
    await file(
      state,
      [
        "Date,Description,Amount,ID",
        "2026-10-01,Sole,-15,S1",
        "2026-10-01,Duplicate,-10,USED",
        "2026-10-01,Conflict,-11,USED",
        "2026-10-01,Other possible statement row,-25,S2",
        "2026-10-01,Two movements,-30,S3",
        "2026-10-03,Same candidate later,-25,S4",
        "2026-10-01,No movement,-40,S5",
      ].join("\n"),
      "household.bank",
      "to-review",
    ),
  );
  const batch = state.imports.at(-1)!;
  const rows = batch.rows.slice(0, 5).map((row) => ({ row, status: rowStatus(state, batch, row) }));
  const original = canonical(state);
  const suggestions = suggestImportReview(state, batch, rows, []);
  assert.deepEqual(
    suggestions.map((s) => [s.row.index, s.action.action]),
    [
      [1, "match"],
      [2, "skip"],
    ],
  );
  assert.match((suggestions[1]!.action as { reason: string }).reason, /same date and amount/);
  assert.deepEqual(
    suggestImportReview(state, batch, rows, [suggestions[0]!.action]).map((s) => s.row.index),
    [2],
  );
  assert.equal(canonical(state), original);
  const saved = applyCommand(
    state,
    review(
      state,
      batch.id,
      suggestions.map((s) => s.action),
    ),
  );
  assert.deepEqual(saved.entries, state.entries);
  assert.equal(rowStatus(saved, batch, batch.rows[0]!).kind, "linked");
  assert.equal(rowStatus(saved, batch, batch.rows[1]!).kind, "skipped");
  assert.equal(rowStatus(saved, batch, batch.rows[2]!).kind, "conflict");
});

test("unresolved import counts preserve linked, posted, skipped, duplicate and void/reopen semantics", async () => {
  let s = applyCommand(initial(), {
    id: "manual-count",
    expectedRevision: initial().revision,
    ...personal(),
  });
  s = applyCommand(
    s,
    await file(
      s,
      "Date,Description,Amount,ID\n2026-10-01,Manual,-12.50,manual\n2026-10-01,New,-12.50,shared\nnot-date,Invalid,0,invalid\n2026-10-01,Pending,-2,pending\n2026-10-01,Duplicate,-12.50,shared\n2026-10-01,Conflict,-13.50,shared",
    ),
  );
  for (const [id, account] of [
    ["count-bank", "household.bank"],
    ["count-card", "household.card"],
  ])
    s = applyCommand(
      s,
      await file(s, "Date,Description,Amount,ID\n2026-10-01,Other file,-12.50,shared", account, id),
    );
  const verify = (expected: number[]) => {
    const before = canonical(s);
    const counts = unresolvedImportCounts(s);
    assert.deepEqual([...counts.values()], expected);
    for (const batch of s.imports)
      assert.equal(
        counts.get(batch.id),
        batch.rows.filter(
          (r) => !["linked", "posted", "skipped"].includes(rowStatus(s, batch, r).kind),
        ).length,
      );
    assert.equal(canonical(s), before);
  };
  verify([6, 1, 1]);
  s = applyCommand(
    s,
    review(
      s,
      "file-1",
      [
        { rowIndex: 1, action: "match", entryId: "manual-count.household" },
        post(2, personal()),
        { rowIndex: 3, action: "skip", reason: "Invalid synthetic date" },
      ],
      "resolve-count",
    ),
  );
  verify([3, 1, 1]);
  assert.deepEqual(
    s.imports[0]!.rows.map((r) => rowStatus(s, s.imports[0]!, r).kind),
    ["linked", "posted", "skipped", "pending", "duplicate", "conflict"],
  );
  const posting = s.importResolutions[0]!.actions.find((a) => a.action === "post")!;
  assert(posting.action === "post");
  for (const [id, targetId] of [
    ["void-manual-count", "manual-count"],
    ["void-post-count", s.entries.find((e) => e.id === posting.entryId)!.linkId],
  ])
    s = applyCommand(s, {
      id: id!,
      expectedRevision: s.revision,
      type: "void",
      payload: { targetId: targetId!, reason: "Synthetic count correction", recordedAt: date },
    });
  verify([5, 1, 1]);
  s = applyCommand(
    s,
    review(
      s,
      "file-1",
      [{ rowIndex: 3, action: "reopen", reason: "Review invalid source again" }],
      "reopen-count",
    ),
  );
  verify([6, 1, 1]);
});
const pay = (amount = "2500"): ImportPosting => ({
  type: "household-income",
  payload: {
    date: "2026-10-01",
    amount,
    payer: "Employer",
    category: "Take-home pay",
    recipient: "person-1",
    reference: "",
    memo: "",
    destinationAccountId: "household.bank",
  },
});
const bank =
  "Date,Description,Amount,ID\r\n2026-10-01,Employer,2500,pay-1\r\n2026-10-01,Grocer,-12.50,buy-1\r\n";
const row = (s: State, batch = 0, index = 0) => s.imports[batch]!.rows[index]!;

test("CSV handles UTF-8 BOM, quoted commas/newlines/escaped quotes, CRLF, blanks, and exact grouping/negative notation", () => {
  const csv =
    '\uFEFFDate,Description,Amount,ID\r\n2026-10-01,"Merchant, ""One""\nStore","($1,234.50)",x\r\n,,,\r\n';
  const n = normalizeCsv(csv, mapping);
  assert.equal(n.rows.length, 1);
  assert.equal(n.rows[0]!.cents, "-123450");
  assert.equal(n.rows[0]!.description, 'Merchant, "One"\nStore');
  assert.equal(n.rows[0]!.index, 1);
  assert.equal(csvMoney("$1,234.50"), 123450n);
  assert.equal(csvMoney("-$0.01"), -1n);
  assert.equal(csvMoney("(0.01)"), -1n);
  for (const bad of ["1e4", "NaN", "1,23", "1.001", "(-1)", "1 000,50"])
    assert.throws(() => csvMoney(bad));
  assert.throws(() => parseCsv('Date,Amount\n"oops,1', ","), /unclosed/);
  assert.throws(() => parseCsv('Date,Amount\n"x"oops,1', ","), /Unexpected/);
  assert.throws(() => parseCsv("a,b\n" + "x,y\n".repeat(501), ","), /500/);
  assert.throws(() => parseCsv("Date,Description\n" + "x".repeat(1024 * 1024), ","), /1 MB/);
});

test("date order and separate/sign-inverted mappings reject ambiguous two-digit years and malformed rows", () => {
  assert.equal(csvDate("2/1/2026", "mdy"), "2026-02-01");
  assert.equal(csvDate("2/1/2026", "dmy"), "2026-01-02");
  assert.throws(() => csvDate("2/1/26", "mdy"));
  assert.throws(() => csvDate("2/30/2026", "mdy"));
  const separate = {
    ...mapping,
    delimiter: ";" as const,
    amountMode: "separate" as const,
    increaseColumn: 2,
    decreaseColumn: 3,
    idColumn: null,
    dateFormat: "dmy" as const,
  };
  const n = normalizeCsv(
    "Date;Description;In;Out\n01/10/2026;Pay;100;\n02/10/2026;Purchase;;5\n03/10/2026;Both;10;5\nwrong;Broken;1;\n04/10/2026;Zero;;",
    separate,
  );
  assert.deepEqual(
    n.rows.map((r) => r.cents),
    ["10000", "-500", "0", "0", "0"],
  );
  assert.equal(n.rows.filter((r) => r.error).length, 3);
  assert.equal(
    normalizeCsv("Date,Description,Amount,ID\n2026-10-01,Payment,-20,x", {
      ...mapping,
      sign: "decrease-positive",
    }).rows[0]!.cents,
    "2000",
  );
  assert.throws(() => normalizeCsv(bank, { ...mapping, dateColumn: 1 }), /different column/);
});

test("saving source files changes no financial totals; identical files/retries add nothing and bad checksums cannot save", async () => {
  const base = initial(),
    c = await file(base, bank),
    s = applyCommand(base, c);
  assert.equal(s.revision, 2);
  assert.equal(s.householdTransactions.length, 0);
  assert.equal(accountBalance(s, "household.bank"), 100000n);
  assert.equal(s.imports[0]!.sourceText, bank);
  assert.deepEqual(applyCommand(s, c), s);
  assert.deepEqual(applyCommand(s, { ...c, id: "repeat-file", expectedRevision: s.revision }), s);
  const store = new SQLiteStore(":memory:");
  try {
    const w = await store.create({
      people: ["A", "B"],
      businesses: [
        { name: "A business", owner: "A", balance: "0", cardBalance: "0" },
        { name: "B business", owner: "B", balance: "0", cardBalance: "0" },
      ],

      name: "Hash",

      mainBalance: "0",
      mainCardBalance: "0",
    });
    const bad = await file(w.state, bank);
    bad.payload.sha256 = "0".repeat(64);
    await assert.rejects(store.execute(w.slotId, bad), /CSV checksum/);
    assert.equal((await store.load())!.state.imports.length, 0);
  } finally {
    store.close();
  }
});

test("reviewed posting batches are exact and atomic, retry once, preserve provenance, and feed statements", async () => {
  const base = applyCommand(initial(), await file(initial(), bank));
  const command = review(base, "file-1", [post(1, pay()), post(2, personal())]);
  const s = applyCommand(base, command);
  assert.equal(s.revision, 5);
  assert.equal(s.householdTransactions.length, 2);
  assert.equal(accountBalance(s, "household.bank"), 348750n);
  assert.equal(accountBalance(s, "household.income"), 250000n);
  assert.equal(accountBalance(s, "household.expense"), 1250n);
  assert.equal(rowStatus(s, s.imports[0]!, row(s)).kind, "posted");
  assert.equal(statementEntries(s, "household.bank", "2026-10-31").length, 2);
  assert.deepEqual(applyCommand(s, command), s);
  const bad = review(base, "file-1", [post(1, pay()), post(2, personal("12.51"))]);
  assert.throws(() => applyCommand(base, bad), /exact movement/);
  assert.equal(base.householdTransactions.length, 0);
  assert.equal(base.importResolutions.length, 0);
  assert.throws(
    () => applyCommand(s, { ...command, id: "stale-review", expectedRevision: base.revision }),
    /Records changed/,
  );
  assert.ok(importReviewCsv(s, s.imports[0]!).includes('"posted"'));
});

test("weak matching only suggests; posting an additional equal-amount/date transaction requires an explicit reason", async () => {
  let s = applyCommand(initial(), {
    id: "manual",
    expectedRevision: 1,
    type: "personal-expense",
    payload: personal().payload as Extract<Command, { type: "personal-expense" }>["payload"],
  });
  s = applyCommand(
    s,
    await file(s, "Date,Description,Amount,ID\n2026-10-01,Another grocer,-12.50,another"),
  );
  assert.equal(candidateEntries(s, s.imports[0]!, row(s)).length, 1);
  assert.equal(rowStatus(s, s.imports[0]!, row(s)).kind, "pending");
  assert.throws(() => applyCommand(s, review(s, "file-1", [post(1, personal())])), /reason/);
  const linked = applyCommand(
    s,
    review(s, "file-1", [{ rowIndex: 1, action: "match", entryId: "manual.household" }]),
  );
  assert.equal(linked.householdTransactions.length, 1);
  assert.equal(accountBalance(linked, "household.bank"), 98750n);
  const extra = applyCommand(
    s,
    review(s, "file-1", [post(1, personal(), "A separate purchase confirmed from receipts")]),
  );
  assert.equal(extra.householdTransactions.length, 2);
  assert.equal(accountBalance(extra, "household.bank"), 97500n);
});

test("source IDs establish overlap only within the account; changed amounts conflict and rows without IDs need review", async () => {
  let s = applyCommand(
    initial(),
    await file(initial(), "Date,Description,Amount,ID\n2026-10-01,Grocer,-12.50,x"),
  );
  s = applyCommand(s, review(s, "file-1", [post(1, personal())]));
  s = applyCommand(
    s,
    await file(
      s,
      "Date,Description,Amount,ID\n2026-10-01,Updated merchant,-12.50,x\n2026-10-02,New,-1,y",
      "household.bank",
      "overlap",
    ),
  );
  assert.equal(rowStatus(s, s.imports[1]!, row(s, 1)).kind, "duplicate");
  s = applyCommand(
    s,
    await file(
      s,
      "Date,Description,Amount,ID\n2026-10-01,Changed,-15,x",
      "household.bank",
      "changed",
    ),
  );
  assert.equal(rowStatus(s, s.imports[2]!, row(s, 2)).kind, "conflict");
  assert.throws(
    () => applyCommand(s, review(s, "changed", [post(1, personal("15"))], "bad-overlap")),
    /source ID/,
  );
  s = applyCommand(
    s,
    await file(
      s,
      "Date,Description,Amount,ID\n2026-10-01,Card charge,12.50,x",
      "household.card",
      "card",
    ),
  );
  assert.equal(rowStatus(s, s.imports[3]!, row(s, 3)).kind, "pending");
  s = applyCommand(
    s,
    await file(
      s,
      "Date,Description,Amount,ID\n2026-10-01,No ID,-12.50,",
      "household.bank",
      "no-id",
    ),
  );
  assert.equal(rowStatus(s, s.imports[4]!, row(s, 4)).kind, "pending");
});

test("two identical source IDs in one reviewed batch cannot create two postings", async () => {
  const s = applyCommand(
    initial(),
    await file(
      initial(),
      "Date,Description,Amount,ID\n2026-10-01,Grocer,-12.50,x\n2026-10-01,Grocer copy,-12.50,x",
    ),
  );
  assert.throws(
    () =>
      applyCommand(
        s,
        review(s, "file-1", [post(1, personal()), post(2, personal(), "Separate purchase")]),
      ),
    /source ID/,
  );
  assert.equal(s.householdTransactions.length, 0);
});

test("both bank and card imports link one card payment; claims are scoped to an account and an entry", async () => {
  let s = applyCommand(
    initial(),
    await file(initial(), "Date,Description,Amount,ID\n2026-10-01,Card payment,-100,payment"),
  );
  const transfer: ImportPosting = {
    type: "transfer",
    payload: {
      bookId: "household",
      type: "card-payment",
      date: "2026-10-01",
      amount: "100",
      memo: "",
      fromAccountId: "household.bank",
      toAccountId: "household.card",
    },
  };
  s = applyCommand(s, review(s, "file-1", [post(1, transfer)]));
  s = applyCommand(
    s,
    await file(
      s,
      "Date,Description,Amount,ID\n2026-10-01,Payment received,-100,payment",
      "household.card",
      "card-file",
    ),
  );
  const candidates = candidateEntries(s, s.imports[1]!, row(s, 1));
  assert.equal(candidates.length, 1);
  s = applyCommand(
    s,
    review(
      s,
      "card-file",
      [{ rowIndex: 1, action: "match", entryId: candidates[0]!.id }],
      "card-review",
    ),
  );
  assert.equal(s.transfers.length, 1);
  assert.equal(accountBalance(s, "household.bank"), 90000n);
  assert.equal(accountBalance(s, "household.card"), -10000n);
  assert.equal(accountBalance(s, "household.expense"), 0n);
  assert.equal(s.importResolutions.length, 2);
});

test("matched rows cannot claim one account movement twice, and seven-day matches show original dates", async () => {
  let s = applyCommand(initial(), {
    id: "manual",
    expectedRevision: 1,
    type: "personal-expense",
    payload: personal().payload as Extract<Command, { type: "personal-expense" }>["payload"],
  });
  s = applyCommand(
    s,
    await file(
      s,
      "Date,Description,Amount,ID\n2026-10-08,Grocer posted,-12.50,x\n2026-10-09,Too late,-12.50,y\n2026-10-08,Other copy,-12.50,z",
    ),
  );
  assert.equal(candidateEntries(s, s.imports[0]!, row(s)).length, 1);
  assert.equal(candidateEntries(s, s.imports[0]!, row(s, 0, 1)).length, 0);
  assert.throws(
    () =>
      applyCommand(
        s,
        review(s, "file-1", [
          { rowIndex: 1, action: "match", entryId: "manual.household" },
          { rowIndex: 3, action: "match", entryId: "manual.household" },
        ]),
      ),
    /unlinked/,
  );
});

test("later-dated matches require correction before admission; corrected and earlier dates reconcile", async () => {
  for (const ledgerDate of ["2026-10-24", "2026-10-31", "2026-11-01"]) {
    const expense = personal("100");
    expense.payload.date = ledgerDate;
    let s = applyCommand(initial(), {
      ...expense,
      id: "manual",
      expectedRevision: 1,
    } as Command);
    s = applyCommand(s, await file(s, "Date,Description,Amount,ID\n2026-10-31,Grocer,-100,x"));
    const match: ImportReviewAction = { rowIndex: 1, action: "match", entryId: "manual.household" };
    assert.equal(candidateEntries(s, s.imports[0]!, row(s)).length, 1);
    if (ledgerDate > "2026-10-31") {
      assert.throws(
        () => applyCommand(s, review(s, "file-1", [match])),
        /after the statement row.*Correct the record date or choose another movement/,
      );
      assert.equal(rowStatus(s, s.imports[0]!, row(s)).kind, "pending");
      assert.equal(statementEntries(s, "household.bank", "2026-10-31").length, 0);
      s = applyCommand(s, {
        id: "void-later",
        expectedRevision: s.revision,
        type: "void",
        payload: { targetId: "manual", reason: "Correct record date", recordedAt: date },
      });
      expense.payload.date = "2026-10-31";
      s = applyCommand(s, { ...expense, id: "corrected", expectedRevision: s.revision } as Command);
      match.entryId = "corrected.household";
    }
    s = applyCommand(s, review(s, "file-1", [match]));
    const entry = s.entries.find((e) => e.id === match.entryId)!;
    assert.equal(entry.date, ledgerDate > "2026-10-31" ? "2026-10-31" : ledgerDate);
    s = applyCommand(s, {
      id: "statement",
      expectedRevision: s.revision,
      type: "reconcile",
      payload: {
        accountId: "household.bank",
        through: "2026-10-31",
        endingBalance: "900",
        entryIds: [entry.id],
        recordedAt: date,
      },
    });
    assert.equal(s.reconciliations[0]!.endingCents, "90000");
  }
});

test("saved later-dated matches are rejected by recovery and retries", async () => {
  const expense = personal("100");
  expense.payload.date = "2026-11-01";
  let s = applyCommand(initial(), { ...expense, id: "manual", expectedRevision: 1 } as Command);
  s = applyCommand(s, await file(s, "Date,Description,Amount,ID\n2026-10-31,Grocer,-100,x"));
  const command = review(s, "file-1", [
    { rowIndex: 1, action: "match", entryId: "manual.household" },
  ]);
  s.importResolutions.push({
    id: command.id,
    ...command.payload,
    actions: [{ rowIndex: 1, action: "match", entryId: "manual.household" }],
  });
  s.operations.push({
    id: command.id,
    fingerprint: canonical({ type: command.type, payload: command.payload }),
  });
  s.revision++;
  assert.throws(() => validateState(s), /Imported match/);
  assert.throws(() => applyCommand(s, command), /Imported match/);
  await assert.rejects(encryptBackup(s, "current import passphrase"), /Imported match/);
  const store = new SQLiteStore(":memory:");
  try {
    await assert.rejects(store.restore(s, null, null), /Imported match/);
    assert.equal(await store.load(), null);
  } finally {
    store.close();
  }
});

test("queued matches reserve other rows, release removed or replaced drafts, and save identical expenses together", async () => {
  let s = initial();
  for (const id of ["first", "second"])
    s = applyCommand(s, { ...personal("20"), id, expectedRevision: s.revision } as Command);
  s = applyCommand(
    s,
    await file(s, "Date,Description,Amount,ID\n2026-10-01,Grocer,-20,a\n2026-10-01,Grocer,-20,b"),
  );
  const batch = s.imports[0]!,
    first = row(s),
    second = row(s, 0, 1);
  const candidates = (r: typeof first, queued: ImportReviewAction[]) =>
    candidateEntries(s, batch, r, queuedMatchDecisions(s, batch, r, queued));
  const firstMatch: ImportReviewAction = {
    rowIndex: first.index,
    action: "match",
    entryId: candidates(first, [])[0]!.id,
  };
  assert.deepEqual(
    candidates(second, [firstMatch]).map((e) => e.id),
    ["second.household"],
  );
  assert.equal(
    candidates(first, [firstMatch])[0]!.id,
    "first.household",
    "own draft does not hide its movement",
  );
  assert.equal(
    candidates(second, [])[0]!.id,
    "first.household",
    "removing the draft releases its claim",
  );
  assert.equal(
    candidates(second, [{ rowIndex: first.index, action: "skip", reason: "Leave pending" }])[0]!.id,
    "first.household",
  );
  assert.equal(
    candidates(second, [{ ...firstMatch, entryId: "second.household" }])[0]!.id,
    "first.household",
  );
  const secondMatch: ImportReviewAction = {
    rowIndex: second.index,
    action: "match",
    entryId: candidates(second, [firstMatch])[0]!.id,
  };
  const linked = applyCommand(s, review(s, batch.id, [firstMatch, secondMatch]));
  assert.equal(linked.householdTransactions.length, 2);
  assert.equal(linked.importResolutions[0]!.actions.length, 2);
  assert.equal(accountBalance(linked, "household.bank"), 96000n);
});

test("queued and saved bank claims leave the card side independently matchable and date-checked", async () => {
  let s = applyCommand(initial(), {
    id: "payment",
    expectedRevision: 1,
    type: "transfer",
    payload: {
      bookId: "household",
      type: "card-payment",
      date: "2026-11-01",
      amount: "100",
      memo: "",
      fromAccountId: "household.bank",
      toAccountId: "household.card",
    },
  });
  for (const [account, csv, id] of [
    [
      "household.bank",
      "Date,Description,Amount,ID\n2026-11-01,Payment,-100,x\n2026-11-01,Copy,-100,y",
      "bank-file",
    ],
    [
      "household.card",
      "Date,Description,Amount,ID\n2026-10-31,Early payment,-100,x\n2026-11-02,Posted payment,-100,y",
      "card-file",
    ],
  ])
    s = applyCommand(s, await file(s, csv!, account, id));
  const bankBatch = s.imports[0]!,
    cardBatch = s.imports[1]!;
  const entryId = candidateEntries(s, bankBatch, row(s))[0]!.id;
  const bankMatch: ImportReviewAction = { rowIndex: 1, action: "match", entryId };
  const queued = queuedMatchDecisions(s, bankBatch, row(s, 0, 1), [bankMatch]);
  assert.equal(candidateEntries(s, bankBatch, row(s, 0, 1), queued).length, 0);
  assert.equal(candidateEntries(s, cardBatch, row(s, 1), queued)[0]!.id, entryId);
  s = applyCommand(s, review(s, bankBatch.id, [bankMatch], "bank-review"));
  assert.throws(
    () => applyCommand(s, review(s, cardBatch.id, [bankMatch], "early-review")),
    /after the statement row/,
  );
  s = applyCommand(s, review(s, cardBatch.id, [{ ...bankMatch, rowIndex: 2 }], "card-review"));
  assert.equal(s.transfers.length, 1);
  assert.equal(s.importResolutions.length, 2);
});

test("skip/reopen and void/reclassify retain source and audit history, while statement protection still applies", async () => {
  let s = applyCommand(
    initial(),
    await file(
      initial(),
      "Date,Description,Amount,ID\n2026-10-01,Grocer,-12.50,x\nnot-date,Rejected,0,y",
    ),
  );
  s = applyCommand(
    s,
    review(s, "file-1", [
      post(1, personal()),
      { rowIndex: 2, action: "skip", reason: "Invalid exported row" },
    ]),
  );
  assert.equal(rowStatus(s, s.imports[0]!, row(s, 0, 1)).kind, "skipped");
  const expenseId = s.householdTransactions[0]!.id;
  s = applyCommand(s, {
    id: "reconcile",
    expectedRevision: s.revision,
    type: "reconcile",
    payload: {
      accountId: "household.bank",
      through: "2026-10-31",
      endingBalance: "987.50",
      entryIds: statementEntries(s, "household.bank", "2026-10-31").map((e) => e.id),
      recordedAt: date,
    },
  });
  assert.throws(
    () =>
      applyCommand(s, {
        id: "void",
        expectedRevision: s.revision,
        type: "void",
        payload: { targetId: expenseId, reason: "Wrong category", recordedAt: date },
      }),
    /Reopen/,
  );
  s = applyCommand(s, {
    id: "reopen-statement",
    expectedRevision: s.revision,
    type: "reconciliation-reopen",
    payload: { reconciliationId: "reconcile", reason: "Correction", recordedAt: date },
  });
  s = applyCommand(s, {
    id: "void",
    expectedRevision: s.revision,
    type: "void",
    payload: { targetId: expenseId, reason: "Wrong category", recordedAt: date },
  });
  assert.equal(rowStatus(s, s.imports[0]!, row(s)).kind, "pending");
  s = applyCommand(s, review(s, "file-1", [post(1, personal())], "replacement"));
  assert.equal(accountBalance(s, "household.expense"), 1250n);
  assert.equal(s.householdTransactions.length, 2);
  s = applyCommand(
    s,
    review(s, "file-1", [{ rowIndex: 2, action: "reopen", reason: "Review again" }], "reopen-row"),
  );
  assert.equal(rowStatus(s, s.imports[0]!, row(s, 0, 1)).kind, "rejected");
  assert.equal(s.imports[0]!.sourceText.includes("not-date"), true);
});

test("restore rejects changed source rows, classification, match targets, source hashes/metadata, and review order", async () => {
  let s = applyCommand(initial(), await file(initial(), bank));
  s = applyCommand(s, review(s, "file-1", [post(1, pay()), post(2, personal())]));
  for (const mutate of [
    (v: State) => {
      v.imports[0]!.rows[0]!.cents = "249999";
    },
    (v: State) => {
      v.imports[0]!.mapping.sign = "decrease-positive";
    },
    (v: State) => {
      v.imports[0]!.sha256 = "a".repeat(64);
    },
    (v: State) => {
      v.importResolutions[0]!.actions[0]!.rowIndex = 2;
    },
    (v: State) => {
      const a = v.importResolutions[0]!.actions[0]!;
      if (a.action === "post" && "memo" in a.posting.payload) a.posting.payload.memo = "altered";
    },
    (v: State) => {
      const a = v.importResolutions[0]!.actions[0]!;
      if (a.action === "post") a.entryId = "opening.household.bank";
    },
    (v: State) => {
      v.imports[0]!.headers[0] = "Other";
    },
    (v: State) => {
      v.importResolutions[0]!.batchId = "missing";
    },
  ]) {
    const bad = structuredClone(s);
    mutate(bad);
    assert.throws(() => validateState(bad));
  }
  assert.deepEqual(validateState(s), s);
});

test("source rows, imported postings and reviews survive SQLite restart and encrypted portable restore", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tillpool-imports-"));
  let store = new SQLiteStore(join(dir, "ledger.sqlite"));
  try {
    const w = await store.create({
      people: ["Alex", "Sam"],
      businesses: [
        { name: "A", owner: "Alex", balance: "0", cardBalance: "0" },
        { name: "B", owner: "Sam", balance: "0", cardBalance: "0" },
      ],

      name: "Import restore",

      mainBalance: "1000",
      mainCardBalance: "0",
    });
    let saved = await store.execute(w.slotId, await file(w.state, bank));
    const c = review(saved.state, "file-1", [post(1, pay()), post(2, personal())]);
    saved = await store.execute(w.slotId, c);
    assert.deepEqual(await store.execute(w.slotId, c), saved);
    store.close();
    store = new SQLiteStore(join(dir, "ledger.sqlite"));
    assert.deepEqual(await store.load(), saved);
    const decoded = await decryptBackup(
      await encryptBackup(saved.state, "portable import passphrase"),
      "portable import passphrase",
    );
    assert.deepEqual(decoded, saved.state);
    const restored = await store.restore(decoded, saved.slotId, saved.state.revision);
    assert.equal(restored.state.imports[0]!.sourceText, bank);
    assert.equal(restored.state.householdTransactions.length, 2);
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("50-row atomic reviews avoid per-row full history reconstruction", async () => {
  const csv =
    "Date,Description,Amount,ID\n" +
    Array.from({ length: 50 }, (_, i) => `2026-10-01,Purchase ${i},-12.50,id-${i}`).join("\n");
  const s = applyCommand(initial(), await file(initial(), csv));
  const actions = Array.from({ length: 50 }, (_, i) =>
    post(i + 1, personal(), "Verified separate purchase"),
  );
  const start = performance.now(),
    result = applyCommand(s, review(s, "file-1", actions));
  assert.equal(result.householdTransactions.length, 50);
  assert.equal(accountBalance(result, "household.expense"), 62500n);
  assert.ok(performance.now() - start < 10000, "50 reviewed rows must finish within ten seconds");
});

test("business net deposits preserve gross/fees and household-funded business splits keep reimbursement distinct", async () => {
  let s = initial();
  s = applyCommand(
    s,
    await file(
      s,
      "Date,Description,Amount,ID\n2026-10-01,Client,95,client",
      "business-a.bank",
      "business-file",
    ),
  );
  s = applyCommand(
    s,
    review(s, "business-file", [
      post(1, {
        type: "income",
        payload: {
          bookId: "business-a",
          date: "2026-10-01",
          payer: "Client",
          category: "Services",
          channel: "Client invoice",
          reference: "invoice",
          memo: "",
          gross: "100",
          fees: "5",
          destinationAccountId: "business-a.bank",
        },
      }),
    ]),
  );
  assert.equal(accountBalance(s, "business-a.income"), 10000n);
  assert.equal(accountBalance(s, "business-a.expense"), 500n);
  assert.equal(accountBalance(s, "business-a.bank"), 9500n);
  s = applyCommand(
    s,
    await file(
      s,
      "Date,Description,Amount,ID\n2026-10-01,Shared supplies,-20,shared",
      "household.bank",
      "shared-file",
    ),
  );
  s = applyCommand(
    s,
    review(
      s,
      "shared-file",
      [
        post(1, {
          type: "purchase",
          payload: {
            bookId: "business-a",
            date: "2026-10-01",
            payee: "Shared supplies",
            memo: "",
            category: "Supplies",
            total: "20",
            businessPercent: "60",
            fundingAccountId: "household.bank",
          },
        }),
      ],
      "shared-review",
    ),
  );
  const purchase = s.purchases[0]!;
  s = applyCommand(
    s,
    await file(
      s,
      "Date,Description,Amount,ID\n2026-10-02,Business reimbursement,12,reimburse",
      "household.bank",
      "repayment-file",
    ),
  );
  s = applyCommand(
    s,
    review(
      s,
      "repayment-file",
      [
        post(1, {
          type: "repayment",
          payload: {
            purchaseId: purchase.id,
            date: "2026-10-02",
            amount: "12",
            sourceAccountId: "business-a.bank",
            destinationAccountId: "household.bank",
          },
        }),
      ],
      "repayment-review",
    ),
  );
  assert.equal(accountBalance(s, "household.income"), 0n);
  assert.equal(accountBalance(s, "household.expense"), 800n);
  assert.equal(accountBalance(s, "business-a.expense"), 1700n);
  assert.equal(accountBalance(s, "business-a.owner-due"), 0n);
  assert.equal(s.repayments.length, 1);
});

test("the HTTP import workflow enforces authorization, checks source hashes, and rejects a stale review without partial postings", async () => {
  const web = await mkdtemp(join(tmpdir(), "tillpool-import-http-"));
  const store = new SQLiteStore(":memory:");
  const server = appServer(store, "import-test-key", web);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  try {
    const headers = { "Content-Type": "application/json", "X-Tillpool-Request": "1" };
    const login = await fetch(`${base}/api/login`, {
      method: "POST",
      headers,
      body: JSON.stringify({ key: "import-test-key" }),
    });
    assert.equal(login.status, 200);
    const auth = { ...headers, Cookie: login.headers.get("set-cookie")!.split(";")[0]! };
    const create = await fetch(`${base}/api/create`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        setup: {
          people: ["A", "B"],
          businesses: [
            { name: "Studio", owner: "A", balance: "0", cardBalance: "0" },
            { name: "Shop", owner: "B", balance: "0", cardBalance: "0" },
          ],

          name: "HTTP",

          mainBalance: "1000",
          mainCardBalance: "0",
        },
      }),
    });
    const w = await create.json();
    const source = await file(w.state, bank);
    const command = async (c: Command, h: Record<string, string> = auth) =>
      fetch(`${base}/api/command`, {
        method: "POST",
        headers: h,
        body: JSON.stringify({ slotId: w.slotId, command: c }),
      });
    assert.equal((await command(source, headers)).status, 401);
    const bad = { ...source, payload: { ...source.payload, sha256: "0".repeat(64) } };
    assert.equal((await command(bad)).status, 400);
    assert.equal((await store.load())!.state.imports.length, 0);
    const saved = await command(source);
    assert.equal(saved.status, 200);
    let s = (await saved.json()).state as State;
    const rejected = await command(
      review(s, "file-1", [post(1, pay()), post(2, personal("12.51"))]),
    );
    assert.equal(rejected.status, 400);
    assert.equal((await store.load())!.state.householdTransactions.length, 0);
    const posted = await command(review(s, "file-1", [post(1, pay()), post(2, personal())]));
    assert.equal(posted.status, 200);
    s = (await posted.json()).state;
    const stale = await command({
      id: "stale-http",
      expectedRevision: 2,
      type: "import-review",
      payload: {
        batchId: "file-1",
        actions: [{ rowIndex: 1, action: "reopen", reason: "Review" }],
        recordedAt: date,
      },
    });
    assert.equal(stale.status, 409);
    assert.equal((await store.load())!.state.revision, s.revision);
  } finally {
    server.close();
    await once(server, "close");
    store.close();
    await rm(web, { recursive: true, force: true });
  }
});

test("review CSV exports neutralize formula descriptions and retain exact signed amounts", async () => {
  const s = applyCommand(
    initial(),
    await file(initial(), "Date,Description,Amount,ID\n2026-10-01,=SUM(A1:A2),-0.01,@id"),
  );
  const csv = importReviewCsv(s, s.imports[0]!);
  assert.ok(csv.includes('"\'=SUM(A1:A2)"'));
  assert.ok(csv.includes('"\'@id"'));
  assert.ok(csv.includes('"-0.01"'));
});

test("foreign-currency rows are rejected when a currency column is supplied, with explicit USD/sign handling", () => {
  const source =
    "Date,Description,Amount,ID,Currency\n2026-10-01,USD payment,+12.50,x,USD\n2026-10-01,Foreign payment,12.50,y,EUR";
  const result = normalizeCsv(source, { ...mapping, currencyColumn: 4 });
  assert.equal(result.rows[0]!.cents, "1250");
  assert.equal(result.rows[0]!.error, "");
  assert.match(result.rows[1]!.error, /USD account/);
  assert.equal(csvMoney("+$0.01"), 1n);
  assert.throws(() => csvMoney("(+1.00)"));
});

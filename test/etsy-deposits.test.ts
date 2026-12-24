import { test } from "node:test";
import assert from "node:assert/strict";
import { createState, type State } from "../src/shared/domain.js";
import type { CsvMapping, CsvRow } from "../src/shared/csv.js";
import type { ImportBatch } from "../src/shared/imports.js";
import { compareEtsyDeposits, parseEtsyDeposits } from "../src/shared/etsy-deposits.js";

const source = (rows: string[]) =>
  ["Date,Amount,Currency,Status,Bank Account Ending Digits", ...rows].join("\n");

function fixture(): { state: State; businessBank: string; householdBank: string } {
  const state = createState(
    {
      people: ["Alex"],
      businesses: [{ name: "Studio", owner: "Alex", balance: "0", cardBalance: "0" }],
      name: "Etsy deposit test",
      mainBalance: "0",
      mainCardBalance: "0",
      openingDate: "2026-01-01",
    },
    "etsy-test",
    "2026-10-13T12:00:00Z",
  );
  return {
    state,
    businessBank: state.accounts.find((a) => a.bookId !== "household" && a.paymentType === "bank")!
      .id,
    householdBank: state.accounts.find((a) => a.bookId === "household" && a.paymentType === "bank")!
      .id,
  };
}

function batch(id: string, accountId: string, rows: CsvRow[], fileName = `${id}.csv`): ImportBatch {
  const mapping: CsvMapping = {
    delimiter: ",",
    dateColumn: 0,
    descriptionColumn: 1,
    idColumn: null,
    currencyColumn: null,
    dateFormat: "iso",
    amountMode: "signed",
    amountColumn: 2,
    increaseColumn: 2,
    decreaseColumn: 3,
    sign: "increase-positive",
  };
  return {
    id,
    accountId,
    fileName,
    sourceText: "",
    sha256: "0".repeat(64),
    mapping,
    headers: ["Date", "Description", "Amount"],
    rows,
    recordedAt: "2026-10-13T12:00:00.000Z",
  };
}

const bankRow = (index: number, date: string, cents: string, error = ""): CsvRow => ({
  index,
  date,
  description: "Etsy deposit",
  sourceId: "opaque-source-id",
  cents,
  error,
});

test("parses Etsy dates, exact USD cents, and preserves per-row problems", () => {
  const deposits = parseEtsyDeposits(
    source([
      '10/02/2026,"1,234.50",USD,Sent,1234',
      "10/03/2026,12.345,USD,Sent,1234",
      "not a date,20.00,USD,Sent,1234",
      "10/04/2026,20.00,EUR,Sent,1234",
      "10/05/2026,-2.00,USD,Sent,1234",
    ]),
    "mdy",
  );
  assert.deepEqual(deposits[0], {
    index: 1,
    date: "2026-10-02",
    cents: "123450",
    currency: "USD",
    status: "Sent",
    endingDigits: "1234",
    problem: "",
  });
  assert.match(deposits[1]!.problem, /USD decimal amount/);
  assert.match(deposits[2]!.problem, /date/);
  assert.match(deposits[3]!.problem, /Only USD/);
  assert.match(deposits[4]!.problem, /positive/);
  assert.equal(
    parseEtsyDeposits(source(["02/10/2026,1.00,USD,Sent,1234"]), "dmy")[0]!.date,
    "2026-10-02",
  );
  assert.throws(
    () => parseEtsyDeposits("Date,Amount,Currency,Status\n2026-10-01,1,USD,Sent", "iso"),
    /ending digits/i,
  );
});

test("comparison uses exact amount and a forward-only seven-day window on the selected bank", () => {
  const { state, businessBank, householdBank } = fixture();
  state.imports.push(
    batch("selected", businessBank, [
      bankRow(1, "2026-10-02", "1000"),
      bankRow(2, "2026-10-09", "1000"),
      bankRow(3, "2026-10-10", "1000"),
      bankRow(4, "2026-10-03", "1001"),
    ]),
    batch("other-account", householdBank, [bankRow(1, "2026-10-03", "1000")]),
  );
  const deposits = parseEtsyDeposits(
    source(["2026-10-02,10.00,USD,Sent,1234", "2026-10-02,10.00,USD,Pending,1234"]),
    "iso",
  );
  const comparisons = compareEtsyDeposits(state, businessBank, deposits);
  assert.equal(comparisons[0]!.kind, "ambiguous");
  assert.deepEqual(
    comparisons[0]!.candidates.map((candidate) => candidate.row.index),
    [1, 2],
  );
  assert.equal(comparisons[1]!.kind, "unsupported");
  assert.equal(compareEtsyDeposits(state, householdBank, [deposits[0]!])[0]!.kind, "candidate");
  assert.equal(compareEtsyDeposits(state, "household.card", deposits)[0]!.kind, "unsupported");
});

test("overlapping bank imports and multiple Etsy deposits sharing a candidate stay ambiguous", () => {
  const { state, businessBank } = fixture();
  const row = bankRow(1, "2026-10-06", "2500");
  state.imports.push(
    batch("one", businessBank, [row]),
    batch("overlap", businessBank, [{ ...row }]),
  );
  const deposits = parseEtsyDeposits(
    source(["2026-10-01,25.00,USD,Sent,1234", "2026-10-02,25.00,USD,Sent,9876"]),
    "iso",
  );
  const comparisons = compareEtsyDeposits(state, businessBank, deposits);
  assert.deepEqual(
    comparisons.map((comparison) => comparison.kind),
    ["ambiguous", "ambiguous"],
  );
  assert.equal(comparisons[0]!.candidates.length, 2);
});

test("unsupported status, rejected bank rows, and non-USD or malformed deposits never match", () => {
  const { state, businessBank } = fixture();
  state.imports.push(
    batch("bank", businessBank, [
      bankRow(1, "2026-10-03", "5000", "bad bank row"),
      bankRow(2, "2026-10-04", "5000"),
    ]),
  );
  const deposits = parseEtsyDeposits(
    source([
      "2026-10-01,50.00,USD,Failed,1234",
      "2026-10-01,50.00,CAD,Sent,1234",
      "2026-10-01,50.001,USD,Sent,1234",
    ]),
    "iso",
  );
  assert.deepEqual(
    compareEtsyDeposits(state, businessBank, deposits).map((comparison) => comparison.kind),
    ["unsupported", "unsupported", "unsupported"],
  );
  const valid = parseEtsyDeposits(source(["2026-10-01,50.00,USD,Sent,1234"]), "iso");
  const comparison = compareEtsyDeposits(state, businessBank, valid)[0]!;
  assert.equal(comparison.kind, "candidate");
  assert.deepEqual(
    comparison.candidates.map((candidate) => candidate.row.index),
    [2],
  );
});

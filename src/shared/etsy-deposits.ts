import type { State } from "./domain.js";
import { csvDate, csvMoney, parseCsv, type CsvMapping, type CsvRow } from "./csv.js";
import { check } from "./validation.js";

export interface EtsyDeposit {
  index: number;
  date: string;
  cents: string;
  currency: string;
  status: string;
  endingDigits: string;
  problem: string;
}

export interface EtsyDepositComparison {
  deposit: EtsyDeposit;
  kind: "unsupported" | "unmatched" | "candidate" | "ambiguous";
  candidateCount: number;
  candidates: { batchId: string; fileName: string; row: CsvRow }[];
}

const requiredHeaders = ["Date", "Amount", "Currency", "Status", "Bank Account Ending Digits"];
const DAY_MS = 86400000;
const EXAMPLES_PER_DEPOSIT = 5;

export function parseEtsyDeposits(
  source: string,
  dateFormat: CsvMapping["dateFormat"],
): EtsyDeposit[] {
  const table = parseCsv(source, ",");
  const headers = table[0]!.map((header) => header.trim());
  const columns = requiredHeaders.map((name) => {
    const found = headers.flatMap((header, index) => (header === name ? [index] : []));
    check(found.length === 1, `Etsy CSV must contain exactly one “${name}” column.`);
    return found[0]!;
  });
  const [dateColumn, amountColumn, currencyColumn, statusColumn, digitsColumn] = columns;
  const deposits: EtsyDeposit[] = [];
  table.slice(1).forEach((cells, offset) => {
    if (cells.every((value) => value.trim() === "")) return;
    const deposit: EtsyDeposit = {
      index: offset + 1,
      date: "",
      cents: "",
      currency: (cells[currencyColumn!] ?? "").trim().toUpperCase(),
      status: (cells[statusColumn!] ?? "").trim(),
      endingDigits: (cells[digitsColumn!] ?? "").trim(),
      problem: "",
    };
    try {
      check(cells.length === headers.length, "Row column count does not match the header.");
      deposit.date = csvDate(cells[dateColumn!]!, dateFormat);
      check(deposit.currency === "USD", "Only USD Etsy deposits are supported.");
      const amount = csvMoney(cells[amountColumn!]!);
      check(amount > 0n, "Etsy deposit amount must be positive.");
      deposit.cents = amount.toString();
      check(deposit.endingDigits.length > 0, "Bank account ending digits are missing.");
    } catch (error) {
      deposit.problem = error instanceof Error ? error.message : "Invalid Etsy deposit row.";
    }
    deposits.push(deposit);
  });
  check(deposits.length > 0, "This Etsy CSV has no deposit rows.");
  return deposits;
}

function day(value: string): number {
  return Date.parse(`${value}T00:00:00Z`);
}

export function compareEtsyDeposits(
  state: State,
  accountId: string,
  deposits: readonly EtsyDeposit[],
): EtsyDepositComparison[] {
  const account = state.accounts.find(
    (item) => item.id === accountId && item.paymentType === "bank",
  );
  const bankRows = new Map<string, EtsyDepositComparison["candidates"]>();
  for (const batch of state.imports) {
    if (batch.accountId !== account?.id) continue;
    for (const row of batch.rows) {
      if (row.error) continue;
      const key = `${row.cents}:${day(row.date)}`;
      const examples = bankRows.get(key) ?? [];
      examples.push({ batchId: batch.id, fileName: batch.fileName, row });
      bankRows.set(key, examples);
    }
  }
  const competing = new Map<string, number>();
  const compared = deposits.map((deposit) => {
    if (
      !account ||
      deposit.problem ||
      deposit.status.toLowerCase() !== "sent" ||
      deposit.currency !== "USD" ||
      !Number.isFinite(day(deposit.date)) ||
      !/^\d+$/.test(deposit.cents) ||
      BigInt(deposit.cents || "0") <= 0n
    )
      return { deposit, keys: null };
    const sentDay = day(deposit.date);
    const keys = Array.from(
      { length: 8 },
      (_, offset) => `${deposit.cents}:${sentDay + offset * DAY_MS}`,
    ).filter((key) => bankRows.has(key));
    for (const key of keys) competing.set(key, (competing.get(key) ?? 0) + 1);
    return { deposit, keys };
  });
  return compared.map(({ deposit, keys }) => {
    if (!keys) return { deposit, kind: "unsupported", candidateCount: 0, candidates: [] };
    const candidates: EtsyDepositComparison["candidates"] = [];
    let candidateCount = 0;
    for (const key of keys) {
      const rows = bankRows.get(key)!;
      candidateCount += rows.length;
      candidates.push(...rows.slice(0, EXAMPLES_PER_DEPOSIT - candidates.length));
    }
    const kind = !candidateCount
      ? "unmatched"
      : candidateCount === 1 && competing.get(keys[0]!) === 1
        ? "candidate"
        : "ambiguous";
    return { deposit, kind, candidateCount, candidates };
  });
}

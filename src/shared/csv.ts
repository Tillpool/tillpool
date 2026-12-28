import { check, integer, object, text, validDate } from "./validation.js";
import { parseSignedMoney } from "./money.js";
export const MAX_CSV_BYTES = 1024 * 1024;
export const MAX_CSV_ROWS = 500;
export type CsvMapping = {
  delimiter: "," | ";" | "\t";
  dateColumn: number;
  descriptionColumn: number;
  idColumn: number | null;
  currencyColumn?: number | null;
  dateFormat: "iso" | "mdy" | "dmy";
  amountMode: "signed" | "separate";
  amountColumn: number;
  increaseColumn: number;
  decreaseColumn: number;
  sign: "increase-positive" | "decrease-positive";
};
export interface CsvRow {
  index: number;
  date: string;
  description: string;
  sourceId: string;
  cents: string;
  error: string;
}
function withinCsvBytes(source: string): boolean {
  if (source.length > MAX_CSV_BYTES) return false;
  if (source.length * 3 <= MAX_CSV_BYTES) return true;
  let bytes = 0;
  for (let i = 0; i < source.length; i++) {
    const code = source.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i++;
    } else bytes += 3;
    if (bytes > MAX_CSV_BYTES) return false;
  }
  return true;
}
export function parseCsv(source: string, delimiter: CsvMapping["delimiter"]): string[][] {
  check(
    typeof source === "string" && withinCsvBytes(source) && !source.includes("\0"),
    "Choose a UTF-8 CSV no larger than 1 MB.",
  );
  check([",", ";", "\t"].includes(delimiter), "Choose a supported delimiter.");
  const input = source.startsWith("\uFEFF") ? source.slice(1) : source;
  const rows: string[][] = [];
  let row: string[] = [],
    field = "",
    quoted = false,
    closed = false;
  const finishField = () => {
    check(field.length <= 10000 && row.length < 100, "CSV fields or columns exceed the limit.");
    row.push(field);
    field = "";
    closed = false;
  };
  const finishRow = () => {
    finishField();
    rows.push(row);
    row = [];
    check(rows.length <= MAX_CSV_ROWS + 1, "Import at most 500 CSV rows at a time.");
  };
  for (let i = 0; i < input.length; i++) {
    const c = input[i]!;
    if (quoted) {
      if (c === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else field += c;
    } else if (c === delimiter) finishField();
    else if (c === "\r" || c === "\n") {
      finishRow();
      if (c === "\r" && input[i + 1] === "\n") i++;
    } else if (c === '"') {
      check(field === "" && !closed, "A CSV quote must begin a field.");
      quoted = true;
    } else {
      check(!closed, "Unexpected text after a quoted CSV field.");
      field += c;
    }
  }
  check(!quoted, "CSV has an unclosed quoted field.");
  if (field || row.length || closed) finishRow();
  check(
    rows.length >= 2 && rows[0]!.length >= 2,
    "Choose a CSV with a header and transaction rows.",
  );
  return rows;
}
export function validateMapping(value: unknown, columns: number): CsvMapping {
  const m = object(value);
  const column = (v: unknown) => integer(v, 0, columns - 1);
  check([",", ";", "\t"].includes(m.delimiter as string), "Choose a delimiter.");
  check(["iso", "mdy", "dmy"].includes(m.dateFormat as string), "Choose a date convention.");
  check(m.amountMode === "signed" || m.amountMode === "separate", "Choose an amount convention.");
  check(
    m.sign === "increase-positive" || m.sign === "decrease-positive",
    "Choose an amount sign convention.",
  );
  const result: CsvMapping = {
    delimiter: m.delimiter as CsvMapping["delimiter"],
    dateColumn: column(m.dateColumn),
    descriptionColumn: column(m.descriptionColumn),
    idColumn: m.idColumn === null ? null : column(m.idColumn),
    currencyColumn: m.currencyColumn == null ? null : column(m.currencyColumn),
    dateFormat: m.dateFormat as CsvMapping["dateFormat"],
    amountMode: m.amountMode,
    amountColumn: column(m.amountColumn),
    increaseColumn: column(m.increaseColumn),
    decreaseColumn: column(m.decreaseColumn),
    sign: m.sign,
  };
  const used = [
    result.dateColumn,
    result.descriptionColumn,
    ...(result.idColumn === null ? [] : [result.idColumn]),
    ...(result.currencyColumn == null ? [] : [result.currencyColumn]),
    ...(result.amountMode === "signed"
      ? [result.amountColumn]
      : [result.increaseColumn, result.decreaseColumn]),
  ];
  check(new Set(used).size === used.length, "Map each required field to a different column.");
  return result;
}
export function csvDate(raw: string, format: CsvMapping["dateFormat"]): string {
  const value = raw.trim();
  if (format === "iso") return validDate(value);
  const match = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(value);
  check(match, "Use a four-digit year and the selected date order.");
  const month = format === "mdy" ? match[1]! : match[2]!,
    day = format === "mdy" ? match[2]! : match[1]!;
  return validDate(`${match[3]}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`);
}
export function csvMoney(raw: string, empty = false): bigint {
  let value = raw.trim();
  if (empty && value === "") return 0n;
  const parenthesized = /^\(.*\)$/.test(value);
  if (parenthesized) value = value.slice(1, -1).trim();
  value = value.replace(/^([+-]?)\$\s*/, "$1");
  check(
    /^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(value),
    "Use a USD decimal amount; no scientific notation or decimal commas.",
  );
  check(!parenthesized || !value.startsWith("-"), "Do not combine parentheses with a minus sign.");
  check(!parenthesized || !value.startsWith("+"), "Do not combine parentheses with a plus sign.");
  return parseSignedMoney(
    `${parenthesized ? "-" : ""}${value.replaceAll(",", "").replace(/^\+/, "")}`,
  );
}
export function normalizeCsv(
  source: string,
  value: unknown,
): { mapping: CsvMapping; headers: string[]; rows: CsvRow[] } {
  const raw = object(value),
    table = parseCsv(source, raw.delimiter as CsvMapping["delimiter"]),
    headers = table[0]!;
  const mapping = validateMapping(value, headers.length);
  const rows: CsvRow[] = [];
  table.slice(1).forEach((cells, offset) => {
    if (cells.every((v) => v.trim() === "")) return;
    const row: CsvRow = {
      index: offset + 1,
      date: "",
      description: "",
      sourceId: "",
      cents: "0",
      error: "",
    };
    try {
      check(cells.length === headers.length, "Row column count does not match the header.");
      row.description = text(cells[mapping.descriptionColumn]?.trim(), "Description", 140);
      row.sourceId =
        mapping.idColumn === null
          ? ""
          : text(cells[mapping.idColumn]?.trim(), "Source transaction ID", 200, true);
      row.date = csvDate(cells[mapping.dateColumn]!, mapping.dateFormat);
      if (mapping.currencyColumn != null)
        check(
          cells[mapping.currencyColumn]!.trim().toUpperCase() === "USD",
          "This app imports USD account movements only. Review foreign-currency rows separately.",
        );
      let n: bigint;
      if (mapping.amountMode === "signed")
        n =
          csvMoney(cells[mapping.amountColumn]!) *
          (mapping.sign === "increase-positive" ? 1n : -1n);
      else {
        const increase = csvMoney(cells[mapping.increaseColumn]!, true),
          decrease = csvMoney(cells[mapping.decreaseColumn]!, true);
        check(
          increase >= 0n && decrease >= 0n && !(increase > 0n && decrease > 0n),
          "Separate increase/decrease columns must be nonnegative with only one amount per row.",
        );
        n = increase - decrease;
      }
      check(n !== 0n, "This row has no account movement.");
      row.cents = n.toString();
    } catch (error) {
      row.error = error instanceof Error ? error.message : "Invalid CSV row.";
    }
    rows.push(row);
  });
  check(rows.length > 0, "This CSV has no transaction rows.");
  return { mapping, headers, rows };
}
export function inferMapping(headers: string[], delimiter: CsvMapping["delimiter"]): CsvMapping {
  const locate = (pattern: RegExp, fallback: number) => {
    const i = headers.findIndex((h) => pattern.test(h.trim()));
    return i < 0 ? Math.min(fallback, headers.length - 1) : i;
  };
  return {
    delimiter,
    dateColumn: locate(/date/i, 0),
    descriptionColumn: locate(/description|merchant|memo|payee/i, 1),
    idColumn:
      headers.findIndex((h) => /^(transaction[ _-]?)?id$/i.test(h.trim())) < 0
        ? null
        : headers.findIndex((h) => /^(transaction[ _-]?)?id$/i.test(h.trim())),
    currencyColumn:
      headers.findIndex((h) => /^(currency|ccy)$/i.test(h.trim())) < 0
        ? null
        : headers.findIndex((h) => /^(currency|ccy)$/i.test(h.trim())),
    dateFormat: "iso",
    amountMode: "signed",
    amountColumn: locate(/amount/i, 2),
    increaseColumn: locate(/credit|deposit|increase/i, 2),
    decreaseColumn: locate(/debit|withdrawal|decrease/i, 3),
    sign: "increase-positive",
  };
}

export function detectDelimiter(source: string): CsvMapping["delimiter"] {
  const counts = new Map<CsvMapping["delimiter"], number>([
    [",", 0],
    [";", 0],
    ["\t", 0],
  ]);
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i]!;
    if (c === '"') {
      if (quoted && source[i + 1] === '"') i++;
      else quoted = !quoted;
    } else if (!quoted && (c === "\r" || c === "\n")) break;
    else if (!quoted && counts.has(c as CsvMapping["delimiter"]))
      counts.set(c as CsvMapping["delimiter"], counts.get(c as CsvMapping["delimiter"])! + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]![0];
}

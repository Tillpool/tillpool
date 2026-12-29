/** Formula-safe CSV formatting. Only internally formatted numeric cells bypass text neutralization. */
export type CsvCell = string | { number: string };

export function csvCell(cell: CsvCell): string {
  let value: string;
  if (typeof cell === "string") {
    if (cell.length > 0) {
      const ch = cell.charCodeAt(0);
      if (ch === 61 || ch === 43 || ch === 64 || ch === 45 || ch === 9 || ch === 10 || ch === 13)
        value = `'${cell}`;
      else if (ch <= 32 || ch >= 127) value = /^[\s]*[=+@-]/.test(cell) ? `'${cell}` : cell;
      else value = cell;
    } else value = cell;
  } else {
    value = cell.number;
  }
  if (value.includes('"')) value = value.replaceAll('"', '""');
  return `"${value}"`;
}

export function formatCsv(rows: readonly (readonly CsvCell[])[]): string {
  const lines = new Array<string>(rows.length);
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]!;
    let line = "";
    for (let c = 0; c < row.length; c++) {
      const formatted = csvCell(row[c]!);
      line += c === 0 ? formatted : `,${formatted}`;
    }
    lines[r] = line;
  }
  return `${lines.join("\r\n")}\r\n`;
}

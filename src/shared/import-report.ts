import type { State } from "./domain.js";
import { decimal } from "./money.js";
import { rowStatus, type ImportBatch } from "./imports.js";
function cell(value: string): string {
  const safe = /^[\s]*[=+@-]/.test(value) || /^[\t\r\n]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}
export function importReviewCsv(state: State, batch: ImportBatch): string {
  const rows = [
    ["Source row", "Source ID", "Date", "Description", "Account movement USD", "Status", "Detail"],
  ];
  for (const row of batch.rows) {
    const status = rowStatus(state, batch, row);
    rows.push([
      String(row.index + 1),
      row.sourceId,
      row.date,
      row.description,
      decimal(row.cents),
      status.kind,
      status.detail,
    ]);
  }
  return (
    rows.map((r) => r.map((v, i) => (i === 4 ? `"${v}"` : cell(v))).join(",")).join("\r\n") + "\r\n"
  );
}

import type { State } from "./domain.js";
import { formatCsv, type CsvCell } from "./csv-format.js";
import { decimal } from "./money.js";
import { importDecisions, importSourceIndex, rowStatus, type ImportBatch } from "./imports.js";
import { voidedSet } from "./validation.js";

export function importReviewCsv(state: State, batch: ImportBatch): string {
  const decisions = importDecisions(state);
  const canceled = voidedSet(state);
  const entriesById = new Map(state.entries.map((e) => [e.id, e]));
  const sourceIndex = importSourceIndex(state, batch.accountId);
  const rows: CsvCell[][] = [
    ["Source row", "Source ID", "Date", "Description", "Account movement USD", "Status", "Detail"],
  ];
  for (const row of batch.rows) {
    const status = rowStatus(state, batch, row, decisions, canceled, entriesById, sourceIndex);
    rows.push([
      String(row.index + 1),
      row.sourceId,
      row.date,
      row.description,
      { number: decimal(row.cents) },
      status.kind,
      status.detail,
    ]);
  }
  return formatCsv(rows);
}

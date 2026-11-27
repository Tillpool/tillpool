import type { State } from "./domain.js";
import type { CsvMapping, CsvRow } from "./csv.js";
import { rowStatus, type ImportBatch } from "./imports.js";
import { canonical } from "./validation.js";
import { matchingReviewRules } from "./document-review.js";
import { categoryNames, workspaceData, type CategoryScope } from "./workspace.js";

/** Audited source files are mapping presets. Never reuse across accounts or changed headers. */
export function reusableImportMappings(
  state: State,
  accountId: string,
  headers: readonly string[],
  delimiter: CsvMapping["delimiter"],
): ImportBatch[] {
  const seen = new Set<string>();
  return [...state.imports].reverse().filter((batch) => {
    if (
      batch.accountId !== accountId ||
      batch.mapping.delimiter !== delimiter ||
      canonical(batch.headers) !== canonical(headers)
    )
      return false;
    const key = canonical(batch.mapping);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const scopes = {
  purchase: "business-expense",
  "personal-expense": "personal-expense",
  income: "business-income",
  "household-income": "household-income",
} as const satisfies Record<string, CategoryScope>;
export type ImportRuleChoice = keyof typeof scopes;

/** Suggestions require an explicit classification and book; they never create review actions. */
export function importRuleSuggestions(
  state: State,
  batch: ImportBatch,
  row: CsvRow,
  choice: string,
  bookId: string,
) {
  const account = state.accounts.find((a) => a.id === batch.accountId);
  if (!account || row.error || rowStatus(state, batch, row).kind !== "pending") return [];
  if (!Object.hasOwn(scopes, choice) || BigInt(row.cents) === 0n) return [];
  const kind = choice as ImportRuleChoice;
  const business = kind === "purchase" || kind === "income";
  if (
    !state.books.some((b) => b.id === bookId && b.kind === (business ? "business" : "household")) ||
    (account.bookId !== "household" && account.bookId !== bookId) ||
    (!business && account.bookId !== "household") ||
    (kind === "income" && account.bookId !== bookId)
  )
    return [];
  const outgoing = account.paymentType === "card" ? BigInt(row.cents) > 0n : BigInt(row.cents) < 0n;
  const expense = kind === "purchase" || kind === "personal-expense";
  if (expense !== outgoing || (!expense && account.paymentType !== "bank")) return [];
  const categories = categoryNames(state, scopes[kind]);
  return matchingReviewRules(
    workspaceData(state).reviewRules,
    row.description,
    expense ? "expense" : "income",
  ).map((rule) => ({
    rule,
    categoryAvailable: !!rule.category && categories.includes(rule.category),
  }));
}

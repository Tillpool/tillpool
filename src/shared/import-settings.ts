import type { State } from "./domain.js";
import type { CsvMapping, CsvRow } from "./csv.js";
import { rowStatus, type ImportBatch } from "./imports.js";
import { canonical } from "./validation.js";
import { matchingReviewRules } from "./document-review.js";
import { categoryNames, workspaceData, type CategoryScope } from "./workspace.js";
import { paymentType } from "./accounts.js";

/** Automatic reuse stays account-specific. Compatible layouts from other accounts require a choice. */
export function reusableImportMappings(
  state: State,
  accountId: string,
  headers: readonly string[],
  delimiter: CsvMapping["delimiter"],
  scope: "account" | "compatible" = "account",
): ImportBatch[] {
  const account = state.accounts.find((a) => a.id === accountId);
  const type = account && paymentType(account);
  if (!type) return [];
  const compatible = new Set(
    state.accounts.filter((a) => paymentType(a) === type).map((a) => a.id),
  );
  const latest = [...state.imports].reverse();
  const files = latest.filter((batch) => batch.accountId === accountId);
  if (scope === "compatible")
    files.push(
      ...latest.filter((batch) => batch.accountId !== accountId && compatible.has(batch.accountId)),
    );
  const seen = new Set<string>();
  const fingerprint = canonical(headers);
  return files.filter((batch) => {
    if (batch.mapping.delimiter !== delimiter || canonical(batch.headers) !== fingerprint)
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

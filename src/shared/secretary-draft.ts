import type { State } from "./domain.js";
import type { DocumentProposal } from "./document-review-rules.js";
import { validateIncomeBreakdown } from "./income-breakdown.js";
import { parseMoney } from "./money.js";
import { validDate } from "./validation.js";
import { categoryNames, workspaceData } from "./workspace.js";

export function draftScope(state: State, kind: "income" | "expense", bookId: string) {
  return categoryNames(
    state,
    kind === "expense"
      ? bookId === "household"
        ? "personal-expense"
        : "business-expense"
      : bookId === "household"
        ? "household-income"
        : "business-income",
  );
}

export function completeSecretaryDraft(state: State, draft: DocumentProposal): boolean {
  try {
    validateIncomeBreakdown(draft);
    validDate(draft.date);
    return (
      parseMoney(draft.amount) > 0n &&
      !!draft.payee.trim() &&
      state.books.some((b) => b.id === draft.bookId) &&
      draftScope(state, draft.kind, draft.bookId).includes(draft.category) &&
      (!draft.personId ||
        draft.personId === "household" ||
        workspaceData(state).people.some((p) => p.id === draft.personId && !p.archived)) &&
      !(
        draft.kind === "income" &&
        draft.category === "Take-home pay" &&
        (!draft.personId || draft.personId === "household")
      )
    );
  } catch {
    return false;
  }
}

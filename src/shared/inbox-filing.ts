import type { IntakeItem } from "./workspace.js";

export function inboxFilingAccount(item: IntakeItem, kind: "expense" | "income") {
  return kind === "expense"
    ? item.instructions?.expenseAccountId
    : item.instructions?.incomeAccountId;
}
export function inboxNeedsApproval(item: IntakeItem, kind: "expense" | "income") {
  return (
    (kind === "expense"
      ? item.instructions?.expenseApproval
      : item.instructions?.incomeApproval) === "auto"
  );
}
export function inboxAllowsFiling(item: IntakeItem) {
  return !!(item.instructions?.expenseAccountId || item.instructions?.incomeAccountId);
}

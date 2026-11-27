import type { CategoryBudget } from "../shared/planning-finance.js";

export const budgetRolloverLabels: Record<CategoryBudget["rollover"], string> = {
  none: "Reset each month",
  positive: "Carry surplus only",
  signed: "Carry surplus and overspending",
};

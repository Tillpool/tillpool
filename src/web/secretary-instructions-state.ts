import type { IntakeItem } from "../shared/workspace.js";

export const emptyInstructions = (): NonNullable<IntakeItem["instructions"]> => ({
  text: "",
  revisionMode: "suggest",
  targetIds: [],
});

export const hasInstructions = (value?: IntakeItem["instructions"]) =>
  !!(
    value &&
    (value.text.trim() ||
      value.targetIds.length > 0 ||
      value.expenseAccountId ||
      value.incomeAccountId)
  );

import { CATEGORY_DEFAULTS } from "./category-defaults.js";
import { categoryNames, workspaceData } from "./workspace.js";
import type { BookId, Entry, State } from "./domain.js";
import { paymentAccount } from "./accounts.js";
import { check, object, id, text, cents, validDate } from "./validation.js";
import { parseMoney } from "./money.js";

export const HOUSEHOLD_INCOME_CATEGORIES = CATEGORY_DEFAULTS["household-income"];
export const PERSONAL_EXPENSE_CATEGORIES = CATEGORY_DEFAULTS["personal-expense"];
export type HouseholdIncomeCategory = string;
export type PersonalExpenseCategory = string;
interface HouseholdBase {
  id: string;
  date: string;
  cents: string;
  memo: string;
  receiptIds: string[];
}
export type HouseholdTransaction = HouseholdBase &
  (
    | {
        type: "income";
        payer: string;
        category: HouseholdIncomeCategory;
        recipient: BookId;
        reference: string;
        destinationAccountId: string;
      }
    | {
        type: "expense";
        payee: string;
        category: PersonalExpenseCategory;
        fundingAccountId: string;
      }
  );
export type HouseholdCommand =
  | {
      id: string;
      expectedRevision: number;
      type: "household-income";
      payload: {
        date: string;
        amount: string;
        payer: string;
        category: HouseholdIncomeCategory;
        recipient: BookId;
        reference: string;
        memo: string;
        destinationAccountId: string;
        receipt?: import("./domain.js").Receipt;
      };
    }
  | {
      id: string;
      expectedRevision: number;
      type: "personal-expense";
      payload: {
        date: string;
        amount: string;
        payee: string;
        category: PersonalExpenseCategory;
        memo: string;
        fundingAccountId: string;
        receipt?: import("./domain.js").Receipt;
      };
    };

export function makeHouseholdTransaction(
  state: State,
  operationId: string,
  type: string,
  payload: Record<string, unknown>,
): HouseholdTransaction {
  const n = parseMoney(text(payload.amount, "Amount", 30));
  check(n > 0n, "Amount must be greater than zero.");
  const base: HouseholdBase = {
    id: operationId,
    date: validDate(payload.date),
    cents: n.toString(),
    memo: text(payload.memo, "Household note", 500, true),
    receiptIds: [],
  };
  if (type === "household-income") {
    check(
      categoryNames(state, "household-income").includes(payload.category as string),
      "Select a household income category.",
    );
    check(
      payload.recipient === "household" ||
        workspaceData(state).people.some((p) => p.id === payload.recipient),
      "Select who received this income.",
    );
    check(
      payload.category !== "Take-home pay" || payload.recipient !== "household",
      "Select the adult whose paycheck this is.",
    );
    return {
      ...base,
      type: "income",
      payer: text(payload.payer, "Payer"),
      category: payload.category as HouseholdIncomeCategory,
      recipient: payload.recipient as BookId,
      reference: text(payload.reference, "Payment reference", 100, true),
      destinationAccountId: paymentAccount(state, payload.destinationAccountId, "household", "bank")
        .id,
    };
  }
  check(type === "personal-expense", "Unsupported household transaction.");
  check(
    categoryNames(state, "personal-expense").includes(payload.category as string),
    "Select a personal expense category.",
  );
  return {
    ...base,
    type: "expense",
    payee: text(payload.payee, "Payee"),
    category: payload.category as PersonalExpenseCategory,
    fundingAccountId: paymentAccount(state, payload.fundingAccountId, "household").id,
  };
}
export function householdEntries(t: HouseholdTransaction): Entry[] {
  return [
    {
      id: `${t.id}.household`,
      bookId: "household",
      date: t.date,
      memo: t.type === "income" ? t.payer : t.payee,
      linkId: t.id,
      kind: "household",
      postings:
        t.type === "income"
          ? [
              { accountId: t.destinationAccountId, side: "debit", cents: t.cents },
              { accountId: "household.income", side: "credit", cents: t.cents },
            ]
          : [
              { accountId: "household.expense", side: "debit", cents: t.cents },
              { accountId: t.fundingAccountId, side: "credit", cents: t.cents },
            ],
    },
  ];
}
export function validateHouseholdTransaction(state: State, t: HouseholdTransaction): void {
  object(t);
  id(t.id);
  validDate(t.date);
  cents(t.cents, true);
  text(t.memo, "Household note", 500, true);
  check(t.type === "income" || t.type === "expense", "Invalid household transaction type.");
  if (t.type === "income") {
    text(t.payer, "Payer");
    text(t.reference, "Payment reference", 100, true);
    check(
      categoryNames(state, "household-income", true).includes(t.category) &&
        (t.recipient === "household" ||
          workspaceData(state).people.some((p) => p.id === t.recipient)),
      "Invalid household income classification or recipient.",
    );
    check(
      t.category !== "Take-home pay" || t.recipient !== "household",
      "Select the adult whose paycheck this is.",
    );
    paymentAccount(state, t.destinationAccountId, "household", "bank");
  } else {
    text(t.payee, "Payee");
    check(
      categoryNames(state, "personal-expense", true).includes(t.category),
      "Invalid personal expense category.",
    );
    paymentAccount(state, t.fundingAccountId, "household");
  }
  check(
    Array.isArray(t.receiptIds) &&
      t.receiptIds.length <= 1 &&
      state.operations.some((o) => o.id === t.id),
    "Invalid household transaction references.",
  );
}

import { decimal, voidFor, type State } from "./domain.js";
import { paymentAccounts } from "./accounts.js";
import { categoryNames } from "./workspace.js";
import { transactionRecords } from "./transactions.js";

export interface EntryTemplate {
  id: string;
  kind: "income" | "expense";
  bookId: string;
  description: string;
  date: string;
  voided: boolean;
  fields: Record<string, string>;
}
/** Ordinary entry fields only: never copy receipts, references, IDs or settlement links. */
export function entryTemplate(state: State, id: string): EntryTemplate | undefined {
  const purchase = state.purchases.find((p) => p.id === id);
  const income = state.incomes.find((p) => p.id === id);
  const household = state.householdTransactions.find((p) => p.id === id);
  if (!purchase && !income && !household) return;
  const kind = purchase || household?.type === "expense" ? "expense" : "income";
  const bookId = purchase?.bookId ?? income?.bookId ?? "household";
  const category = purchase?.category ?? income?.category ?? household!.category;
  const fields: Record<string, string> = { bookId, category };
  let description: string, date: string;
  if (purchase) {
    description = purchase.payee;
    date = purchase.date;
    Object.assign(fields, {
      payee: purchase.payee,
      total: decimal(purchase.totalCents),
      businessPercent: decimal(BigInt(purchase.businessBasisPoints)),
      fundingAccountId: purchase.fundingAccountId,
      memo: purchase.memo,
    });
  } else if (income) {
    description = income.payer;
    date = income.date;
    Object.assign(fields, {
      payer: income.payer,
      gross: decimal(income.grossCents),
      fees: decimal(income.feesCents),
      channel: income.channel,
      destinationAccountId: income.destinationAccountId,
      memo: income.memo,
    });
  } else {
    date = household!.date;
    if (household!.type === "expense") {
      description = household!.payee;
      Object.assign(fields, {
        payee: description,
        total: decimal(household!.cents),
        fundingAccountId: household!.fundingAccountId,
        memo: household!.memo,
      });
    } else {
      description = household!.payer;
      Object.assign(fields, {
        payer: description,
        gross: decimal(household!.cents),
        destinationAccountId: household!.destinationAccountId,
        recipient: household!.recipient,
        memo: household!.memo,
      });
    }
  }
  const categoryKind =
    kind === "expense"
      ? bookId === "household"
        ? "personal-expense"
        : "business-expense"
      : bookId === "household"
        ? "household-income"
        : "business-income";
  if (!categoryNames(state, categoryKind).includes(category)) fields.category = "";
  if (income && !categoryNames(state, "channel").includes(income.channel)) fields.channel = "";
  return { id, kind, bookId, description, date, voided: !!voidFor(state, id), fields };
}

/** Visible suggestions from the most recently saved matching ordinary entry in this book. */
export function merchantSuggestion(
  state: State,
  kind: EntryTemplate["kind"],
  bookId: string,
  merchant: string,
) {
  const name = merchant.trim().toLocaleLowerCase();
  if (!name) return;
  const records = transactionRecords(state)
    .filter(
      (r) => !r.voided && r.type === kind && r.description.trim().toLocaleLowerCase() === name,
    )
    .sort((a, b) => b.saved - a.saved);
  for (const r of records) {
    const template = entryTemplate(state, r.id);
    if (!template || template.bookId !== bookId || !template.fields.category) continue;
    const field = kind === "expense" ? "fundingAccountId" : "destinationAccountId";
    const account = paymentAccounts(state).find(
      (a) =>
        a.id === template.fields[field] &&
        (kind === "expense"
          ? a.bookId === bookId || a.bookId === "household"
          : a.bookId === bookId && a.paymentType === "bank"),
    );
    if (!account) continue;
    return { sourceId: r.id, category: template.fields.category, accountId: account.id };
  }
}

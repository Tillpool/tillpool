import { decimal, voidFor, type State } from "./domain.js";
import { paymentAccounts } from "./accounts.js";
import { categoryNames } from "./workspace.js";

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
  const voided = new Set(state.voids.map((v) => v.targetId));
  const candidates: { id: string; category: string; accountId: string }[] = [];
  if (bookId === "household") {
    for (const t of state.householdTransactions) {
      if (t.type !== kind || voided.has(t.id)) continue;
      const desc = (t.type === "expense" ? t.payee : t.payer).trim().toLocaleLowerCase();
      if (desc !== name) continue;
      candidates.push({
        id: t.id,
        category: t.category,
        accountId: t.type === "expense" ? t.fundingAccountId : t.destinationAccountId,
      });
    }
  } else if (kind === "expense") {
    for (const p of state.purchases) {
      if (p.bookId !== bookId || voided.has(p.id)) continue;
      if (p.payee.trim().toLocaleLowerCase() !== name) continue;
      candidates.push({ id: p.id, category: p.category, accountId: p.fundingAccountId });
    }
  } else {
    for (const i of state.incomes) {
      if (i.bookId !== bookId || voided.has(i.id)) continue;
      if (i.payer.trim().toLocaleLowerCase() !== name) continue;
      candidates.push({ id: i.id, category: i.category, accountId: i.destinationAccountId });
    }
  }
  if (!candidates.length) return;
  const order = new Map<string, number>();
  for (let i = 0; i < state.operations.length; i++) order.set(state.operations[i]!.id, i);
  candidates.sort((a, b) => (order.get(b.id) ?? 0) - (order.get(a.id) ?? 0));
  const categoryKind =
    kind === "expense"
      ? bookId === "household"
        ? "personal-expense"
        : "business-expense"
      : bookId === "household"
        ? "household-income"
        : "business-income";
  const validCategories = new Set(categoryNames(state, categoryKind));
  const validAccounts = new Set(
    paymentAccounts(state)
      .filter((a) =>
        kind === "expense"
          ? a.bookId === bookId || a.bookId === "household"
          : a.bookId === bookId && a.paymentType === "bank",
      )
      .map((a) => a.id),
  );
  for (const c of candidates) {
    if (!validCategories.has(c.category) || !validAccounts.has(c.accountId)) continue;
    return { sourceId: c.id, category: c.category, accountId: c.accountId };
  }
}

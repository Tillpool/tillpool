import { rowStatus } from "./imports.js";
import { activeReconciliations } from "./reconciliation.js";
import { revisionTarget } from "./document-transactions.js";
import {
  secretaryBookkeepingContext,
  secretaryBookkeepingContextForPreparation,
  checkSecretaryBookkeepingScope,
  isSecretaryBookkeeping,
  validateSecretaryBookkeeping,
  type SecretaryBookkeeping,
  type SecretaryBookkeepingContext,
} from "./secretary-bookkeeping.js";
import type { SecretaryRecordScope } from "./secretary-record-scope.js";
import { portfolioData, type Paycheck } from "./portfolio.js";
import {
  secretaryBudgetContext,
  validateSecretaryBudget,
  checkSecretaryBudgetScope,
  type SecretaryBudget,
  type SecretaryBudgetContext,
} from "./secretary-budgets.js";
import { planningRows, type CategoryBudget } from "./planning-finance.js";
import {
  secretarySettlementContext,
  validateSecretarySettlement,
  checkSecretarySettlementScope,
  secretarySettlementTargets,
  secretarySettlementResult,
  type SecretarySettlement,
  type SecretarySettlementContext,
  type SecretarySettlementResult,
} from "./secretary-settlements.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { voidFor, type State, type Transfer, type TransferType, TRANSFER_TYPES } from "./domain.js";
import { parseMoney, decimal } from "./money.js";
import {
  bytesToHex,
  canonical,
  check,
  id,
  object,
  text,
  utf8Bytes,
  validDate,
  voidedSet,
} from "./validation.js";
import { refunds, returnSources, type Refund } from "./returns-finance.js";
import { categoryNames, FREQUENCIES, workspaceData, type RecurringPayment } from "./workspace.js";

import { MAX_SECRETARY_PREPARATIONS } from "./secretary-preparation-schema.js";
export { MAX_SECRETARY_PREPARATIONS };
export type SecretaryPreparation =
  | SecretaryBookkeeping
  | SecretaryBudget
  | SecretarySettlement
  | {
      kind: "transfer";
      title: string;
      payload: {
        bookId: string;
        type: TransferType;
        date: string;
        amount: string;
        memo: string;
        fromAccountId: string;
        toAccountId: string;
      };
    }
  | { kind: "recurring"; title: string; payload: Omit<RecurringPayment, "id" | "status"> }
  | {
      kind: "recurring-edit";
      title: string;
      targetId: string;
      expectedVersion: string;
      payload: Omit<RecurringPayment, "id">;
    }
  | {
      kind: "refund";
      title: string;
      expectedVersion: string;
      payload: Omit<Refund, "id"> & { bookId: string };
    };

export interface SecretaryPreparationContext
  extends SecretarySettlementContext, SecretaryBookkeepingContext {
  budgets: SecretaryBudgetContext;
  books: { id: string; incomeCategories: string[]; expenseCategories: string[] }[];
  accounts: { id: string; bookId: string; name: string; paymentType: "bank" | "card" }[];
  people: { id: string; name: string }[];
  recurring: (RecurringPayment & { version: string })[];
  returns: {
    id: string;
    bookId: string;
    bookIds: string[];
    date: string;
    label: string;
    direction: "expense" | "income";
    accountId: string;
    total: string;
    remaining: string;
    version: string;
  }[];
}
function recurringVersions(state: State) {
  const map = new Map<string, string>();
  for (const c of state.workspaceChanges) if (c.type === "recurring") map.set(c.value.id, c.id);
  return map;
}
function returnedTotalsByTarget(state: State) {
  const voided = voidedSet(state);
  const totals = new Map<string, bigint>();
  for (const r of refunds(state)) {
    if (voided.has(r.id)) continue;
    totals.set(r.targetId, (totals.get(r.targetId) ?? 0n) + parseMoney(r.amount));
  }
  return totals;
}
function buildPreparationBooks(state: State, bookSet: ReadonlySet<string>) {
  return state.books
    .filter((b) => bookSet.has(b.id))
    .map((b) => ({
      id: b.id,
      incomeCategories: categoryNames(
        state,
        b.id === "household" ? "household-income" : "business-income",
      ),
      expenseCategories: categoryNames(
        state,
        b.id === "household" ? "personal-expense" : "business-expense",
      ),
    }));
}
function buildPreparationAccounts(state: State, bookSet: ReadonlySet<string>) {
  return state.accounts
    .filter((a) => bookSet.has(a.bookId) && a.paymentType)
    .map((a) => ({
      id: a.id,
      bookId: a.bookId,
      name: a.name,
      paymentType: a.paymentType!,
    }));
}
function buildPreparationReturns(
  state: State,
  bookSet: ReadonlySet<string>,
  txSet: ReadonlySet<string>,
) {
  if (!txSet.size) return [];
  const voided = voidedSet(state);
  const targets = returnSources(state).filter(
    (r) =>
      txSet.has(r.id) &&
      !voided.has(r.id) &&
      bookSet.has(r.payerBookId) &&
      r.shares.every((s) => bookSet.has(s.bookId)),
  );
  if (!targets.length) return [];
  const versions = returnVersions(
    state,
    targets.map((r) => r.id),
  );
  const returnedByTarget = returnedTotalsByTarget(state);
  return targets.map((r) => ({
    id: r.id,
    bookId: r.payerBookId,
    bookIds: [...new Set([r.payerBookId, ...r.shares.map((s) => s.bookId)])],
    date: r.date,
    label: r.label,
    direction: r.direction,
    accountId: r.accountId,
    total: decimal(r.total),
    remaining: decimal(r.total - (returnedByTarget.get(r.id) ?? 0n)),
    version: versions.get(r.id)!,
  }));
}
/** Read-only metadata for preparing forms, never authority to execute them. */
export function secretaryPreparationContext(
  state: State,
  bookIds: string[],
  transactionIds: string[] = [],
  matchText = "",
  inboxIds: string[] = [],
  recordScope?: SecretaryRecordScope,
): SecretaryPreparationContext {
  const data = workspaceData(state);
  const bookSet = new Set(bookIds);
  const txSet = new Set(transactionIds);
  const recVersions = recurringVersions(state);
  return {
    ...secretaryBookkeepingContext(
      state,
      bookIds,
      transactionIds,
      inboxIds,
      matchText,
      recordScope,
    ),
    budgets: secretaryBudgetContext(state, bookIds),
    ...secretarySettlementContext(state, bookIds, transactionIds, matchText),
    books: buildPreparationBooks(state, bookSet),
    accounts: buildPreparationAccounts(state, bookSet),
    people: data.people.filter((p) => !p.archived).map(({ id, name }) => ({ id, name })),
    recurring: data.recurring
      .filter((r) => bookSet.has(r.bookId))
      .map((r) => ({ ...r, version: recVersions.get(r.id)! })),
    returns: buildPreparationReturns(state, bookSet, txSet),
  };
}
function preparationContextForCheck(
  state: State,
  preparation: SecretaryPreparation,
  bookIds: string[],
): SecretaryPreparationContext {
  const bookSet = new Set(bookIds);
  const books = buildPreparationBooks(state, bookSet);
  const accounts = buildPreparationAccounts(state, bookSet);
  const base: SecretaryPreparationContext = {
    correctionTargets: [],
    sources: [],
    employments: [],
    benefits: [],
    paychecks: [],
    salaryReceipts: [],
    statementRows: [],
    statementAccounts: [],
    statementMovements: [],
    budgets: [],
    reimbursements: [],
    invoices: [],
    receipts: [],
    books,
    accounts,
    people: [],
    recurring: [],
    returns: [],
  };
  if (isSecretaryBookkeeping(preparation.kind)) {
    return {
      ...base,
      ...secretaryBookkeepingContextForPreparation(
        state,
        bookIds,
        preparation as SecretaryBookkeeping,
      ),
    };
  }
  if (preparation.kind === "budget") {
    return { ...base, budgets: secretaryBudgetContext(state, bookIds) };
  }
  if (preparation.kind === "reimbursement" || preparation.kind === "invoice-payment") {
    return {
      ...base,
      ...secretarySettlementContext(state, bookIds, secretarySettlementTargets(preparation), ""),
    };
  }
  if (preparation.kind === "transfer") return base;
  if (preparation.kind === "refund") {
    return {
      ...base,
      returns: buildPreparationReturns(state, bookSet, new Set([preparation.payload.targetId])),
    };
  }
  const data = workspaceData(state);
  const recVersions = recurringVersions(state);
  return {
    ...base,
    people: data.people.filter((p) => !p.archived).map(({ id, name }) => ({ id, name })),
    recurring: data.recurring
      .filter((r) => bookSet.has(r.bookId))
      .map((r) => ({ ...r, version: recVersions.get(r.id)! })),
  };
}
function returnVersions(state: State, targetIds: string[]) {
  const versions = new Map<string, string>();
  if (!targetIds.length) return versions;
  const targetForOperation = new Map(targetIds.map((id) => [id, id]));
  const histories = new Map(targetIds.map((id) => [id, [] as string[]]));
  for (const refund of refunds(state))
    if (histories.has(refund.targetId)) targetForOperation.set(refund.id, refund.targetId);
  for (const entry of state.voids) {
    const target = targetForOperation.get(entry.targetId);
    if (target) targetForOperation.set(entry.id, target);
  }
  for (const operation of state.operations) {
    const target = targetForOperation.get(operation.id);
    if (target) histories.get(target)!.push(operation.id);
  }
  for (const [target, history] of histories)
    versions.set(target, `return-version:${hash(canonical(history))}`);
  return versions;
}
function hash(value: string) {
  return bytesToHex(sha256(utf8Bytes(value)));
}
/** Retained record targets needed to recheck a prepared form against current data. */
export function secretaryPreparationTargets(preparation: SecretaryPreparation, state?: State) {
  return preparation.kind === "reimbursement" || preparation.kind === "invoice-payment"
    ? secretarySettlementTargets(preparation)
    : preparation.kind === "refund" ||
        preparation.kind === "receipt-link" ||
        preparation.kind === "correction"
      ? [preparation.payload.targetId]
      : preparation.kind === "paycheck" && preparation.payload.transactionId
        ? [preparation.payload.transactionId]
        : preparation.kind === "statement-match" || preparation.kind === "statement-close"
          ? (state?.entries
              .filter((e) =>
                (preparation.kind === "statement-match"
                  ? [preparation.payload.entryId]
                  : preparation.payload.entryIds
                ).includes(e.id),
              )
              .map((e) => e.linkId) ?? [])
          : [];
}
export function secretaryPreparationPage(preparation: SecretaryPreparation) {
  if (preparation.kind === "paycheck") return "employment";
  if (preparation.kind === "receipt-link" || preparation.kind === "correction")
    return "transactions";
  if (preparation.kind === "statement-match" || preparation.kind === "statement-skip")
    return "imports";
  if (preparation.kind === "statement-close") return "reconcile";
  if (preparation.kind === "budget") return "budgets";
  if (preparation.kind === "reimbursement") return "shared";
  if (preparation.kind === "invoice-payment") return "receivables";
  return preparation.kind === "recurring-edit"
    ? "recurring"
    : preparation.kind === "refund"
      ? "refunds"
      : preparation.kind;
}
export function validateSecretaryPreparation(value: unknown): SecretaryPreparation {
  const v = object(value),
    p = object(v.payload);
  if (isSecretaryBookkeeping(String(v.kind))) return validateSecretaryBookkeeping(value);
  if (v.kind === "budget") return validateSecretaryBudget(value);
  if (v.kind === "reimbursement" || v.kind === "invoice-payment")
    return validateSecretarySettlement(value);
  const title = text(v.title, "Prepared item title", 140);
  const bookId = id(p.bookId),
    amount = text(p.amount, "Amount", 30);
  check(parseMoney(amount) > 0n, "Enter a positive prepared amount.");
  if (v.kind === "transfer") {
    check(TRANSFER_TYPES.includes(p.type as TransferType), "Choose a supported transfer type.");
    const fromAccountId = id(p.fromAccountId),
      toAccountId = id(p.toAccountId);
    check(fromAccountId !== toAccountId, "Choose two different accounts.");
    return {
      kind: "transfer",
      title,
      payload: {
        bookId,
        amount,
        type: p.type as TransferType,
        date: validDate(p.date),
        memo: text(p.memo, "Transfer memo", 500, true),
        fromAccountId,
        toAccountId,
      },
    };
  }
  if (v.kind === "refund")
    return {
      kind: "refund",
      title,
      expectedVersion: id(v.expectedVersion),
      payload: {
        bookId,
        amount,
        targetId: id(p.targetId),
        date: validDate(p.date),
        accountId: id(p.accountId),
        reason: text(p.reason, "Return or chargeback reason", 500),
      },
    };
  check(v.kind === "recurring" || v.kind === "recurring-edit", "Choose a supported prepared item.");
  if (v.kind === "recurring-edit")
    check(
      ["active", "paused", "cancelled"].includes(String(p.status)),
      "Choose a recurring status.",
    );
  check(
    FREQUENCIES.includes(p.frequency as RecurringPayment["frequency"]),
    "Choose a payment frequency.",
  );
  check(
    ["subscription", "insurance", "utilities", "income", "other"].includes(String(p.kind)),
    "Choose a recurring item type.",
  );
  const payload = {
    bookId,
    amount,
    personId: p.personId === "" ? "" : id(p.personId),
    name: text(p.name, "Payment name"),
    payee: text(p.payee, "Payee / payer"),
    frequency: p.frequency as RecurringPayment["frequency"],
    nextDate: validDate(p.nextDate),
    category: text(p.category, "Category", 100),
    accountId: id(p.accountId),
    kind: p.kind as RecurringPayment["kind"],
    notes: text(p.notes, "Notes", 4000, true),
  };
  return v.kind === "recurring-edit"
    ? {
        kind: "recurring-edit",
        title,
        targetId: id(v.targetId),
        expectedVersion: id(v.expectedVersion),
        payload: { ...payload, status: p.status as RecurringPayment["status"] },
      }
    : { kind: "recurring", title, payload };
}
export function checkSecretaryPreparationScope(
  value: SecretaryPreparation,
  context: SecretaryPreparationContext,
) {
  const p = value.payload,
    book = context.books.find((b) => b.id === p.bookId);
  check(book, "The prepared item uses a book outside this task's scope.");
  const account = (accountId: string, type?: string, bookId = p.bookId) =>
    check(
      context.accounts.some(
        (a) => a.id === accountId && a.bookId === bookId && (!type || a.paymentType === type),
      ),
      "Choose an available payment account in the required book.",
    );
  if (
    value.kind === "paycheck" ||
    value.kind === "receipt-link" ||
    value.kind === "correction" ||
    value.kind === "statement-match" ||
    value.kind === "statement-skip" ||
    value.kind === "statement-close"
  ) {
    checkSecretaryBookkeepingScope(value, context);
  } else if (value.kind === "budget") {
    checkSecretaryBudgetScope(value, context);
  } else if (value.kind === "reimbursement" || value.kind === "invoice-payment") {
    checkSecretarySettlementScope(value, context);
  } else if (value.kind === "transfer") {
    const t = value.payload;
    const owner = t.type === "owner-funding" || t.type === "owner-withdrawal";
    check(
      !owner || (p.bookId !== "household" && context.books.some((b) => b.id === "household")),
      "Owner movements require both the household and business books in scope. Choose All books.",
    );
    account(t.fromAccountId, "bank", t.type === "owner-funding" ? "household" : p.bookId);
    account(
      t.toAccountId,
      t.type === "card-payment" ? "card" : "bank",
      t.type === "owner-withdrawal" ? "household" : p.bookId,
    );
  } else if (value.kind === "refund") {
    const r = value.payload,
      target = context.returns.find((t) => t.id === r.targetId && t.bookId === r.bookId);
    check(target, "Choose an eligible original expense or income from this task's transactions.");
    check(
      target.version === value.expectedVersion,
      "The original transaction or its returns have changed. Ask for a refreshed form.",
    );
    check(r.date >= target.date, "A return cannot be dated before its original transaction.");
    check(
      parseMoney(r.amount) <= parseMoney(target.remaining),
      "The return exceeds the original transaction's remaining amount.",
    );
    account(r.accountId, target.direction === "income" ? "bank" : undefined);
  } else {
    const r = value.payload;
    if (value.kind === "recurring-edit") {
      const target = context.recurring.find((r) => r.id === value.targetId);
      check(
        target && target.bookId === r.bookId,
        "Choose an existing recurring item in this book.",
      );
      check(
        target.version === value.expectedVersion,
        "This recurring item has changed since preparation. Ask for a refreshed form.",
      );
    }
    if (value.kind === "recurring")
      check(
        !context.recurring.some(
          (existing) =>
            existing.bookId === r.bookId &&
            existing.payee === r.payee &&
            existing.accountId === r.accountId &&
            existing.frequency === r.frequency &&
            existing.nextDate === r.nextDate &&
            parseMoney(existing.amount) === parseMoney(r.amount) &&
            existing.status !== "cancelled",
        ),
        "A matching recurring schedule already exists. Inspect it before adding another.",
      );
    account(r.accountId, r.kind === "income" ? "bank" : undefined);
    check(
      !r.personId || context.people.some((p) => p.id === r.personId),
      "Choose an available household person.",
    );
    check(
      (r.kind === "income" ? book.incomeCategories : book.expenseCategories).includes(r.category),
      "Choose a current category for this book.",
    );
  }
}
/** The retained message and proposal position identify one human-approved save across retries/reloads. */
export function secretaryPreparationId(messageId: string, index: number): string {
  id(messageId);
  check(
    Number.isInteger(index) && index >= 0 && index < MAX_SECRETARY_PREPARATIONS,
    "Choose a prepared item.",
  );
  return `secretary-draft:${hash(`${messageId}:${index}`)}`;
}

export type SecretaryPreparationResult =
  | { status: "budget-saved"; recordId: string; budget: CategoryBudget }
  | {
      status: "bookkeeping-saved";
      recordId: string;
      kind:
        | "receipt-link"
        | "correction"
        | "statement-match"
        | "statement-skip"
        | "statement-close";
      summary: string;
    }
  | { status: "paycheck-saved"; recordId: string; paycheck: Paycheck }
  | SecretarySettlementResult
  | { status: "pending" | "outside-scope" }
  | { status: "stale"; reason: string }
  | { status: "returned" | "return-voided"; recordId: string; refund: Refund }
  | { status: "unavailable"; recordId: string }
  | { status: "recorded" | "voided"; recordId: string; transfer: Transfer }
  | { status: "planned"; recordId: string; recurring: RecurringPayment };

/** Current audited results are separate from the immutable proposal and agent's original claims. */
export function secretaryPreparationResult(
  state: State,
  messageId: string,
  index: number,
  preparation: SecretaryPreparation,
  allowedBookIds?: string[],
): SecretaryPreparationResult {
  const allowed = (bookId: string) => !allowedBookIds || allowedBookIds.includes(bookId);
  if (!allowed(preparation.payload.bookId)) return { status: "outside-scope" };
  if (
    (preparation.kind === "correction" || preparation.kind === "receipt-link") &&
    state.entries.some((e) => e.linkId === preparation.payload.targetId && !allowed(e.bookId))
  )
    return { status: "outside-scope" };
  const recordId = secretaryPreparationId(messageId, index);
  if (preparation.kind === "statement-close") {
    const p = preparation.payload;
    const order = new Map(state.operations.map((o, i) => [o.id, i]));
    const messageOp = state.workspaceChanges.find(
      (c) => c.type === "secretary-message" && c.value.id === messageId,
    );
    const messageIndex = messageOp ? (order.get(messageOp.id) ?? -1) : -1;
    const statement = [...state.reconciliations]
      .reverse()
      .find(
        (r) =>
          r.accountId === p.accountId &&
          r.through === p.date &&
          (messageIndex < 0 || (order.get(r.id) ?? Infinity) > messageIndex),
      );
    const active =
      statement && activeReconciliations(state, p.accountId).some((r) => r.id === statement.id);
    if (statement && !active)
      return {
        status: "stale",
        reason: `Statement through ${statement.through} was reopened. Review current lines and ask for a refreshed close proposal.`,
      };
    if (statement)
      return {
        status: "bookkeeping-saved",
        recordId: statement.id,
        kind: "statement-close",
        summary: `Statement completed through ${statement.through}; ending balance ${decimal(BigInt(statement.endingCents))}.`,
      };
  }
  if (!state.operations.some((o) => o.id === recordId)) {
    try {
      checkSecretaryPreparationScope(
        preparation,
        preparationContextForCheck(
          state,
          preparation,
          allowedBookIds ?? state.books.map((b) => b.id),
        ),
      );
      return { status: "pending" };
    } catch (error) {
      return {
        status: "stale",
        reason:
          error instanceof Error ? error.message : "The prepared details are no longer available.",
      };
    }
  }
  if (preparation.kind === "budget") {
    const budget = planningRows(state, "category-budget").find(
      (b) => b.id === (preparation.targetId || recordId),
    );
    if (!budget) return { status: "unavailable", recordId };
    return allowed(budget.bookId)
      ? { status: "budget-saved", recordId, budget }
      : { status: "outside-scope" };
  }
  if (preparation.kind === "reimbursement" || preparation.kind === "invoice-payment") {
    const result = secretarySettlementResult(state, recordId, preparation);
    if (!result) return { status: "unavailable", recordId };
    return result.bookIds.every(allowed) ? result : { status: "outside-scope" };
  }
  if (preparation.kind === "transfer") {
    const transfer = state.transfers.find((t) => t.id === recordId);
    if (!transfer) return { status: "unavailable", recordId };
    if (
      !allowed(transfer.bookId) ||
      [transfer.fromAccountId, transfer.toAccountId].some(
        (accountId) => !allowed(state.accounts.find((a) => a.id === accountId)!.bookId),
      )
    )
      return { status: "outside-scope" };
    return { status: voidFor(state, recordId) ? "voided" : "recorded", recordId, transfer };
  }
  if (preparation.kind === "refund") {
    const refund = refunds(state).find((r) => r.id === recordId);
    if (!refund) return { status: "unavailable", recordId };
    const source = returnSources(state).find((r) => r.id === refund.targetId);
    if (
      !source ||
      !allowed(source.payerBookId) ||
      source.shares.some((s) => !allowed(s.bookId)) ||
      !allowed(state.accounts.find((a) => a.id === refund.accountId)!.bookId)
    )
      return { status: "outside-scope" };
    return { status: voidFor(state, recordId) ? "return-voided" : "returned", recordId, refund };
  }
  if (preparation.kind === "paycheck") {
    const paycheck = portfolioData(state).paychecks.find((p) => p.id === recordId);
    return paycheck
      ? { status: "paycheck-saved", recordId, paycheck }
      : { status: "unavailable", recordId };
  }
  if (
    preparation.kind === "receipt-link" ||
    preparation.kind === "correction" ||
    preparation.kind === "statement-match" ||
    preparation.kind === "statement-skip"
  ) {
    let summary = "";
    if (preparation.kind === "correction") {
      const current = revisionTarget(state, `${recordId}.record`, true);
      summary = current
        ? `Replacement ${voidFor(state, current.id) ? "voided" : "recorded"}: ${current.date} · ${current.payee} · ${current.amount} · ${current.category}. Original and evidence retained.`
        : "Correction saved; replacement unavailable. Inspect history.";
    } else if (preparation.kind === "receipt-link") {
      const item = workspaceData(state).inbox.find((i) => i.id === preparation.payload.itemId);
      summary = item?.transactionIds.includes(preparation.payload.targetId)
        ? "Receipt source is linked to this transaction; existing evidence is retained."
        : "The saved receipt link was subsequently removed. Inspect current source history.";
    } else {
      const batch = state.imports.find((b) => b.id === preparation.payload.batchId),
        row = batch?.rows.find((r) => r.index === preparation.payload.rowIndex);
      if (batch && row) {
        const status = rowStatus(state, batch, row);
        summary = `Statement row current status: ${status.kind}. ${status.detail}`;
      } else summary = "Statement review saved; source unavailable. Inspect history.";
    }
    return { status: "bookkeeping-saved", recordId, kind: preparation.kind, summary };
  }
  if (preparation.kind === "statement-close") return { status: "pending" };
  const recurring = workspaceData(state).recurring.find(
    (r) => r.id === (preparation.kind === "recurring-edit" ? preparation.targetId : recordId),
  );
  if (!recurring) return { status: "unavailable", recordId };
  return allowed(recurring.bookId)
    ? { status: "planned", recordId, recurring }
    : { status: "outside-scope" };
}

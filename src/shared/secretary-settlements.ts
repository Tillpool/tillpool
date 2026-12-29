import { sha256 } from "@noble/hashes/sha2.js";
import { purchaseOutstanding, voidFor, type State, type Command } from "./domain.js";
import { portfolioData, sharedOutstanding, invoiceBalances, type Invoice } from "./portfolio.js";
import { refunds, refundPayments, refundOwed, returnSources } from "./returns-finance.js";
import { invoiceReceipts } from "./receivables.js";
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

export type SecretarySettlement =
  | {
      kind: "reimbursement";
      title: string;
      expectedVersion: string;
      payload: {
        bookId: string;
        type: "purchase" | "shared" | "refund-share";
        targetId: string;
        originalId: string;
        date: string;
        amount: string;
        fromAccountId: string;
        toAccountId: string;
        memo: string;
      };
    }
  | {
      kind: "invoice-payment";
      title: string;
      expectedVersion: string;
      expectedReceiptVersion: string;
      payload: { bookId: string; invoiceId: string; transactionId: string; amount: string };
    };
export interface SecretarySettlementContext {
  reimbursements: {
    type: "purchase" | "shared" | "refund-share";
    targetId: string;
    originalId: string;
    bookId: string;
    fromBookId: string;
    toBookId: string;
    bookIds: string[];
    date: string;
    label: string;
    remaining: string;
    version: string;
  }[];
  invoices: (Invoice & { remaining: string; version: string })[];
  receipts: {
    id: string;
    bookId: string;
    date: string;
    label: string;
    kind: "income" | "settlement";
    available: string;
    version: string;
  }[];
}
/** Each related audited operation changes the version, including later reversals of a change. */
function financialVersions(state: State) {
  const roots = new Map<string, Set<string>>();
  const link = (operationId: string, ...targetIds: string[]) => {
    const ids = roots.get(operationId) ?? new Set([operationId]);
    targetIds.forEach((id) => ids.add(id));
    roots.set(operationId, ids);
  };
  const linkedInvoices = new Map<string, Set<string>>();
  for (const r of state.repayments) link(r.id, r.purchaseId);
  for (const e of state.portfolioEvents) {
    if (e.type === "invoice") link(e.id, e.value.id);
    if (e.type === "invoice-payment") {
      link(e.id, e.value.invoiceId, e.value.transactionId);
      const invoices = linkedInvoices.get(e.value.transactionId) ?? new Set<string>();
      invoices.add(e.value.invoiceId);
      linkedInvoices.set(e.value.transactionId, invoices);
    }
    if (e.type === "interbook-payment") link(e.id, e.value.expenseId);
  }
  const returns = refunds(state);
  const returnsById = new Map(returns.map((r) => [r.id, r]));
  for (const r of returns) link(r.id, r.targetId);
  for (const p of refundPayments(state)) {
    const r = returnsById.get(p.refundId);
    if (r) link(p.id, r.id, r.targetId);
  }
  for (const v of state.voids)
    link(
      v.id,
      ...(roots.get(v.targetId) ?? [v.targetId]),
      ...(linkedInvoices.get(v.targetId) ?? []),
    );
  const history = new Map<string, string[]>();
  for (const o of state.operations)
    for (const target of roots.get(o.id) ?? [o.id]) {
      const entries = history.get(target);
      if (entries) entries.push(o.id);
      else history.set(target, [o.id]);
    }
  return (targetId: string) =>
    `prepared-version:${bytesToHex(sha256(utf8Bytes(canonical(history.get(targetId) ?? []))))}`;
}
/** All three reimbursement routes use their existing accounting balance calculations. */
export function secretarySettlementContext(
  state: State,
  bookIds: string[],
  transactionIds: string[],
  invoiceMatch = "",
): SecretarySettlementContext {
  const data = portfolioData(state),
    version = financialVersions(state),
    query = invoiceMatch.trim().toLocaleLowerCase(),
    bookSet = new Set(bookIds),
    permitted = new Set(transactionIds),
    voided = voidedSet(state);
  const sources = permitted.size
    ? returnSources(state).filter(
        (s) =>
          permitted.has(s.id) &&
          !voided.has(s.id) &&
          bookSet.has(s.payerBookId) &&
          s.shares.every((p) => bookSet.has(p.bookId)),
      )
    : [];
  const reimbursements: SecretarySettlementContext["reimbursements"] = [];
  if (sources.length) {
    const purchasesById = new Map(state.purchases.map((p) => [p.id, p]));
    const expensesById = new Map(data.expenses.map((e) => [e.id, e]));
    const refundsByTarget = new Map<string, ReturnType<typeof refunds>>();
    for (const r of refunds(state)) {
      if (!permitted.has(r.id) || voided.has(r.id)) continue;
      const list = refundsByTarget.get(r.targetId);
      if (list) list.push(r);
      else refundsByTarget.set(r.targetId, [r]);
    }
    for (const source of sources) {
      const books = [...new Set([source.payerBookId, ...source.shares.map((p) => p.bookId)])];
      const purchase = purchasesById.get(source.id);
      if (purchase && source.payerBookId === "household") {
        const remaining = purchaseOutstanding(state, purchase);
        if (remaining > 0n)
          reimbursements.push({
            type: "purchase",
            targetId: purchase.id,
            originalId: purchase.id,
            bookId: purchase.bookId,
            fromBookId: purchase.bookId,
            toBookId: "household",
            bookIds: books,
            date: purchase.date,
            label: purchase.payee,
            remaining: decimal(remaining),
            version: version(purchase.id),
          });
      }
      const shared = expensesById.get(source.id);
      for (const share of shared?.allocations ?? []) {
        const remaining = sharedOutstanding(state, source.id, share.bookId, undefined, data);
        if (remaining > 0n)
          reimbursements.push({
            type: "shared",
            targetId: source.id,
            originalId: source.id,
            bookId: share.bookId,
            fromBookId: share.bookId,
            toBookId: source.payerBookId,
            bookIds: books,
            date: source.date,
            label: source.label,
            remaining: decimal(remaining),
            version: version(source.id),
          });
      }
      for (const refund of refundsByTarget.get(source.id) ?? []) {
        for (const share of source.shares) {
          const remaining = refundOwed(state, refund.id, share.bookId);
          if (remaining > 0n)
            reimbursements.push({
              type: "refund-share",
              targetId: refund.id,
              originalId: source.id,
              bookId: share.bookId,
              fromBookId: source.payerBookId,
              toBookId: share.bookId,
              bookIds: books,
              date: refund.date,
              label: `${source.label} · returned share`,
              remaining: decimal(remaining),
              version: version(source.id),
            });
        }
      }
    }
  }
  const balances = invoiceBalances(state, data);
  const receipts = permitted.size
    ? invoiceReceipts(state, data, balances)
        .filter((r) => r.active && permitted.has(r.id) && bookSet.has(r.bookId))
        .map(({ id, bookId, date, label, kind, available }) => ({
          id,
          bookId,
          date,
          label,
          kind,
          available: decimal(available),
          version: version(id),
        }))
    : [];
  return {
    reimbursements,
    invoices: data.invoices
      .filter(
        (i) =>
          bookSet.has(i.bookId) &&
          (!query ||
            [i.id, i.reference, i.payer, i.notes].join(" ").toLocaleLowerCase().includes(query)),
      )
      .map((i) => ({
        ...i,
        remaining: decimal(balances.outstanding(i)),
        version: version(i.id),
      })),
    receipts,
  };
}
export function validateSecretarySettlement(value: unknown): SecretarySettlement {
  const v = object(value),
    p = object(v.payload),
    title = text(v.title, "Prepared item title", 140),
    expectedVersion = id(v.expectedVersion),
    bookId = id(p.bookId),
    amount = text(p.amount, "Amount", 30);
  check(parseMoney(amount) > 0n, "Enter a positive prepared amount.");
  if (v.kind === "invoice-payment")
    return {
      kind: "invoice-payment",
      title,
      expectedVersion,
      expectedReceiptVersion: id(v.expectedReceiptVersion),
      payload: { bookId, invoiceId: id(p.invoiceId), transactionId: id(p.transactionId), amount },
    };
  check(v.kind === "reimbursement", "Choose a supported settlement form.");
  check(
    ["purchase", "shared", "refund-share"].includes(String(p.type)),
    "Choose a supported reimbursement type.",
  );
  const fromAccountId = id(p.fromAccountId),
    toAccountId = id(p.toAccountId);
  check(fromAccountId !== toAccountId, "Choose two different payment accounts.");
  check(
    p.type !== "purchase" || p.memo === "",
    "Purchase reimbursements use the original expense notes; leave memo empty.",
  );
  return {
    kind: "reimbursement",
    title,
    expectedVersion,
    payload: {
      bookId,
      amount,
      type: p.type as "purchase" | "shared" | "refund-share",
      targetId: id(p.targetId),
      originalId: id(p.originalId),
      date: validDate(p.date),
      fromAccountId,
      toAccountId,
      memo: text(p.memo, "Reimbursement note", 200, true),
    },
  };
}
export function secretarySettlementTargets(preparation: SecretarySettlement) {
  return preparation.kind === "reimbursement"
    ? [preparation.payload.targetId, preparation.payload.originalId]
    : [preparation.payload.transactionId];
}
export function checkSecretarySettlementScope(
  preparation: SecretarySettlement,
  context: SecretarySettlementContext & {
    accounts: { id: string; bookId: string; paymentType: "bank" | "card" }[];
  },
) {
  if (preparation.kind === "invoice-payment") {
    const p = preparation.payload,
      invoice = context.invoices.find((i) => i.id === p.invoiceId && i.bookId === p.bookId),
      receipt = context.receipts.find((r) => r.id === p.transactionId && r.bookId === p.bookId);
    check(
      invoice && invoice.status === "open" && receipt,
      "Choose an open invoice and an admitted receipt in the same book.",
    );
    check(
      invoice.version === preparation.expectedVersion &&
        receipt.version === preparation.expectedReceiptVersion,
      "The invoice or receipt allocation changed. Ask for a refreshed form.",
    );
    check(
      parseMoney(p.amount) <= parseMoney(invoice.remaining) &&
        parseMoney(p.amount) <= parseMoney(receipt.available),
      "The allocation exceeds the remaining invoice balance or available receipt.",
    );
  } else {
    const p = preparation.payload,
      target = context.reimbursements.find(
        (r) =>
          r.type === p.type &&
          r.targetId === p.targetId &&
          r.bookId === p.bookId &&
          r.originalId === p.originalId,
      );
    check(
      target,
      "Choose an admitted outstanding reimbursement with every affected book in scope. A returned share also needs its original expense selected.",
    );
    check(
      target.version === preparation.expectedVersion,
      "The expense, return or reimbursement balance changed. Ask for a refreshed form.",
    );
    check(p.date >= target.date, "A reimbursement cannot precede its source transaction.");
    check(
      parseMoney(p.amount) <= parseMoney(target.remaining),
      "The reimbursement exceeds this book's outstanding amount.",
    );
    check(
      context.accounts.some(
        (a) =>
          a.id === p.fromAccountId && a.bookId === target.fromBookId && a.paymentType === "bank",
      ),
      "Choose a bank account in the paying book.",
    );
    check(
      context.accounts.some(
        (a) =>
          a.id === p.toAccountId &&
          a.bookId === target.toBookId &&
          (p.type === "purchase" || a.paymentType === "bank"),
      ),
      "Choose a compatible payment account in the receiving book.",
    );
  }
}
/** Build ordinary revision-checked commands after explicit human review. No new posting rules. */
export function secretarySettlementCommand(
  preparation: SecretarySettlement,
  operationId: string,
  revision: number,
): Command {
  const p = preparation.payload;
  if (preparation.kind === "invoice-payment")
    return {
      id: operationId,
      expectedRevision: revision,
      type: "portfolio-change",
      payload: {
        kind: "invoice-payment",
        value: {
          id: operationId,
          invoiceId: preparation.payload.invoiceId,
          transactionId: preparation.payload.transactionId,
          amount: p.amount,
        },
      },
    };
  const r = preparation.payload;
  if (r.type === "purchase")
    return {
      id: operationId,
      expectedRevision: revision,
      type: "repayment",
      payload: {
        purchaseId: r.targetId,
        date: r.date,
        amount: r.amount,
        sourceAccountId: r.fromAccountId,
        destinationAccountId: r.toAccountId,
      },
    };
  const value = {
    id: operationId,
    bookId: r.bookId,
    date: r.date,
    amount: r.amount,
    fromAccountId: r.fromAccountId,
    toAccountId: r.toAccountId,
    memo: r.memo,
  };
  return r.type === "shared"
    ? {
        id: operationId,
        expectedRevision: revision,
        type: "portfolio-change",
        payload: { kind: "interbook-payment", value: { ...value, expenseId: r.targetId } },
      }
    : {
        id: operationId,
        expectedRevision: revision,
        type: "finance-change",
        payload: { kind: "refund-payment", value: { ...value, refundId: r.targetId } },
      };
}
export type SecretarySettlementResult =
  | {
      status: "repaid" | "repayment-voided";
      recordId: string;
      amount: string;
      date: string;
      targetId: string;
      bookIds: string[];
    }
  | {
      status: "linked" | "unlinked";
      recordId: string;
      amount: string;
      invoiceId: string;
      transactionId: string;
      invoiceStatus: Invoice["status"];
      bookIds: string[];
    };
export function secretarySettlementResult(
  state: State,
  operationId: string,
  preparation: SecretarySettlement,
): SecretarySettlementResult | undefined {
  if (preparation.kind === "invoice-payment") {
    const data = portfolioData(state),
      payment = data.invoicePayments.find((p) => p.id === operationId),
      invoice = payment && data.invoices.find((i) => i.id === payment.invoiceId);
    if (!payment || !invoice) return;
    return {
      status:
        voidFor(state, operationId) || voidFor(state, payment.transactionId)
          ? "unlinked"
          : "linked",
      recordId: operationId,
      amount: payment.amount,
      invoiceId: invoice.id,
      transactionId: payment.transactionId,
      invoiceStatus: invoice.status,
      bookIds: [invoice.bookId],
    };
  }
  const purchase = state.repayments.find((p) => p.id === operationId),
    shared = portfolioData(state).payments.find((p) => p.id === operationId),
    returned = refundPayments(state).find((p) => p.id === operationId);
  const record = purchase ?? shared ?? returned;
  if (!record) return;
  const from = purchase?.sourceAccountId ?? shared?.fromAccountId ?? returned!.fromAccountId,
    to = purchase?.destinationAccountId ?? shared?.toAccountId ?? returned!.toAccountId;
  return {
    status: voidFor(state, operationId) ? "repayment-voided" : "repaid",
    recordId: operationId,
    amount: purchase ? decimal(BigInt(purchase.cents)) : (shared ?? returned)!.amount,
    date: record.date,
    targetId: purchase?.purchaseId ?? shared?.expenseId ?? returned!.refundId,
    bookIds: [
      state.accounts.find((a) => a.id === from)!.bookId,
      state.accounts.find((a) => a.id === to)!.bookId,
    ],
  };
}

import type { Account, Entry, Posting, State } from "./domain.js";
import { paymentAccount } from "./accounts.js";
import type { FinanceEvent, FinanceModule } from "./finance-types.js";
import { check, id, text, validDate } from "./validation.js";
import { money, parseMoney } from "./money.js";

interface Share {
  bookId: string;
  category: string;
  cents: bigint;
  cost: string;
  dueAsset?: string;
  dueLiability?: string;
  personalMirror?: boolean;
}
export interface ReturnSource {
  id: string;
  date: string;
  label: string;
  total: bigint;
  direction: "expense" | "income";
  payerBookId: string;
  accountId: string;
  shares: Share[];
}
export interface Refund {
  id: string;
  targetId: string;
  date: string;
  amount: string;
  accountId: string;
  reason: string;
}
export interface RefundPayment {
  id: string;
  refundId: string;
  bookId: string;
  date: string;
  amount: string;
  fromAccountId: string;
  toAccountId: string;
  memo: string;
}
export const refunds = (state: State): Refund[] =>
  state.financeEvents.filter((e) => e.type === "refund").map((e) => e.value as unknown as Refund);
export const refundPayments = (state: State): RefundPayment[] =>
  state.financeEvents
    .filter((e) => e.type === "refund-payment")
    .map((e) => e.value as unknown as RefundPayment);
const active = (state: State, target: string) => !state.voids.some((v) => v.targetId === target);
function purchaseReturnSource(p: State["purchases"][number], payer: string): ReturnSource {
  const householdPaid = payer === "household";
  return {
    id: p.id,
    date: p.date,
    label: p.payee,
    total: BigInt(p.totalCents),
    direction: "expense",
    payerBookId: payer,
    accountId: p.fundingAccountId,
    shares: [
      {
        bookId: p.bookId,
        category: p.category,
        cents: BigInt(p.businessCents),
        cost: `${p.bookId}.expense`,
        ...(householdPaid
          ? { dueAsset: `household.due.${p.bookId}`, dueLiability: `${p.bookId}.owner-due` }
          : {}),
      },
      {
        bookId: householdPaid ? "household" : p.bookId,
        category: "Other personal expense",
        cents: BigInt(p.personalCents),
        cost: householdPaid ? "household.expense" : `${p.bookId}.draw`,
        personalMirror: !householdPaid,
      },
    ].filter((s) => s.cents > 0n),
  };
}
function householdReturnSource(t: State["householdTransactions"][number]): ReturnSource {
  return {
    id: t.id,
    date: t.date,
    label: t.type === "income" ? t.payer : t.payee,
    total: BigInt(t.cents),
    direction: t.type,
    payerBookId: "household",
    accountId: t.type === "income" ? t.destinationAccountId : t.fundingAccountId,
    shares: [
      {
        bookId: "household",
        category: t.category,
        cents: BigInt(t.cents),
        cost: `household.${t.type}`,
      },
    ],
  };
}
function incomeReturnSource(i: State["incomes"][number]): ReturnSource {
  return {
    id: i.id,
    date: i.date,
    label: i.payer,
    total: BigInt(i.grossCents),
    direction: "income",
    payerBookId: i.bookId,
    accountId: i.destinationAccountId,
    shares: [
      {
        bookId: i.bookId,
        category: i.category,
        cents: BigInt(i.grossCents),
        cost: `${i.bookId}.income`,
      },
    ],
  };
}
function sharedReturnSource(
  e: Extract<State["portfolioEvents"][number], { type: "shared-expense" }>,
  payer: string,
): ReturnSource {
  const value = e.value;
  return {
    id: e.id,
    date: value.date,
    label: value.payee,
    total: parseMoney(value.total),
    direction: "expense",
    payerBookId: payer,
    accountId: value.fundingAccountId,
    shares: value.allocations.map((a) => ({
      bookId: a.bookId,
      category: a.category,
      cents: parseMoney(a.amount),
      cost: `${a.bookId}.expense`,
      ...(a.bookId === payer
        ? {}
        : {
            dueAsset:
              payer === "household" ? `household.due.${a.bookId}` : `${payer}.due-from.${a.bookId}`,
            dueLiability:
              payer === "household" ? `${a.bookId}.owner-due` : `${a.bookId}.due-to.${payer}`,
          }),
    })),
  };
}
export function returnSource(state: State, targetId: string): ReturnSource | undefined {
  for (const p of state.purchases)
    if (p.id === targetId)
      return purchaseReturnSource(
        p,
        state.accounts.find((a) => a.id === p.fundingAccountId)!.bookId,
      );
  for (const t of state.householdTransactions)
    if (t.id === targetId) return householdReturnSource(t);
  for (const i of state.incomes) if (i.id === targetId) return incomeReturnSource(i);
  for (const e of state.portfolioEvents)
    if (e.type === "shared-expense" && e.id === targetId)
      return sharedReturnSource(
        e,
        state.accounts.find((a) => a.id === e.value.fundingAccountId)!.bookId,
      );
  return undefined;
}
function returnSourcesForTargets(state: State, targets: Set<string>): Map<string, ReturnSource> {
  const result = new Map<string, ReturnSource>();
  if (!targets.size) return result;
  const accountBook = new Map<string, string>();
  for (const a of state.accounts) accountBook.set(a.id, a.bookId);
  for (const p of state.purchases)
    if (targets.has(p.id))
      result.set(p.id, purchaseReturnSource(p, accountBook.get(p.fundingAccountId)!));
  for (const t of state.householdTransactions)
    if (targets.has(t.id)) result.set(t.id, householdReturnSource(t));
  for (const i of state.incomes) if (targets.has(i.id)) result.set(i.id, incomeReturnSource(i));
  for (const e of state.portfolioEvents)
    if (e.type === "shared-expense" && targets.has(e.id))
      result.set(e.id, sharedReturnSource(e, accountBook.get(e.value.fundingAccountId)!));
  return result;
}
export function returnSources(state: State): ReturnSource[] {
  const accountBook = new Map<string, string>();
  for (const a of state.accounts) accountBook.set(a.id, a.bookId);
  const sources: ReturnSource[] = [];
  for (const p of state.purchases)
    sources.push(purchaseReturnSource(p, accountBook.get(p.fundingAccountId)!));
  for (const t of state.householdTransactions) sources.push(householdReturnSource(t));
  for (const i of state.incomes) sources.push(incomeReturnSource(i));
  for (const e of state.portfolioEvents)
    if (e.type === "shared-expense")
      sources.push(sharedReturnSource(e, accountBook.get(e.value.fundingAccountId)!));
  return sources;
}
export function returnedAmount(state: State, targetId: string, through?: string) {
  return refunds(state)
    .filter(
      (r) => r.targetId === targetId && active(state, r.id) && (!through || r.date <= through),
    )
    .reduce((n, r) => n + parseMoney(r.amount), 0n);
}
function allocate(total: bigint, source: ReturnSource) {
  const amounts = source.shares.map((s) => (total * s.cents) / source.total);
  let remaining = total - amounts.reduce((a, b) => a + b, 0n);
  const order = source.shares
    .map((s, i) => ({ i, remainder: (total * s.cents) % source.total }))
    .sort((a, b) => (a.remainder === b.remainder ? a.i - b.i : a.remainder > b.remainder ? -1 : 1));
  for (const { i } of order) if (remaining-- > 0n) amounts[i] = amounts[i]! + 1n;
  return amounts;
}
function portions(state: State, refund: Refund, source: ReturnSource) {
  let hasOtherRefund = false;
  for (const e of state.financeEvents) {
    if (e.type !== "refund") continue;
    const r = e.value as unknown as Refund;
    if (r.targetId === source.id && r.id !== refund.id) {
      hasOtherRefund = true;
      break;
    }
  }
  if (!hasOtherRefund) return allocate(parseMoney(refund.amount), source);
  const order = new Map<string, number>();
  for (let i = 0; i < state.operations.length; i++) order.set(state.operations[i]!.id, i);
  const index = order.get(refund.id) ?? Infinity;
  const priorIds = new Set(
    refunds(state)
      .filter(
        (r) =>
          r.targetId === source.id &&
          r.id !== refund.id &&
          (order.get(r.id) ?? Infinity) < index &&
          !state.voids.some((v) => v.targetId === r.id && (order.get(v.id) ?? Infinity) < index),
      )
      .map((r) => r.id),
  );
  if (!priorIds.size) return allocate(parseMoney(refund.amount), source);
  const side = source.direction === "expense" ? "credit" : "debit";
  const priorByAccount = new Map<string, bigint>();
  for (const e of state.entries) {
    if (!priorIds.has(e.linkId)) continue;
    for (const p of e.postings)
      if (p.side === side)
        priorByAccount.set(p.accountId, (priorByAccount.get(p.accountId) ?? 0n) + BigInt(p.cents));
  }
  const shares = source.shares.map((share) => ({
    ...share,
    cents: share.cents - (priorByAccount.get(share.cost) ?? 0n),
  }));
  const remaining: ReturnSource = {
    ...source,
    shares,
    total: shares.reduce((n, s) => n + s.cents, 0n),
  };
  return allocate(parseMoney(refund.amount), remaining);
}

function paidBefore(state: State, source: ReturnSource, bookId: string) {
  const purchase = state.purchases.find((p) => p.id === source.id);
  return purchase
    ? state.repayments
        .filter((p) => p.purchaseId === source.id && active(state, p.id))
        .reduce((n, p) => n + BigInt(p.cents), 0n)
    : state.portfolioEvents
        .filter(
          (e) =>
            e.type === "interbook-payment" &&
            e.value.expenseId === source.id &&
            e.value.bookId === bookId &&
            active(state, e.id),
        )
        .reduce(
          (n, e) => n + (e.type === "interbook-payment" ? parseMoney(e.value.amount) : 0n),
          0n,
        );
}
/** Amount removed from the original reimbursement obligation, based on canonical postings. */
export function refundDueReduction(
  state: State,
  targetId: string,
  bookId: string,
  through?: string,
) {
  let ids: Set<string> | undefined;
  for (const e of state.financeEvents) {
    if (e.type !== "refund") continue;
    const r = e.value as unknown as Refund;
    if (r.targetId !== targetId || (through && r.date > through) || !active(state, r.id)) continue;
    if (!ids) ids = new Set<string>();
    ids.add(r.id);
  }
  if (!ids) return 0n;
  const source = returnSource(state, targetId),
    share = source?.shares.find((s) => s.bookId === bookId && s.dueLiability);
  if (!share) return 0n;
  let total = 0n;
  for (const e of state.entries) {
    if (!ids.has(e.linkId)) continue;
    for (const p of e.postings)
      if (p.accountId === share.dueLiability && p.side === "debit") total += BigInt(p.cents);
  }
  return total;
}
const dueId = (payer: string, book: string, asset: boolean) =>
  `${asset ? book : payer}.refund-${asset ? "receivable" : "payable"}.${asset ? payer : book}`;
export function refundOwed(state: State, refundId: string, bookId: string, through?: string) {
  const r = refunds(state).find((r) => r.id === refundId);
  if (!r || !active(state, r.id)) return 0n;
  const source = returnSource(state, r.targetId)!;
  const accountId = dueId(source.payerBookId, bookId, true);
  let original = 0n;
  for (const e of state.entries) {
    if (e.linkId !== refundId || (through && e.date > through)) continue;
    for (const p of e.postings)
      if (p.accountId === accountId) original += BigInt(p.cents) * (p.side === "debit" ? 1n : -1n);
  }
  return (
    original -
    refundPayments(state)
      .filter(
        (p) =>
          p.refundId === refundId &&
          p.bookId === bookId &&
          active(state, p.id) &&
          (!through || p.date <= through),
      )
      .reduce((n, p) => n + parseMoney(p.amount), 0n)
  );
}
function refundEntries(state: State, event: FinanceEvent): Entry[] {
  if (event.type === "refund-payment") {
    const p = event.value as unknown as RefundPayment,
      r = refunds(state).find((r) => r.id === p.refundId)!,
      source = returnSource(state, r.targetId)!;
    const n = parseMoney(p.amount),
      groups = new Map<string, Posting[]>();
    groups.set(source.payerBookId, [
      { accountId: p.fromAccountId, side: "credit", cents: n.toString() },
      { accountId: dueId(source.payerBookId, p.bookId, false), side: "debit", cents: n.toString() },
    ]);
    groups.set(p.bookId, [
      { accountId: p.toAccountId, side: "debit", cents: n.toString() },
      { accountId: dueId(source.payerBookId, p.bookId, true), side: "credit", cents: n.toString() },
    ]);
    return [...groups].map(([bookId, postings]) => ({
      id: `${event.id}.${bookId}`,
      linkId: event.id,
      bookId,
      date: p.date,
      memo: "Refund share repayment",
      kind: "portfolio",
      postings,
    }));
  }
  if (event.type !== "refund") return [];
  const r = event.value as unknown as Refund,
    source = returnSource(state, r.targetId)!,
    parts = portions(state, r, source),
    groups = new Map<string, Posting[]>();
  const post = (book: string, accountId: string, side: Posting["side"], n: bigint) => {
    if (!n) return;
    const rows = groups.get(book) ?? [];
    rows.push({ accountId, side, cents: n.toString() });
    groups.set(book, rows);
  };
  post(
    source.payerBookId,
    r.accountId,
    source.direction === "expense" ? "debit" : "credit",
    parseMoney(r.amount),
  );
  for (let i = 0; i < source.shares.length; i++) {
    const s = source.shares[i]!,
      n = parts[i]!;
    post(s.bookId, s.cost, source.direction === "expense" ? "credit" : "debit", n);
    if (s.dueAsset && s.dueLiability) {
      const remaining =
          s.cents -
          paidBefore(state, source, s.bookId) -
          refundDueReduction(state, source.id, s.bookId),
        reduction = remaining > n ? n : remaining > 0n ? remaining : 0n;
      post(source.payerBookId, s.dueAsset, "credit", reduction);
      post(s.bookId, s.dueLiability, "debit", reduction);
      post(source.payerBookId, dueId(source.payerBookId, s.bookId, false), "credit", n - reduction);
      post(s.bookId, dueId(source.payerBookId, s.bookId, true), "debit", n - reduction);
    }
    if (s.personalMirror) {
      post("household", "household.expense", "credit", n);
      post("household", "household.equity", "debit", n);
    }
  }
  return [...groups].map(([bookId, postings]) => ({
    id: `${event.id}.${bookId}`,
    linkId: event.id,
    bookId,
    date: r.date,
    memo: `Return: ${source.label}`.slice(0, 200),
    kind: "portfolio",
    postings,
  }));
}
export const module: FinanceModule = {
  kinds: ["refund", "refund-payment"],
  financialKinds: ["refund", "refund-payment"],
  validate(state, event) {
    if (event.type === "refund") {
      const r = event.value as unknown as Refund;
      id(r.targetId);
      validDate(r.date);
      text(r.reason, "Return reason", 500);
      const source = returnSource(state, r.targetId);
      check(
        source && active(state, source.id),
        "Choose an active original expense or income record.",
      );
      check(r.date >= source.date, "A return cannot precede its original transaction.");
      check(
        refunds(state)
          .filter((p) => p.targetId === source.id && active(state, p.id))
          .every((p) => p.date <= r.date),
        "Record returns in date order for this transaction.",
      );
      check(
        !state.repayments.some(
          (p) => p.purchaseId === source.id && active(state, p.id) && p.date > r.date,
        ) &&
          !state.portfolioEvents.some(
            (e) =>
              e.type === "interbook-payment" &&
              e.value.expenseId === source.id &&
              active(state, e.id) &&
              e.value.date > r.date,
          ),
        "Review later-dated reimbursements before recording an earlier return.",
      );
      const n = parseMoney(text(r.amount, "Return amount", 30));
      check(
        n > 0n && n + returnedAmount(state, source.id) <= source.total,
        "The return must be positive and cannot exceed the unreturned original amount.",
      );
      paymentAccount(
        state,
        r.accountId,
        source.payerBookId,
        source.direction === "income" ? "bank" : undefined,
      );
      if (source.direction === "income")
        check(
          !state.portfolioEvents.some(
            (e) =>
              e.type === "invoice-payment" &&
              e.value.transactionId === source.id &&
              active(state, e.id),
          ),
          "Unlink this receipt from invoices before recording its return, then reallocate the remaining receipt.",
        );
    } else {
      const p = event.value as unknown as RefundPayment;
      id(p.refundId);
      id(p.bookId);
      validDate(p.date);
      text(p.memo, "Payment note", 500, true);
      const r = refunds(state).find((r) => r.id === p.refundId),
        source = r && returnSource(state, r.targetId);
      check(
        r && source && active(state, r.id) && p.date >= r.date,
        "Choose an active refund dated on or before this payment.",
      );
      const n = parseMoney(text(p.amount, "Payment amount", 30));
      check(
        n > 0n && n <= refundOwed(state, r.id, p.bookId),
        "Pay no more than this book's outstanding returned share.",
      );
      paymentAccount(state, p.fromAccountId, source.payerBookId, "bank");
      paymentAccount(state, p.toAccountId, p.bookId, "bank");
    }
  },
  entries: refundEntries,
  accounts(state) {
    const allRefunds = refunds(state);
    if (!allRefunds.length) return [];
    const sourcesById = returnSourcesForTargets(state, new Set(allRefunds.map((r) => r.targetId)));
    const result = new Map<string, Account>();
    for (const r of allRefunds) {
      const source = sourcesById.get(r.targetId);
      if (!source) continue;
      for (const s of source.shares)
        if (s.dueAsset)
          for (const asset of [true, false]) {
            const a: Account = {
              id: dueId(source.payerBookId, s.bookId, asset),
              bookId: asset ? s.bookId : source.payerBookId,
              name: `Returned expense ${asset ? "receivable" : "payable"}: ${asset ? source.payerBookId : s.bookId}`,
              kind: asset ? "asset" : "liability",
            };
            result.set(a.id, a);
          }
    }
    return [...result.values()];
  },
  records(state) {
    const events = state.financeEvents.filter((e) => ["refund", "refund-payment"].includes(e.type));
    if (!events.length) return [];
    const refundTargets = new Set<string>();
    for (const e of events)
      if (e.type === "refund") refundTargets.add((e.value as unknown as Refund).targetId);
    const sourcesById = returnSourcesForTargets(state, refundTargets);
    return events.map((e) => {
      if (e.type === "refund-payment") {
        const p = e.value as unknown as RefundPayment;
        return {
          id: e.id,
          type: "repayment" as const,
          label: "Returned share repayment",
          date: p.date,
          description: "Returned expense share",
          category: "",
          memo: p.memo,
          reference: p.refundId,
          cents: parseMoney(p.amount).toString(),
        };
      }
      const r = e.value as unknown as Refund,
        source = sourcesById.get(r.targetId)!;
      return {
        id: e.id,
        type: source.direction,
        label: source.direction === "expense" ? "Expense refund" : "Income return / chargeback",
        date: r.date,
        description: source.label,
        category: [...new Set(source.shares.map((s) => s.category))].join(" · "),
        categoryAllocations: source.shares.map((s) => ({
          bookId: s.personalMirror ? "household" : s.bookId,
          category: s.category,
        })),
        memo: r.reason,
        reference: source.id,
        cents: (-parseMoney(r.amount)).toString(),
      };
    });
  },
  validateHistory(state) {
    const allRefunds = refunds(state);
    if (!allRefunds.length) return;
    const allPayments = refundPayments(state);
    const targets = new Set(allRefunds.map((r) => r.targetId));
    const sourcesById = returnSourcesForTargets(state, targets);
    const order = new Map(state.operations.map((o, i) => [o.id, i]));
    const voidsByTarget = new Map(state.voids.map((v) => [v.targetId, v]));
    const paymentsByRefund = new Map<string, RefundPayment[]>();
    for (const p of allPayments) {
      const list = paymentsByRefund.get(p.refundId) ?? [];
      list.push(p);
      paymentsByRefund.set(p.refundId, list);
    }
    for (const r of allRefunds) {
      const sourceVoid = voidsByTarget.get(r.targetId),
        ownVoid = voidsByTarget.get(r.id);
      check(
        !sourceVoid || (ownVoid && order.get(ownVoid.id)! < order.get(sourceVoid.id)!),
        "Void linked returns before voiding the original transaction.",
      );
      for (const p of paymentsByRefund.get(r.id) ?? []) {
        const pVoid = voidsByTarget.get(p.id);
        check(
          !ownVoid || (pVoid && order.get(pVoid.id)! < order.get(ownVoid.id)!),
          "Void returned-share payments before voiding their refund.",
        );
      }
    }
    const moduleAccounts = module.accounts(state);
    const refundAccountIds = new Set(moduleAccounts.map((a) => a.id));
    const accountIds = new Set<string>(refundAccountIds);
    for (const s of sourcesById.values())
      for (const a of s.shares)
        if (a.dueAsset && a.dueLiability) {
          accountIds.add(a.dueAsset);
          accountIds.add(a.dueLiability);
        }
    const accounts = new Map(
      state.accounts.filter((a) => accountIds.has(a.id)).map((a) => [a.id, a]),
    );
    // Shared ledger accounts must not let another source cover an overpayment.
    // Returned-share accounts likewise retain the individual refund obligation.
    const sourceIds = new Map<string, string>(),
      refundIds = new Map(allRefunds.map((r) => [r.id, r.id])),
      reversalTargets = new Map(state.voids.map((v) => [v.id, v.targetId]));
    for (const p of state.purchases) sourceIds.set(p.id, p.id);
    for (const t of state.householdTransactions) sourceIds.set(t.id, t.id);
    for (const i of state.incomes) sourceIds.set(i.id, i.id);
    for (const e of state.portfolioEvents)
      if (e.type === "shared-expense") sourceIds.set(e.id, e.id);
    for (const r of state.repayments) sourceIds.set(r.id, r.purchaseId);
    for (const e of state.portfolioEvents)
      if (e.type === "interbook-payment") sourceIds.set(e.id, e.value.expenseId);
    for (const r of allRefunds) sourceIds.set(r.id, r.targetId);
    for (const p of allPayments) refundIds.set(p.id, p.refundId);
    const histories = new Map<string, Map<string, bigint>>(),
      lastDateByKey = new Map<string, string>(),
      unsortedKeys = new Set<string>(),
      entries = new Map<string, Entry[]>();
    for (const e of state.entries) {
      const rows = entries.get(e.linkId) ?? [];
      rows.push(e);
      entries.set(e.linkId, rows);
    }
    for (const operation of state.operations) {
      const touched = new Set<string>(),
        targetId = reversalTargets.get(operation.id) ?? operation.id;
      for (const e of entries.get(operation.id) ?? [])
        for (const p of e.postings) {
          const account = accounts.get(p.accountId);
          if (!account) continue;
          const sourceId = refundAccountIds.has(account.id)
            ? refundIds.get(targetId)
            : sourceIds.get(targetId);
          check(sourceId, "Missing source for a return or repayment obligation.");
          const key = `${sourceId}/${account.id}`,
            dates = histories.get(key) ?? new Map<string, bigint>();
          if (!dates.has(e.date)) {
            const prev = lastDateByKey.get(key);
            if (prev !== undefined && e.date < prev) unsortedKeys.add(key);
            else lastDateByKey.set(key, e.date);
          }
          dates.set(
            e.date,
            (dates.get(e.date) ?? 0n) +
              BigInt(p.cents) *
                (p.side === "debit" ? 1n : -1n) *
                (account.kind === "liability" ? -1n : 1n),
          );
          histories.set(key, dates);
          touched.add(key);
        }
      for (const key of touched) {
        const dates = histories.get(key)!;
        const ordered = unsortedKeys.has(key)
          ? [...dates].sort(([a], [b]) => a.localeCompare(b))
          : dates;
        let n = 0n;
        for (const [, amount] of ordered) {
          n += amount;
          check(
            n >= 0n,
            "Return or repayment history exceeds its dated obligation. Review linked repayments first.",
          );
        }
      }
    }

    const returnedByTarget = new Map<string, bigint>();
    for (const r of allRefunds) {
      if (voidsByTarget.has(r.id)) continue;
      returnedByTarget.set(
        r.targetId,
        (returnedByTarget.get(r.targetId) ?? 0n) + parseMoney(r.amount),
      );
    }
    for (const [targetId, totalReturned] of returnedByTarget) {
      const source = sourcesById.get(targetId)!;
      check(totalReturned <= source.total, "Returned amount exceeds its original transaction.");
    }
  },
};
export function returnAllocationLabel(state: State, r: Refund) {
  const source = returnSource(state, r.targetId)!;
  return portions(state, r, source)
    .map(
      (n, i) =>
        `${state.books.find((b) => b.id === source.shares[i]!.bookId)?.name ?? source.shares[i]!.bookId}: ${money(n)}`,
    )
    .join(" · ");
}

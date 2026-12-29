import type { Account, Entry, Posting, State } from "./domain.js";
import { paymentAccount } from "./accounts.js";
import type { FinanceEvent, FinanceModule, FinanceValidationContext } from "./finance-types.js";
import { parseMoney } from "./money.js";
import { canonical, check, exactFields, id, text, validDate } from "./validation.js";

export interface BusinessLoan {
  id: string;
  name: string;
  lenderBookId: string;
  borrowerBookId: string;
  lenderAccountId: string;
  borrowerAccountId: string;
  startDate: string;
  archived: boolean;
  notes: string;
}
export interface BusinessLoanAdvance {
  id: string;
  loanId: string;
  date: string;
  principal: string;
  lenderAccountId: string;
  borrowerAccountId: string;
  memo: string;
}
export interface BusinessLoanRepayment extends BusinessLoanAdvance {
  advanceId: string;
  interest: string;
  total: string;
}
export interface BusinessFinanceValues {
  "business-loan": BusinessLoan;
  "business-loan-advance": BusinessLoanAdvance;
  "business-loan-repayment": BusinessLoanRepayment;
}
export type BusinessFinanceKind = keyof BusinessFinanceValues;
const kinds = ["business-loan", "business-loan-advance", "business-loan-repayment"] as const;
const financialKinds = ["business-loan-advance", "business-loan-repayment"] as const;
const active = (state: State, target: string) => !state.voids.some((v) => v.targetId === target);

/** Typed projections of the JSON values; events and their audit IDs remain intact. */
export function businessFinanceData(state: Pick<State, "financeEvents">) {
  const loans = new Map<string, BusinessLoan>();
  const advances = new Map<string, BusinessLoanAdvance>();
  const repayments = new Map<string, BusinessLoanRepayment>();
  for (const event of state.financeEvents) {
    if (event.type === "business-loan") {
      const value = event.value as unknown as BusinessLoan;
      loans.set(value.id, value);
    } else if (event.type === "business-loan-advance") {
      const value = event.value as unknown as BusinessLoanAdvance;
      advances.set(value.id, value);
    } else if (event.type === "business-loan-repayment") {
      const value = event.value as unknown as BusinessLoanRepayment;
      repayments.set(value.id, value);
    }
  }
  return {
    loans: [...loans.values()],
    advances: [...advances.values()],
    repayments: [...repayments.values()],
  };
}
export function businessLoanAccounts(loan: BusinessLoan): [Account, Account] {
  return [
    {
      id: `${loan.lenderBookId}.business-loan.${loan.id}.receivable`,
      bookId: loan.lenderBookId,
      name: `Business loan receivable: ${loan.id}`,
      kind: "asset",
    },
    {
      id: `${loan.borrowerBookId}.business-loan.${loan.id}.payable`,
      bookId: loan.borrowerBookId,
      name: `Business loan payable: ${loan.id}`,
      kind: "liability",
    },
  ];
}
export function advanceOutstanding(
  state: State,
  advanceId: string,
  through?: string,
  data = businessFinanceData(state),
  voided = new Set(state.voids.map((v) => v.targetId)),
): bigint {
  const advance = data.advances.find((a) => a.id === advanceId);
  if (!advance || voided.has(advanceId) || (through && advance.date > through)) return 0n;
  let repaid = 0n;
  for (const r of data.repayments) {
    if (r.advanceId === advanceId && !voided.has(r.id) && (!through || r.date <= through))
      repaid += parseMoney(r.principal);
  }
  return parseMoney(advance.principal) - repaid;
}
export function businessLoanOutstanding(state: State, loanId: string, through?: string): bigint {
  const data = businessFinanceData(state),
    voided = new Set(state.voids.map((v) => v.targetId));
  let total = 0n;
  for (const a of data.advances)
    if (a.loanId === loanId) total += advanceOutstanding(state, a.id, through, data, voided);
  return total;
}
function exactKeys(value: Record<string, unknown>, keys: string[]) {
  exactFields(value, keys, "Unexpected or missing business finance fields.");
}
function validate(state: State, event: FinanceEvent, ctx?: FinanceValidationContext) {
  check((kinds as readonly string[]).includes(event.type), "Unknown business finance change.");
  const value = event.value;
  id(event.id);
  id(value.id);
  if (ctx) {
    const existingType = ctx.recordTypes.get(String(value.id));
    check(
      existingType === undefined || existingType === event.type,
      "Record ID belongs to another finance record type.",
    );
  } else {
    check(
      !state.financeEvents.some((e) => e.type !== event.type && e.value.id === value.id),
      "Record ID belongs to another finance record type.",
    );
  }
  const loansMap = ctx
    ? (ctx.latestByKind.get("business-loan") as ReadonlyMap<string, BusinessLoan> | undefined)
    : undefined;
  const advancesMap = ctx
    ? (ctx.latestByKind.get("business-loan-advance") as
        | ReadonlyMap<string, BusinessLoanAdvance>
        | undefined)
    : undefined;
  const data = ctx ? undefined : businessFinanceData(state);
  if (event.type === "business-loan") {
    exactKeys(value, [
      "id",
      "name",
      "lenderBookId",
      "borrowerBookId",
      "lenderAccountId",
      "borrowerAccountId",
      "startDate",
      "archived",
      "notes",
    ]);
    const loan = value as unknown as BusinessLoan;
    text(loan.name, "Loan name");
    text(loan.notes, "Notes", 2000, true);
    id(loan.lenderBookId);
    id(loan.borrowerBookId);
    id(loan.lenderAccountId);
    id(loan.borrowerAccountId);
    check(typeof loan.archived === "boolean", "Choose a loan status.");
    validDate(loan.startDate);
    check(
      loan.startDate >= state.openingDate,
      "Loan start cannot precede the ledger opening date.",
    );
    const isBusinessBook = (bookId: string) =>
      ctx
        ? ctx.booksById.get(bookId)?.kind === "business"
        : state.books.some((b) => b.id === bookId && b.kind === "business");
    check(
      loan.lenderBookId !== loan.borrowerBookId &&
        isBusinessBook(loan.lenderBookId) &&
        isBusinessBook(loan.borrowerBookId),
      "Choose two distinct business books.",
    );
    paymentAccount(state, loan.lenderAccountId, loan.lenderBookId, "bank");
    paymentAccount(state, loan.borrowerAccountId, loan.borrowerBookId, "bank");
    const prior = ctx ? loansMap?.get(loan.id) : data!.loans.find((l) => l.id === loan.id);
    const hasAdvances = ctx
      ? [...(advancesMap?.values() ?? [])].some((a) => a.loanId === loan.id)
      : data!.advances.some((a) => a.loanId === loan.id);
    if (prior && hasAdvances) {
      const route = (l: BusinessLoan) => [
        l.lenderBookId,
        l.borrowerBookId,
        l.lenderAccountId,
        l.borrowerAccountId,
        l.startDate,
      ];
      check(
        canonical(route(prior)) === canonical(route(loan)),
        "A loan with financial history cannot change books, bank accounts, or start date. Create another loan.",
      );
    }
    return;
  }
  const repayment = event.type === "business-loan-repayment";
  exactKeys(value, [
    "id",
    "loanId",
    "date",
    "principal",
    "lenderAccountId",
    "borrowerAccountId",
    "memo",
    ...(repayment ? ["advanceId", "interest", "total"] : []),
  ]);
  check(value.id === event.id, "Financial record identity must match its operation.");
  if (ctx) {
    check(
      !ctx.recordTypes.has(String(value.id)),
      "Financial records are immutable. Void and replace them.",
    );
  } else {
    check(
      !state.financeEvents.some((e) => e.value.id === value.id),
      "Financial records are immutable. Void and replace them.",
    );
  }
  const movement = value as unknown as BusinessLoanRepayment;
  id(movement.loanId);
  id(movement.lenderAccountId);
  id(movement.borrowerAccountId);
  validDate(movement.date);
  text(movement.memo, "Memo", 200, true);
  const principal = parseMoney(text(movement.principal, "Principal", 30));
  const loan = ctx
    ? loansMap?.get(movement.loanId)
    : data!.loans.find((l) => l.id === movement.loanId);
  check(loan, "Choose an existing business loan.");
  check(movement.date >= loan.startDate, "Movement cannot precede the loan start date.");
  check(
    movement.lenderAccountId === loan.lenderAccountId &&
      movement.borrowerAccountId === loan.borrowerAccountId,
    "Explicit bank accounts must match the loan definition.",
  );
  paymentAccount(state, movement.lenderAccountId, loan.lenderBookId, "bank");
  paymentAccount(state, movement.borrowerAccountId, loan.borrowerBookId, "bank");
  if (!repayment) {
    check(!loan.archived, "Reopen this loan before recording an advance.");
    check(principal > 0n, "Advance principal must be positive.");
  } else {
    id(movement.advanceId);
    const advance = ctx
      ? advancesMap?.get(movement.advanceId)
      : data!.advances.find((a) => a.id === movement.advanceId);
    const advanceActive = ctx
      ? !!advance && !ctx.voidedTargets.has(advance.id)
      : !!advance && active(state, advance.id);
    check(
      advance && advance.loanId === loan.id && advanceActive,
      "Choose an active advance on this loan.",
    );
    check(movement.date >= advance.date, "Repayment cannot precede its advance.");
    const interest = parseMoney(text(movement.interest, "Interest", 30)),
      total = parseMoney(text(movement.total, "Total", 30));
    check(
      total > 0n && principal + interest === total,
      "Repayment total must equal principal plus explicit interest, down to the cent.",
    );
    const outstanding = ctx
      ? (() => {
          const repaymentsMap = ctx.latestByKind.get("business-loan-repayment") as
            | ReadonlyMap<string, BusinessLoanRepayment>
            | undefined;
          let paid = 0n;
          if (repaymentsMap)
            for (const r of repaymentsMap.values())
              if (r.advanceId === advance.id && !ctx.voidedTargets.has(r.id))
                paid += parseMoney(r.principal);
          return parseMoney(advance.principal) - paid;
        })()
      : advanceOutstanding(state, advance.id, undefined, data);
    check(principal <= outstanding, "Repayment exceeds this advance's outstanding principal.");
  }
}
function post(accountId: string, side: Posting["side"], cents: bigint): Posting[] {
  return cents === 0n ? [] : [{ accountId, side, cents: cents.toString() }];
}
function entries(state: State, event: FinanceEvent): Entry[] {
  if (!(financialKinds as readonly string[]).includes(event.type)) return [];
  const m = event.value as unknown as BusinessLoanRepayment;
  let loan: BusinessLoan | undefined;
  for (let i = state.financeEvents.length - 1; i >= 0; i--) {
    const e = state.financeEvents[i]!;
    if (e.type === "business-loan" && e.value.id === m.loanId) {
      loan = e.value as unknown as BusinessLoan;
      break;
    }
  }
  const [receivable, payable] = businessLoanAccounts(loan!),
    principal = parseMoney(m.principal);
  const repayment = event.type === "business-loan-repayment",
    interest = repayment ? parseMoney(m.interest) : 0n,
    total = principal + interest;
  const make = (bookId: string, postings: Posting[]): Entry => ({
    id: `${event.id}.${bookId}`,
    bookId,
    date: m.date,
    memo: m.memo.trim() || `${repayment ? "Repayment" : "Advance"}: ${loan!.name}`,
    linkId: event.id,
    kind: "portfolio",
    postings,
  });
  return repayment
    ? [
        make(loan!.lenderBookId, [
          ...post(m.lenderAccountId, "debit", total),
          ...post(receivable.id, "credit", principal),
          ...post(`${loan!.lenderBookId}.income`, "credit", interest),
        ]),
        make(loan!.borrowerBookId, [
          ...post(payable.id, "debit", principal),
          ...post(`${loan!.borrowerBookId}.expense`, "debit", interest),
          ...post(m.borrowerAccountId, "credit", total),
        ]),
      ]
    : [
        make(loan!.lenderBookId, [
          ...post(receivable.id, "debit", principal),
          ...post(m.lenderAccountId, "credit", principal),
        ]),
        make(loan!.borrowerBookId, [
          ...post(m.borrowerAccountId, "debit", principal),
          ...post(payable.id, "credit", principal),
        ]),
      ];
}
/** Validate every historical void at its operation, even if later changes would mask it. */
function validateHistory(state: State) {
  const data = businessFinanceData(state);
  if (!data.advances.length || !state.voids.length) return;
  const order = new Map<string, number>();
  for (let i = 0; i < state.operations.length; i++) order.set(state.operations[i]!.id, i);
  const advancesById = new Map(data.advances.map((a) => [a.id, a]));
  const repaymentsByAdvance = new Map<string, BusinessLoanRepayment[]>();
  for (const r of data.repayments) {
    let list = repaymentsByAdvance.get(r.advanceId);
    if (!list) {
      list = [];
      repaymentsByAdvance.set(r.advanceId, list);
    }
    list.push(r);
  }
  const voidsByTarget = new Map(state.voids.map((v) => [v.targetId, v]));
  for (const reversal of state.voids) {
    const advance = advancesById.get(reversal.targetId);
    if (!advance) continue;
    for (const repayment of repaymentsByAdvance.get(advance.id) ?? []) {
      const voided = voidsByTarget.get(repayment.id);
      check(
        voided && order.get(voided.id)! < order.get(reversal.id)!,
        "Void all dependent loan repayments before voiding the advance.",
      );
    }
  }
}
export const module: FinanceModule = {
  kinds,
  financialKinds,
  validate,
  entries,
  validateHistory,
  accounts: (state) => {
    // Keep accounts for every definition revision, including loans later moved before first use.
    const accounts = new Map<string, Account>();
    for (const event of state.financeEvents)
      if (event.type === "business-loan")
        for (const account of businessLoanAccounts(event.value as unknown as BusinessLoan))
          accounts.set(account.id, account);
    return [...accounts.values()];
  },
  records(state) {
    const events = state.financeEvents.filter((e) =>
      (financialKinds as readonly string[]).includes(e.type),
    );
    if (!events.length) return [];
    const loanNames = new Map(businessFinanceData(state).loans.map((l) => [l.id, l.name]));
    return events.map((e) => {
      const m = e.value as unknown as BusinessLoanRepayment,
        repayment = e.type === "business-loan-repayment";
      return {
        id: e.id,
        type: repayment ? "repayment" : "transfer",
        label: repayment ? "Business loan repayment" : "Business loan advance",
        date: m.date,
        description: loanNames.get(m.loanId) ?? m.loanId,
        category:
          repayment && parseMoney(m.interest) > 0n
            ? "Loan principal and interest"
            : "Loan principal",
        memo: m.memo,
        reference: repayment ? m.advanceId : m.loanId,
        cents: parseMoney(repayment ? m.total : m.principal).toString(),
      };
    });
  },
};

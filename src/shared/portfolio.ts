import { refundDueReduction, returnedAmount } from "./returns-finance.js";
import type { State, Account, Entry, Posting } from "./domain.js";
import { paymentAccount, paymentType } from "./accounts.js";
import { workspaceData } from "./workspace.js";
import { parseMoney } from "./money.js";
import { check, object, id, text, validDate, canonical, integer } from "./validation.js";

export interface Owner {
  id: string;
  name: string;
  personId: string;
  archived: boolean;
}
export interface Ownership {
  id: string;
  bookId: string;
  effectiveDate: string;
  shares: { ownerId: string; percent: string }[];
  taxClassification: string;
  notes: string;
}
export interface AllocationTemplate {
  id: string;
  name: string;
  shares: { bookId: string; percent: string; category: string }[];
  archived: boolean;
}
export interface OwnerMovement {
  id: string;
  bookId: string;
  ownerId: string;
  date: string;
  kind: "contribution" | "distribution" | "loan-in" | "loan-out" | "reimbursement" | "expense-paid";
  amount: string;
  accountId: string;
  householdAccountId: string;
  memo: string;
}
export interface SharedExpense {
  id: string;
  date: string;
  payee: string;
  fundingAccountId: string;
  total: string;
  memo: string;
  allocations: { bookId: string; amount: string; category: string }[];
}
export interface InterbookPayment {
  id: string;
  expenseId: string;
  bookId: string;
  date: string;
  amount: string;
  fromAccountId: string;
  toAccountId: string;
  memo: string;
}
export interface Settlement {
  id: string;
  bookId: string;
  date: string;
  payer: string;
  reference: string;
  category: string;
  gross: string;
  refunds: string;
  fees: string;
  reserveHeld: string;
  reserveReleased: string;
  net: string;
  accountId: string;
  memo: string;
}
export interface Invoice {
  id: string;
  bookId: string;
  payer: string;
  reference: string;
  issuedDate: string;
  dueDate: string;
  amount: string;
  status: "open" | "cancelled";
  notes: string;
}
export interface InvoicePayment {
  id: string;
  invoiceId: string;
  transactionId: string;
  amount: string;
}
export interface CashGoal {
  id: string;
  bookId: string;
  name: string;
  target: string;
  reserved: string;
  dueDate: string;
  kind: "reserve" | "tax" | "annual-bill" | "goal";
  archived: boolean;
  notes: string;
}
export interface ForecastEvent {
  id: string;
  bookId: string;
  name: string;
  date: string;
  amount: string;
  direction: "in" | "out";
  scenario: "base" | "optimistic" | "conservative";
  active: boolean;
}
export interface Paycheck {
  id: string;
  employmentId: string;
  date: string;
  gross: string;
  withholding: string;
  deductions: string;
  net: string;
  transactionId: string;
  notes: string;
  contributions: { benefitId: string; employee: string; employer: string }[];
  voided: boolean;
}
export interface PortfolioValues {
  owner: Owner;
  ownership: Ownership;
  "allocation-template": AllocationTemplate;
  "owner-movement": OwnerMovement;
  "shared-expense": SharedExpense;
  "interbook-payment": InterbookPayment;
  settlement: Settlement;
  invoice: Invoice;
  "invoice-payment": InvoicePayment;
  goal: CashGoal;
  "forecast-event": ForecastEvent;
  paycheck: Paycheck;
}
export type PortfolioEvent = {
  [K in keyof PortfolioValues]: { id: string; type: K; value: PortfolioValues[K] };
}[keyof PortfolioValues];
export type PortfolioCommand = {
  [K in keyof PortfolioValues]: {
    id: string;
    expectedRevision: number;
    type: "portfolio-change";
    payload: { kind: K; value: PortfolioValues[K] };
  };
}[keyof PortfolioValues];
export const FINANCIAL_PORTFOLIO_KINDS = [
  "owner-movement",
  "shared-expense",
  "interbook-payment",
  "settlement",
] as const;
export function portfolioData(state: Pick<State, "portfolioEvents">) {
  const owners = new Map<string, Owner>();
  const ownership = new Map<string, Ownership>();
  const templates = new Map<string, AllocationTemplate>();
  const movements = new Map<string, OwnerMovement>();
  const expenses = new Map<string, SharedExpense>();
  const payments = new Map<string, InterbookPayment>();
  const settlements = new Map<string, Settlement>();
  const invoices = new Map<string, Invoice>();
  const invoicePayments = new Map<string, InvoicePayment>();
  const goals = new Map<string, CashGoal>();
  const forecastEvents = new Map<string, ForecastEvent>();
  const paychecks = new Map<string, Paycheck>();
  for (const event of state.portfolioEvents) {
    switch (event.type) {
      case "owner":
        owners.set(event.value.id, event.value);
        break;
      case "ownership":
        ownership.set(event.value.id, event.value);
        break;
      case "allocation-template":
        templates.set(event.value.id, event.value);
        break;
      case "owner-movement":
        movements.set(event.value.id, event.value);
        break;
      case "shared-expense":
        expenses.set(event.value.id, event.value);
        break;
      case "interbook-payment":
        payments.set(event.value.id, event.value);
        break;
      case "settlement":
        settlements.set(event.value.id, event.value);
        break;
      case "invoice":
        invoices.set(event.value.id, event.value);
        break;
      case "invoice-payment":
        invoicePayments.set(event.value.id, event.value);
        break;
      case "goal":
        goals.set(event.value.id, event.value);
        break;
      case "forecast-event":
        forecastEvents.set(event.value.id, event.value);
        break;
      case "paycheck":
        paychecks.set(event.value.id, event.value);
        break;
    }
  }
  return {
    owners: [...owners.values()],
    ownership: [...ownership.values()],
    templates: [...templates.values()],
    movements: [...movements.values()],
    expenses: [...expenses.values()],
    payments: [...payments.values()],
    settlements: [...settlements.values()],
    invoices: [...invoices.values()],
    invoicePayments: [...invoicePayments.values()],
    goals: [...goals.values()],
    forecastEvents: [...forecastEvents.values()],
    paychecks: [...paychecks.values()],
  };
}
export function ownershipAt(
  state: State,
  bookId: string,
  date: string,
  data = portfolioData(state),
): Ownership | undefined {
  let latest: Ownership | undefined;
  for (const o of data.ownership) {
    if (o.bookId === bookId && o.effectiveDate <= date) {
      if (!latest || o.effectiveDate > latest.effectiveDate) latest = o;
    }
  }
  return latest;
}
export function ownershipLabel(
  state: State,
  bookId: string,
  date: string,
  data = portfolioData(state),
) {
  const ownership = ownershipAt(state, bookId, date, data);
  return ownership
    ? ownership.shares
        .map(
          (s) => `${data.owners.find((o) => o.id === s.ownerId)?.name ?? s.ownerId} ${s.percent}%`,
        )
        .join(" · ")
    : (state.books.find((b) => b.id === bookId)?.owner ?? "");
}
export function percentage(value: string): bigint {
  check(
    typeof value === "string" && /^\d{1,3}(\.\d{1,2})?$/.test(value),
    "Use a percentage from 0 to 100 with at most two decimal places.",
  );
  const parts = value.split(".");
  const n = BigInt(parts[0]!) * 100n + BigInt((parts[1] ?? "").padEnd(2, "0"));
  check(n <= 10000n, "A percentage cannot exceed 100%.");
  return n;
}
export function allocateAmount(
  total: string,
  shares: { bookId: string; percent: string; category: string }[],
) {
  const n = parseMoney(total);
  check(n > 0n && shares.length > 0, "Enter a positive total and allocation shares.");
  const weights = shares.map((s) => percentage(s.percent));
  check(weights.reduce((a, b) => a + b, 0n) === 10000n, "Allocation percentages must total 100%.");
  const amounts = weights.map((w) => (n * w) / 10000n);
  let remaining = n - amounts.reduce((a, b) => a + b, 0n);
  // Largest remainders, stable ties: every cent goes to one book without hidden rounding loss.
  const order = weights
    .map((w, i) => ({ i, r: (n * w) % 10000n }))
    .sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  for (const { i } of order)
    if (remaining > 0n) {
      amounts[i] = amounts[i]! + 1n;
      remaining--;
    }
  return shares
    .map((s, i) => ({ bookId: s.bookId, category: s.category, amount: decimalAmount(amounts[i]!) }))
    .filter((s) => parseMoney(s.amount) > 0n);
}
function decimalAmount(n: bigint) {
  return `${n / 100n}.${(n % 100n).toString().padStart(2, "0")}`;
}
function active(state: State, target: string) {
  return !state.voids.some((v) => v.targetId === target);
}
function cashAmount(value: unknown, positive = false): bigint {
  const n = parseMoney(text(value, "Amount", 30));
  check(!positive || n > 0n, "Enter a positive amount.");
  return n;
}
function unique(values: string[]) {
  check(new Set(values).size === values.length, "Do not repeat an allocation or reference.");
}
function common(value: unknown) {
  const v = object(value);
  id(v.id);
  return v;
}
export function sharedOutstanding(
  state: State,
  expenseId: string,
  bookId: string,
  through?: string,
  data: ReturnType<typeof portfolioData> = portfolioData(state),
): bigint {
  const e = data.expenses.find((e) => e.id === expenseId);
  if (!e || !active(state, e.id) || (through && e.date > through)) return 0n;
  const share = e.allocations.find((s) => s.bookId === bookId);
  if (!share || state.accounts.find((a) => a.id === e.fundingAccountId)?.bookId === bookId)
    return 0n;
  return (
    parseMoney(share.amount) -
    refundDueReduction(state, expenseId, bookId, through) -
    data.payments
      .filter(
        (p) =>
          p.expenseId === expenseId &&
          p.bookId === bookId &&
          active(state, p.id) &&
          (!through || p.date <= through),
      )
      .reduce((sum, p) => sum + parseMoney(p.amount), 0n)
  );
}
/** Index a single snapshot. Keep all links for inspection, but count only active pairs. */
export function invoiceBalances(state: State, data = portfolioData(state)) {
  const voided = new Set(state.voids.map((v) => v.targetId));
  const byInvoice = new Map<string, bigint>();
  const byReceipt = new Map<string, bigint>();
  const history = new Map<string, InvoicePayment[]>();
  for (const payment of data.invoicePayments) {
    const { invoiceId, transactionId } = payment;
    const links = history.get(invoiceId) ?? [];
    links.push(payment);
    history.set(invoiceId, links);
    if (voided.has(payment.id) || voided.has(transactionId)) continue;
    const cents = parseMoney(payment.amount);
    byInvoice.set(invoiceId, (byInvoice.get(invoiceId) ?? 0n) + cents);
    byReceipt.set(transactionId, (byReceipt.get(transactionId) ?? 0n) + cents);
  }
  return {
    invoices: data.invoices,
    outstanding: (invoice: Invoice) =>
      invoice.status === "cancelled"
        ? 0n
        : parseMoney(invoice.amount) - (byInvoice.get(invoice.id) ?? 0n),
    paid: (invoiceId: string) => byInvoice.get(invoiceId) ?? 0n,
    allocated: (transactionId: string) => byReceipt.get(transactionId) ?? 0n,
    history: (invoiceId: string): readonly InvoicePayment[] => history.get(invoiceId) ?? [],
  };
}

export function invoiceOutstanding(state: State, invoiceId: string): bigint {
  const balances = invoiceBalances(state);
  const invoice = balances.invoices.find((i) => i.id === invoiceId);
  return invoice ? balances.outstanding(invoice) : 0n;
}
interface PortfolioValidationContext {
  idToType: Map<string, keyof PortfolioValues>;
  owners: Map<string, Owner>;
  ownershipById: Map<string, Ownership>;
  ownershipByBook: Map<string, Ownership[]>;
  ownerHasMovements: Set<string>;
  expenses: Map<string, SharedExpense>;
  paymentsByExpenseBook: Map<string, InterbookPayment[]>;
  settlements: Map<string, Settlement>;
  invoices: Map<string, Invoice>;
  invoicePaymentsByInvoice: Map<string, InvoicePayment[]>;
  invoicePaymentsByReceipt: Map<string, InvoicePayment[]>;
  paychecks: Map<string, Paycheck>;
  activePaychecksByTx: Map<string, Set<string>>;
  voided: Set<string>;
  booksById: Map<string, State["books"][number]>;
  accountsById: Map<string, Account>;
  incomesById: Map<string, State["incomes"][number]>;
  householdTxById: Map<string, State["householdTransactions"][number]>;
  trackedPostings: Map<string, { date: string; debit: bigint }[]>;
  getWorkspaceData(): ReturnType<typeof workspaceData>;
}
function ctxBalance(ctx: PortfolioValidationContext, accountId: string, through: string): bigint {
  const a = ctx.accountsById.get(accountId);
  if (!a) return 0n;
  const rows = ctx.trackedPostings.get(accountId);
  if (!rows) return 0n;
  const sign = a.kind === "liability" || a.kind === "equity" || a.kind === "income" ? -1n : 1n;
  let total = 0n;
  for (const row of rows) if (row.date <= through) total += row.debit * sign;
  return total;
}
function ctxOwnershipAt(
  ctx: PortfolioValidationContext,
  bookId: string,
  date: string,
): Ownership | undefined {
  const list = ctx.ownershipByBook.get(bookId);
  if (!list) return undefined;
  let latest: Ownership | undefined;
  for (const o of list) {
    if (o.effectiveDate <= date && (!latest || o.effectiveDate > latest.effectiveDate)) latest = o;
  }
  return latest;
}
function ctxSharedOutstanding(
  state: State,
  ctx: PortfolioValidationContext,
  expenseId: string,
  bookId: string,
): bigint {
  const e = ctx.expenses.get(expenseId);
  if (!e || ctx.voided.has(e.id)) return 0n;
  const share = e.allocations.find((s) => s.bookId === bookId);
  if (!share || ctx.accountsById.get(e.fundingAccountId)?.bookId === bookId) return 0n;
  let paid = 0n;
  for (const p of ctx.paymentsByExpenseBook.get(`${expenseId}\0${bookId}`) ?? [])
    if (!ctx.voided.has(p.id)) paid += parseMoney(p.amount);
  return parseMoney(share.amount) - refundDueReduction(state, expenseId, bookId) - paid;
}
function ctxInvoicePaid(ctx: PortfolioValidationContext, invoiceId: string): bigint {
  let total = 0n;
  for (const p of ctx.invoicePaymentsByInvoice.get(invoiceId) ?? []) {
    if (!ctx.voided.has(p.id) && !ctx.voided.has(p.transactionId)) total += parseMoney(p.amount);
  }
  return total;
}
function ctxReceiptAllocated(ctx: PortfolioValidationContext, transactionId: string): bigint {
  let total = 0n;
  for (const p of ctx.invoicePaymentsByReceipt.get(transactionId) ?? []) {
    if (!ctx.voided.has(p.id) && !ctx.voided.has(p.transactionId)) total += parseMoney(p.amount);
  }
  return total;
}
function ctxPaymentAccount(
  state: State,
  ctx: PortfolioValidationContext | undefined,
  accountId: string,
  bookId?: string,
  type?: "bank" | "card",
): Account {
  if (!ctx) return paymentAccount(state, accountId, bookId, type);
  const a = ctx.accountsById.get(accountId);
  const pt = a ? paymentType(a) : undefined;
  check(
    a && pt && (!bookId || a.bookId === bookId) && (!type || pt === type),
    "Choose a bank/card account in the correct book.",
  );
  return a;
}
function ctxBook(
  state: State,
  ctx: PortfolioValidationContext | undefined,
  value: string,
  business = false,
) {
  id(value);
  const b = ctx ? ctx.booksById.get(value) : state.books.find((b) => b.id === value);
  check(
    b && (!business || b.kind === "business"),
    "Choose an existing business or household book.",
  );
  return b;
}
export function validatePortfolioValue(
  state: State,
  kind: keyof PortfolioValues,
  value: unknown,
  operationId: string,
  ctx?: PortfolioValidationContext,
) {
  const v = common(value),
    data = ctx ? null : portfolioData(state);
  check(
    Object.hasOwn(
      {
        owner: 1,
        ownership: 1,
        "allocation-template": 1,
        "owner-movement": 1,
        "shared-expense": 1,
        "interbook-payment": 1,
        settlement: 1,
        invoice: 1,
        "invoice-payment": 1,
        goal: 1,
        "forecast-event": 1,
        paycheck: 1,
      },
      kind,
    ),
    "Unknown portfolio change.",
  );
  const financial = (FINANCIAL_PORTFOLIO_KINDS as readonly string[]).includes(kind);
  if (financial || kind === "invoice-payment") {
    check(v.id === operationId, "Financial records must use their operation ID.");
    check(
      ctx
        ? !ctx.idToType.has(String(v.id))
        : !state.portfolioEvents.some((e) => e.value.id === v.id),
      "Financial records cannot be overwritten. Void and replace them.",
    );
  } else if (ctx) {
    const existingType = ctx.idToType.get(String(v.id));
    check(
      existingType === undefined || existingType === kind,
      "Record ID already belongs to another record type.",
    );
  } else
    check(
      !state.portfolioEvents.some((e) => e.type !== kind && e.value.id === v.id),
      "Record ID already belongs to another record type.",
    );
  if (kind === "owner") {
    const o = value as Owner;
    text(o.name, "Owner name");
    check(typeof o.archived === "boolean", "Invalid owner status.");
    const people = ctx ? ctx.getWorkspaceData().people : workspaceData(state).people;
    check(
      o.personId === "" || people.some((p) => p.id === o.personId),
      "Choose a household member or an outside owner record.",
    );
    const prior = ctx ? ctx.owners.get(o.id) : data!.owners.find((p) => p.id === o.id);
    const hasMovements = ctx
      ? ctx.ownerHasMovements.has(o.id)
      : data!.movements.some((m) => m.ownerId === o.id);
    check(
      !prior || prior.personId === o.personId || !hasMovements,
      "An owner with financial history cannot be reassigned to another household member.",
    );
  } else if (kind === "ownership") {
    const o = value as Ownership;
    ctxBook(state, ctx, o.bookId, true);
    validDate(o.effectiveDate);
    text(o.taxClassification, "Tax classification", 140, true);
    text(o.notes, "Notes", 2000, true);
    check(
      Array.isArray(o.shares) && o.shares.length > 0 && o.shares.length <= 100,
      "Add at least one owner.",
    );
    unique(o.shares.map((s) => s.ownerId));
    let total = 0n;
    for (const s of o.shares) {
      object(s);
      check(
        ctx ? ctx.owners.has(s.ownerId) : data!.owners.some((p) => p.id === s.ownerId),
        "Choose an existing owner.",
      );
      const n = percentage(s.percent);
      check(n > 0n, "Ownership shares must be positive.");
      total += n;
    }
    check(total === 10000n, "Ownership shares must total 100%.");
    const prior = ctx ? ctx.ownershipById.get(o.id) : data!.ownership.find((p) => p.id === o.id);
    check(
      !prior,
      "Ownership history is append-only. Add a new effective date to change ownership.",
    );
    const dupDate = ctx
      ? (ctx.ownershipByBook.get(o.bookId) ?? []).some((p) => p.effectiveDate === o.effectiveDate)
      : data!.ownership.some((p) => p.bookId === o.bookId && p.effectiveDate === o.effectiveDate);
    check(!dupDate, "An ownership snapshot already exists for this date.");
  } else if (kind === "allocation-template") {
    const t = value as AllocationTemplate;
    text(t.name, "Template name");
    check(typeof t.archived === "boolean", "Invalid template status.");
    check(
      Array.isArray(t.shares) && t.shares.length > 0 && t.shares.length <= 100,
      "Use 1–100 allocation shares.",
    );
    unique(t.shares.map((s) => s.bookId));
    let total = 0n;
    for (const s of t.shares) {
      object(s);
      ctxBook(state, ctx, s.bookId);
      text(s.category, "Category");
      const p = percentage(s.percent);
      check(p > 0n, "Allocation shares must be positive.");
      total += p;
    }
    check(total === 10000n, "Allocation percentages must total 100%.");
  } else if (kind === "owner-movement") {
    const m = value as OwnerMovement;
    ctxBook(state, ctx, m.bookId, true);
    validDate(m.date);
    cashAmount(m.amount, true);
    text(m.memo, "Memo", 200, true);
    const owner = ctx ? ctx.owners.get(m.ownerId) : data!.owners.find((o) => o.id === m.ownerId);
    check(owner, "Choose an existing owner.");
    check(
      [
        "contribution",
        "distribution",
        "loan-in",
        "loan-out",
        "reimbursement",
        "expense-paid",
      ].includes(m.kind),
      "Choose an owner transaction type.",
    );
    const ownership = ctx
      ? ctxOwnershipAt(ctx, m.bookId, m.date)
      : ownershipAt(state, m.bookId, m.date, data!);
    check(
      !ownership || ownership.shares.some((s) => s.ownerId === m.ownerId),
      "This owner is not in the ownership snapshot effective on this date.",
    );
    if (m.kind === "expense-paid")
      check(
        m.accountId === "" && m.householdAccountId === "",
        "Use shared expenses for payments from a household account; this records an owner-paid expense outside the tracked accounts.",
      );
    else ctxPaymentAccount(state, ctx, m.accountId, m.bookId, "bank");
    if (m.householdAccountId) {
      check(owner.personId, "Only a household member can use a household bank account.");
      ctxPaymentAccount(state, ctx, m.householdAccountId, "household", "bank");
    }
    if (m.kind === "loan-in" || m.kind === "loan-out") {
      const loanId = ownerAccount(m.bookId, m.ownerId, "loan").id;
      const mirrorId = `household.loan.${m.bookId}.${m.ownerId}`;
      const owed = ctx ? ctxBalance(ctx, loanId, m.date) : balance(state, loanId, m.date),
        mirrored = ctx ? ctxBalance(ctx, mirrorId, m.date) : balance(state, mirrorId, m.date);
      check(
        m.kind === "loan-in"
          ? owed === 0n || (m.householdAccountId ? mirrored === owed : mirrored === 0n)
          : Boolean(m.householdAccountId) === mirrored > 0n,
        "Keep the owner loan repayment route consistent with its funding, or correct dependent payments first.",
      );
    }
    if (m.kind === "loan-out" || m.kind === "reimbursement") {
      const accountId = ownerAccount(
        m.bookId,
        m.ownerId,
        m.kind === "loan-out" ? "loan" : "due",
      ).id;
      const current = ctx ? ctxBalance(ctx, accountId, m.date) : balance(state, accountId, m.date);
      check(
        current >= parseMoney(m.amount),
        "Payment exceeds the amount owed to this owner on this date.",
      );
    }
  } else if (kind === "shared-expense") {
    const e = value as SharedExpense;
    validDate(e.date);
    text(e.payee, "Payee");
    text(e.memo, "Memo", 200, true);
    const n = cashAmount(e.total, true);
    ctxPaymentAccount(state, ctx, e.fundingAccountId);
    check(
      Array.isArray(e.allocations) && e.allocations.length > 0 && e.allocations.length <= 100,
      "Allocate the expense to 1–100 books.",
    );
    unique(e.allocations.map((a) => a.bookId));
    let total = 0n;
    for (const a of e.allocations) {
      object(a);
      ctxBook(state, ctx, a.bookId);
      text(a.category, "Category");
      total += cashAmount(a.amount, true);
    }
    check(total === n, "Allocated amounts must equal the full expense, down to the cent.");
  } else if (kind === "interbook-payment") {
    const p = value as InterbookPayment;
    validDate(p.date);
    text(p.memo, "Memo", 200, true);
    const n = cashAmount(p.amount, true);
    const e = ctx
      ? ctx.expenses.get(p.expenseId)
      : data!.expenses.find((e) => e.id === p.expenseId);
    const isActive = e ? (ctx ? !ctx.voided.has(e.id) : active(state, e.id)) : false;
    check(e && isActive, "Choose an active shared expense.");
    check(p.date >= e.date, "Repayment cannot precede the shared expense.");
    const payer = ctxPaymentAccount(state, ctx, e.fundingAccountId).bookId;
    check(p.bookId !== payer, "This book paid the original expense.");
    ctxPaymentAccount(state, ctx, p.fromAccountId, p.bookId, "bank");
    ctxPaymentAccount(state, ctx, p.toAccountId, payer, "bank");
    const remaining = ctx
      ? ctxSharedOutstanding(state, ctx, e.id, p.bookId)
      : sharedOutstanding(state, e.id, p.bookId);
    check(n <= remaining, "Repayment exceeds this book's remaining share.");
  } else if (kind === "settlement") {
    const s = value as Settlement;
    ctxBook(state, ctx, s.bookId, true);
    validDate(s.date);
    text(s.payer, "Payer");
    text(s.reference, "Reference", 140, true);
    text(s.category, "Category");
    text(s.memo, "Memo", 200, true);
    ctxPaymentAccount(state, ctx, s.accountId, s.bookId, "bank");
    const gross = cashAmount(s.gross),
      refunds = cashAmount(s.refunds),
      fees = cashAmount(s.fees),
      held = cashAmount(s.reserveHeld),
      released = cashAmount(s.reserveReleased),
      net = cashAmount(s.net);
    check(
      gross + released > 0n && gross - refunds - fees - held + released === net,
      "Net deposit must equal gross less refunds, fees, and reserves held, plus reserves released.",
    );
    const reserveId = `${s.bookId}.settlement-reserve`;
    const reserveBal = ctx ? ctxBalance(ctx, reserveId, s.date) : balance(state, reserveId, s.date);
    check(released <= reserveBal, "Reserve release exceeds funds previously held on this date.");
  } else if (kind === "invoice") {
    const i = value as Invoice;
    ctxBook(state, ctx, i.bookId, true);
    text(i.payer, "Customer");
    text(i.reference, "Invoice reference");
    validDate(i.issuedDate);
    validDate(i.dueDate);
    check(i.dueDate >= i.issuedDate, "Due date cannot precede issue date.");
    cashAmount(i.amount, true);
    text(i.notes, "Notes", 2000, true);
    check(["open", "cancelled"].includes(i.status), "Invalid invoice status.");
    const prior = ctx ? ctx.invoices.get(i.id) : data!.invoices.find((p) => p.id === i.id);
    if (ctx) {
      const linked = ctxInvoicePaid(ctx, i.id);
      check(
        linked <= parseMoney(i.amount) && !(i.status === "cancelled" && linked > 0n),
        "Remove payment links before cancelling or reducing this invoice below payments.",
      );
      check(
        !prior ||
          (ctx.invoicePaymentsByInvoice.get(i.id)?.length ?? 0) === 0 ||
          prior.bookId === i.bookId,
        "An invoice with payment history cannot move to another book.",
      );
    } else {
      const balances = invoiceBalances(state, data!);
      const linked = balances.paid(i.id);
      check(
        linked <= parseMoney(i.amount) && !(i.status === "cancelled" && linked > 0n),
        "Remove payment links before cancelling or reducing this invoice below payments.",
      );
      check(
        !prior || balances.history(i.id).length === 0 || prior.bookId === i.bookId,
        "An invoice with payment history cannot move to another book.",
      );
    }
  } else if (kind === "invoice-payment") {
    const p = value as InvoicePayment;
    const i = ctx
      ? ctx.invoices.get(p.invoiceId)
      : data!.invoices.find((i) => i.id === p.invoiceId);
    check(i && i.status === "open", "Choose an open invoice.");
    const n = cashAmount(p.amount, true);
    const income = ctx
        ? ctx.incomesById.get(p.transactionId)
        : state.incomes.find((t) => t.id === p.transactionId),
      settlement = ctx
        ? ctx.settlements.get(p.transactionId)
        : data!.settlements.find((t) => t.id === p.transactionId);
    const txActive = ctx ? !ctx.voided.has(p.transactionId) : active(state, p.transactionId);
    check((income || settlement) && txActive, "Link an active recorded income or settlement.");
    check(
      (income || settlement)!.bookId === i.bookId,
      "Payment and invoice must belong to the same book.",
    );
    const available = income
      ? BigInt(income.grossCents) - returnedAmount(state, income.id)
      : parseMoney(settlement!.gross) - parseMoney(settlement!.refunds);
    if (ctx) {
      const outstanding = parseMoney(i.amount) - ctxInvoicePaid(ctx, i.id);
      const allocated = ctxReceiptAllocated(ctx, p.transactionId);
      check(
        n <= outstanding && n + allocated <= available,
        "Payment allocation exceeds the invoice balance or recorded gross payment.",
      );
    } else {
      const balances = invoiceBalances(state, data!);
      check(
        n <= balances.outstanding(i) && n + balances.allocated(p.transactionId) <= available,
        "Payment allocation exceeds the invoice balance or recorded gross payment.",
      );
    }
  } else if (kind === "goal") {
    const g = value as CashGoal;
    ctxBook(state, ctx, g.bookId);
    text(g.name, "Fund name");
    cashAmount(g.target);
    cashAmount(g.reserved);
    if (g.dueDate) validDate(g.dueDate);
    check(["reserve", "tax", "annual-bill", "goal"].includes(g.kind), "Invalid fund type.");
    check(typeof g.archived === "boolean", "Invalid fund status.");
    text(g.notes, "Notes", 2000, true);
  } else if (kind === "forecast-event") {
    const f = value as ForecastEvent;
    ctxBook(state, ctx, f.bookId);
    text(f.name, "Event name");
    validDate(f.date);
    cashAmount(f.amount, true);
    check(
      ["in", "out"].includes(f.direction) &&
        ["base", "optimistic", "conservative"].includes(f.scenario) &&
        typeof f.active === "boolean",
      "Invalid forecast event.",
    );
  } else if (kind === "paycheck") {
    const p = value as Paycheck;
    validDate(p.date);
    const w = ctx ? ctx.getWorkspaceData() : workspaceData(state),
      job = w.employments.find((j) => j.id === p.employmentId);
    check(job, "Choose an employment record.");
    check(
      p.date >= job.startDate,
      "Paycheck date must be on or after this employment's start date.",
    );
    check(
      Array.isArray(p.contributions) && p.contributions.length <= 100,
      "Invalid paycheck contributions.",
    );
    unique(p.contributions.map((c) => c.benefitId));
    let employee = 0n;
    for (const c of p.contributions) {
      object(c);
      const b = w.benefits.find((b) => b.id === c.benefitId);
      check(
        b &&
          b.personId === job.personId &&
          (!b.employmentId || b.employmentId === job.id) &&
          b.year === Number(p.date.slice(0, 4)),
        "Choose this employee's benefit plan for the paycheck year.",
      );
      employee += cashAmount(c.employee);
      cashAmount(c.employer);
    }
    check(
      cashAmount(p.gross, true) ===
        cashAmount(p.withholding) + cashAmount(p.deductions) + employee + cashAmount(p.net),
      "Gross pay must equal withholding, other deductions, employee contributions, and take-home pay. Employer contributions are separate.",
    );
    text(p.notes, "Notes", 2000, true);
    check(typeof p.voided === "boolean", "Invalid paycheck status.");
    if (p.transactionId) {
      const prior = ctx ? ctx.paychecks.get(p.id) : data!.paychecks.find((x) => x.id === p.id);
      const retainedVoidLink = p.voided && prior && prior.transactionId === p.transactionId;
      const t = ctx
        ? ctx.householdTxById.get(p.transactionId)
        : state.householdTransactions.find((t) => t.id === p.transactionId);
      const txActive = t ? (ctx ? !ctx.voided.has(t.id) : active(state, t.id)) : false;
      check(
        t &&
          t.type === "income" &&
          t.recipient === job.personId &&
          BigInt(t.cents) === parseMoney(p.net) &&
          t.date === p.date &&
          (retainedVoidLink || txActive),
        "Choose a matching take-home income record for this person, date, and net amount.",
      );
      if (!retainedVoidLink) {
        let alreadyLinked = false;
        if (ctx) {
          const linkedSet = ctx.activePaychecksByTx.get(p.transactionId);
          if (linkedSet) {
            for (const otherId of linkedSet)
              if (otherId !== p.id) {
                alreadyLinked = true;
                break;
              }
          }
        } else {
          alreadyLinked = data!.paychecks.some(
            (t) => t.id !== p.id && !t.voided && t.transactionId === p.transactionId,
          );
        }
        check(!alreadyLinked, "This take-home income is already linked to a paycheck.");
      }
    }
  }
}
function post(accountId: string, side: Posting["side"], n: bigint): Posting[] {
  return n === 0n ? [] : [{ accountId, side, cents: n.toString() }];
}
function ownerAccount(bookId: string, ownerId: string, kind: "equity" | "loan" | "due"): Account {
  return {
    id: `${bookId}.o.${ownerId}.${kind}`,
    bookId,
    name: `Owner ${kind}: ${ownerId}`,
    kind: kind === "equity" ? "equity" : "liability",
  };
}
function dueAccounts(payer: string, beneficiary: string): [Account, Account] {
  if (payer === "household")
    return [
      {
        id: `household.due.${beneficiary}`,
        bookId: payer,
        name: `Due from ${beneficiary}`,
        kind: "asset",
      },
      {
        id: `${beneficiary}.owner-due`,
        bookId: beneficiary,
        name: "Owed to household",
        kind: "liability",
      },
    ];
  return [
    {
      id: `${payer}.due-from.${beneficiary}`,
      bookId: payer,
      name: `Due from ${beneficiary}`,
      kind: "asset",
    },
    {
      id: `${beneficiary}.due-to.${payer}`,
      bookId: beneficiary,
      name: `Due to ${payer}`,
      kind: "liability",
    },
  ];
}
function entry(
  event: PortfolioEvent,
  bookId: string,
  date: string,
  memo: string,
  postings: Posting[],
): Entry {
  return {
    id: `${event.id}.${bookId}`,
    bookId,
    date,
    memo,
    linkId: event.id,
    kind: "portfolio",
    postings,
  };
}
export function portfolioAccounts(state: State): Account[] {
  const accounts = new Map<string, Account>();
  for (const event of state.portfolioEvents) {
    if (event.type === "owner-movement") {
      const m = event.value;
      for (const kind of ["equity", "loan", "due"] as const) {
        const a = ownerAccount(m.bookId, m.ownerId, kind);
        accounts.set(a.id, a);
      }
      if (m.householdAccountId && m.kind.startsWith("loan")) {
        const a: Account = {
          id: `household.loan.${m.bookId}.${m.ownerId}`,
          bookId: "household",
          name: `Owner loan to ${m.bookId}: ${m.ownerId}`,
          kind: "asset",
        };
        accounts.set(a.id, a);
      }
    }
    if (event.type === "shared-expense") {
      const e = event.value,
        payer = state.accounts.find((a) => a.id === e.fundingAccountId)?.bookId;
      check(payer, "Shared expense funding account is missing.");
      for (const s of e.allocations)
        if (s.bookId !== payer) for (const a of dueAccounts(payer, s.bookId)) accounts.set(a.id, a);
    }
    if (event.type === "settlement") {
      const s = event.value;
      accounts.set(`${s.bookId}.settlement-reserve`, {
        id: `${s.bookId}.settlement-reserve`,
        bookId: s.bookId,
        name: "Processor reserves held",
        kind: "asset",
      });
    }
  }
  return [...accounts.values()].filter(
    (a) => !(a.id.startsWith("household.due.") || a.id.endsWith(".owner-due")),
  );
}
export function portfolioEntries(
  state: State,
  event: PortfolioEvent,
  ctx?: PortfolioValidationContext,
): Entry[] {
  if (event.type === "owner-movement") {
    const m = event.value,
      n = parseMoney(m.amount),
      inflow = m.kind === "contribution" || m.kind === "loan-in",
      paid = m.kind === "expense-paid";
    const kind = m.kind.startsWith("loan")
      ? "loan"
      : m.kind === "reimbursement" || paid
        ? "due"
        : "equity";
    const owner = ownerAccount(m.bookId, m.ownerId, kind).id;
    const result = [
      entry(
        event,
        m.bookId,
        m.date,
        m.memo || `${m.kind}: ${m.ownerId}`,
        paid
          ? [...post(`${m.bookId}.expense`, "debit", n), ...post(owner, "credit", n)]
          : [
              ...post(m.accountId, inflow ? "debit" : "credit", n),
              ...post(owner, inflow ? "credit" : "debit", n),
            ],
      ),
    ];
    if (m.householdAccountId)
      result.push(
        entry(event, "household", m.date, m.memo || `${m.kind}: ${m.ownerId}`, [
          ...post(m.householdAccountId, inflow ? "credit" : "debit", n),
          ...post(
            m.kind.startsWith("loan")
              ? `household.loan.${m.bookId}.${m.ownerId}`
              : "household.equity",
            inflow ? "debit" : "credit",
            n,
          ),
        ]),
      );
    return result;
  }
  if (event.type === "shared-expense") {
    const e = event.value,
      payer = ctxPaymentAccount(state, ctx, e.fundingAccountId).bookId;
    const posts: Posting[] = [];
    const entries: Entry[] = [];
    for (const s of e.allocations) {
      const n = parseMoney(s.amount);
      if (s.bookId === payer) posts.push(...post(`${payer}.expense`, "debit", n));
      else {
        const [from, to] = dueAccounts(payer, s.bookId);
        posts.push(...post(from.id, "debit", n));
        entries.push(
          entry(event, s.bookId, e.date, e.payee, [
            ...post(`${s.bookId}.expense`, "debit", n),
            ...post(to.id, "credit", n),
          ]),
        );
      }
    }
    posts.push(...post(e.fundingAccountId, "credit", parseMoney(e.total)));
    return [entry(event, payer, e.date, e.payee, posts), ...entries];
  }
  if (event.type === "interbook-payment") {
    const p = event.value,
      e = ctx
        ? ctx.expenses.get(p.expenseId)!
        : portfolioData(state).expenses.find((e) => e.id === p.expenseId)!;
    const payer = ctxPaymentAccount(state, ctx, e.fundingAccountId).bookId,
      [from, to] = dueAccounts(payer, p.bookId),
      n = parseMoney(p.amount);
    return [
      entry(event, p.bookId, p.date, p.memo || "Shared expense repayment", [
        ...post(to.id, "debit", n),
        ...post(p.fromAccountId, "credit", n),
      ]),
      entry(event, payer, p.date, p.memo || "Shared expense repayment", [
        ...post(p.toAccountId, "debit", n),
        ...post(from.id, "credit", n),
      ]),
    ];
  }
  if (event.type === "settlement") {
    const s = event.value;
    return [
      entry(event, s.bookId, s.date, s.payer, [
        ...post(s.accountId, "debit", parseMoney(s.net)),
        ...post(`${s.bookId}.income`, "debit", parseMoney(s.refunds)),
        ...post(`${s.bookId}.expense`, "debit", parseMoney(s.fees)),
        ...post(`${s.bookId}.settlement-reserve`, "debit", parseMoney(s.reserveHeld)),
        ...post(`${s.bookId}.settlement-reserve`, "credit", parseMoney(s.reserveReleased)),
        ...post(`${s.bookId}.income`, "credit", parseMoney(s.gross)),
      ]),
    ];
  }
  return [];
}
function balance(state: State, accountId: string, through: string) {
  const a = state.accounts.find((a) => a.id === accountId);
  if (!a) return 0n;
  const sign = a.kind === "liability" || a.kind === "equity" || a.kind === "income" ? -1n : 1n;
  let total = 0n;
  for (const e of state.entries) {
    if (e.date > through) continue;
    for (const p of e.postings) {
      if (p.accountId === accountId)
        total += BigInt(p.cents) * (p.side === "debit" ? 1n : -1n) * sign;
    }
  }
  return total;
}
function isTrackedPortfolioAccount(accountId: string): boolean {
  return (
    accountId.endsWith(".loan") ||
    accountId.endsWith(".due") ||
    accountId.endsWith(".settlement-reserve") ||
    accountId.startsWith("household.loan.")
  );
}
function recordEventInCtx(ctx: PortfolioValidationContext, event: PortfolioEvent) {
  ctx.idToType.set(event.value.id, event.type);
  switch (event.type) {
    case "owner":
      ctx.owners.set(event.value.id, event.value);
      break;
    case "ownership": {
      ctx.ownershipById.set(event.value.id, event.value);
      let list = ctx.ownershipByBook.get(event.value.bookId);
      if (!list) {
        list = [];
        ctx.ownershipByBook.set(event.value.bookId, list);
      }
      list.push(event.value);
      break;
    }
    case "owner-movement":
      ctx.ownerHasMovements.add(event.value.ownerId);
      break;
    case "shared-expense":
      ctx.expenses.set(event.value.id, event.value);
      break;
    case "interbook-payment": {
      const key = `${event.value.expenseId}\0${event.value.bookId}`;
      let list = ctx.paymentsByExpenseBook.get(key);
      if (!list) {
        list = [];
        ctx.paymentsByExpenseBook.set(key, list);
      }
      list.push(event.value);
      break;
    }
    case "settlement":
      ctx.settlements.set(event.value.id, event.value);
      break;
    case "invoice":
      ctx.invoices.set(event.value.id, event.value);
      break;
    case "invoice-payment": {
      let byInv = ctx.invoicePaymentsByInvoice.get(event.value.invoiceId);
      if (!byInv) {
        byInv = [];
        ctx.invoicePaymentsByInvoice.set(event.value.invoiceId, byInv);
      }
      byInv.push(event.value);
      let byRec = ctx.invoicePaymentsByReceipt.get(event.value.transactionId);
      if (!byRec) {
        byRec = [];
        ctx.invoicePaymentsByReceipt.set(event.value.transactionId, byRec);
      }
      byRec.push(event.value);
      break;
    }
    case "paycheck": {
      const prev = ctx.paychecks.get(event.value.id);
      if (prev && !prev.voided && prev.transactionId) {
        ctx.activePaychecksByTx.get(prev.transactionId)?.delete(prev.id);
      }
      ctx.paychecks.set(event.value.id, event.value);
      if (!event.value.voided && event.value.transactionId) {
        let set = ctx.activePaychecksByTx.get(event.value.transactionId);
        if (!set) {
          set = new Set();
          ctx.activePaychecksByTx.set(event.value.transactionId, set);
        }
        set.add(event.value.id);
      }
      break;
    }
  }
}
export function applyPortfolio(
  state: State,
  operationId: string,
  payload: Record<string, unknown>,
) {
  const kind = payload.kind as keyof PortfolioValues;
  validatePortfolioValue(state, kind, payload.value, operationId);
  const event = {
    id: operationId,
    type: kind,
    value: payload.value,
  } as PortfolioEvent;
  state.portfolioEvents.push(event);
  for (const a of portfolioAccounts(state))
    if (!state.accounts.some((b) => b.id === a.id)) state.accounts.push(a);
  state.entries.push(...portfolioEntries(state, event));
}
export function validatePortfolio(state: State): Entry[] {
  if (!state.portfolioEvents.length) return [];
  const order = new Map(state.operations.map((o, i) => [o.id, i]));
  let last = -1;
  const replay: State = {
    ...state,
    portfolioEvents: [],
    entries: [],
    voids: [],
    financeEvents: [],
    workspaceChanges: [],
    books: [],
    accounts: [],
  };
  const expected: Entry[] = [];
  const entriesByOperation = new Map<string, Entry[]>();
  for (const e of state.entries) {
    if (e.kind === "opening") replay.entries.push(e);
    else {
      const group = entriesByOperation.get(e.linkId) ?? [];
      group.push(e);
      entriesByOperation.set(e.linkId, group);
    }
  }
  let replayIndex = 0;
  const voidsByOp = new Map(state.voids.map((v) => [v.id, v]));
  const financeByOp = new Map(state.financeEvents.map((e) => [e.id, e]));
  const workspaceByOp = new Map(state.workspaceChanges.map((c) => [c.id, c]));
  const bookCreations = new Map(
    state.workspaceChanges
      .filter((c) => c.type === "book")
      .map((c) => [c.value.id, order.get(c.id)!]),
  );
  const accountCreations = new Map(
    state.accountChanges
      .filter((c) => c.type === "create")
      .map((c) => [c.accountId, order.get(c.id)!]),
  );
  const booksByCreationOp = new Map<number, typeof state.books>();
  for (const b of state.books) {
    const createdAt = bookCreations.get(b.id);
    if (createdAt === undefined) replay.books.push(b);
    else {
      const list = booksByCreationOp.get(createdAt) ?? [];
      list.push(b);
      booksByCreationOp.set(createdAt, list);
    }
  }
  const accountsByReadyOp = new Map<number, typeof state.accounts>();
  for (const a of state.accounts) {
    const bookAt = bookCreations.get(a.bookId);
    const accountAt = accountCreations.get(a.id);
    const readyAt =
      bookAt !== undefined && accountAt !== undefined
        ? Math.max(bookAt, accountAt)
        : (bookAt ?? accountAt);
    if (readyAt === undefined) replay.accounts.push(a);
    else {
      const list = accountsByReadyOp.get(readyAt) ?? [];
      list.push(a);
      accountsByReadyOp.set(readyAt, list);
    }
  }
  const booksById = new Map<string, State["books"][number]>();
  for (const b of replay.books) booksById.set(b.id, b);
  const accountsById = new Map<string, Account>();
  for (const a of replay.accounts) accountsById.set(a.id, a);
  const trackedPostings = new Map<string, { date: string; debit: bigint }[]>();
  const indexEntryPostings = (e: Entry) => {
    for (const p of e.postings) {
      if (!isTrackedPortfolioAccount(p.accountId)) continue;
      let list = trackedPostings.get(p.accountId);
      if (!list) {
        list = [];
        trackedPostings.set(p.accountId, list);
      }
      list.push({ date: e.date, debit: BigInt(p.cents) * (p.side === "debit" ? 1n : -1n) });
    }
  };
  for (const e of replay.entries) indexEntryPostings(e);
  let wsDirty = true;
  let cachedWs: ReturnType<typeof workspaceData> | undefined;
  const ctx: PortfolioValidationContext = {
    idToType: new Map(),
    owners: new Map(),
    ownershipById: new Map(),
    ownershipByBook: new Map(),
    ownerHasMovements: new Set(),
    expenses: new Map(),
    paymentsByExpenseBook: new Map(),
    settlements: new Map(),
    invoices: new Map(),
    invoicePaymentsByInvoice: new Map(),
    invoicePaymentsByReceipt: new Map(),
    paychecks: new Map(),
    activePaychecksByTx: new Map(),
    voided: new Set(),
    booksById,
    accountsById,
    incomesById: new Map(state.incomes.map((i) => [i.id, i])),
    householdTxById: new Map(state.householdTransactions.map((t) => [t.id, t])),
    trackedPostings,
    getWorkspaceData() {
      if (wsDirty || !cachedWs) {
        cachedWs = workspaceData(replay);
        wsDirty = false;
      }
      return cachedWs;
    },
  };
  for (const event of state.portfolioEvents) {
    object(event);
    id(event.id);
    const index = order.get(event.id);
    check(index !== undefined && index > last, "Invalid portfolio event order.");
    last = index;
    // Reconstruct balances and history incrementally from earlier operations only.
    while (replayIndex < index) {
      const opId = state.operations[replayIndex]!.id;
      const v = voidsByOp.get(opId);
      if (v) {
        replay.voids.push(v);
        ctx.voided.add(v.targetId);
      }
      const f = financeByOp.get(opId);
      if (f) replay.financeEvents.push(f);
      const w = workspaceByOp.get(opId);
      if (w) {
        replay.workspaceChanges.push(w);
        wsDirty = true;
      }
      const addedBooks = booksByCreationOp.get(replayIndex);
      if (addedBooks) {
        for (const b of addedBooks) {
          replay.books.push(b);
          booksById.set(b.id, b);
        }
      }
      const addedAccounts = accountsByReadyOp.get(replayIndex);
      if (addedAccounts) {
        for (const a of addedAccounts) {
          replay.accounts.push(a);
          accountsById.set(a.id, a);
        }
      }
      const addedEntries = entriesByOperation.get(opId);
      if (addedEntries) {
        for (const e of addedEntries) {
          replay.entries.push(e);
          indexEntryPostings(e);
        }
      }
      replayIndex++;
    }
    if (
      event.type === "invoice-payment" ||
      (event.type === "paycheck" && event.value.transactionId)
    ) {
      check(
        order.has(event.value.transactionId) && order.get(event.value.transactionId)! < index,
        "A payment link must follow its recorded income.",
      );
    }
    validatePortfolioValue(replay, event.type, event.value, event.id, ctx);
    check(
      state.operations[index]!.fingerprint ===
        canonical({ type: "portfolio-change", payload: { kind: event.type, value: event.value } }),
      "Portfolio history fingerprint does not match its records.",
    );
    replay.portfolioEvents.push(event);
    recordEventInCtx(ctx, event);
    expected.push(...portfolioEntries(replay, event, ctx));
  }
  if (state.voids.length) {
    const sharedExpenses = new Map<string, PortfolioEvent>();
    for (const e of state.portfolioEvents)
      if (e.type === "shared-expense") sharedExpenses.set(e.value.id, e);
    if (sharedExpenses.size) {
      const voidsByTarget = new Map(state.voids.map((v) => [v.targetId, v]));
      const paymentsByExpense = new Map<string, InterbookPayment[]>();
      for (const p of portfolioData(state).payments) {
        const list = paymentsByExpense.get(p.expenseId) ?? [];
        list.push(p);
        paymentsByExpense.set(p.expenseId, list);
      }
      for (const v of state.voids) {
        const e = sharedExpenses.get(v.targetId);
        if (!e) continue;
        check(
          (paymentsByExpense.get(e.id) ?? []).every((p) => {
            const reversal = voidsByTarget.get(p.id);
            return reversal && order.get(reversal.id)! < order.get(v.id)!;
          }),
          "Void all shared-expense repayments before voiding the expense.",
        );
      }
    }
  }
  validateTrackedBalances(state, entriesByOperation);
  return expected;
}
// Group by operation so paired book entries are checked atomically, including reversals.
// Only revisit date histories for touched accounts; unrelated accounts need no work.
function validateTrackedBalances(state: State, entries: Map<string, Entry[]>) {
  const accounts = new Map(
    portfolioAccounts(state)
      .filter(
        (a) =>
          a.id.endsWith(".loan") ||
          a.id.endsWith(".due") ||
          a.id.endsWith(".settlement-reserve") ||
          a.id.startsWith("household.loan."),
      )
      .map((a) => [a.id, a]),
  );
  const mirrors = new Map<string, string>();
  for (const e of state.portfolioEvents)
    if (e.type === "owner-movement" && e.value.kind.startsWith("loan")) {
      const m = e.value,
        loan = ownerAccount(m.bookId, m.ownerId, "loan").id,
        mirror = `household.loan.${m.bookId}.${m.ownerId}`;
      mirrors.set(loan, mirror);
      mirrors.set(mirror, loan);
    }
  const histories = new Map<string, Map<string, bigint>>();
  const maxDates = new Map<string, string>();
  const totals = new Map<string, bigint>();
  for (const { id: operationId } of state.operations) {
    const opEntries = entries.get(operationId);
    if (!opEntries) continue;
    const touched = new Map<string, { minDate: string; maxDate: string }>();
    for (const e of opEntries)
      for (const p of e.postings) {
        const account = accounts.get(p.accountId);
        if (!account) continue;
        let dates = histories.get(account.id);
        if (!dates) {
          dates = new Map<string, bigint>();
          histories.set(account.id, dates);
        }
        const sign = account.kind === "liability" ? -1n : 1n;
        const delta = BigInt(p.cents) * (p.side === "debit" ? 1n : -1n) * sign;
        dates.set(e.date, (dates.get(e.date) ?? 0n) + delta);
        totals.set(account.id, (totals.get(account.id) ?? 0n) + delta);
        const span = touched.get(account.id);
        if (!span) touched.set(account.id, { minDate: e.date, maxDate: e.date });
        else {
          if (e.date < span.minDate) span.minDate = e.date;
          if (e.date > span.maxDate) span.maxDate = e.date;
        }
      }
    for (const [accountId, span] of touched) {
      const mirrorId = mirrors.get(accountId);
      const prevMax = maxDates.get(accountId) ?? "";
      const mirrorPrevMax = mirrorId ? (maxDates.get(mirrorId) ?? "") : "";
      const mirrorSpan = mirrorId ? touched.get(mirrorId) : undefined;
      const monotonic =
        span.minDate === span.maxDate &&
        span.minDate >= prevMax &&
        (!mirrorId ||
          (span.minDate >= mirrorPrevMax &&
            (!mirrorSpan ||
              (mirrorSpan.minDate === mirrorSpan.maxDate && mirrorSpan.minDate === span.minDate))));
      if (monotonic) {
        const total = totals.get(accountId) ?? 0n;
        check(
          total >= 0n,
          "Reversal or date would overdraw an owner debt or processor reserve. Correct its dependent payments first.",
        );
        if (mirrorId) {
          const other = totals.get(mirrorId) ?? 0n;
          const mirrored = accountId.startsWith("household.loan.") ? total : other,
            owed = accountId.startsWith("household.loan.") ? other : total;
          check(
            mirrored === 0n || mirrored === owed,
            "Keep the owner loan repayment route consistent with its funding, or correct dependent payments first.",
          );
        }
        maxDates.set(accountId, span.maxDate);
        continue;
      }
      const dates = histories.get(accountId)!,
        paired = mirrorId ? histories.get(mirrorId) : undefined;
      let total = 0n,
        other = 0n,
        seenMax = "";
      const allDates = paired
        ? [...new Set([...dates.keys(), ...paired.keys()])].sort()
        : [...dates.keys()].sort();
      for (const date of allDates) {
        if (dates.has(date) && date > seenMax) seenMax = date;
        total += dates.get(date) ?? 0n;
        other += paired?.get(date) ?? 0n;
        check(
          total >= 0n,
          "Reversal or date would overdraw an owner debt or processor reserve. Correct its dependent payments first.",
        );
        if (mirrorId) {
          const mirrored = accountId.startsWith("household.loan.") ? total : other,
            owed = accountId.startsWith("household.loan.") ? other : total;
          check(
            mirrored === 0n || mirrored === owed,
            "Keep the owner loan repayment route consistent with its funding, or correct dependent payments first.",
          );
        }
      }
      maxDates.set(accountId, seenMax);
    }
  }
}
// Check only bounded integer input at API boundaries; forecast helpers work in exact cents.
export function forecastHorizon(value: number) {
  return integer(value, 1, 3660);
}

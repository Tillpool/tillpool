import type { State } from "./domain.js";
import type { FinanceEvent, FinanceModule, FinanceValidationContext } from "./finance-types.js";
import { parseMoney } from "./money.js";
import { transactionRecords, type TransactionRecord } from "./transactions.js";
import {
  check,
  cents,
  dayNumber,
  exactFields,
  id,
  integer,
  text,
  validDate,
} from "./validation.js";
import { wealthData, type DebtDefinition } from "./wealth-finance.js";
import { nextOccurrence, workspaceData, type RecurringPayment } from "./workspace.js";

export interface CategoryBudget {
  id: string;
  bookId: string;
  category: string;
  startMonth: string;
  monthlyCents: string;
  rollover: "none" | "positive" | "signed";
  archived: boolean;
  notes: string;
}
export interface AnnualFunding {
  id: string;
  bookId: string;
  name: string;
  year: number;
  annualCents: string;
  months: string[];
  archived: boolean;
  notes: string;
}
export interface IncomeSmoothing {
  id: string;
  bookId: string;
  startMonth: string;
  monthlyCents: string;
  bufferCents: string;
  archived: boolean;
  notes: string;
}
export interface RecurringMetadata {
  /** Same stable ID as the existing recurring template. */
  id: string;
  renewalDate: string;
  cancelBy: string;
  expectedCents: string | null;
  notes: string;
}
export interface RecurringLink {
  id: string;
  templateId: string;
  dueDate: string;
  /** Empty means explicitly unlinked. Earlier links remain in history. */
  transactionId: string;
  /** Expected amount captured when the occurrence is first linked. */
  expectedCents: string;
}
export interface PlanningValues {
  "category-budget": CategoryBudget;
  "annual-funding": AnnualFunding;
  "income-smoothing": IncomeSmoothing;
  "recurring-metadata": RecurringMetadata;
  "recurring-link": RecurringLink;
}
export type PlanningKind = keyof PlanningValues;
const KINDS: PlanningKind[] = [
  "category-budget",
  "annual-funding",
  "income-smoothing",
  "recurring-metadata",
  "recurring-link",
];
function fields(value: unknown, keys: string[]) {
  return exactFields(value, keys, "Invalid planning fields.");
}
function bool(v: unknown): boolean {
  check(typeof v === "boolean", "Use an explicit archive status.");
  return v;
}
export function planningMonth(v: unknown): string {
  const s = text(v, "Month", 7);
  check(
    /^\d{4}-(0[1-9]|1[0-2])$/.test(s) && s >= "1900-01" && s <= "9999-12",
    "Use a month from 1900 onward.",
  );
  return s;
}
function parse<K extends PlanningKind>(kind: K, value: unknown): PlanningValues[K];
function parse(kind: PlanningKind, value: unknown): PlanningValues[PlanningKind] {
  if (kind === "recurring-link") {
    const v = fields(value, ["id", "templateId", "dueDate", "transactionId", "expectedCents"]);
    return {
      id: id(v.id),
      templateId: id(v.templateId),
      dueDate: validDate(v.dueDate),
      transactionId: v.transactionId === "" ? "" : id(v.transactionId),
      expectedCents: cents(v.expectedCents, true),
    };
  }
  if (kind === "recurring-metadata") {
    const v = fields(value, ["id", "renewalDate", "cancelBy", "expectedCents", "notes"]);
    const renewalDate = v.renewalDate === "" ? "" : validDate(v.renewalDate);
    const cancelBy = v.cancelBy === "" ? "" : validDate(v.cancelBy);
    check(
      !renewalDate || !cancelBy || cancelBy <= renewalDate,
      "Cancellation deadline must be on or before renewal.",
    );
    return {
      id: id(v.id),
      renewalDate,
      cancelBy,
      expectedCents: v.expectedCents === null ? null : cents(v.expectedCents, true),
      notes: text(v.notes, "Notes", 1000, true),
    };
  }
  if (kind === "annual-funding") {
    const v = fields(value, [
      "id",
      "bookId",
      "name",
      "year",
      "annualCents",
      "months",
      "archived",
      "notes",
    ]);
    const annualCents = cents(v.annualCents, true);
    check(
      Array.isArray(v.months) && v.months.length === 12,
      "Enter all twelve monthly funding amounts.",
    );
    const months = Array.from(v.months, (n) => cents(n));
    check(
      months.reduce((sum, n) => sum + BigInt(n), 0n) === BigInt(annualCents),
      "Monthly funding must equal the annual target exactly.",
    );
    return {
      id: id(v.id),
      bookId: id(v.bookId),
      name: text(v.name, "Funding name"),
      year: integer(v.year, 1900, 9999),
      annualCents,
      months,
      archived: bool(v.archived),
      notes: text(v.notes, "Notes", 1000, true),
    };
  }
  if (kind === "category-budget") {
    const v = fields(value, [
      "id",
      "bookId",
      "category",
      "startMonth",
      "monthlyCents",
      "rollover",
      "archived",
      "notes",
    ]);
    check(
      v.rollover === "none" || v.rollover === "positive" || v.rollover === "signed",
      "Choose a rollover policy.",
    );
    return {
      id: id(v.id),
      bookId: id(v.bookId),
      category: text(v.category, "Category"),
      startMonth: planningMonth(v.startMonth),
      monthlyCents: cents(v.monthlyCents),
      rollover: v.rollover,
      archived: bool(v.archived),
      notes: text(v.notes, "Notes", 1000, true),
    };
  }
  const v = fields(value, [
    "id",
    "bookId",
    "startMonth",
    "monthlyCents",
    "bufferCents",
    "archived",
    "notes",
  ]);
  return {
    id: id(v.id),
    bookId: id(v.bookId),
    startMonth: planningMonth(v.startMonth),
    monthlyCents: cents(v.monthlyCents),
    bufferCents: cents(v.bufferCents),
    archived: bool(v.archived),
    notes: text(v.notes, "Notes", 1000, true),
  };
}
export function planningRows<K extends PlanningKind>(
  state: Pick<State, "financeEvents">,
  kind: K,
): PlanningValues[K][] {
  const rows = new Map<string, PlanningValues[K]>();
  for (const e of state.financeEvents)
    if (e.type === kind) {
      const v = e.value as unknown as PlanningValues[K];
      rows.set(v.id, v);
    }
  return [...rows.values()];
}
export function planningVersion(
  state: Pick<State, "financeEvents">,
  kind: PlanningKind,
  target: string,
): string | null {
  for (let i = state.financeEvents.length - 1; i >= 0; i--) {
    const e = state.financeEvents[i]!;
    if (e.type === kind && e.value.id === target) return e.id;
  }
  return null;
}
/** Signed expense impact, classified by the actual allocation for this book.
 * Refund records are expenses too: expense credits reduce spend on the refund date.
 * Reversals are excluded alongside their voided sources, never counted twice.
 */
export function categorySpend(
  state: State,
  bookId: string,
  category: string,
  month: string,
  records = transactionRecords(state),
): bigint {
  planningMonth(month);
  return categoryExpenseMonth(state, bookId, category, month, records);
}
/** Calendar-month category actuals; unlike a budget definition, dates may precede 1900. */
export function categoryExpenseMonth(
  state: State,
  bookId: string,
  category: string,
  month: string,
  records = transactionRecords(state),
): bigint {
  validDate(`${month}-01`);
  const expenseAccounts = new Set(
    state.accounts.filter((a) => a.bookId === bookId && a.kind === "expense").map((a) => a.id),
  );
  const purchases = new Map(state.purchases.map((p) => [p.id, p]));
  const sources = new Set(
    records
      .filter(
        (r) =>
          !r.voided &&
          r.type === "expense" &&
          (purchases.has(r.id)
            ? (bookId === "household" &&
                BigInt(purchases.get(r.id)!.personalCents) > 0n &&
                category === "Other personal expense") ||
              (purchases.get(r.id)!.bookId === bookId && purchases.get(r.id)!.category === category)
            : r.categoryAllocations
              ? r.categoryAllocations.some((a) => a.bookId === bookId && a.category === category)
              : r.category === category),
      )
      .map((r) => r.id),
  );
  return state.entries
    .filter(
      (e) =>
        e.kind !== "void" &&
        e.bookId === bookId &&
        e.date.startsWith(`${month}-`) &&
        sources.has(e.linkId),
    )
    .reduce(
      (sum, e) =>
        sum +
        e.postings.reduce(
          (n, p) =>
            n +
            (expenseAccounts.has(p.accountId)
              ? BigInt(p.cents) * (p.side === "debit" ? 1n : -1n)
              : 0n),
          0n,
        ),
      0n,
    );
}
function monthNumber(month: string) {
  return Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1;
}
function budgetResultFromMonthlySpend(
  budget: CategoryBudget,
  month: string,
  monthlySpend: Map<string, bigint> | undefined,
) {
  const active = month >= budget.startMonth;
  let carry = 0n;
  // Visit only months with spending; skip empty runs arithmetically (also bounds recovery work).
  if (active && budget.rollover !== "none") {
    const start = monthNumber(budget.startMonth),
      end = monthNumber(month),
      target = BigInt(budget.monthlyCents);
    const months = monthlySpend
      ? [...monthlySpend.keys()].filter((m) => m >= budget.startMonth && m < month).sort()
      : [];
    let cursor = start;
    for (const m of months) {
      const index = monthNumber(m);
      carry += BigInt(index - cursor) * target;
      carry += target - (monthlySpend!.get(m) ?? 0n);
      if (budget.rollover === "positive" && carry < 0n) carry = 0n;
      cursor = index + 1;
    }
    carry += BigInt(end - cursor) * target;
  }
  const target = active ? BigInt(budget.monthlyCents) : 0n;
  const spent = monthlySpend?.get(month) ?? 0n;
  return {
    active,
    target,
    carry,
    available: target + carry,
    spent,
    remaining: target + carry - spent,
  };
}
/** Evaluate multiple category budgets for one month in a single ledger pass. */
export function budgetMonths(
  state: State,
  budgets: readonly CategoryBudget[],
  month: string,
  records = transactionRecords(state),
) {
  planningMonth(month);
  if (!budgets.length) return [];
  const bookIds = new Set(budgets.map((b) => b.bookId));
  const expenseAccountsByBook = new Map<string, Set<string>>();
  for (const a of state.accounts) {
    if (a.kind !== "expense" || !bookIds.has(a.bookId)) continue;
    let set = expenseAccountsByBook.get(a.bookId);
    if (!set) {
      set = new Set<string>();
      expenseAccountsByBook.set(a.bookId, set);
    }
    set.add(a.id);
  }
  const budgetKeys = new Set(budgets.map((b) => `${b.bookId}\0${b.category}`));
  const purchases = new Map(state.purchases.map((p) => [p.id, p]));
  // Map each relevant transaction linkId to the `${bookId}\0${category}` keys it contributes to.
  const keysByLink = new Map<string, string[]>();
  for (const r of records) {
    if (r.voided || r.type !== "expense") continue;
    const p = purchases.get(r.id);
    if (p) {
      let keys: string[] | undefined;
      if (BigInt(p.personalCents) > 0n) {
        const k = "household\0Other personal expense";
        if (budgetKeys.has(k)) {
          keys = [k];
        }
      }
      const bk = `${p.bookId}\0${p.category}`;
      if (budgetKeys.has(bk)) {
        if (!keys) keys = [bk];
        else if (!keys.includes(bk)) keys.push(bk);
      }
      if (keys) keysByLink.set(r.id, keys);
    } else if (r.categoryAllocations) {
      let keys: string[] | undefined;
      for (const a of r.categoryAllocations) {
        const k = `${a.bookId}\0${a.category}`;
        if (!budgetKeys.has(k)) continue;
        if (!keys) keys = [k];
        else if (!keys.includes(k)) keys.push(k);
      }
      if (keys) keysByLink.set(r.id, keys);
    } else {
      let keys: string[] | undefined;
      for (const bId of r.bookIds) {
        const k = `${bId}\0${r.category}`;
        if (!budgetKeys.has(k)) continue;
        if (!keys) keys = [k];
        else if (!keys.includes(k)) keys.push(k);
      }
      if (keys) keysByLink.set(r.id, keys);
    }
  }
  const spendByKey = new Map<string, Map<string, bigint>>();
  for (const e of state.entries) {
    if (e.kind === "void") continue;
    const keys = keysByLink.get(e.linkId);
    if (!keys) continue;
    const expAccounts = expenseAccountsByBook.get(e.bookId);
    if (!expAccounts) continue;
    const m = e.date.slice(0, 7);
    if (m > month) continue;
    let delta = 0n;
    for (const p of e.postings)
      if (expAccounts.has(p.accountId)) delta += BigInt(p.cents) * (p.side === "debit" ? 1n : -1n);
    if (delta === 0n) continue;
    const prefix = `${e.bookId}\0`;
    for (const k of keys) {
      if (!k.startsWith(prefix)) continue;
      let byMonth = spendByKey.get(k);
      if (!byMonth) {
        byMonth = new Map<string, bigint>();
        spendByKey.set(k, byMonth);
      }
      byMonth.set(m, (byMonth.get(m) ?? 0n) + delta);
    }
  }
  return budgets.map((budget) => ({
    budget,
    ...budgetResultFromMonthlySpend(
      budget,
      month,
      spendByKey.get(`${budget.bookId}\0${budget.category}`),
    ),
  }));
}
export function budgetMonth(
  state: State,
  budget: CategoryBudget,
  month: string,
  records = transactionRecords(state),
) {
  const { budget: _budget, ...result } = budgetMonths(state, [budget], month, records)[0]!;
  return result;
}
/** Twelve exact-cent planning allocations, with the remainder in the first months. */
export function spreadAnnual(annualCents: string): string[] {
  const n = BigInt(cents(annualCents));
  return Array.from({ length: 12 }, (_, i) =>
    (n / 12n + (BigInt(i) < n % 12n ? 1n : 0n)).toString(),
  );
}
export function actualIncome(state: State, bookId: string, month: string): bigint {
  planningMonth(month);
  const accounts = new Set(
    state.accounts.filter((a) => a.bookId === bookId && a.kind === "income").map((a) => a.id),
  );
  let total = 0n;
  const prefix = `${month}-`;
  for (const e of state.entries) {
    if (e.bookId !== bookId || !e.date.startsWith(prefix)) continue;
    for (const p of e.postings)
      if (accounts.has(p.accountId)) total += BigInt(p.cents) * (p.side === "credit" ? 1n : -1n);
  }
  return total;
}
export function recurringExpected(
  state: State,
  template: RecurringPayment,
  metadata?: Map<string, RecurringMetadata>,
): string {
  const expected = metadata
    ? metadata.get(template.id)?.expectedCents
    : planningRows(state, "recurring-metadata").find((m) => m.id === template.id)?.expectedCents;
  return expected ?? parseMoney(template.amount).toString();
}
const normalized = (s: string) => s.trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US");
/** A lender may service several loans. Only a confirmed payment identifies one. */
export function recurringDebts(template: RecurringPayment, debts: DebtDefinition[]) {
  if (template.bookId !== "household" || template.kind !== "other") return [];
  const payee = normalized(template.payee);
  return debts.filter((d) => normalized(d.name) === payee || normalized(d.lender) === payee);
}

function paymentImpact(
  state: State,
  record: TransactionRecord,
  template: RecurringPayment,
): bigint {
  return state.entries
    .filter((e) => e.kind !== "void" && e.linkId === record.id && e.bookId === template.bookId)
    .reduce(
      (sum, e) =>
        sum +
        e.postings.reduce(
          (n, p) =>
            n +
            (p.accountId === template.accountId
              ? BigInt(p.cents) * ((p.side === "debit") === (template.kind === "income") ? 1n : -1n)
              : 0n),
          0n,
        ),
      0n,
    );
}
function compatible(
  state: State,
  record: TransactionRecord,
  template: RecurringPayment,
  dueDay: number,
  targetPayee: string,
  debtPayments: ReadonlySet<string>,
) {
  const days = Math.abs(dayNumber(record.date) - dueDay);
  return (
    !record.voided &&
    ((record.type === "repayment" && debtPayments.has(record.id)) ||
      ((template.kind === "income"
        ? record.type === "income" || record.type === "settlement"
        : record.type === "expense") &&
        normalized(record.description) === targetPayee)) &&
    record.bookIds.includes(template.bookId) &&
    record.accountIds.includes(template.accountId) &&
    days <= 14 &&
    BigInt(record.cents) > 0n &&
    paymentImpact(state, record, template) > 0n
  );
}
export function recurringMatches(
  state: State,
  recordsById?: ReadonlyMap<string, TransactionRecord>,
  linksInput?: readonly RecurringLink[],
) {
  const links = linksInput ?? planningRows(state, "recurring-link");
  if (!links.length) return [];
  const records = recordsById ?? new Map(transactionRecords(state).map((r) => [r.id, r]));
  return links.map((link) => {
    const record = records.get(link.transactionId);
    // Template edits do not rewrite an explicitly confirmed historical match.
    const source = record && !record.voided ? record : undefined;
    return {
      ...link,
      source,
      actual: source ? BigInt(source.cents) : null,
      difference: source ? BigInt(source.cents) - BigInt(link.expectedCents) : null,
    };
  });
}

export function followingOccurrence(template: RecurringPayment, date: string) {
  const next = nextOccurrence(date, template.frequency);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(next)) return undefined;
  check(next > date, "Recurring schedule must advance.");
  return next;
}

/** One dated view for payment reminders, estimates and entry preparation. */
export function recurringSchedule(state: State) {
  const links = recurringMatches(state);
  const byDate = new Map(links.map((m) => [`${m.templateId}/${m.dueDate}`, m]));
  const metadata = new Map(planningRows(state, "recurring-metadata").map((m) => [m.id, m]));
  function occurrence(template: RecurringPayment, date: string) {
    return byDate.get(`${template.id}/${date}`);
  }
  function expected(template: RecurringPayment, date: string) {
    return BigInt(
      occurrence(template, date)?.expectedCents ?? recurringExpected(state, template, metadata),
    );
  }
  function firstUnmatched(template: RecurringPayment) {
    let date: string | undefined = template.nextDate;
    while (date && occurrence(template, date)?.source) date = followingOccurrence(template, date);
    return date;
  }
  function review(template: RecurringPayment, asOf: string) {
    const matched = occurrence(template, template.nextDate)?.source;
    const unmatched = firstUnmatched(template);
    const active = template.status === "active";
    const due = active && unmatched && unmatched <= asOf ? unmatched : undefined;
    const advanceOnly = active && !due && !!matched && template.nextDate <= asOf;
    return { matched, unmatched, due, advanceOnly };
  }
  return { metadata, links, occurrence, expected, firstUnmatched, review };
}

export function recurringCandidates(
  state: State,
  template: RecurringPayment,
  dueDate: string,
  occurrenceId = "",
  recordsById?: ReadonlyMap<string, TransactionRecord>,
  linksInput?: readonly RecurringLink[],
) {
  validDate(dueDate);
  const allRecords = recordsById ? [...recordsById.values()] : transactionRecords(state);
  const byId = recordsById ?? new Map(allRecords.map((r) => [r.id, r]));
  const used = new Set(
    recurringMatches(state, byId, linksInput)
      .filter((m) => m.id !== occurrenceId && m.source)
      .map((m) => m.transactionId),
  );
  const debtPayments = new Set<string>();
  if (template.bookId === "household" && template.kind === "other") {
    const { debts, payments } = wealthData(state);
    const eligible = new Set(recurringDebts(template, debts).map((d) => d.id));
    for (const payment of payments)
      if (eligible.has(payment.debtId) && payment.accountId === template.accountId)
        debtPayments.add(payment.id);
  }
  const dueDay = dayNumber(dueDate);
  const targetPayee = normalized(template.payee);
  return allRecords
    .filter(
      (r) => !used.has(r.id) && compatible(state, r, template, dueDay, targetPayee, debtPayments),
    )
    .map((record) => ({ record, dist: Math.abs(dayNumber(record.date) - dueDay) }))
    .sort((a, b) => a.dist - b.dist || a.record.id.localeCompare(b.record.id))
    .map((entry) => entry.record);
}
/** Bounded generation for an explicit window; old saved occurrence dates remain inspectable. */
export function recurringDueDates(
  template: RecurringPayment,
  from: string,
  through: string,
): string[] {
  validDate(from);
  validDate(through);
  check(from <= through, "Choose an ordered date range.");
  const dates: string[] = [];
  let date = template.nextDate;
  // 1900–9999 weekly schedules fit below this bound; never silently truncate.
  for (let i = 0; date <= through; i++) {
    check(i < 500000, "Recurring schedule is too long.");
    if (date >= from) dates.push(date);
    const next = followingOccurrence(template, date);
    if (!next) break;
    date = next;
  }
  return dates;
}
function validate(state: State, event: FinanceEvent, ctx?: FinanceValidationContext) {
  check(KINDS.includes(event.type as PlanningKind), "Unknown planning change.");
  const kind = event.type as PlanningKind,
    value = parse(kind, event.value);
  if ("bookId" in value)
    check(
      ctx ? ctx.booksById.has(value.bookId) : state.books.some((b) => b.id === value.bookId),
      "Choose an existing book.",
    );
  const rowsOf = <K extends PlanningKind>(k: K): PlanningValues[K][] => {
    const map = ctx?.latestByKind.get(k);
    if (ctx) return map ? ([...map.values()] as unknown as PlanningValues[K][]) : [];
    return planningRows(state, k);
  };
  if (kind === "category-budget") {
    const v = value as CategoryBudget;
    check(
      !rowsOf(kind).some(
        (b) =>
          b.id !== v.id &&
          !b.archived &&
          !v.archived &&
          b.bookId === v.bookId &&
          b.category === v.category,
      ),
      "An active budget already exists for this book and category.",
    );
  }
  if (kind === "income-smoothing") {
    const v = value as IncomeSmoothing;
    check(
      !rowsOf(kind).some(
        (p) => p.id !== v.id && !p.archived && !v.archived && p.bookId === v.bookId,
      ),
      "An active smoothing target already exists for this book.",
    );
  }
  if (kind === "recurring-metadata")
    check(
      (ctx ? ctx.getWorkspaceData() : workspaceData(state)).recurring.some(
        (r) => r.id === value.id,
      ),
      "Recurring template no longer exists.",
    );
  if (kind !== "recurring-link") return;
  const link = value as RecurringLink;
  const links = rowsOf("recurring-link"),
    previous = ctx
      ? (ctx.latestByKind.get("recurring-link")?.get(link.id) as unknown as
          | RecurringLink
          | undefined)
      : links.find((l) => l.id === link.id);
  check(
    !links.some(
      (l) => l.id !== link.id && l.templateId === link.templateId && l.dueDate === link.dueDate,
    ),
    "This due occurrence already has a link record. Edit that record.",
  );
  if (previous)
    check(
      previous.templateId === link.templateId &&
        previous.dueDate === link.dueDate &&
        previous.expectedCents === link.expectedCents,
      "Keep the original occurrence and expected amount when unlinking or relinking.",
    );
  const template = (ctx ? ctx.getWorkspaceData() : workspaceData(state)).recurring.find(
    (r) => r.id === link.templateId,
  );
  check(template, "Choose an existing recurring template.");
  if (!previous) {
    check(template.status === "active", "Only active templates can create occurrences.");
    check(
      recurringDueDates(template, link.dueDate, link.dueDate).includes(link.dueDate),
      "Due date is not on this recurring schedule.",
    );
    const metaMap = ctx
      ? (ctx.latestByKind.get("recurring-metadata") as
          | ReadonlyMap<string, RecurringMetadata>
          | undefined)
      : undefined;
    check(
      link.expectedCents ===
        recurringExpected(state, template, metaMap ? new Map(metaMap) : undefined),
      "Expected amount changed. Review this occurrence again.",
    );
    check(link.transactionId, "Choose a saved transaction before creating a match.");
  }
  if (!link.transactionId) return;
  check(
    recurringCandidates(
      state,
      template,
      link.dueDate,
      link.id,
      ctx?.getTransactionRecords(),
      links,
    ).some((r) => r.id === link.transactionId),
    "Choose an unallocated, active transaction with matching book, type, payee, account and a date within fourteen days.",
  );
}
export const module: FinanceModule = {
  kinds: KINDS,
  financialKinds: [],
  validate,
  entries: () => [],
  accounts: () => [],
  records: () => [],
};

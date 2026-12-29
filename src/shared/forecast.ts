import type { State } from "./domain.js";
import { paymentAccounts } from "./accounts.js";
import { parseMoney } from "./money.js";
import { forecastHorizon, invoiceBalances, portfolioData } from "./portfolio.js";
import { workspaceData, type WorkspaceData } from "./workspace.js";
import { validDate } from "./validation.js";
import { followingOccurrence, recurringSchedule } from "./planning-finance.js";

export interface ForecastSharedData {
  workspace?: WorkspaceData;
  schedule?: ReturnType<typeof recurringSchedule>;
  startingByBank?: Map<string, bigint>;
}

export type Scenario = "base" | "optimistic" | "conservative";
export interface ForecastOptions {
  asOf: string;
  days: number;
  scenario: Scenario;
  /** Explicit omissions resolve overlapping invoice, recurring and manual estimates. */
  exclude?: string[];
}
export interface CashEvent {
  id: string;
  source: "recorded" | "invoice" | "recurring" | "manual";
  bookId: string;
  name: string;
  date: string;
  cents: bigint;
}
export const addDays = (date: string, days: number) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return validDate(d.toISOString().slice(0, 10));
};
export function forecast(state: State, options: ForecastOptions, shared?: ForecastSharedData) {
  validDate(options.asOf);
  const end = addDays(options.asOf, forecastHorizon(options.days));
  const data = portfolioData(state),
    excluded = new Set(options.exclude ?? []);
  const events: CashEvent[] = [],
    overdue: CashEvent[] = [];
  const banks = paymentAccounts(state, undefined, "bank");
  const bankIds = new Set(banks.map((a) => a.id));
  const add = (event: CashEvent) => {
    if (excluded.has(event.id)) return;
    if (event.date <= options.asOf) overdue.push(event);
    else if (event.date <= end) events.push(event);
  };
  // Entries include reversals: summing their bank postings preserves scheduled voids exactly once.
  for (const entry of state.entries) {
    if (entry.date <= options.asOf || entry.date > end) continue;
    let cents = 0n;
    for (const p of entry.postings)
      if (bankIds.has(p.accountId)) cents += BigInt(p.cents) * (p.side === "debit" ? 1n : -1n);
    if (cents)
      events.push({
        id: `recorded:${entry.id}`,
        source: "recorded",
        bookId: entry.bookId,
        name: entry.memo || "Recorded bank movement",
        date: entry.date,
        cents,
      });
  }
  const balances = invoiceBalances(state, data);
  for (const invoice of data.invoices) {
    const cents = balances.outstanding(invoice);
    if (cents > 0n)
      add({
        id: `invoice:${invoice.id}`,
        source: "invoice",
        bookId: invoice.bookId,
        name: `${invoice.reference} · ${invoice.payer}`,
        date: invoice.dueDate,
        cents,
      });
  }
  for (const event of data.forecastEvents.filter(
    (e) => e.active && (e.scenario === "base" || e.scenario === options.scenario),
  )) {
    add({
      id: `manual:${event.id}`,
      source: "manual",
      bookId: event.bookId,
      name: event.name,
      date: event.date,
      cents: parseMoney(event.amount) * (event.direction === "in" ? 1n : -1n),
    });
  }
  const schedule = shared?.schedule ?? recurringSchedule(state);
  const wsData = shared?.workspace ?? workspaceData(state);
  for (const template of wsData.recurring.filter((r) => r.status === "active")) {
    if (!banks.some((a) => a.id === template.accountId && a.bookId === template.bookId)) continue;
    let date = schedule.firstUnmatched(template);
    if (!date) continue;
    const item = (date: string): CashEvent => ({
      id: `recurring:${template.id}`,
      source: "recurring",
      bookId: template.bookId,
      name: template.name,
      date,
      cents: schedule.expected(template, date) * (template.kind === "income" ? 1n : -1n),
    });
    // A stale next date needs an explicit user decision. Never silently catch up years of payments.
    if (date <= options.asOf) {
      add(item(date));
      continue;
    }
    for (let count = 0; date <= end && count <= options.days; count++) {
      if (!schedule.occurrence(template, date)?.source) add(item(date));
      const next = followingOccurrence(template, date);
      if (!next) break;
      date = next;
    }
  }
  events.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const daily = new Map<string, Map<string, bigint>>();
  for (const event of events) {
    const dates = daily.get(event.bookId) ?? new Map<string, bigint>();
    dates.set(event.date, (dates.get(event.date) ?? 0n) + event.cents);
    daily.set(event.bookId, dates);
  }
  const startingByBank = bankBalancesThrough(state, bankIds, options.asOf);
  const books = state.books.map((book) => {
    const starting = banks
      .filter((a) => a.bookId === book.id)
      .reduce((n, a) => n + (startingByBank.get(a.id) ?? 0n), 0n);
    const reserved = data.goals
      .filter((g) => g.bookId === book.id && !g.archived)
      .reduce((n, g) => n + parseMoney(g.reserved), 0n);
    let balance = starting,
      low = starting,
      lowDate = options.asOf;
    const points = [...(daily.get(book.id) ?? new Map<string, bigint>())].map(([date, cents]) => {
      balance += cents;
      if (balance < low) {
        low = balance;
        lowDate = date;
      }
      return { date, cash: balance, available: balance - reserved };
    });
    return {
      bookId: book.id,
      kind: book.kind,
      name: book.name,
      starting,
      reserved,
      end: balance,
      available: balance - reserved,
      low,
      lowDate,
      lowAvailable: low - reserved,
      points,
    };
  });
  const totals = (kind: "household" | "business") =>
    books
      .filter((b) => b.kind === kind)
      .reduce(
        (n, b) => ({
          starting: n.starting + b.starting,
          end: n.end + b.end,
          reserved: n.reserved + b.reserved,
          available: n.available + b.available,
        }),
        { starting: 0n, end: 0n, reserved: 0n, available: 0n },
      );
  return {
    asOf: options.asOf,
    end,
    events,
    overdue,
    books,
    household: totals("household"),
    business: totals("business"),
  };
}

/** Account projections deliberately do not allocate book-level estimates or earmarks. */
export interface AccountCashEvent extends CashEvent {
  accountId: string | null;
}

function cashProjection(starting: bigint, asOf: string, events: { date: string; cents: bigint }[]) {
  const daily = new Map<string, bigint>();
  for (const event of events) daily.set(event.date, (daily.get(event.date) ?? 0n) + event.cents);
  let balance = starting,
    low = starting,
    lowDate = asOf;
  const points = [...daily]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, cents]) => {
      balance += cents;
      if (balance < low) {
        low = balance;
        lowDate = date;
      }
      return { date, cash: balance };
    });
  return { starting, end: balance, low, lowDate, points };
}

function bankBalancesThrough(state: State, bankIds: Set<string>, through: string) {
  const balances = new Map<string, bigint>();
  for (const entry of state.entries) {
    if (entry.date > through) continue;
    for (const p of entry.postings) {
      if (!bankIds.has(p.accountId)) continue;
      const n = BigInt(p.cents);
      balances.set(p.accountId, (balances.get(p.accountId) ?? 0n) + (p.side === "debit" ? n : -n));
    }
  }
  return balances;
}

export function accountForecast(
  state: State,
  options: ForecastOptions,
  precomputedBase?: ReturnType<typeof forecast>,
  shared?: ForecastSharedData,
) {
  const banks = paymentAccounts(state, undefined, "bank");
  const bankIds = new Set(banks.map((a) => a.id));
  const wsData = shared?.workspace ?? workspaceData(state);
  const startingByBank =
    shared?.startingByBank ?? bankBalancesThrough(state, bankIds, options.asOf);
  const base =
    precomputedBase ??
    forecast(state, options, { workspace: wsData, schedule: shared?.schedule, startingByBank });
  const recurring = new Map(wsData.recurring.map((r) => [`recurring:${r.id}`, r.accountId]));
  const assign = (event: CashEvent): AccountCashEvent => ({
    ...event,
    accountId: event.source === "recurring" ? (recurring.get(event.id) ?? null) : null,
  });
  const events: AccountCashEvent[] = base.events.filter((e) => e.source !== "recorded").map(assign);
  // Keep each posting: a same-book transfer disappears from book events, not from accounts.
  for (const entry of state.entries.filter((e) => e.date > base.asOf && e.date <= base.end))
    for (const posting of entry.postings.filter((p) => bankIds.has(p.accountId)))
      events.push({
        id: `recorded:${entry.id}`,
        source: "recorded",
        bookId: entry.bookId,
        accountId: posting.accountId,
        name: entry.memo || "Recorded bank movement",
        date: entry.date,
        cents: BigInt(posting.cents) * (posting.side === "debit" ? 1n : -1n),
      });
  events.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const eventsByAccount = new Map<string, AccountCashEvent[]>();
  for (const event of events) {
    if (!event.accountId) continue;
    const list = eventsByAccount.get(event.accountId) ?? [];
    list.push(event);
    eventsByAccount.set(event.accountId, list);
  }
  const accounts = banks.map((a) => ({
    accountId: a.id,
    bookId: a.bookId,
    name: a.name,
    ...cashProjection(
      startingByBank.get(a.id) ?? 0n,
      options.asOf,
      eventsByAccount.get(a.id) ?? [],
    ),
  }));
  return {
    asOf: base.asOf,
    end: base.end,
    accounts,
    events,
    unassigned: events.filter((e) => e.accountId === null),
    overdue: base.overdue.map(assign),
  };
}

export interface ProposedPurchase {
  bookId: string;
  /** Omit only for a book-only preview; no funding account is inferred. */
  accountId?: string;
  date: string;
  amount: string;
}

/** Pure preview: never creates a posting, command, reserve or saved forecast event. */
export function affordability(state: State, options: ForecastOptions, purchase: ProposedPurchase) {
  const base = forecast(state, options),
    detailed = accountForecast(state, options, base);
  const book = base.books.find((b) => b.bookId === purchase.bookId);
  if (!book) throw new Error("Choose a book.");
  validDate(purchase.date);
  if (purchase.date < options.asOf || purchase.date > base.end)
    throw new Error("Choose a purchase date from the forecast start through its end.");
  const cents = parseMoney(purchase.amount);
  if (cents <= 0n) throw new Error("Enter a purchase amount greater than zero.");
  const account = purchase.accountId
    ? detailed.accounts.find((a) => a.accountId === purchase.accountId && a.bookId === book.bookId)
    : undefined;
  if (purchase.accountId && !account)
    throw new Error("Choose a bank account in the selected book.");
  const after = (starting: bigint, events: { date: string; cents: bigint }[]) =>
    cashProjection(starting - (purchase.date === options.asOf ? cents : 0n), options.asOf, [
      ...events,
      ...(purchase.date === options.asOf ? [] : [{ date: purchase.date, cents: -cents }]),
    ]);
  const bookAfter = after(
    book.starting,
    base.events.filter((e) => e.bookId === book.bookId),
  );
  const accountAfter = account
    ? after(
        account.starting,
        detailed.events.filter((e) => e.accountId === account.accountId),
      )
    : null;
  return {
    purchase: { ...purchase, cents },
    book: {
      before: book,
      after: {
        ...bookAfter,
        reserved: book.reserved,
        available: bookAfter.end - book.reserved,
        lowAvailable: bookAfter.low - book.reserved,
      },
    },
    account: account && accountAfter ? { before: account, after: accountAfter } : null,
    coversPurchase:
      bookAfter.low - book.reserved >= 0n && (accountAfter ? accountAfter.low >= 0n : false),
    unassigned: detailed.unassigned.filter((e) => e.bookId === book.bookId),
    overdue: detailed.overdue.filter((e) => e.bookId === book.bookId),
  };
}

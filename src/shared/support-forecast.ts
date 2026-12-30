import type { State } from "./domain.js";
import { accountForecast, addDays, forecast, type Scenario } from "./forecast.js";
import { dayNumber, validDate } from "./validation.js";
import { decimal, parseMoney } from "./money.js";
import {
  changeTypes,
  eligibleCost,
  premiumPeriod,
  programs,
  validateSupport,
  validWindow,
  type Change,
  type SupportPlan,
} from "./support-plan.js";

const min = (a: bigint, b: bigint) => (a < b ? a : b);
const ordinal = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
function monthDate(month: number, day: number) {
  const year = Math.floor(month / 12),
    index = month % 12;
  const last = new Date(Date.UTC(year, index + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, index, Math.min(day, last))).toISOString().slice(0, 10);
}
const daysBetween = (a: string, b: string) => dayNumber(b) - dayNumber(a);
type Schedule = Pick<Change, "start" | "end" | "frequency">;
/** Advance from the original day so February never shifts a later due date. */
function occurrences(
  row: Schedule,
  asOf: string,
  through: string,
  day = Number(row.start.slice(8)),
) {
  const first = row.start,
    last = row.end && row.end < through ? row.end : through;
  if (first > last || last <= asOf) return [];
  if (row.frequency === "once") return first > asOf ? [first] : [];
  const dates: string[] = [];
  if (row.frequency === "weekly" || row.frequency === "biweekly") {
    const step = row.frequency === "weekly" ? 7 : 14;
    const totalDays = daysBetween(first, last);
    for (
      let n = Math.max(0, Math.floor(daysBetween(first, asOf) / step) + 1) * step;
      n <= totalDays;
      n += step
    )
      dates.push(addDays(first, n));
  } else {
    const step = { monthly: 1, quarterly: 3, yearly: 12 }[row.frequency];
    const month = ordinal(first);
    const lastOrdinal = ordinal(last);
    for (
      let i = month + Math.max(0, Math.floor((ordinal(asOf) - month) / step)) * step;
      i <= lastOrdinal;
      i += step
    ) {
      const d = monthDate(i, day);
      if (d > asOf && d >= first && d <= last) dates.push(d);
    }
  }
  return dates;
}

export function supportBaseline(state: State, asOf: string, months: string, scenario: Scenario) {
  const end = validWindow(asOf, months);
  const options = { asOf, scenario, days: daysBetween(asOf, end) };
  const base = forecast(state, options),
    banks = accountForecast(state, options, base);
  return {
    ...base.household,
    asOf,
    end,
    scenario,
    events: base.events.filter((e) => e.bookId === "household"),
    overdue: base.overdue.filter((e) => e.bookId === "household"),
    accounts: banks.accounts.filter((a) => a.bookId === "household"),
    bankEvents: banks.events.filter((e) => e.bookId === "household"),
  };
}
export type SupportBaseline = ReturnType<typeof supportBaseline>;
/** Default for a newly linked premium, before the household chooses its due day. */
export function premiumPreview(
  option: Parameters<typeof premiumPeriod>[0],
  { asOf, end }: Pick<SupportBaseline, "asOf" | "end">,
) {
  const period = premiumPeriod(option, 1);
  const dates = occurrences({ ...period, frequency: "monthly" }, asOf, end);
  return { ...period, count: dates.length, first: dates[0] };
}

type Timing = {
  count: number;
  first: string | undefined;
  last: string | undefined;
  total: bigint;
};
type ScheduleSummary = Timing & { name: string; offset: bigint; draw: bigint };
type BenefitUse = Timing & { bills: number };

export interface Trial {
  benefits: "approved" | "pending" | "none";
  excluded: string[];
  approvalDate: string;
  withoutSavings: boolean;
  extraCost: string;
}
export const defaultTrial: Trial = {
  benefits: "approved",
  excluded: [],
  approvalDate: "",
  withoutSavings: false,
  extraCost: "0",
};
type Movement = {
  name: string;
  date: string;
  kind: Change["kind"] | "baseline" | "award";
  amount: bigint;
  key: string;
  person: string;
};
function emptyMonth(month: string, opening: bigint, date: string) {
  return {
    month,
    opening,
    baseline: 0n,
    change: 0n,
    income: 0n,
    costs: 0n,
    premiums: 0n,
    lost: 0n,
    cashAid: 0n,
    offset: 0n,
    draw: 0n,
    tax: 0n,
    setAside: 0n,
    released: 0n,
    held: 0n,
    bank: 0n,
    baseAvailable: 0n,
    available: 0n,
    low: opening,
    lowDate: date,
    lines: [] as (Movement & { cash: bigint; offset: bigint; draw: bigint; released: bigint })[],
  };
}
const inPeriod = (period: { start: string; end: string }, date: string) =>
  date >= period.start && (!period.end || date <= period.end);

/** The base stays unchanged. All additional cash and cost reductions are hypothetical. */
export function projectSupport(
  state: State,
  p: SupportPlan,
  trial: Trial = defaultTrial,
  base = supportBaseline(state, p.asOf, p.months, p.scenario),
) {
  const linkedPremiums = validateSupport(state, p);
  const { asOf, end } = base;
  if (trial.approvalDate) validDate(trial.approvalDate);
  const included = (r: { person: string }) => !trial.excluded.includes(r.person);
  const awards = p.awards.filter(
    (a) =>
      included(a) &&
      a.use !== "track" &&
      trial.benefits !== "none" &&
      (a.status === "approved" || (trial.benefits === "pending" && a.status === "applied")),
  );
  const benefitUse = new Map<string, BenefitUse>();
  for (const a of awards)
    benefitUse.set(a.key, { count: 0, first: undefined, last: undefined, total: 0n, bills: 0 });
  function recordBenefit(key: string, date: string, amount: bigint, bill = false) {
    const usage = benefitUse.get(key)!;
    if (bill) usage.bills++;
    if (!amount) return;
    usage.first ??= date;
    usage.last = date;
    usage.count++;
    usage.total += amount;
  }
  const offsetAwards = awards
    .filter((a) => a.use === "offset")
    .map((a) => ({ award: a, amount: parseMoney(a.amount) }));
  const offsetByTarget = new Map<string, typeof offsetAwards>();
  for (const item of offsetAwards) {
    const list = offsetByTarget.get(item.award.target);
    if (list) list.push(item);
    else offsetByTarget.set(item.award.target, [item]);
  }
  const funds = p.funds.filter(included).map((f) => {
    const remaining = parseMoney(f.balance);
    const floor = parseMoney(f.floor);
    return {
      ...f,
      remaining,
      protected: floor,
      cap: parseMoney(f.limit),
      used: 0n,
      exhausted: remaining === floor ? asOf : "",
    };
  });
  const byPerson = new Map(funds.map((f) => [f.person, f]));
  const events: Movement[] = base.events.map((e) => ({
    date: e.date,
    name: e.name,
    kind: "baseline",
    amount: e.cents,
    key: e.id,
    person: "",
  }));
  const premiumDays = new Map(p.premiums.map((l) => [l.key, Number(l.day)]));
  const schedules = new Map<string, ScheduleSummary>();
  for (const c of [...p.changes, ...linkedPremiums].filter(included)) {
    const amount = parseMoney(c.amount);
    const dates = occurrences(c, asOf, end, premiumDays.get(c.key));
    const name = c.label || changeTypes[c.kind];
    schedules.set(c.key, {
      name,
      count: dates.length,
      first: dates[0],
      last: dates.at(-1),
      total: amount * BigInt(dates.length),
      offset: 0n,
      draw: 0n,
    });
    for (const date of dates) {
      events.push({
        key: c.key,
        date,
        name,
        kind: c.kind,
        amount,
        person: c.person,
      });
    }
  }
  for (const a of awards.filter((a) => a.use === "cash")) {
    const amount = parseMoney(a.amount);
    for (const date of occurrences({ ...a, frequency: "monthly" }, asOf, end)) {
      if (a.status === "applied" && date < trial.approvalDate) continue;
      events.push({
        key: a.key,
        date,
        name: programs[a.program],
        kind: "award",
        amount,
        person: a.person,
      });
    }
  }
  const extra = parseMoney(trial.extraCost);
  if (extra > 0n)
    for (let i = ordinal(asOf) + 1; i <= ordinal(end); i++)
      events.push({
        key: "",
        date: monthDate(i, 1),
        name: "Extra monthly cost",
        kind: "expense",
        amount: extra,
        person: "",
      });
  const byDay = new Map<string, Movement[]>();
  for (const e of events) {
    const rows = byDay.get(e.date) ?? [];
    rows.push(e);
    byDay.set(e.date, rows);
  }
  const account = base.accounts.find((a) => a.accountId === p.account);
  const accountDeltas = new Map<string, bigint>();
  for (const e of base.bankEvents)
    if (account && e.accountId === account.accountId)
      accountDeltas.set(e.date, (accountDeltas.get(e.date) ?? 0n) + e.cents);
  let bank = base.starting,
    baseCash = bank,
    held = 0n;
  const opening = bank - base.reserved,
    buffer = parseMoney(p.buffer);
  let available = opening,
    low = available,
    lowDate = asOf,
    firstBelow = low < buffer ? asOf : "",
    firstNegative = low < 0n ? asOf : "";
  let accountCash = account?.starting ?? 0n,
    accountLow = accountCash,
    accountLowDate = asOf;
  const months: ReturnType<typeof emptyMonth>[] = [];
  const possibleDuplicates: {
    date: string;
    name: string;
    existing: string;
    amount: bigint;
    source: "base" | "premium";
  }[] = [];
  const dates = [...new Set([...byDay.keys(), ...accountDeltas.keys()])].sort();
  let next = 0;
  const first = addDays(asOf, 1);
  const firstOrdinal = ordinal(first),
    endOrdinal = ordinal(end);
  for (let m = firstOrdinal; m <= endOrdinal; m++) {
    const start = m === firstOrdinal ? first : monthDate(m, 1);
    const row = emptyMonth(start.slice(0, 7), available, addDays(start, -1));
    const allowance = new Map(offsetAwards.map(({ award, amount }) => [award.key, amount]));
    const caps = new Map(funds.map((f) => [f.key, f.cap]));
    while (next < dates.length && ordinal(dates[next]!) === m) {
      const date = dates[next++]!;
      accountCash += accountDeltas.get(date) ?? 0n;
      // Set-asides on the payment date are available for that day's payments.
      const daily = byDay.get(date) ?? [];
      for (const e of daily)
        if (e.kind === "reserve") {
          held += e.amount;
          row.setAside += e.amount;
        }
      const existing = new Map(
        daily.filter((e) => e.kind === "baseline").map((e) => [e.amount, e.name]),
      );
      const policies = new Map(
        daily
          .filter((e) => e.kind === "premium" && premiumDays.has(e.key))
          .map((e) => [e.person + "/" + e.amount, e.name]),
      );
      for (const e of daily) {
        const v = e.amount;
        if (e.kind !== "baseline" && e.kind !== "reserve" && e.kind !== "lost") {
          const signed = e.kind === "income" || e.kind === "award" ? v : -v;
          const match = existing.get(signed);
          if (match !== undefined && v > 0n)
            possibleDuplicates.push({
              date,
              name: e.name,
              existing: match,
              amount: v,
              source: "base",
            });
          if (e.kind === "premium" && !premiumDays.has(e.key)) {
            const policy = policies.get(e.person + "/" + v);
            if (policy !== undefined)
              possibleDuplicates.push({
                date,
                name: e.name,
                existing: policy,
                amount: v,
                source: "premium",
              });
          }
        }
        let cash = 0n,
          offset = 0n,
          draw = 0n,
          released = 0n;
        switch (e.kind) {
          case "baseline":
            baseCash += v;
            row.baseline += v;
            cash = v;
            break;
          case "award":
            recordBenefit(e.key, date, v);
            row.cashAid += v;
            cash = v;
            break;
          case "income":
            row.income += v;
            cash = v;
            break;
          case "lost":
            row.lost += v;
            cash = -v;
            break;
          case "reserve":
            break;
          case "tax":
            released = min(held, v);
            held -= released;
            row.released += released;
            row.tax += v;
            cash = -v;
            break;
          default: {
            if (e.kind === "premium") row.premiums += v;
            else row.costs += v;
            if (eligibleCost(e.kind)) {
              for (const { award: a } of offsetByTarget.get(e.key) ?? []) {
                if (!inPeriod(a, date) || (a.status === "applied" && date < trial.approvalDate))
                  continue;
                const left = allowance.get(a.key)!;
                const applied = min(left, v - offset);
                recordBenefit(a.key, date, applied, true);
                allowance.set(a.key, left - applied);
                offset += applied;
              }
              const fund = byPerson.get(e.person);
              if (fund && !trial.withoutSavings && inPeriod(fund, date) && v > offset) {
                const left = caps.get(fund.key)!;
                draw = min(v - offset, min(left, fund.remaining - fund.protected));
                caps.set(fund.key, left - draw);
                fund.remaining -= draw;
                fund.used += draw;
                if (fund.remaining === fund.protected && !fund.exhausted) fund.exhausted = date;
              }
            }
            row.offset += offset;
            row.draw += draw;
            if (offset || draw) {
              const schedule = schedules.get(e.key)!;
              schedule.offset += offset;
              schedule.draw += draw;
            }
            cash = offset + draw - v;
          }
        }
        if (e.kind !== "baseline") accountCash += cash;
        bank += cash;
        row.lines.push({ ...e, cash, offset, draw, released });
      }
      available = bank - base.reserved - held;
      if (available < row.low) {
        row.low = available;
        row.lowDate = date;
      }
      if (available < low) {
        low = available;
        lowDate = date;
      }
      if (accountCash < accountLow) {
        accountLow = accountCash;
        accountLowDate = date;
      }
      if (!firstBelow && available < buffer) firstBelow = date;
      if (!firstNegative && available < 0n) firstNegative = date;
    }
    row.bank = bank;
    row.held = held;
    row.baseAvailable = baseCash - base.reserved;
    row.available = available;
    row.change = available - row.opening - row.baseline;
    months.push(row);
  }
  return {
    asOf,
    end,
    months,
    schedules,
    benefitUse,
    possibleDuplicates,
    opening,
    low,
    lowDate,
    firstBelow,
    firstNegative,
    buffer,
    needed: low < buffer ? buffer - low : 0n,
    available,
    impact: available - base.available,
    funds,
    held,
    bank,
    account: account
      ? { name: account.name, low: accountLow, lowDate: accountLowDate, end: accountCash }
      : null,
  };
}
export type SupportProjection = ReturnType<typeof projectSupport>;
/** Only computed money and dates, including all months even when the view is filtered. */
export function supportCsv(result: SupportProjection) {
  const header =
    "Month,Opening available,Existing net,Added income,Costs,Premiums,Lost pay,Cash benefits,Cost reductions,External savings,Tax set aside,Tax paid,Set aside used,Tax held,Plan change,Bank cash,Base available,Plan available,Low available,Low date";
  const rows = result.months.map((r) =>
    [
      r.month,
      ...[
        r.opening,
        r.baseline,
        r.income,
        r.costs,
        r.premiums,
        r.lost,
        r.cashAid,
        r.offset,
        r.draw,
        r.setAside,
        r.tax,
        r.released,
        r.held,
        r.change,
        r.bank,
        r.baseAvailable,
        r.available,
        r.low,
      ].map(decimal),
      r.lowDate,
    ].join(","),
  );
  return [header, ...rows, ""].join("\r\n");
}

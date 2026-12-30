import {
  amount,
  coverageCalendar,
  marketplaceAdvanceIssue,
  planRules,
  retainedMarketplaceAmounts,
  supportEstimate,
  type Dependent,
  type HouseholdPlan,
  type monthlyScenario,
  type PlanYear,
  type SupportSources,
} from "./household-plan.js";
import { decimal } from "./money.js";

const monthNumber = /^(?:[1-9]|1[0-2])$/;

// Missouri DSS MAGI Appendix A, Adult Expansion Group. Published monthly
// dollars already include the 5% disregard. Do not derive these from the
// Marketplace poverty line, add another disregard or extend the last period.
const expansionLimits = [
  {
    from: 202601,
    through: 202603,
    dollars: [
      1800, 2433, 3065, 3698, 4330, 4963, 5595, 6228, 6860, 7493, 8125, 8758, 9390, 10023, 10655,
      11288, 11920, 12553, 13185, 13818, 14450, 15083,
    ],
  },
  {
    from: 202604,
    through: 202703,
    dollars: [
      1836, 2489, 3142, 3795, 4449, 5102, 5755, 6408, 7061, 7715, 8368, 9021, 9674, 10327, 10981,
      11634, 12287, 12940, 13593, 14247, 14900, 15553,
    ],
  },
];
export function expansionIncome(
  year: PlanYear,
  month: string,
  size: number | null,
  income: string,
) {
  const date = monthNumber.test(month) ? year * 100 + Number(month) : null;
  const period = date && expansionLimits.find((p) => p.from <= date && date <= p.through);
  const dollars = period && size !== null ? period.dollars[size - 1] : undefined;
  const limit = dollars === undefined ? null : BigInt(dollars) * 100n;
  const monthly = amount(income);
  return {
    size,
    monthly,
    limit,
    difference: limit !== null && monthly !== null ? limit - monthly : null,
    unavailable: date !== null && !period,
  };
}

// Stress test only. No eligibility inference or annual reconciliation.
// Only the selected months are at risk in this hypothetical change.
export function remainingAdvances(plan: HouseholdPlan, start: string) {
  if (!monthNumber.test(start)) return null;
  if (
    plan.coverage.some(
      (c) =>
        (c.kind === "marketplace" || retainedMarketplaceAmounts(c)) &&
        Number(c.from) > Number(c.through),
    )
  )
    return null;
  let advanced = 0n,
    months = 0;
  for (const { month, periods, overlap } of coverageCalendar(plan)) {
    if (month < Number(start)) continue;
    if (overlap || periods.some(marketplaceAdvanceIssue)) return null;
    for (const c of periods) {
      if (c.kind !== "marketplace" || c.status !== "enrolled") continue;
      advanced += amount(c.advance)!;
      months++;
    }
  }
  return { advanced, months };
}

export function newSupportChange() {
  return {
    scope: "support" as "support" | "income" | "both",
    start: "",
    paid: "",
    lodging: "",
    own: "",
    savings: "",
    others: "",
    gross: "",
    files: "unknown" as Dependent["files"],
    magi: "",
  };
}
export type SupportChange = ReturnType<typeof newSupportChange>;

// The existing worksheet covers the rest of the calendar year, including
// all earlier support. Only new cash paid by the household changes its budget.
export function supportTrial(
  plan: HouseholdPlan,
  claims: ReadonlyMap<string, Dependent["claim"]>,
  changes: ReadonlyMap<string, SupportChange>,
) {
  const byMonth = Array<bigint>(12).fill(0n);
  let complete = true;
  const people = plan.people.map((d) => {
    if (d.archived) return d;
    const trial = { ...d, claim: claims.get(d.key) ?? d.claim };
    const row = changes.get(d.key);
    if (!row) return trial;
    // Income is a replacement for the full year. A person's spending from
    // savings or benefits does not establish gross income or a filing duty.
    if (row.scope !== "support") {
      if (d.relation !== "child") trial.gross = row.gross;
      trial.files = row.files;
      trial.magi = row.files === "yes" ? row.magi : "";
    }
    if (row.scope === "income") return trial;
    const months = monthNumber.test(row.start) ? BigInt(13 - Number(row.start)) : null;
    for (const field of ["paid", "lodging", "own", "savings", "others"] as const) {
      const base = amount(d[field]),
        extra = amount(row[field]);
      const added = months === null || extra === null ? null : months * extra;
      // A missing input must keep the trial's tax test open, even if the
      // corresponding field was complete in the plan.
      trial[field] = base === null || added === null ? "" : decimal(base + added);
      if (field === "paid") {
        if (added === null || extra === null) complete = false;
        else for (let i = Number(row.start) - 1; i < 12; i++) byMonth[i] = byMonth[i]! + extra;
      }
    }
    return trial;
  });
  return {
    plan: { ...plan, people },
    cash: complete
      ? { monthly: byMonth[11]!, throughDecember: byMonth.reduce((n, v) => n + v), byMonth }
      : null,
  };
}

export function relativeMargins(year: PlanYear, d: Dependent, sources: SupportSources) {
  const s = supportEstimate(d, sources);
  const gross = amount(d.gross);
  return {
    // Both tests are strict. At zero the test is unmet. The support
    // difference compares the household with ALL other contributors.
    support: s.majority === null ? null : s.household! * 2n - s.total!,
    income: gross === null ? null : BigInt(planRules[year].relative) * 100n - gross,
  };
}

// Contributions can start after outlays. Cash needed at the lowest month end
// can exceed the December deficit even when the full year has a surplus.
function calendarBudget(
  byMonth: bigint[],
  extra: NonNullable<ReturnType<typeof monthlyScenario>>,
  reserve: bigint | null,
) {
  let cumulative = 0n;
  let needed = 0n;
  let peakMonth: number | null = null;
  let firstShortfall: number | null = null;
  const rows = byMonth.map((cost, index) => {
    const month = index + 1;
    const change = (month >= extra.start ? extra.change : 0n) - cost;
    cumulative += change;
    const left = reserve === null ? null : reserve + cumulative;
    if (left !== null && left < 0n && firstShortfall === null) firstShortfall = month;
    if (-cumulative > needed) {
      needed = -cumulative;
      peakMonth = month;
    }
    return { month, change, cumulative, left };
  });
  return {
    rows,
    needed,
    peakMonth,
    firstShortfall,
    shortfall: reserve === null ? null : reserve < needed ? needed - reserve : 0n,
  };
}

export function supportBudget(
  cash: ReturnType<typeof supportTrial>["cash"],
  extra: ReturnType<typeof monthlyScenario>,
  savings: string,
  override: string,
  months: string,
) {
  const change = cash && extra ? extra.change - cash.monthly : null;
  const yearChange = cash && extra ? extra.yearChange - cash.throughDecember : null;
  const draw =
    override !== "" ? amount(override) : change === null ? null : change < 0n ? -change : 0n;
  const reserve = amount(savings);
  const target = draw !== null && monthNumber.test(months) ? draw * BigInt(months) : null;
  return {
    change,
    yearChange,
    calendar: cash && extra ? calendarBudget(cash.byMonth, extra, reserve) : null,
    draw,
    target,
    covered: reserve !== null && draw !== null && draw > 0n ? reserve / draw : null,
    gap: reserve === null || target === null ? null : reserve < target ? target - reserve : 0n,
  };
}

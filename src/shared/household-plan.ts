import type { State } from "./domain.js";
import type { FinanceModule, FinanceValidationContext } from "./finance-types.js";
import { parseMoney, parseSignedMoney, money } from "./money.js";
import { check, id, object, text } from "./validation.js";
import { workspaceData } from "./workspace.js";
import { transactionRecords } from "./transactions.js";
import { taxRows } from "./tax-finance-core.js";

export const planRules = {
  2026: { relative: 5300, basisPoints: 996, poverty: 15650, increment: 5500 },
  2027: { relative: 5500, basisPoints: 1022, poverty: 15960, increment: 5680 },
} as const;
export type PlanYear = keyof typeof planRules;
export const planYears = Object.keys(planRules).map(Number) as PlanYear[];
export const answer = { unknown: "Not sure", yes: "Yes", no: "No" };
export const relationships = {
  child: "Child or other qualifying child relationship",
  relative: "Listed relative",
  other: "Other household member",
  unknown: "Check relationship",
};
export const stays = {
  unknown: "Not sure",
  full: "All year",
  majority: "More than half",
  short: "Half or less",
};
export const incomeTypes = {
  wages: "Taxable wages",
  business: "Net business profit or loss",
  rental: "Allowed rental income or loss",
  other: "Other taxable income",
  adjustment: "Subtract adjustments to income",
};
export const frequencies = { monthly: 12, semimonthly: 24, biweekly: 26, weekly: 52, annual: 1 };
export const plans = {
  employer: "Employer",
  marketplace: "Marketplace",
  individual: "Private medical or dental plan",
  medicare: "Medicare",
  medicaid: "Medicaid / CHIP",
  other: "Other or uninsured",
};
export const enrollment = {
  unknown: "Not sure",
  enrolled: "Enrolled",
  declined: "Declined",
  pending: "Considering",
};
type Answer = keyof typeof answer;
export function newDependent(key: string) {
  return {
    key,
    name: "",
    member: "",
    archived: false,
    relation: "unknown" as keyof typeof relationships,
    age: "",
    stay: "unknown" as keyof typeof stays,
    student: "unknown" as Answer,
    disability: "unknown" as Answer,
    care: "unknown" as Answer,
    general: "unknown" as Answer,
    otherClaim: "unknown" as Answer,
    qualifyingChild: "unknown" as Answer,
    claim: "unknown" as Answer,
    files: "unknown" as Answer,
    gross: "",
    magi: "",
    paid: "",
    lodging: "",
    own: "",
    savings: "",
    others: "",
    reimbursed: "",
    pending: "",
    costs: [] as { source: string; amount: string }[],
  };
}
export type Dependent = ReturnType<typeof newDependent>;
export function yearEndAge(d: Dependent) {
  return typeof d.age === "string" && /^(0|[1-9]\d?|1[01]\d|12[0-9])$/.test(d.age)
    ? Number(d.age)
    : null;
}
export function newCoverage(key: string) {
  return {
    key,
    label: "",
    person: "",
    kind: "employer" as keyof typeof plans,
    from: "1",
    through: "12",
    status: "unknown" as keyof typeof enrollment,
    frequency: "monthly" as keyof typeof frequencies,
    minimum: "unknown" as Answer,
    subsidized: "unknown" as Answer,
    family: "",
    self: "",
    paid: "",
    premium: "",
    benchmark: "",
    advance: "",
    allowed: "",
    decision: "unknown" as Answer,
  };
}
export type Coverage = ReturnType<typeof newCoverage>;
export function newIncome(key: string) {
  return { key, label: "", kind: "wages" as keyof typeof incomeTypes, actual: "", remaining: "" };
}
export function blankPlan(year: PlanYear) {
  return {
    id: "household-plan." + year,
    year,
    beforeVersion: null as string | null,
    filers: "" as "" | "1" | "2",
    method: "total" as "total" | "sources",
    agi: "",
    additions: "",
    asOf: "",
    sources: [] as ReturnType<typeof newIncome>[],
    people: [] as Dependent[],
    coverage: [] as Coverage[],
  };
}
export type HouseholdPlan = ReturnType<typeof blankPlan>;
export function planHistory(state: Pick<State, "financeEvents">, year: number) {
  return state.financeEvents
    .filter((e) => e.type === "household-plan" && e.value.year === year)
    .map((e) => ({ version: e.id, plan: e.value as unknown as HouseholdPlan }));
}
export function currentPlan(state: Pick<State, "financeEvents">, year: number) {
  return planHistory(state, year).at(-1);
}
export function getRules(year: number) {
  return year === 2026 || year === 2027 ? planRules[year] : null;
}
function shape(value: unknown, sample: object) {
  const row = object(value);
  const keys = Object.keys(sample);
  check(
    keys.length === Object.keys(row).length && keys.every((k) => Object.hasOwn(row, k)),
    "Invalid household plan fields.",
  );
}
function choice(value: unknown, options: object) {
  check(typeof value === "string" && Object.hasOwn(options, value), "Invalid plan selection.");
}
function cash(...values: string[]) {
  for (const v of values) if (v !== "") parseMoney(v);
}
function rows(values: unknown) {
  check(Array.isArray(values) && values.length <= 250, "Invalid plan rows.");
  const used = new Set<string>();
  for (const v of values) {
    const key = id(object(v).key);
    check(!used.has(key), "Duplicate plan row.");
    used.add(key);
  }
}
export function supportSources(
  state: State,
  year: number,
  records?: Iterable<ReturnType<typeof transactionRecords>[number]>,
) {
  const accounts = new Set(
    state.accounts
      .filter((a) => a.bookId === "household" && (a.kind === "expense" || a.kind === "income"))
      .map((a) => a.id),
  );
  const amounts = new Map<string, bigint>();
  const prefix = `${year}-`;
  for (const e of state.entries) {
    if (e.bookId !== "household" || e.kind === "void" || !e.date.startsWith(prefix)) continue;
    for (const p of e.postings)
      if (accounts.has(p.accountId))
        amounts.set(
          e.linkId,
          (amounts.get(e.linkId) ?? 0n) + (p.side === "debit" ? 1n : -1n) * BigInt(p.cents),
        );
  }
  const result = new Map<string, { date: string; description: string; amount: bigint }>();
  for (const r of records ?? transactionRecords(state)) {
    const amount = amounts.get(r.id);
    if (amount && !r.voided && (r.type === "expense" || r.type === "income"))
      result.set(r.id, { date: r.date, description: r.description, amount });
  }
  return result;
}
export type SupportSources = ReturnType<typeof supportSources>;
/** Unassigned magnitude. Refunds and payments retain their sign on the source. */
export function availableSupport(p: HouseholdPlan, sources: SupportSources) {
  const left = new Map([...sources].map(([key, s]) => [key, s.amount < 0n ? -s.amount : s.amount]));
  for (const person of p.people)
    for (const link of person.costs) {
      left.set(link.source, (left.get(link.source) ?? 0n) - (amount(link.amount) ?? 0n));
    }
  return left;
}
export function validatePlan(state: State, p: HouseholdPlan, ctx?: FinanceValidationContext) {
  shape(p, blankPlan(2026));
  check(
    getRules(p.year) && p.id === "household-plan." + p.year,
    "Unsupported household plan year.",
  );
  const expectedVersion = ctx
    ? (ctx.latestVersionByKey.get(`household-plan:${p.id}`) ?? null)
    : (currentPlan(state, p.year)?.version ?? null);
  check(
    p.beforeVersion === expectedVersion,
    "The annual plan changed. Reload the saved plan before editing.",
  );
  check(
    ["", "1", "2"].includes(p.filers) && ["sources", "total"].includes(p.method),
    "Invalid income settings.",
  );
  if (p.agi !== "") parseSignedMoney(p.agi);
  cash(p.additions);
  check(
    typeof p.asOf === "string" && (p.asOf === "" || /^(?:[1-9]|1[0-2])$/.test(p.asOf)),
    "Select the last actual month.",
  );
  rows(p.sources);
  rows(p.people);
  rows(p.coverage);
  for (const s of p.sources) {
    shape(s, newIncome(""));
    choice(s.kind, incomeTypes);
    text(s.label, "Income label", 64, true);
    for (const v of [s.actual, s.remaining]) if (v !== "") parseSignedMoney(v);
  }
  const members = (ctx ? ctx.getWorkspaceData() : workspaceData(state)).people;
  const taxYears = ctx
    ? ([...(ctx.latestByKind.get("tax-year")?.values() ?? [])] as {
        year: number;
        personIds: string[];
      }[])
    : taxRows(state, "tax-year");
  const filers = taxYears.find((y) => y.year === p.year)?.personIds ?? [];
  const links = new Set<string>(),
    names = new Set<string>();
  const sources = p.people.some((d) => Array.isArray(d.costs) && d.costs.length)
    ? supportSources(state, p.year, ctx?.getTransactionRecords().values())
    : new Map<string, { date: string; description: string; amount: bigint }>();

  for (const d of p.people) {
    shape(d, newDependent(""));
    const name = text(d.name, "Nickname", 48).trim().toLowerCase();
    check(!names.has(name), "Use a distinct nickname for each person.");
    names.add(name);
    check(typeof d.archived === "boolean", "Invalid archive choice.");
    if (d.member !== "") {
      check(
        members.some((m) => m.id === d.member) && !links.has(d.member),
        "Choose a different household member for each person.",
      );
      check(
        d.archived || !filers.includes(d.member),
        "A filer cannot be a dependent in the same year.",
      );
      links.add(d.member);
    }
    check(d.age === "" || yearEndAge(d) !== null, "Enter a year-end age from 0 to 129.");
    choice(d.relation, relationships);
    choice(d.stay, stays);
    for (const v of [
      d.student,
      d.disability,
      d.care,
      d.general,
      d.otherClaim,
      d.qualifyingChild,
      d.claim,
      d.files,
    ])
      choice(v, answer);
    cash(d.gross, d.paid, d.lodging, d.own, d.savings, d.others, d.reimbursed, d.pending);
    if (d.magi !== "") parseSignedMoney(d.magi);
    check(Array.isArray(d.costs) && d.costs.length <= 500, "Invalid support allocations.");
    const seen = new Set<string>();
    for (const c of d.costs) {
      shape(c, { source: "", amount: "" });
      const src = sources.get(id(c.source));
      check(src && !seen.has(c.source), "Review unavailable or duplicate support transactions.");
      seen.add(c.source);
      check(parseMoney(c.amount) > 0n, "Enter a positive allocation.");
    }
  }
  if (sources.size)
    check(
      [...availableSupport(p, sources).values()].every((v) => v >= 0n),
      "Allocated costs must stay within the household share across all people.",
    );
  const intervals = new Map<string, Set<number>>();
  for (const c of p.coverage) {
    shape(c, newCoverage(""));
    const label = text(c.label, "Coverage label", 64).trim().toLowerCase();
    check(
      c.person === "" ||
        p.people.some((d) => d.key === c.person) ||
        members.some((m) => m.id === c.person),
      "Choose a person for coverage.",
    );
    choice(c.kind, plans);
    choice(c.frequency, frequencies);
    choice(c.status, enrollment);
    for (const v of [c.minimum, c.subsidized, c.decision]) choice(v, answer);
    for (const v of [c.from, c.through])
      check(typeof v === "string" && /^(?:[1-9]|1[0-2])$/.test(v), "Check coverage months.");
    check(Number(c.through) >= Number(c.from), "Check the first and last coverage months.");
    cash(c.family, c.self, c.paid, c.premium, c.benchmark, c.advance, c.allowed);
    const identity = JSON.stringify([c.kind, label, c.person]);
    const months = intervals.get(identity) ?? new Set<number>();
    for (let m = Number(c.from); m <= Number(c.through); m++) {
      check(
        !months.has(m),
        "Overlapping months for this coverage. Correct the original period or split it.",
      );
      months.add(m);
    }
    intervals.set(identity, months);
  }
}
export const module: FinanceModule = {
  kinds: ["household-plan"],
  financialKinds: [],
  accounts: () => [],
  entries: () => [],
  records: () => [],
  validate(state, event, ctx) {
    check(event.id !== event.value.id, "Use a separate plan operation ID.");
    validatePlan(state, event.value as unknown as HouseholdPlan, ctx);
  },
};

// Invalid in-progress input must never become a zero in previews.
function signedAmount(s: string): bigint | null {
  if (!s) return null;
  try {
    return parseSignedMoney(s);
  } catch {
    return null;
  }
}
export function amount(s: string) {
  const value = signedAmount(s);
  return value !== null && value >= 0n ? value : null;
}
function sumKnown(values: (bigint | null)[]) {
  return values.some((v) => v === null) ? null : values.reduce<bigint>((n, v) => n + v!, 0n);
}
export function incomeTotal(p: HouseholdPlan) {
  if (p.method === "total") return signedAmount(p.agi);
  if (!p.sources.length || !p.asOf) return null;
  return sumKnown(
    p.sources.map((s) => {
      const value = sumKnown([signedAmount(s.actual), signedAmount(s.remaining)]);
      return value === null ? null : s.kind === "adjustment" ? -value : value;
    }),
  );
}
export function dependentMarketplaceIncome(d: Dependent) {
  return d.files === "yes" ? signedAmount(d.magi) : d.files === "no" ? 0n : null;
}
export function householdEstimate(p: HouseholdPlan) {
  const rules = planRules[p.year],
    agi = incomeTotal(p);
  const people = p.people.filter((d) => !d.archived);
  const claimed = people.filter((d) => d.claim === "yes");
  const size =
    p.filers && !people.some((d) => d.claim === "unknown")
      ? Number(p.filers) + claimed.length
      : null;
  const dependentIncome = sumKnown(claimed.map(dependentMarketplaceIncome));
  const magi = size ? sumKnown([agi, amount(p.additions), dependentIncome]) : null;
  const poverty = size ? BigInt(rules.poverty + (size - 1) * rules.increment) * 100n : null;
  const numerator = magi === null || magi < 0n ? null : magi * BigInt(rules.basisPoints);
  return {
    agi,
    dependentIncome,
    magi,
    size,
    poverty,
    percent:
      poverty && magi !== null && magi >= 0n
        ? Number((magi * 1000n + poverty / 2n) / poverty) / 10
        : null,
    limit: numerator === null ? null : numerator / 120000n,
  };
}
export function supportEstimate(d: Dependent, sources: SupportSources) {
  let paid = 0n,
    refund = 0n,
    missing = false;
  for (const c of d.costs) {
    const s = sources.get(c.source),
      v = amount(c.amount);
    if (!s || v === null || v <= 0n) {
      missing = true;
      continue;
    }
    if (s.amount > 0n) paid += v;
    else refund += v;
  }
  const reimbursed = amount(d.reimbursed);
  const net = missing
    ? null
    : sumKnown([paid - refund, amount(d.paid), reimbursed === null ? null : -reimbursed]);
  const household = sumKnown([net, amount(d.lodging)]);
  const own = sumKnown([amount(d.own), amount(d.savings)]);
  const total = sumKnown([household, own, amount(d.others)]);
  const valid = total !== null && total > 0n && household !== null && household >= 0n;
  return {
    paid,
    refund,
    missing,
    net,
    review:
      net !== null && net < 0n
        ? "Refunds and reimbursements exceed recorded cash payments. Check for missing costs and confirm each payer’s share of lodging."
        : null,
    household,
    own,
    total,
    majority: valid ? household * 2n > total : null,
    selfSupports: valid ? own! * 2n > total : null,
    percent: valid ? Number((household * 1000n) / total) / 10 : null,
  };
}
export function dependentReview(year: PlanYear, d: Dependent, sources: SupportSources) {
  const support = supportEstimate(d, sources),
    age = yearEndAge(d);
  const limit = planRules[year].relative,
    gross = amount(d.gross);
  const half = d.stay === "full" || d.stay === "majority";
  const notes: string[] = [];
  if (support.review) notes.push(support.review);
  if (d.general !== "yes")
    notes.push("Check residency, taxpayer, joint-return and ID requirements.");
  if (d.otherClaim !== "no")
    notes.push("Resolve any competing claim or shared support before relying on a credit.");
  if (d.relation === "unknown") notes.push("Confirm the relationship to either filer.");
  if (d.relation === "child") {
    if (age === null) notes.push("Enter age at year end.");
    if (!half) notes.push("Review nights, custody, birth or placement and temporary absences.");
    if (age !== null && age >= 19 && d.disability !== "yes" && (age >= 24 || d.student !== "yes"))
      notes.push("Review the student and disability exceptions or test as a qualifying relative.");
    if (support.selfSupports !== false)
      notes.push("Check whether the child provided more than half of their own support.");
    if (age !== null)
      notes.push(
        age < 17
          ? "Check Child Tax Credit and refundable credit rules."
          : "Check Credit for Other Dependents instead of the child credit.",
      );
    notes.push("Check earned income credit separately, including residency and investment income.");
  } else if (d.relation !== "unknown") {
    if (d.qualifyingChild !== "no")
      notes.push("Confirm this person is not a qualifying child of any taxpayer, including you.");
    if (d.relation === "other" && d.stay !== "full")
      notes.push("The ordinary household-member test requires all-year residence.");
    if (gross === null)
      notes.push("Confirm gross income below $" + limit.toLocaleString("en-US") + ".");
    else if (gross >= BigInt(limit) * 100n)
      notes.push(
        "At or above the qualifying-relative income limit. Review medical and care expenses separately.",
      );
    if (support.majority === null)
      notes.push("Complete annual support from all payers, including time before a move.");
    if (support.majority === false)
      notes.push(
        "Half or less of support provided. Check multiple support rules if costs are shared.",
      );
    if (!notes.length)
      notes.push(
        "Potential qualifying relative. Review the $500 nonrefundable other-dependent credit.",
      );
    if (age !== null && age >= 60)
      notes.push(
        "Check Missouri Shared Care registration, unpaid care, physician certification, driving and funding restrictions and more than six months together.",
      );
    if (age !== null && age >= 65)
      notes.push("Check SSI resources, survivor benefits, Medicare savings and housing changes.");
  }
  if (d.care === "yes" || (d.relation === "child" && age !== null && age <= 13))
    notes.push(
      "Review work-related care dates, residence, provider and employer care benefits on Form 2441.",
    );
  if (d.claim === "unknown") notes.push("Choose a claim scenario to estimate household size.");
  if (
    d.claim === "yes" &&
    (d.files === "unknown" || (d.files === "yes" && signedAmount(d.magi) === null))
  )
    notes.push("Determine whether income requires a return and include applicable modified AGI.");
  return notes;
}
export function coverageEstimate(c: Coverage, p: HouseholdPlan) {
  const count = BigInt(Number(c.through) - Number(c.from) + 1);
  const cost = (s: string) => {
    const v = amount(s);
    return v === null || count <= 0n ? null : v * count;
  };
  const advance = cost(c.advance),
    allowed = cost(c.allowed);
  const issue = marketplaceAdvanceIssue(c);
  const premium = cost(c.premium);
  const review =
    issue ??
    (c.kind === "marketplace" &&
    c.status === "enrolled" &&
    premium !== null &&
    allowed !== null &&
    allowed > premium
      ? "Reviewed credit exceeds the enrollment premium. Check the monthly amounts."
      : null);
  const { magi } = householdEstimate(p);
  function offer(s: string) {
    const value = amount(s);
    if (c.kind !== "employer" || value === null) return "Enter offer cost";
    const annual = value * BigInt(frequencies[c.frequency]);
    if (c.minimum !== "yes" || count !== 12n || magi === null || magi < 0n)
      return money(annual) + " annualized · Review required";
    return (
      money(annual) +
      (annual * 10000n <= magi * BigInt(planRules[p.year].basisPoints)
        ? " · Within limit"
        : " · Above limit")
    );
  }
  return {
    self: offer(c.self),
    family: offer(c.family),
    paid: cost(c.paid),
    advance,
    allowed,
    review,
    excess:
      review || c.status !== "enrolled" || advance === null || allowed === null
        ? null
        : advance - allowed,
  };
}

export function monthlyScenario(
  costs: string,
  contributions: string,
  lostPay: string,
  start: string,
) {
  if (!/^(?:[1-9]|1[0-2])$/.test(start)) return null;
  const [cost, help, pay] = [costs, contributions, lostPay].map(amount);
  if (cost == null || help == null || pay == null) return null;
  const change = help - cost - pay;
  return { start: Number(start), change, yearChange: change * BigInt(13 - Number(start)) };
}

// A covered person can be selected by either planner key or workspace ID.
// Leave the original choices inspectable, but never add an ambiguous payment twice.
export function coverageCalendar(p: HouseholdPlan) {
  const members = new Map(p.people.filter((d) => d.member).map((d) => [d.key, d.member]));
  return Array.from({ length: 12 }, (_, i) => {
    const month = i + 1;
    const periods = p.coverage.filter((c) => Number(c.from) <= month && month <= Number(c.through));
    const enrolled = periods.filter((c) => c.status === "enrolled");
    const marketplace = enrolled.filter((c) => c.kind === "marketplace");
    const overlap = marketplace.length > 1;
    const seen = new Map<string, Coverage>();
    const duplicates = new Set<Coverage>();
    for (const c of enrolled) {
      const identity = JSON.stringify([
        c.kind,
        c.label.trim().toLowerCase(),
        members.get(c.person) ?? c.person,
      ]);
      const first = seen.get(identity);
      if (first) {
        duplicates.add(first);
        duplicates.add(c);
      } else seen.set(identity, c);
    }
    const paid =
      enrolled.length && !overlap && !duplicates.size
        ? sumKnown(enrolled.map((c) => amount(c.paid)))
        : null;
    return { month, periods, enrolled, paid, overlap, duplicates };
  });
}
// Changing the coverage type hides the 1095-A inputs. Preserve them until
// corrected and flag the discrepancy instead of dropping a possible advance.
export function retainedMarketplaceAmounts(c: Coverage) {
  return (
    c.kind !== "marketplace" &&
    [c.premium, c.benchmark, c.advance, c.allowed].some((s) => s !== "" && amount(s) !== 0n)
  );
}

// A non-enrolled row can still carry an advance. Check every policy before
// filtering for enrolled months, including when no enrolled row remains.
export function marketplaceEnrollmentIssue(c: Coverage) {
  if (retainedMarketplaceAmounts(c))
    return "Review Marketplace amounts on a different coverage type. Restore Marketplace coverage or clear unrelated amounts in Household planner.";
  if (c.kind !== "marketplace") return null;
  if (c.status === "unknown" || c.status === "pending")
    return "Resolve pending or unknown Marketplace enrollment in Household planner.";
  if (c.status === "declined" && c.advance !== "" && amount(c.advance) !== 0n)
    return "Resolve the advance payment on declined Marketplace coverage.";
  return null;
}

// Manual review and advance exposure can use column C before the full
// Form 1095-A is available. Check column A whenever it is supplied.
export function marketplaceAdvanceIssue(c: Coverage) {
  const enrollment = marketplaceEnrollmentIssue(c);
  if (enrollment || c.kind !== "marketplace" || c.status !== "enrolled") return enrollment;
  if (Number(c.from) > Number(c.through)) return "Check the Marketplace coverage dates.";
  const advance = amount(c.advance);
  if (advance === null) return "Enter the monthly advance credit. Use zero for none.";
  if (c.premium !== "") {
    const premium = amount(c.premium);
    if (premium === null || premium === 0n) return "Check the monthly enrollment premium.";
    if (advance > premium)
      return "Advance exceeds enrollment premium. Check the corrected statement.";
  }
  return null;
}

export function reconciliation(p: HouseholdPlan) {
  const rows = p.coverage.filter((c) => c.kind === "marketplace" && c.status === "enrolled");
  const overlap = coverageCalendar(p).some((m) => m.overlap);
  const results = rows.map((c) => coverageEstimate(c, p));
  const issue = p.coverage.map(marketplaceAdvanceIssue).find((v) => v !== null) ?? null;
  const complete = rows.length && !overlap && !issue;
  return {
    count: rows.length,
    overlap,
    review: issue ?? results.find((r) => r.review)?.review ?? null,
    advance: complete ? sumKnown(results.map((r) => r.advance)) : null,
    excess: complete ? sumKnown(results.map((r) => r.excess)) : null,
  };
}

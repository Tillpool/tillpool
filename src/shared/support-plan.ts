import { paymentAccount } from "./accounts.js";
import type { State } from "./domain.js";
import type { FinanceModule } from "./finance-types.js";
import type { Scenario } from "./forecast.js";
import {
  currentPlan,
  planHistory,
  planYears,
  coverageCalendar,
  type PlanYear,
  type HouseholdPlan,
} from "./household-plan.js";
import { parseMoney } from "./money.js";
import { canonical, check, id, integer, object, text, validDate } from "./validation.js";

export const changeTypes = {
  care: "Care and transportation",
  living: "Food and housing",
  premium: "Health premium",
  other: "Other support cost",
  lost: "Lost take-home pay",
  income: "Additional household income",
  expense: "Other household expense",
  reserve: "Set aside for taxes",
  tax: "Pay taxes",
};
export const repeats = {
  monthly: "Monthly",
  once: "Once",
  quarterly: "Quarterly",
  yearly: "Yearly",
  weekly: "Weekly",
  biweekly: "Every two weeks",
};
export const awardStates = {
  checking: "Researching",
  applied: "Applied",
  approved: "Approved",
  closed: "Closed",
};
export const awardUses = {
  track: "Track only",
  offset: "Reduce a specific cost",
  cash: "New household cash",
};
export const programs = {
  ssi: "Supplemental Security Income",
  survivor: "Social Security survivors",
  medicare: "Medicare Savings Programs",
  health: "MO HealthNet",
  care: "Child care subsidy",
  respite: "Caregiver or respite assistance",
  other: "Other assistance",
};
export function newChange(key: string, start: string) {
  return {
    key,
    person: "",
    label: "",
    kind: "care" as keyof typeof changeTypes,
    start,
    end: "",
    frequency: "monthly" as keyof typeof repeats,
    amount: "",
  };
}
export function newAward(key: string) {
  return {
    key,
    person: "",
    program: "other" as keyof typeof programs,
    status: "checking" as keyof typeof awardStates,
    use: "track" as keyof typeof awardUses,
    target: "",
    start: "",
    end: "",
    amount: "",
    review: "",
  };
}
export function newFund(key: string, start: string) {
  return { key, person: "", start, end: "", balance: "", floor: "0", limit: "" };
}
export type Change = ReturnType<typeof newChange>;
export type Award = ReturnType<typeof newAward>;
export type Fund = ReturnType<typeof newFund>;
export type PremiumLink = {
  key: string;
  year: PlanYear;
  policy: string;
  version: string;
  day: string;
};
export function newSupportPlan(asOf: string) {
  return {
    id: "support-forecast",
    beforeVersion: null as string | null,
    asOf,
    months: "12",
    scenario: "base" as Scenario,
    account: "",
    buffer: "0",
    changes: [] as Change[],
    awards: [] as Award[],
    funds: [] as Fund[],
    premiums: [] as PremiumLink[],
  };
}
export type SupportPlan = ReturnType<typeof newSupportPlan>;
export function supportHistory(state: Pick<State, "financeEvents">) {
  return state.financeEvents
    .filter((e) => e.type === "support-forecast")
    .map((e) => ({ version: e.id, plan: e.value as unknown as SupportPlan }));
}
export function savedSupport(state: Pick<State, "financeEvents">) {
  return supportHistory(state).at(-1);
}
export function supportPeople(state: State) {
  const people = new Map<string, { name: string; archived: boolean; year: number }>();
  for (const year of planYears) {
    for (const d of currentPlan(state, year)?.plan.people ?? [])
      people.set(d.key, { name: d.name, archived: d.archived, year });
  }
  return people;
}
export function eligibleCost(kind: Change["kind"]) {
  return kind === "care" || kind === "living" || kind === "premium" || kind === "other";
}
function coveredPerson(plan: HouseholdPlan, person: string) {
  return plan.people.find((d) => d.key === person || (person && d.member === person))?.key ?? "";
}
export function premiumOptions(state: State, replay = false) {
  return planYears.flatMap((year) => {
    const current = currentPlan(state, year);
    if (!current) return [];
    const calendar = coverageCalendar(current.plan);
    return current.plan.coverage
      .filter((c) => c.status === "enrolled")
      .map((c) => ({
        year,
        version: current.version,
        policy: c.key,
        row: c,
        person: coveredPerson(current.plan, c.person),
        ready:
          c.paid !== "" &&
          // Older saved links must still replay. A live forecast always
          // requires resolution of duplicate person references.
          (replay || !calendar.some((m) => m.duplicates.has(c))) &&
          !(c.kind === "marketplace" && calendar.some((m) => m.overlap && m.enrolled.includes(c))),
      }));
  });
}
function shape(value: unknown, sample: object) {
  const row = object(value),
    keys = Object.keys(sample);
  check(
    Object.keys(row).length === keys.length && keys.every((k) => Object.hasOwn(row, k)),
    "Invalid support forecast fields.",
  );
}
function selection(value: unknown, options: object) {
  check(typeof value === "string" && Object.hasOwn(options, value), "Invalid forecast selection.");
}
function positive(value: string, field: string) {
  check(value !== "" && parseMoney(value) > 0n, "Enter a positive " + field + ".");
}
function dates(first: string, last: string) {
  validDate(first);
  check(last === "" || validDate(last) >= first, "Last date must be on or after the first date.");
}
export function validWindow(asOf: string, months: string) {
  validDate(asOf);
  check(
    typeof months === "string" && /^[1-9]\d?$/.test(months) && Number(months) <= 60,
    "Choose 1 to 60 months.",
  );
  const year = Number(asOf.slice(0, 4)),
    month = Number(asOf.slice(5, 7));
  check(
    year >= 1900 && year * 12 + month + Number(months) <= 10000 * 12,
    "Choose a forecast ending by December 9999.",
  );
  return new Date(Date.UTC(year, month + Number(months), 0)).toISOString().slice(0, 10);
}
export function premiumPeriod(
  { year, row }: Pick<ReturnType<typeof premiumOptions>[number], "year" | "row">,
  day: number,
) {
  const firstDay = Math.min(day, new Date(Date.UTC(year, Number(row.from), 0)).getUTCDate());
  return {
    start: year + "-" + row.from.padStart(2, "0") + "-" + String(firstDay).padStart(2, "0"),
    end: new Date(Date.UTC(year, Number(row.through), 0)).toISOString().slice(0, 10),
  };
}
/** Compare each link with its original version, even after a policy is withdrawn. */
export function premiumReviews(
  state: State,
  links: PremiumLink[],
  choices = premiumOptions(state),
) {
  const historyByYear = new Map<number, ReturnType<typeof planHistory>>();
  return links.map((link) => {
    shape(link, { key: "", year: 0, policy: "", version: "", day: "" });
    const option = choices.find((o) => o.year === link.year && o.policy === link.policy);
    let history = historyByYear.get(link.year);
    if (!history) {
      history = planHistory(state, link.year);
      historyByYear.set(link.year, history);
    }
    const original = history.find((v) => v.version === link.version)?.plan;
    const old = original?.coverage.find((c) => c.key === link.policy);
    const person = original && old ? coveredPerson(original, old.person) : undefined;
    // Different workspace members can both resolve to shared household costs.
    // Do not transfer a benefit solely because the resolved group matches.
    const status =
      !option || !old
        ? "unavailable"
        : old.person !== option.row.person || person !== option.person
          ? "reassigned"
          : !option.ready
            ? "incomplete"
            : canonical(old) !== canonical(option.row)
              ? "changed"
              : "current";
    return { link, old, person, option, status } as const;
  });
}

/** A copied premium must still have the same source, months, payer and cash amount. */
export function premiumChanges(state: State, p: SupportPlan, replay = false): Change[] {
  if (!p.premiums.length) return [];
  const seen = new Set<string>();
  const reviews = premiumReviews(state, p.premiums, premiumOptions(state, replay));
  return reviews.map(({ link, option, status }) => {
    check(
      option && status === "current",
      "A linked premium changed or is unavailable. Review it under Cash changes.",
    );
    const identity = link.year + "/" + link.policy;
    check(!seen.has(identity), "Include each premium period only once.");
    seen.add(identity);
    check(typeof link.day === "string" && /^[1-9]\d?$/.test(link.day), "Choose a premium due day.");
    const day = integer(Number(link.day), 1, 31);
    const { start, end } = premiumPeriod(option, day);
    return {
      ...newChange(link.key, start),
      kind: "premium",
      person: option.person,
      label: option.row.label,
      amount: option.row.paid,
      end,
    };
  });
}
export function validateSupport(
  state: State,
  p: SupportPlan,
  replay = false,
  expectedVersion?: string | null,
): Change[] {
  shape(p, newSupportPlan(""));
  check(p.id === "support-forecast", "Invalid support forecast ID.");
  const currentVersion =
    expectedVersion !== undefined ? expectedVersion : (savedSupport(state)?.version ?? null);
  check(
    p.beforeVersion === currentVersion,
    "Support forecast changed. Review the saved version before editing.",
  );
  validWindow(p.asOf, p.months);
  selection(p.scenario, { base: true, optimistic: true, conservative: true });
  parseMoney(p.buffer);
  if (p.account !== "") paymentAccount(state, p.account, "household", "bank");
  const people = supportPeople(state),
    keys = new Set<string>();
  for (const rows of [p.changes, p.awards, p.funds, p.premiums]) {
    check(Array.isArray(rows) && rows.length <= 100, "Use up to 100 rows per forecast section.");
    for (const row of rows) {
      const key = id(object(row).key);
      check(!keys.has(key), "Duplicate forecast row ID.");
      keys.add(key);
    }
  }
  for (const row of [...p.changes, ...p.awards, ...p.funds]) {
    check(row.person === "" || people.has(row.person), "Choose a saved person or the household.");
  }
  for (const c of p.changes) {
    shape(c, newChange("", ""));
    text(c.label, "Short label", 48, true);
    selection(c.kind, changeTypes);
    selection(c.frequency, repeats);
    dates(c.start, c.end);
    check(c.frequency !== "once" || c.end === "", "One-time costs have only one date.");
    positive(c.amount, "amount for each cash change");
  }
  const linkedPremiums = premiumChanges(state, p, replay);
  const allCosts = [...p.changes, ...linkedPremiums];
  for (const a of p.awards) {
    shape(a, newAward(""));
    selection(a.program, programs);
    selection(a.status, awardStates);
    selection(a.use, awardUses);
    if (a.review !== "") validDate(a.review);
    if (a.start !== "" || a.end !== "") dates(a.start, a.end);
    if (a.amount !== "") parseMoney(a.amount);
    if (a.use !== "track" && (a.status === "approved" || a.status === "applied")) {
      check(a.start !== "", "Enter the expected benefit start or select Track only.");
      positive(a.amount, "monthly benefit amount or select Track only");
    }
    if (a.use === "offset") {
      check(
        allCosts.some((c) => c.key === a.target && c.person === a.person && eligibleCost(c.kind)),
        "Link assistance to a support cost for the same person.",
      );
    } else check(a.target === "", "Choose a cost only for a cost reduction.");
  }
  const funded = new Set<string>();
  for (const f of p.funds) {
    shape(f, newFund("", ""));
    dates(f.start, f.end);
    check(!funded.has(f.person), "Use one savings balance per person or shared group.");
    funded.add(f.person);
    check(
      parseMoney(f.balance) >= parseMoney(f.floor),
      "The protected amount exceeds the savings balance.",
    );
    positive(f.limit, "monthly savings limit");
  }
  return linkedPremiums;
}
export const module: FinanceModule = {
  kinds: ["support-forecast"],
  financialKinds: [],
  entries: () => [],
  accounts: () => [],
  records: () => [],
  validate(state, event, context) {
    check(event.id !== event.value.id, "Use a separate forecast operation ID.");
    const expectedVersion = context
      ? (context.latestVersionByKey.get("support-forecast:support-forecast") ?? null)
      : undefined;
    validateSupport(state, event.value as unknown as SupportPlan, !!context, expectedVersion);
  },
};

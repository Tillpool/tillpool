import {
  amount,
  planRules,
  supportEstimate,
  yearEndAge,
  type Dependent,
  type HouseholdPlan,
  type PlanYear,
  type SupportSources,
} from "./household-plan.js";
import type { TaxActivity } from "./tax-finance-core.js";
import { check, object } from "./validation.js";

export const PROJECTION_RULE_ID = "US-MO-2026.6";

// Period ordinals refer to the saved plan version in the projection fingerprint.
// Keep policy aliases, coverage keys and household member details out of the review.
export interface HealthChoice {
  period: number;
  activityId: string;
  offer: "unknown" | "eligible" | "none";
}

export function healthPeriods(plan?: HouseholdPlan) {
  return (
    plan?.coverage.filter(
      (c) => c.status === "enrolled" && ["individual", "medicare", "marketplace"].includes(c.kind),
    ) ?? []
  );
}

export function validateHealth(
  choices: HealthChoice[],
  plan: HouseholdPlan | undefined,
  activities: TaxActivity[],
) {
  const periods = healthPeriods(plan);
  check(
    Array.isArray(choices) && choices.length > 0 && choices.length <= periods.length,
    "Choose coverage periods for the self-employed health deduction.",
  );
  const seen = new Set<number>();
  for (const c of choices) {
    check(
      Object.keys(object(c)).length === 3 &&
        Number.isInteger(c.period) &&
        c.period >= 1 &&
        c.period <= periods.length &&
        !seen.has(c.period) &&
        ["unknown", "eligible", "none"].includes(c.offer) &&
        activities.some((a) => a.kind === "business" && a.id === c.activityId),
      "Assign each enrolled health period once to a business and review employer eligibility.",
    );
    seen.add(c.period);
  }
}

export function marketplacePeriods(plan?: HouseholdPlan) {
  return plan?.coverage.filter((c) => c.kind === "marketplace" && c.status === "enrolled") ?? [];
}

// The saved plan determines order. A new plan version invalidates the review.
// These keys are confirmations, never identifiers or nicknames from the plan.
export const childIdChoices = {
  "": "Review identification",
  ctc: "Timely work-valid SSN",
  odc: "Other timely tax ID only",
};
export type ChildId = keyof typeof childIdChoices;
export function childIdChoice(checks: string[], position: number): ChildId {
  if (checks.includes("ctc-" + position)) return "ctc";
  if (checks.includes("odc-" + position)) return "odc";
  return "";
}

function claimRow(d: Dependent, position: number, sources: SupportSources, year: PlanYear) {
  const problems: string[] = [];
  const age = yearEndAge(d);
  const child = d.relation === "child";
  const under17 = d.claim === "yes" && child && age !== null && age < 17;
  const together = d.stay === "full" || d.stay === "majority";
  if (d.claim === "unknown") problems.push("Choose whether to claim this person.");
  if (d.claim === "yes") {
    if (d.general !== "yes") problems.push("Confirm the general tax and filing requirements.");
    if (d.otherClaim !== "no")
      problems.push("Resolve any competing claim, release or shared support.");
    const support = supportEstimate(d, sources);
    if (support.missing) problems.push("Repair the unavailable support link.");
    else if (support.majority === null)
      problems.push("Complete the annual support worksheet for all payers. Enter zero for none.");
    if (d.relation === "unknown") problems.push("Confirm the relationship to a filer.");
    else if (child) {
      if (age === null) problems.push("Enter age at year end.");
      else if (age >= 19 && !(age < 24 && d.student === "yes") && d.disability !== "yes")
        problems.push(
          "Review the age, full-time student or permanent disability test. Check the listed-relative rules separately.",
        );
      if (!together)
        problems.push(
          "Confirm a common main home for more than half the year. Review custody or exceptions separately.",
        );
      if (support.selfSupports)
        problems.push("The child provided more than half of their own support.");
    } else {
      if (d.qualifyingChild !== "no")
        problems.push("Confirm this person is not a qualifying child of any taxpayer.");
      if (d.relation === "other" && d.stay !== "full")
        problems.push(
          "A household member outside the relationship list must live with you all year.",
        );
      const gross = amount(d.gross);
      const limit = planRules[year].relative;
      if (gross === null || gross >= BigInt(limit) * 100n)
        problems.push(
          "Confirm qualifying-relative gross income below $" + limit.toLocaleString("en-US") + ".",
        );
      if (support.majority === false)
        problems.push(
          "You must provide more than half of a qualifying relative’s full-year support.",
        );
    }
  }
  return { person: d, position, problems, under17, together };
}

export function claimRows(plan: HouseholdPlan, sources: SupportSources) {
  return plan.people
    .filter((d) => !d.archived)
    .map((d, i) => claimRow(d, i + 1, sources, plan.year));
}
export type ClaimRow = ReturnType<typeof claimRow>;

export function validChildIdChecks(rows: ClaimRow[], checks: string[]) {
  const choices = new Set(rows.filter((r) => r.under17).map((r) => String(r.position)));
  return checks.every((key) => /^(ctc|odc)-[1-9]\d*$/.test(key) && choices.delete(key.slice(4)));
}

// No support or dependency-claim test for EIC. Screen conservatively, including
// children the household won't claim and people whose relationship is unknown.
export function eicCandidates(rows: ClaimRow[]) {
  return rows.filter(
    ({ person: d }) =>
      d.relation === "child" || d.relation === "unknown" || d.qualifyingChild === "yes",
  );
}

// Ordinals are pinned to the review context. No names, policy numbers, tax
// IDs or immigration information are needed in the event or handoff.
export function validCreditChoices(
  rows: ClaimRow[],
  plan: HouseholdPlan | undefined,
  rentals: TaxActivity[],
  choices: string[],
) {
  const groups = [
    ["eic-eligible", "eic-ineligible"],
    ["refund-receive", "refund-exclude"],
    ...eicCandidates(rows).map(({ position: i }) => ["eic-count-" + i, "eic-omit-" + i]),
    ...rentals.map((_, i) => ["passive-" + (i + 1), "nonpassive-" + (i + 1)]),
    ...marketplacePeriods(plan).map((_, i) => [
      "ptc-eligible-" + (i + 1),
      "ptc-ineligible-" + (i + 1),
    ]),
  ];
  const other = new Set(choices);
  for (const group of groups) {
    if (group.filter((c) => other.delete(c)).length > 1) return false;
  }
  return validChildIdChecks(rows, [...other]);
}

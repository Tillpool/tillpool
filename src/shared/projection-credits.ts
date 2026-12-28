import {
  childIdChoice,
  eicCandidates,
  possibleEic,
  validChildIdChecks,
  type ClaimRow,
} from "./dependent-credits.js";
import { earnedIncomeCredit } from "./earned-income.js";
import { yearEndAge, type HouseholdPlan } from "./household-plan.js";
import { marketplacePeriods, marketplaceReconciliation } from "./marketplace.js";
import type { TaxActivity } from "./tax-finance.js";
import { positive } from "./tax-projection-rules.js";
import type { ProjectionActivity } from "./tax-projection.js";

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

export function reconcilePremiums(
  plan: HouseholdPlan | undefined,
  filers: string[],
  agi: bigint,
  checks: string[],
  issues: string[],
) {
  if (!plan) return null;
  const choices = marketplacePeriods(plan).map((_, i) => {
    if (checks.includes("ptc-ineligible-" + (i + 1))) return "ineligible";
    if (checks.includes("ptc-eligible-" + (i + 1))) return "eligible";
    return undefined;
  });
  const result = marketplaceReconciliation(plan, agi, choices, filers);
  issues.push(...result.issues);
  return result.detail;
}

export function projectEic(
  joint: boolean,
  earned: bigint,
  agi: bigint,
  rows: ClaimRow[],
  rentals: TaxActivity[],
  activities: ProjectionActivity[],
  checks: string[],
  issues: string[],
) {
  if (!possibleEic(joint, rows, earned, agi) || checks.includes("eic-ineligible"))
    return { amount: 0n, children: null, investment: null };
  if (!checks.includes("eic-eligible"))
    issues.push("Complete the earned-income credit and Missouri Working Family credit review.");
  let children = 0;
  for (const { person, position, under17, together } of eicCandidates(rows)) {
    if (checks.includes("eic-omit-" + position)) continue;
    const age = yearEndAge(person);
    const ageTest =
      age !== null &&
      (age < 19 || (age < 24 && person.student === "yes") || person.disability === "yes");
    if (
      !checks.includes("eic-count-" + position) ||
      !ageTest ||
      !together ||
      person.relation !== "child" ||
      person.otherClaim !== "no" ||
      (under17 && childIdChoice(checks, position) !== "ctc")
    ) {
      issues.push(
        "Review earned-income credit child " +
          position +
          " for relationship, age, residence, competing claims and timely SSN.",
      );
    } else children++;
  }
  let passive = 0n;
  for (const [i, r] of rentals.entries()) {
    if (checks.includes("passive-" + (i + 1)))
      passive += BigInt(activities.find((a) => a.activityId === r.id)?.allowedRentalCents ?? "0");
    else if (!checks.includes("nonpassive-" + (i + 1)))
      issues.push(
        "Review passive income treatment for rental " +
          (i + 1) +
          " on Publication 596 Worksheet 1.",
      );
  }
  const investment = positive(passive);
  return {
    amount: earnedIncomeCredit(joint, children, earned, agi, investment),
    children,
    investment,
  };
}

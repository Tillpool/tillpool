import {
  amount,
  incomeTotal,
  planRules,
  supportEstimate,
  yearEndAge,
  type Dependent,
  type HouseholdPlan,
  type SupportSources,
} from "./household-plan.js";
import { eicIncomeLimit } from "./earned-income.js";
import { positive, ratio } from "./tax-projection-rules.js";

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

function claimRow(d: Dependent, position: number, sources: SupportSources) {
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
      if (gross === null || gross >= BigInt(planRules[2026].relative) * 100n)
        problems.push("Confirm qualifying-relative gross income below $5,300.");
      if (support.majority === false)
        problems.push(
          "You must provide more than half of a qualifying relative’s full-year support.",
        );
    }
  }
  return { person: d, position, problems, under17, together };
}

export function claimRows(plan: HouseholdPlan | undefined, sources: SupportSources) {
  if (plan?.year !== 2026) return [];
  return plan.people.filter((d) => !d.archived).map((d, i) => claimRow(d, i + 1, sources));
}
export type ClaimRow = ReturnType<typeof claimRow>;

export function claimCounts(rows: ClaimRow[], checks: string[]) {
  let children = 0,
    others = 0;
  for (const row of rows) {
    if (row.problems.length) return null;
    if (row.person.claim !== "yes") continue;
    const choice = row.under17 ? childIdChoice(checks, row.position) : "odc";
    if (!choice) return null;
    if (choice === "ctc") children++;
    else others++;
  }
  return { children, others };
}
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
export function possibleEic(joint: boolean, rows: ClaimRow[], earned: bigint, agi: bigint) {
  const limit = eicIncomeLimit(joint, eicCandidates(rows).length);
  return earned > 0n && earned < limit && agi < limit;
}

// 2026 Schedule 8812 Part I. Outside the annual projection a worksheet can
// show the phaseout before the user supplies a separate line 13 tax limit.
export function dependentCredits(
  counts: { children: number; others: number },
  joint: boolean,
  modifiedAgi: bigint,
  capacity: bigint | null,
) {
  const child = BigInt(counts.children) * 220000n;
  const other = BigInt(counts.others) * 50000n;
  const excess = positive(modifiedAgi - (joint ? 40000000n : 20000000n));
  const reduction = ((excess + 99999n) / 100000n) * 5000n;
  const available = positive(child + other - reduction);
  const used = capacity === null ? null : capacity < available ? capacity : available;
  const remainder = used === null ? null : available - used;
  const refundableLimit = BigInt(counts.children) * 170000n;
  const possibleAdditional =
    remainder === null ? null : remainder < refundableLimit ? remainder : refundableLimit;
  return { ...counts, child, other, reduction, available, used, remainder, possibleAdditional };
}

// Schedule 8812 Part II. The three-child alternative is the net payroll
// worksheet amount after EIC. Only require it when it could increase the credit.
export function additionalChildCredit(
  children: number,
  limit: bigint | null,
  earned: bigint | null,
  payrollAlternative: bigint | null,
) {
  const regular = earned === null ? null : ratio(positive(earned - 250000n), 15n, 100n);
  const needsPayroll = children >= 3 && limit !== null && regular !== null && regular < limit;
  const alternative = needsPayroll ? payrollAlternative : 0n;
  const allowance =
    alternative === null || regular === null ? null : regular > alternative ? regular : alternative;
  const additional =
    limit === 0n
      ? 0n
      : allowance === null || limit === null
        ? null
        : allowance < limit
          ? allowance
          : limit;
  return { additional, needsPayroll, regular };
}

// A temporary line 27 illustration only. Never post or include this amount in
// projected liability or payments without resolving Schedule 3-A.
export function creditIllustration(
  plan: HouseholdPlan,
  sources: SupportSources,
  checks: string[],
  capacity: string,
  earnedIncome: string,
  payrollAlternative: string,
) {
  const agi = incomeTotal(plan);
  if (plan.year !== 2026 || !plan.filers || agi === null) return null;
  const rows = claimRows(plan, sources);
  const counts = claimCounts(rows, checks);
  if (!counts) return null;
  const credit = dependentCredits(counts, plan.filers === "2", agi, amount(capacity));
  const { additional, needsPayroll } = additionalChildCredit(
    counts.children,
    credit.possibleAdditional,
    amount(earnedIncome),
    amount(payrollAlternative),
  );
  return {
    ...credit,
    additional,
    needsPayroll,
    combined: credit.used === null || additional === null ? null : credit.used + additional,
  };
}

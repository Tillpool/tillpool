import { amount, incomeTotal, type HouseholdPlan, type SupportSources } from "./household-plan.js";
import { eicIncomeLimit } from "./earned-income.js";
import {
  childIdChoices,
  childIdChoice,
  claimRows,
  eicCandidates,
  validChildIdChecks,
  type ChildId,
  type ClaimRow,
} from "./projection-validation.js";
import { positive, ratio } from "./tax-projection-rules.js";

export {
  childIdChoices,
  childIdChoice,
  claimRows,
  eicCandidates,
  validChildIdChecks,
  type ChildId,
  type ClaimRow,
};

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

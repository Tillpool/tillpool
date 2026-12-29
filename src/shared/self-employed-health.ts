import {
  amount,
  coverageCalendar,
  yearEndAge,
  type Coverage,
  type HouseholdPlan,
} from "./household-plan.js";
import { reconcilePremiums } from "./projection-credits.js";
import type { TaxActivity } from "./tax-finance.js";
import { positive, ratio } from "./tax-projection-rules.js";
import { check, object } from "./validation.js";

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

export function eligibilityMonths(
  plan: HouseholdPlan,
  c: Coverage,
  owner: string,
  offer: HealthChoice["offer"],
) {
  const keys = new Set([
    "",
    owner,
    ...plan.people.filter((d) => d.member === owner).map((d) => d.key),
  ]);
  const offers = plan.coverage.filter((e) => e.kind === "employer" && keys.has(e.person));
  const eligible: number[] = [],
    excluded: number[] = [],
    unknown: number[] = [];
  for (let month = Number(c.from); month <= Number(c.through); month++) {
    const matching = offers.filter((e) => Number(e.from) <= month && month <= Number(e.through));
    if (offer === "eligible" || matching.some((e) => e.subsidized === "yes")) excluded.push(month);
    else if (offer === "unknown" || matching.some((e) => e.subsidized === "unknown"))
      unknown.push(month);
    else eligible.push(month);
  }
  return { eligible, excluded, unknown };
}

interface Business {
  activityId: string;
  personId: string;
  profit: bigint;
  active: boolean;
}
type Credit = ReturnType<typeof reconcilePremiums>;

// Form 8962 may combine months into line 11. Allocate a uniform annual
// amount by cumulative shares so even disjoint periods conserve every cent.
function monthlyCredits(credit: Credit) {
  const months = Array<bigint>(13).fill(0n);
  for (const row of credit?.periods ?? []) {
    const count = BigInt(row.through - row.from + 1);
    let previous = 0n;
    for (let month = row.from; month <= row.through; month++) {
      const share = ratio(BigInt(row.allowedCents), BigInt(month - row.from + 1), count);
      months[month] = share - previous;
      previous = share;
    }
  }
  return months;
}

// Work in the same active/inactive order as the QBI calculation. Allocate
// differences between rounded running shares, including every trade even
// when it has no plan. Rounding each cap independently can create cents.
function allocatedAdjustments(
  businesses: Business[],
  members: { personId: string; profit: bigint; se: { deduction: bigint } }[],
) {
  const adjustments = new Map<string, bigint>();
  for (const owner of members) {
    if (owner.profit <= 0n) continue;
    const owned = businesses.filter((b) => b.personId === owner.personId);
    let cumulative = 0n;
    let previous = 0n;
    for (const trade of owned.sort((a, b) => Number(b.active) - Number(a.active))) {
      cumulative += positive(trade.profit);
      const current = ratio(owner.se.deduction, cumulative, owner.profit);
      adjustments.set(trade.activityId, current - previous);
      previous = current;
    }
  }
  return adjustments;
}

export function projectHealth(
  plan: HouseholdPlan | undefined,
  choices: HealthChoice[],
  businesses: Business[],
  members: { personId: string; profit: bigint; se: { deduction: bigint }; agi: bigint }[],
  checks: string[],
  issues: string[],
) {
  const periods = healthPeriods(plan);
  const calendar = plan && choices.length ? coverageCalendar(plan) : [];
  const assigned = choices.map((choice) => {
    const c = periods[choice.period - 1]!;
    const business = businesses.find((b) => b.activityId === choice.activityId)!;
    const { eligible, excluded, unknown } = eligibilityMonths(
      plan!,
      c,
      business.personId,
      choice.offer,
    );
    const label = "Health period " + choice.period + " · ";
    if (unknown.length)
      issues.push(
        label +
          "Resolve subsidized employer eligibility for every month, including declined offers.",
      );
    const paid = amount(c.paid);
    const marketplace = c.kind === "marketplace";
    const premium = marketplace ? amount(c.premium) : paid;
    if (eligible.length) {
      if (calendar.some((m) => m.duplicates.has(c) && eligible.includes(m.month)))
        issues.push(
          label +
            "Overlapping coverage for the same person. Check linked household and dependent records in Household planner.",
        );
      if (c.person && !members.some((m) => m.personId === c.person)) {
        const dependent = plan!.people.find((d) => d.key === c.person || d.member === c.person);
        if (
          !dependent ||
          dependent.archived ||
          (dependent.claim !== "yes" &&
            !(dependent.relation === "child" && (yearEndAge(dependent) ?? 27) < 27))
        )
          issues.push(
            label +
              "Confirm an eligible filer, dependent or child under age 27 for these premiums.",
          );
      }
      if (paid === null || premium === null || premium <= 0n)
        issues.push(label + "Enter the paid monthly premium in Household planner.");
      else if (marketplace && premium - paid !== amount(c.advance))
        issues.push(
          label +
            "Check the amount paid plus advance against the full Marketplace enrollment premium.",
        );
    }
    return {
      ...choice,
      kind: c.kind,
      from: Number(c.from),
      through: Number(c.through),
      eligible,
      excluded,
      premiumCents: ((premium ?? 0n) * BigInt(eligible.length)).toString(),
    };
  });
  const adjustments = allocatedAdjustments(businesses, members);
  const trades = businesses.flatMap((b) => {
    const rows = assigned.filter((p) => p.activityId === b.activityId);
    if (!rows.length) return [];
    // Form 7206 lines 4–10. Other filers' trades and wages never increase this cap.
    const halfSe = adjustments.get(b.activityId) ?? 0n;
    const limit = positive(b.profit - halfSe);
    const gross = rows.reduce((n, r) => n + BigInt(r.premiumCents), 0n);
    const months = rows.flatMap((r) => (r.kind === "marketplace" ? r.eligible : []));
    return [{ ...b, halfSe, gross, limit, months }];
  });
  const base = members.reduce((n, m) => n + m.agi, 0n);
  const reconcile = (deductions: bigint[]) =>
    reconcilePremiums(
      plan,
      members.map((m) => m.personId),
      base - deductions.reduce((n, d) => n + d, 0n),
      checks,
      issues,
    );
  function allocate(credit: Credit) {
    const monthly = monthlyCredits(credit);
    return trades.map((t) => t.months.reduce((sum, m) => sum + monthly[m]!, 0n));
  }
  function deduct(credits: bigint[]) {
    return trades.map((t, i) => {
      const net = positive(t.gross - credits[i]!);
      return net < t.limit ? net : t.limit;
    });
  }
  // Rev. Proc. 2014-41 §§5–6. Start with gross specified premiums (no
  // repayment cap in 2026). Subtract the allocable PTC, never the advance.
  let credits = allocate(null);
  let deductions = deduct(credits);
  let premium = reconcile(deductions);
  let method = "Form 7206";
  if (premium && trades.some((t) => t.months.length)) {
    const initial = allocate(premium);
    const seen = new Set<string>();
    method = "Iterative";
    for (let step = 0; step < 32; step++) {
      credits = allocate(premium);
      const next = deduct(credits);
      if (next.every((n, i) => n === deductions[i])) break;
      // Rounded contributions and eligibility cliffs can oscillate. Section
      // 5.02 uses the *first* credit for the deduction, then recalculates PTC.
      seen.add(deductions.join(","));
      if (step === 31 || seen.has(next.join(","))) {
        method = "Alternative";
        credits = initial;
        deductions = deduct(initial);
      } else deductions = next;
      premium = reconcile(deductions);
      if (!premium || method === "Alternative") break;
    }
  }
  const finalCredits = allocate(premium);
  const results = trades.map((t, i) => {
    if (deductions[i]! + finalCredits[i]! > t.gross)
      issues.push(
        "The health deduction and allocated premium credit exceed eligible premiums. Review separately.",
      );
    return {
      activityId: t.activityId,
      personId: t.personId,
      active: t.active,
      profitCents: t.profit.toString(),
      halfSeCents: t.halfSe.toString(),
      limitCents: t.limit.toString(),
      premiumCents: t.gross.toString(),
      creditUsedCents: credits[i]!.toString(),
      finalCreditCents: finalCredits[i]!.toString(),
      deductionCents: deductions[i]!.toString(),
    };
  });
  return {
    premium,
    detail: results.length ? { method, periods: assigned, trades: results } : null,
  };
}

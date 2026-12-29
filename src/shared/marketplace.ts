import {
  amount,
  householdEstimate,
  retainedMarketplaceAmounts,
  type HouseholdPlan,
} from "./household-plan.js";
import { decimal } from "./money.js";
import { positive, ratio } from "./tax-projection-rules.js";

// 2026 Form 8962, Table 2. Interpolate at the truncated line 5 percentage,
// with a step at 133% and a flat rate from 300% through exactly 400%.
export function applicableBasisPoints(percent: number) {
  if (percent < 100 || percent > 400) return null;
  if (percent < 133) return 210;
  for (const [from, to, low, high] of [
    [133, 150, 314, 419],
    [150, 200, 419, 660],
    [200, 250, 660, 844],
    [250, 300, 844, 996],
  ] as const) {
    if (percent < to)
      return low + Number(ratio(BigInt(percent - from), BigInt(high - low), BigInt(to - from)));
  }
  return 996;
}

export function marketplacePeriods(plan?: HouseholdPlan) {
  return plan?.coverage.filter((c) => c.kind === "marketplace" && c.status === "enrolled") ?? [];
}

export type PremiumEligibility = "eligible" | "ineligible" | undefined;

// One policy per month, no shared allocations or year-of-marriage election.
// Eligibility is a separate decision for each period. Never infer it from paid
// premiums, an affordability screen, an advance or a manual allowed amount.
export function marketplaceReconciliation(
  plan: HouseholdPlan,
  agi: bigint | null,
  eligibility: PremiumEligibility[],
  filers?: string[],
) {
  const issues: string[] = [];
  const periods = marketplacePeriods(plan);
  if (plan.coverage.some(retainedMarketplaceAmounts))
    issues.push(
      "Review Marketplace amounts on a different coverage type. Restore Marketplace coverage or clear unrelated amounts in Household planner.",
    );
  if (
    plan.coverage.some(
      (c) => c.kind === "marketplace" && (c.status === "unknown" || c.status === "pending"),
    )
  )
    issues.push("Resolve pending or unknown Marketplace enrollment in Household planner.");
  if (
    plan.coverage.some(
      (c) => c.kind === "marketplace" && c.status === "declined" && (amount(c.advance) ?? 0n) > 0n,
    )
  )
    issues.push("Resolve the advance payment on declined Marketplace coverage.");
  if (!periods.length) return { issues, detail: null };
  if (plan.year !== 2026)
    return { issues: ["Marketplace reconciliation supports 2026 only."], detail: null };
  const { size, magi, poverty } = householdEstimate({
    ...plan,
    method: "total",
    agi: agi === null ? "" : decimal(agi),
  });
  if (magi === null || !poverty || !size)
    return {
      issues: [
        ...issues,
        "Complete filer count, AGI, Marketplace additions, claims and required-filer dependent income. Enter zero for none.",
      ],
      detail: null,
    };
  if (magi < poverty)
    return {
      issues: [
        ...issues,
        "Household income below 100% of poverty needs separate Form 8962 exception review.",
      ],
      detail: null,
    };

  const percent = magi > 4n * poverty ? 401 : Number((magi * 100n) / poverty);
  const rate = applicableBasisPoints(percent);
  const annualContribution = rate === null ? null : ratio(magi, BigInt(rate), 1000000n) * 100n;
  const monthlyContribution =
    annualContribution === null ? null : ratio(annualContribution, 1n, 1200n) * 100n;
  const seen = new Set<number>();
  const rows = periods.flatMap((c, i) => {
    const prefix = "Marketplace period " + (i + 1) + " · ";
    const from = Number(c.from),
      through = Number(c.through);
    // A linked workspace member and a plan dependent can be the same
    // covered person. Match both references before checking other coverage.
    if (c.person) {
      const dependent = plan.people.find((d) => d.key === c.person || d.member === c.person);
      const personKeys = new Set([c.person, dependent?.key, dependent?.member].filter(Boolean));
      if (
        !filers?.includes(c.person) &&
        (dependent ? dependent.archived || dependent.claim !== "yes" : !!filers)
      )
        issues.push(prefix + "Coverage outside this tax family needs separate allocation review.");
      if (
        eligibility[i] === "eligible" &&
        plan.coverage.some(
          (other) =>
            personKeys.has(other.person) &&
            other.status === "enrolled" &&
            ["employer", "medicaid", "medicare"].includes(other.kind) &&
            Number(other.from) <= through &&
            from <= Number(other.through),
        )
      )
        issues.push(
          prefix +
            "Other enrolled coverage overlaps for this person. Review or split those months.",
        );
    }
    if (through < from) issues.push(prefix + "Check the coverage dates.");
    for (let m = from; m <= through; m++) {
      if (seen.has(m)) {
        issues.push(prefix + "Overlapping policies need allocation review.");
        break;
      }
      seen.add(m);
    }
    const premium = amount(c.premium),
      benchmark = amount(c.benchmark),
      advance = amount(c.advance);
    const status = eligibility[i];
    if (!status) issues.push(prefix + "Review who qualifies for the premium tax credit.");
    if (
      premium === null ||
      premium === 0n ||
      benchmark === null ||
      advance === null ||
      (status === "eligible" && rate !== null && benchmark === 0n)
    ) {
      issues.push(
        prefix +
          "Check Form 1095-A columns A, B and C. Use the correct Silver benchmark and enter zero for no advance.",
      );
      return [];
    }
    if (advance > premium)
      issues.push(prefix + "Advance exceeds enrollment premium. Check the corrected statement.");
    return [
      {
        from,
        through,
        premium,
        benchmark,
        advance,
        eligible: status === "eligible",
        count: BigInt(through - from + 1),
      },
    ];
  });
  if (issues.length) return { issues, detail: null };
  const first = periods[0]!;
  const annual =
    seen.size === 12 &&
    rows.every(
      (r, i) =>
        r.eligible &&
        r.premium === rows[0]!.premium &&
        r.benchmark === rows[0]!.benchmark &&
        periods[i]!.label === first.label &&
        periods[i]!.person === first.person,
    );
  const advance = rows.reduce((n, r) => n + r.advance * r.count, 0n);
  function allowed(premium: bigint, benchmark: bigint, contribution: bigint | null) {
    if (contribution === null) return 0n;
    const maximum = positive(benchmark - contribution);
    return maximum < premium ? maximum : premium;
  }
  const lines = annual
    ? [
        {
          from: 1,
          through: 12,
          premium: rows[0]!.premium * 12n,
          benchmark: rows[0]!.benchmark * 12n,
          advance,
          eligible: true,
          count: 1n,
        },
      ]
    : rows;
  const contribution = annual ? annualContribution : monthlyContribution;
  const amounts = lines.map((r) => ({
    from: r.from,
    through: r.through,
    eligible: r.eligible,
    premiumCents: (r.premium * r.count).toString(),
    benchmarkCents: (r.benchmark * r.count).toString(),
    advanceCents: (r.advance * r.count).toString(),
    allowedCents: (r.eligible
      ? allowed(r.premium, r.benchmark, contribution) * r.count
      : 0n
    ).toString(),
  }));
  const credit = amounts.reduce((n, r) => n + BigInt(r.allowedCents), 0n);
  return {
    issues,
    detail: {
      size,
      magiCents: magi.toString(),
      povertyCents: poverty.toString(),
      incomeCeilingCents: (4n * poverty).toString(),
      roomToCeilingCents: (4n * poverty - magi).toString(),
      percent,
      basisPoints: rate,
      annualContributionCents: annualContribution?.toString() ?? null,
      monthlyContributionCents: monthlyContribution?.toString() ?? null,
      annual,
      periods: amounts,
      allowedCents: credit.toString(),
      advanceCents: advance.toString(),
      netCreditCents: positive(credit - advance).toString(),
      repaymentCents: positive(advance - credit).toString(),
    },
  };
}

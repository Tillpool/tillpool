import type { State } from "./domain.js";
import { amount, currentPlan, supportSources, yearEndAge } from "./household-plan.js";
import { decimal } from "./money.js";
import { validCreditChoices } from "./projection-credits.js";
import {
  projectionActivity,
  projectionAmounts,
  projectionHousehold,
  taxProjection,
} from "./tax-projection.js";
import { buildTaxIndex, taxPreparationSnapshot } from "./tax-finance.js";

type Projection = ReturnType<typeof taxProjection>;
type Household = ReturnType<typeof projectionHousehold>;

// Child identification and the filing status stay fixed. In particular, changing
// a claim cannot silently change the person qualifying a head of household.
const childId = (id: string) => /^(ctc|odc)-/.test(id);
export function newProjectionTrial(base: Projection, household: Household) {
  const { year, activities } = base.inputs;
  return {
    reviewVersion: base.review?.operationId,
    context: base.contextFingerprint,
    profits: activities
      .filter((a) => a.kind === "business")
      .map((a) => ({
        activityId: a.id,
        amount: decimal(projectionActivity(base.inputs, a.id).net),
      })),
    claims: household.rows
      .filter(
        ({ person }) =>
          year.filingStatus !== "head-of-household" &&
          (person.relation === "relative" || person.relation === "other") &&
          (yearEndAge(person) ?? 0) >= 18,
      )
      .map(({ position, person }) => ({ position, claim: person.claim })),
    choices:
      base.review?.checks.filter(
        (id) => !childId(id) && !household.checks.some((c) => c.id === id),
      ) ?? [],
    premiums: year.personIds.map((_, i) => {
      const value = base.review?.moPremiumsCents?.[i];
      return value === undefined ? "" : decimal(value);
    }),
    newClaimsReviewed: false,
    confirmed: false,
  };
}
export type ProjectionTrial = ReturnType<typeof newProjectionTrial>;

export function addsAdultClaim(initial: ProjectionTrial, draft: ProjectionTrial) {
  return draft.claims.some((row, i) => row.claim === "yes" && initial.claims[i]?.claim !== "yes");
}

function summary(result: ReturnType<typeof projectionAmounts>) {
  const totals = result.totals!;
  const remaining = BigInt(totals.federalBalanceCents) + BigInt(totals.missouriBalanceCents);
  const profit = result.members.reduce((sum, m) => sum + BigInt(m.businessProfitCents), 0n);
  const market = result.marketplace;
  return {
    ...totals,
    profitCents: profit.toString(),
    remainingCents: remaining.toString(),
    marketplaceIncomeCents: market?.magiCents ?? null,
    premiumCreditCents: market?.allowedCents ?? null,
    roomToCeilingCents: market?.roomToCeilingCents ?? null,
    familySize: market?.size ?? null,
    otherDependents: result.dependentCredits?.others ?? 0,
  };
}

function blocked(...issues: string[]) {
  return { issues, comparison: null };
}

// Rebuild the baseline on demand. A stale draft, an unreviewed annual profile or
// an out-of-scope change must never get an apparently valid difference.
export function compareProjection(
  state: State,
  yearId: string,
  at: string,
  draft: ProjectionTrial,
) {
  const index = buildTaxIndex(state);
  const snapshot = taxPreparationSnapshot(state, yearId, at, index);
  const plan0 = currentPlan(state, snapshot.year.year)?.plan;
  const sources = plan0?.people.some((d) => !d.archived && d.costs.length)
    ? supportSources(state, snapshot.year.year, index.records.values())
    : new Map();
  const original = projectionHousehold(state, snapshot.year, snapshot.activities, plan0, sources);
  const base = taxProjection(state, yearId, at, snapshot, index.records.values(), original);
  const { review, inputs } = base;
  if (
    !base.totals ||
    !review ||
    !review.operationId ||
    draft.reviewVersion !== review.operationId ||
    draft.context !== base.contextFingerprint
  )
    return blocked(
      "The annual projection needs a fresh review. Reopen the comparison after reviewing the saved estimate.",
    );
  const start = newProjectionTrial(base, original);
  const profits = new Map<string, bigint>();
  if (draft.profits.length !== start.profits.length || draft.claims.length !== start.claims.length)
    return blocked("Review each business and eligible adult once.");
  for (const [i, business] of start.profits.entries()) {
    const row = draft.profits[i]!;
    if (row.activityId !== business.activityId)
      return blocked("Keep the original businesses and owners.");
    const profit = amount(row.amount);
    if (profit === null)
      return blocked(
        "Enter a nonnegative annual net profit for business " +
          (i + 1) +
          ". Enter zero for no profit. Losses require separate review.",
      );
    profits.set(business.activityId, profit);
  }

  const claims = new Map<string, "yes" | "no">();
  for (const [i, person] of start.claims.entries()) {
    const { position, claim } = draft.claims[i]!;
    if (position !== person.position || (claim !== "yes" && claim !== "no"))
      return blocked(
        "Choose a claim for each listed adult. Child and head of household claims are fixed.",
      );
    claims.set(original.rows[position - 1]!.person.key, claim);
  }
  const plan = original.plan && {
    ...original.plan,
    people: original.plan.people.map((p) => ({ ...p, claim: claims.get(p.key) ?? p.claim })),
  };
  const household = projectionHousehold(state, inputs.year, inputs.activities, plan, sources);
  const problems = household.rows.flatMap((r) =>
    r.problems.map((p) => "Dependent " + r.position + " · " + p),
  );
  if (problems.length) return blocked(...problems);
  if (addsAdultClaim(start, draft) && draft.newClaimsReviewed !== true)
    return blocked("Review support, residence, filing and ID requirements for each new dependent.");

  const choices = [...review.checks.filter(childId), ...draft.choices];
  if (
    draft.choices.some(childId) ||
    new Set(choices).size !== choices.length ||
    !validCreditChoices(
      household.rows,
      plan,
      inputs.activities.filter((a) => a.kind === "rental"),
      choices,
    )
  )
    return blocked("Review trial choices for coverage, earned income and refundable credits.");
  const premiums = draft.premiums.map((s) => amount(s.trim()));
  if (
    premiums.length !== start.premiums.length ||
    (draft.premiums.some((s) => s.trim()) && premiums.some((p) => p === null))
  )
    return blocked(
      "Enter reviewed Missouri premiums for each filer, with zero for none, or leave all blank.",
    );
  if (draft.confirmed !== true)
    return blocked("Confirm the annual assumptions for this comparison.");

  const trial = projectionAmounts(
    inputs,
    {
      ...review,
      // Keep the actual saved confirmations. The only new scope checks a
      // trial can supply are the two tests for a newly claimed dependent.
      checks: [
        ...household.checks
          .filter(
            (c) =>
              review.checks.includes(c.id) ||
              (draft.newClaimsReviewed && (c.id === "dependent-tests" || c.id === "dependent-ids")),
          )
          .map((c) => c.id),
        ...choices,
      ],
      moPremiumsCents: premiums.map((p) => (p ?? 0n).toString()),
    },
    base.contextFingerprint,
    household,
    profits,
  );
  if (!trial.totals) return blocked(...trial.issues);
  const saved = summary(base);
  const proposed = summary(trial);
  const balanceChange = BigInt(proposed.remainingCents) - BigInt(saved.remainingCents);
  const profitChange = BigInt(proposed.profitCents) - BigInt(saved.profitCents);
  return {
    issues: [] as string[],
    comparison: {
      saved,
      proposed,
      balanceChangeCents: balanceChange.toString(),
      profitChangeCents: profitChange.toString(),
      afterTaxChangeCents: (profitChange - balanceChange).toString(),
    },
  };
}

import { useMemo, useState } from "react";
import type { State } from "../shared/domain.js";
import {
  amount,
  supportEstimate,
  supportSources,
  type Dependent,
} from "../shared/household-plan.js";
import { money } from "../shared/money.js";
import {
  addsAdultClaim,
  compareProjection,
  newProjectionTrial,
  type ProjectionTrial,
} from "../shared/projection-trial.js";
import type { projectionHousehold, taxProjection } from "../shared/tax-projection.js";
import { workspaceData } from "../shared/workspace.js";
import { AnnualCreditReview } from "./annual-credit-review.js";
import { fields } from "./plan-fields.js";

type Result = ReturnType<typeof compareProjection>;
type Comparison = NonNullable<Result["comparison"]>;
type Props = {
  state: State;
  base: ReturnType<typeof taxProjection>;
  household: ReturnType<typeof projectionHousehold>;
};

function change(cents: string | bigint) {
  return (BigInt(cents) > 0n ? "+" : "") + money(cents);
}

function ComparisonResults({ comparison }: { comparison: Comparison }) {
  const { saved, proposed } = comparison;
  const [showAll, setShowAll] = useState(false);
  const after = BigInt(comparison.afterTaxChangeCents);
  function row(key: keyof typeof saved, label: string) {
    const a = saved[key],
      b = proposed[key];
    if (a === null || b === null) return null;
    if (
      !showAll &&
      a === b &&
      !["federalBalanceCents", "missouriBalanceCents", "remainingCents"].includes(key)
    )
      return null;
    const delta = BigInt(b) - BigInt(a);
    return (
      <tr key={key}>
        <th scope="row">{label}</th>
        <td className="number">
          <span aria-hidden="true">Saved</span>
          {typeof a === "number" ? a : money(a)}
        </td>
        <td className="number">
          <span aria-hidden="true">Trial</span>
          {typeof b === "number" ? b : money(b)}
        </td>
        <td className="number">
          <span aria-hidden="true">Change</span>
          {typeof a === "number" ? (delta > 0n ? "+" : "") + delta : change(delta)}
        </td>
      </tr>
    );
  }
  return (
    <div className="tax-trial-result">
      <div className="tax-trial-impact" data-lower={after < 0n} role="status">
        <h4>
          {after === 0n
            ? "No change after tax"
            : money(after < 0n ? -after : after) + (after > 0n ? " more" : " less") + " after tax"}
        </h4>
        <p>
          Profit change <strong>{change(comparison.profitChangeCents)}</strong> · Combined balance
          change <strong>{change(comparison.balanceChangeCents)}</strong>
        </p>
      </div>
      <p>
        After-tax change equals the difference in business profit minus the change in both tax
        balances. It excludes care costs and changes in spending. No cash or reserves move. Negative
        balances indicate projected overpayments. Each change is trial minus saved.
      </p>
      {saved.roomToCeilingCents !== null &&
        proposed.roomToCeilingCents !== null &&
        BigInt(saved.roomToCeilingCents) < 0n !== BigInt(proposed.roomToCeilingCents) < 0n && (
          <p className="planning-note">
            {BigInt(proposed.roomToCeilingCents) < 0n
              ? "Trial income exceeds the ordinary Marketplace income limit. The trial repays all advances."
              : "Trial income is back within the ordinary Marketplace income limit. Review coverage eligibility again."}
          </p>
        )}
      <label className="tax-trial-confirm">
        <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
        Show unchanged details
      </label>
      <table aria-label="Annual projection comparison">
        <thead>
          <tr>
            <th scope="col">Annual amounts</th>
            <th scope="col">Saved</th>
            <th scope="col">Trial</th>
            <th scope="col">Change</th>
          </tr>
        </thead>
        <tbody>
          {row("federalBalanceCents", "Federal balance")}
          {row("missouriBalanceCents", "Missouri balance")}
          {row("remainingCents", "Combined balance")}
          {row("profitCents", "Net business profit")}
          {row("selfEmploymentTaxCents", "Self-employment tax")}
          {row("healthDeductionCents", "Health insurance deduction")}
          {row("agiCents", "Federal AGI")}
          {row("qbiDeductionCents", "QBI deduction")}
          {row("federalTaxableCents", "Federal taxable income")}
          {row("familySize", "Marketplace tax family")}
          {row("marketplaceIncomeCents", "Marketplace household income")}
          {row("roomToCeilingCents", "Room to 400% of poverty")}
          {row("premiumCreditCents", "Allowed premium credit")}
          {row("excessAdvanceCents", "Advance to repay")}
          {row("netPremiumCreditCents", "Net premium credit")}
          {row("otherDependents", "Other dependents")}
          {row("dependentCreditCents", "Nonrefundable dependent credits")}
          {row("additionalChildCreditCents", "Additional Child Tax Credit")}
          {row("earnedIncomeCreditCents", "Earned income credit")}
          {row("schedule3aExclusionCents", "Refundable portion excluded")}
          {row("missouriBusinessSubtractionCents", "Missouri business subtraction")}
          {row("missouriPremiumSubtractionCents", "Missouri premium subtraction")}
          {row("missouriFederalDeductionCents", "Missouri federal tax deduction")}
          {row("workingFamilyCreditCents", "Missouri Working Family credit")}
        </tbody>
      </table>
      {saved.familySize !== null &&
        (showAll || proposed.roomToCeilingCents !== saved.roomToCeilingCents) && (
          <p>
            Negative room means household income exceeds the ordinary credit ceiling. Check coverage
            eligibility and update the Marketplace if actual income or household size changes.
          </p>
        )}
    </div>
  );
}

function supportHint(person: Dependent, sources: ReturnType<typeof supportSources>) {
  const s = supportEstimate(person, sources);
  const gross = amount(person.gross);
  const other = s.total !== null && s.household !== null ? s.total - s.household : null;
  const split =
    s.majority === null || other === null
      ? "Review annual support."
      : "Your support " +
        money(s.household!) +
        " · All other sources " +
        money(other) +
        (s.majority ? "." : ". Your share must exceed half.");
  return split + (gross === null ? " Check gross income." : " Gross income " + money(gross) + ".");
}

function TrialEditor({ state, base, household, initial }: Props & { initial: ProjectionTrial }) {
  const [draft, setDraft] = useState(initial);
  const [result, setResult] = useState<Result | null>(null);
  const sources = useMemo(
    () => (draft.claims.length ? supportSources(state, 2026) : new Map()),
    [state, draft.claims.length],
  );
  const { activities, year } = base.inputs;
  const people = workspaceData(state).people;
  const newClaim = addsAdultClaim(initial, draft);
  const member = (id: string) => people.find((m) => m.id === id)?.name ?? id;
  function edit(patch: Partial<ProjectionTrial>) {
    setDraft({
      ...draft,
      confirmed: false,
      ...(patch.claims ? { newClaimsReviewed: false } : {}),
      ...patch,
    });
    setResult(null);
  }
  return (
    <>
      <p>
        Start with the saved 2026 estimate. Keep filing status, wages, payments, rental amounts,
        business ownership and health plan assignments fixed. Closing this comparison or changing
        records clears the trial. Downloads always use saved figures.
      </p>
      {draft.profits.length > 0 && (
        <>
          <h4>Full-year Schedule C profit</h4>
          <p>
            Use net profit after expenses for each business. Enter a yearly total, including any
            expected work. Losses need separate review.
          </p>
          <div className="tax-form-grid">
            {draft.profits.map((row, i) => {
              const a = activities.find((item) => item.id === row.activityId)!;
              return (
                <div key={a.id}>
                  {fields(row, (patch) =>
                    edit({
                      profits: draft.profits.map((p) => (p === row ? { ...p, ...patch } : p)),
                    }),
                  ).input(
                    "amount",
                    "Annual profit · " + a.name + " · " + member(a.personId),
                    "Saved " + money(amount(initial.profits[i]!.amount)!),
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
      {draft.claims.length > 0 && (
        <>
          <h4>Adult dependent claims</h4>
          <p>
            Checks use annual facts saved in Household planner. For a qualifying relative, 2026
            gross income must be below $5,300. Include support before a move.
          </p>
          <div className="tax-form-grid">
            {draft.claims.map((row) => {
              const person = household.rows[row.position - 1]!.person;
              return (
                <div key={row.position}>
                  {fields(row, (patch) =>
                    edit({
                      claims: draft.claims.map((p) => (p === row ? { ...p, ...patch } : p)),
                    }),
                  ).pick(
                    "claim",
                    "Dependent " + row.position + " · " + person.name,
                    { yes: "Claim", no: "Do not claim" },
                    supportHint(person, sources),
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
      <details>
        <summary>Review trial coverage and credits</summary>
        <p>
          These choices start with the saved review. Check eligibility again if income or tax family
          size changes. Complete any newly applicable questions here.
        </p>
        <AnnualCreditReview
          plan={household.plan}
          rows={household.rows}
          checks={draft.choices}
          change={(choices) => edit({ choices })}
          rentals={activities.filter((a) => a.kind === "rental")}
          showEic
          filers={year.personIds.map(member)}
          premiums={draft.premiums}
          editPremiums={(premiums) => edit({ premiums })}
        />
      </details>
      {newClaim && (
        <label className="tax-trial-confirm">
          <input
            type="checkbox"
            checked={draft.newClaimsReviewed}
            onChange={(e) => edit({ newClaimsReviewed: e.target.checked })}
          />
          <span>
            I checked each new claim for relationship, residence, full-year support, income, joint
            return, citizenship or residency and timely tax IDs. No competing claim, multiple
            support agreement or special exception applies.
          </span>
        </label>
      )}
      <label className="tax-trial-confirm">
        <input
          type="checkbox"
          disabled={newClaim && !draft.newClaimsReviewed}
          checked={draft.confirmed}
          onChange={(e) => edit({ confirmed: e.target.checked })}
        />
        <span>
          I checked the projection assumptions for this trial, including credit eligibility,
          employer offers and Missouri premiums. Covered people, benchmarks and allowed rental
          amounts still apply.
        </span>
      </label>
      <div className="planning-actions">
        <button
          type="button"
          className="primary"
          disabled={!draft.confirmed || (newClaim && !draft.newClaimsReviewed)}
          onClick={() => setResult(compareProjection(state, year.id, base.createdAt, draft))}
        >
          Calculate comparison
        </button>
        <button type="button" className="secondary" onClick={() => edit(initial)}>
          Reset comparison
        </button>
      </div>
      {result &&
        (result.comparison ? (
          <ComparisonResults comparison={result.comparison} />
        ) : (
          <div className="planning-note" role="alert">
            <strong>Trial needs review</strong>
            <ul>
              {result.issues.map((issue, i) => (
                <li key={i}>{issue}</li>
              ))}
            </ul>
            <p>
              Check trial coverage and credits above. Correct any missing annual facts in Household
              planner and review the saved estimate again.
            </p>
          </div>
        ))}
    </>
  );
}

export function ProjectionComparison(props: Props) {
  const [open, setOpen] = useState(false);
  const initial = useMemo(
    () => newProjectionTrial(props.base, props.household),
    [props.base, props.household],
  );
  const business = initial.profits.length > 0;
  const adult = initial.claims.length > 0;
  if (!business && !adult) return null;
  return (
    <section className="tax-trial" aria-label="Annual scenario comparison">
      <div className="planning-heading">
        <div>
          <h3>
            What if{" "}
            {business && adult
              ? "income or claims change"
              : business
                ? "business profit changes"
                : "an adult claim changes"}
            ?
          </h3>
          <p>Compare both tax balances without changing your records.</p>
        </div>
        <button
          type="button"
          className="secondary"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? "Close comparison" : "Compare annual scenarios"}
        </button>
      </div>
      {open && <TrialEditor {...props} initial={initial} />}
    </section>
  );
}

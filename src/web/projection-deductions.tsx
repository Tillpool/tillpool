import { plans, type HouseholdPlan } from "../shared/household-plan.js";
import { money } from "../shared/money.js";
import {
  eligibilityMonths,
  healthPeriods,
  type HealthChoice,
} from "../shared/self-employed-health.js";
import type { TaxActivity } from "../shared/tax-finance.js";
import type { taxProjection } from "../shared/tax-projection.js";
import { External } from "./plan-fields.js";
import { Field } from "./ui.js";

type Projection = ReturnType<typeof taxProjection>;
const months = [
  "",
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
function list(numbers: number[]) {
  return numbers.map((n) => months[n]).join(", ");
}
export function HealthReview({
  plan,
  activities,
  choices,
  memberName,
  reset,
  change,
  busy,
}: {
  plan?: HouseholdPlan;
  activities: TaxActivity[];
  choices: HealthChoice[];
  memberName: (id: string) => string | undefined;
  reset: boolean;
  change: (next: HealthChoice[]) => void;
  busy: boolean;
}) {
  const businesses = activities.filter((a) => a.kind === "business");
  if (!businesses.length) return null;
  const periods = healthPeriods(plan);
  return (
    <fieldset className="tax-credit-fields" disabled={busy}>
      <legend>Self-employed health insurance · Form 7206</legend>
      {reset && (
        <p className="planning-note">
          Sources changed. Previous business assignments were cleared. Review coverage and reassign
          eligible periods before confirming a deduction.
        </p>
      )}
      {!periods.length ? (
        <p className="quiet">
          To review a deduction, first save enrolled Marketplace, private medical or dental
          coverage, or voluntary Medicare premiums in Household planner.
        </p>
      ) : (
        <>
          <p>
            Choose the Schedule C business that established each plan. Include only coverage for the
            owner, spouse, dependents or the owner’s children under 27 at year end. Verify that an
            unclaimed child is a son, daughter, stepchild, adopted child or eligible foster child.
            Split periods in Household planner when business or offer eligibility changes.
          </p>
          <p>
            Even one day of eligibility for a subsidized employer plan excludes the whole month,
            including declined offers. Check the owner’s own employer and employers of a spouse,
            dependent or child under 27. Marketplace affordability is a separate test.{" "}
            <External to="https://www.irs.gov/instructions/i7206">Form 7206 instructions</External>
          </p>
          {periods.map((c, i) => {
            const period = i + 1;
            const selected = choices.find((x) => x.period === period);
            const business = businesses.find((a) => a.id === selected?.activityId);
            const review =
              selected &&
              business &&
              eligibilityMonths(plan!, c, business.personId, selected.offer);
            const update = (choice?: HealthChoice) => {
              const next = choices.filter((x) => x.period !== period);
              if (choice) next.push(choice);
              change(next.sort((a, b) => a.period - b.period));
            };
            return (
              <section key={c.key} className="tax-claims">
                <h3>
                  {c.label} · {months[Number(c.from)]}–{months[Number(c.through)]}
                </h3>
                <p>
                  {plans[c.kind]} ·{" "}
                  {c.person
                    ? (plan?.people.find((d) => d.key === c.person)?.name ?? memberName(c.person))
                    : "Household"}{" "}
                  · {c.paid ? "$" + c.paid + " paid per month" : "Monthly payment missing"}
                </p>
                <div className="tax-form-grid">
                  <Field label={"Business for health period " + period}>
                    <select
                      value={selected?.activityId ?? ""}
                      onChange={(e) =>
                        update(
                          e.target.value
                            ? { period, activityId: e.target.value, offer: "unknown" }
                            : undefined,
                        )
                      }
                    >
                      <option value="">No deduction</option>
                      {businesses.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} · {memberName(b.personId)}
                        </option>
                      ))}
                    </select>
                  </Field>
                  {selected && (
                    <Field
                      label={"Other subsidized offers · period " + period}
                      hint="Include family offers to this owner through someone else’s employer."
                    >
                      <select
                        value={selected.offer}
                        onChange={(e) =>
                          update({ ...selected, offer: e.target.value as HealthChoice["offer"] })
                        }
                      >
                        <option value="unknown">Needs review</option>
                        <option value="none">No additional eligibility</option>
                        <option value="eligible">Eligible throughout</option>
                      </select>
                    </Field>
                  )}
                </div>
                {review && (
                  <p aria-live="polite">
                    {review.excluded.length > 0 && (
                      <>Excluded for employer eligibility · {list(review.excluded)}. </>
                    )}
                    {review.unknown.length > 0 && (
                      <>
                        Resolve other offers and unknown subsidies in the planner ·{" "}
                        {list(review.unknown)}.{" "}
                      </>
                    )}
                    {review.eligible.length > 0 && (
                      <>Months to test against business earnings · {list(review.eligible)}.</>
                    )}
                  </p>
                )}
              </section>
            );
          })}
          <p className="quiet">
            Subsidized offers marked for the owner or household are applied automatically. Enter
            only remaining qualified amounts in the Missouri premium fields after checking the
            federal result.
          </p>
        </>
      )}
    </fieldset>
  );
}

export function DeductionResults({ result }: { result: Projection }) {
  const health = result.healthInsurance;
  const name = (id: string) => result.inputs.activities.find((a) => a.id === id)?.name;
  const owner = (id: string) => result.inputs.people.find((p) => p.id === id)?.name;
  return (
    <>
      {!!result.trustAllocations.length && (
        <section className="tax-claims">
          <h3>Trust rental allocations</h3>
          {result.trustAllocations.map((r) => (
            <p key={r.activityId + ":" + r.personId}>
              <strong>
                {name(r.activityId)} · {owner(r.personId)}
              </strong>{" "}
              · {money(r.allowedRentalCents)} allowed · {money(r.rentalQbiCents)} rental QBI
            </p>
          ))}
        </section>
      )}
      {health && (
        <section className="tax-claims">
          <h3>
            Self-employed health insurance · {money(result.totals!.healthDeductionCents)} deducted
          </h3>
          <p>
            Reduces AGI and qualified business income. Self-employment tax and credit earnings stay
            unchanged.
          </p>
          {health.trades.map((t) => (
            <div key={t.activityId}>
              <p>
                <strong>
                  {name(t.activityId)} · {owner(t.personId)}
                </strong>
              </p>
              <dl className="tax-totals">
                <div>
                  <dt>Eligible premiums</dt>
                  <dd>{money(t.premiumCents)}</dd>
                </div>
                <div>
                  <dt>Premium credit applied</dt>
                  <dd>{money(t.creditUsedCents)}</dd>
                </div>
                <div>
                  <dt>Business earnings limit</dt>
                  <dd>{money(t.limitCents)}</dd>
                </div>
                <div>
                  <dt>Form 7206 deduction</dt>
                  <dd>{money(t.deductionCents)}</dd>
                </div>
              </dl>
              <p>
                Limit uses {money(t.profitCents)} profit less {money(t.halfSeCents)} allocated
                half-SE adjustment.
              </p>
              {health.periods
                .filter((p) => p.activityId === t.activityId)
                .map((p) => (
                  <p key={p.period}>
                    {plans[p.kind]} · period {p.period} · {p.eligible.length} months counted
                    {p.excluded.length > 0 && (
                      <> · excluded for employer eligibility in {list(p.excluded)}</>
                    )}
                  </p>
                ))}
            </div>
          ))}
          {health.method === "Iterative" && (
            <p>Marketplace credit and deduction recalculated until both agree to the cent.</p>
          )}
          {health.method === "Alternative" && (
            <p>
              The calculation did not settle to the cent. The IRS alternative method uses the
              initial premium credit for the deduction and recalculates the final credit below.
            </p>
          )}
        </section>
      )}
    </>
  );
}

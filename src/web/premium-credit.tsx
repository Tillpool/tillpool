import { useState } from "react";
import { incomeTotal, type HouseholdPlan } from "../shared/household-plan.js";
import {
  marketplacePeriods,
  marketplaceReconciliation,
  type PremiumEligibility,
} from "../shared/marketplace.js";
import { money } from "../shared/money.js";
import { Field } from "./ui.js";
import { External, Metric } from "./plan-fields.js";

type Detail = NonNullable<ReturnType<typeof marketplaceReconciliation>["detail"]>;

export function PremiumBreakdown({ detail: r }: { detail: Detail }) {
  return (
    <details>
      <summary>Form 8962 · {r.annual ? "Annual calculation" : "Monthly calculation"}</summary>
      <p>
        Tax family of {r.size} · {money(r.magiCents)} modified household income ·{" "}
        {money(r.povertyCents)} poverty line.{" "}
        {r.basisPoints === null ? (
          "Income exceeds 400% of poverty. All advances are due back in this calculation."
        ) : (
          <>
            {r.percent}% of poverty gives a {(r.basisPoints / 100).toFixed(2)}% rate. Expected
            contribution is {money(r.annualContributionCents!)} for the year or{" "}
            {money(r.monthlyContributionCents!)} per month.
          </>
        )}
      </p>
      <p>
        The 400% income limit for this tax family is {money(r.incomeCeilingCents)}.{" "}
        {BigInt(r.roomToCeilingCents) < 0n ? (
          <>Estimated income is {money(-BigInt(r.roomToCeilingCents))} over the limit.</>
        ) : (
          <>
            Income can rise by {money(r.roomToCeilingCents)} before crossing it. The credit can
            shrink below that limit.
          </>
        )}
      </p>
      {r.periods.map((line) => (
        <p key={line.from}>
          <strong>
            Months {line.from}–{line.through}
            {!line.eligible && " · Ineligible"}
          </strong>{" "}
          · {money(line.premiumCents)} premiums · {money(line.benchmarkCents)} benchmark ·{" "}
          {money(line.allowedCents)} allowed · {money(line.advanceCents)} advanced
        </p>
      ))}
      <p>
        Uses provisional 2026 instructions. Check the final{" "}
        <External to="https://www.irs.gov/forms-pubs/about-form-8962">
          Form 8962 instructions
        </External>{" "}
        before filing.
      </p>
    </details>
  );
}

export function PremiumScenario({
  plan,
  trial,
  claimNotice,
}: {
  plan: HouseholdPlan;
  trial?: HouseholdPlan;
  claimNotice: string | null;
}) {
  const [choices, setChoices] = useState(new Map<string, PremiumEligibility>());
  const periods = marketplacePeriods(plan);
  if (plan.year !== 2026 || !periods.length) return null;
  const decisions = periods.map((c) => choices.get(c.key));
  const { issues, detail } = marketplaceReconciliation(plan, incomeTotal(plan), decisions);
  const fields = (
    <div className="hp-grid">
      {periods.map((c, i) => (
        <Field
          key={c.key}
          label={`Credit scenario · ${c.label || "Period " + (i + 1)} · months ${c.from}–${c.through}`}
        >
          <select
            value={choices.get(c.key) ?? ""}
            onChange={(e) =>
              setChoices(new Map(choices).set(c.key, e.target.value as PremiumEligibility))
            }
          >
            <option value="">Check eligibility</option>
            <option value="eligible">Assume eligible</option>
            <option value="ineligible">Assume no eligible coverage</option>
          </select>
        </Field>
      ))}
    </div>
  );
  if (trial) {
    const other = marketplaceReconciliation(trial, incomeTotal(trial), decisions);
    const messages = [...new Set([...issues, ...other.issues])];
    return (
      <details className="hp-detail hp-credits">
        <summary>Compare 2026 Marketplace credits</summary>
        <p>
          Change a claim above to see its effect on tax family size and income. Hold Form 1095-A
          amounts and coverage eligibility fixed. Use this comparison only if the same people stay
          insured and the benchmark still applies.
        </p>
        {claimNotice && <p className="hp-warn">{claimNotice}</p>}
        {fields}
        {messages.length > 0 && (
          <ul className="hp-warn">
            {messages.map((message) => (
              <li key={message}>
                <strong>
                  {issues.includes(message)
                    ? other.issues.includes(message)
                      ? "Both cases"
                      : "Plan"
                    : "Trial"}
                  {" · "}
                </strong>
                {message}
              </li>
            ))}
          </ul>
        )}
        {detail && other.detail && (
          <table aria-label="Marketplace credit comparison">
            <thead>
              <tr>
                <th scope="col">Form 8962</th>
                <th scope="col">Plan</th>
                <th scope="col">Trial</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">Tax family</th>
                <td>{detail.size}</td>
                <td>{other.detail.size}</td>
              </tr>
              {(
                [
                  ["magiCents", "Household income"],
                  ["incomeCeilingCents", "400% limit"],
                  ["advanceCents", "Advanced"],
                  ["allowedCents", "Allowed"],
                  ["netCreditCents", "Additional credit"],
                  ["repaymentCents", "Excess to repay"],
                ] as const
              ).map(([key, label]) => (
                <tr key={key}>
                  <th scope="row">{label}</th>
                  <td>{money(detail[key])}</td>
                  <td>{money(other.detail![key])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p>
          Temporary estimate using provisional instructions. Review claim eligibility, policy
          allocation and any other coverage separately. Excess advances can change the tax available
          for dependent credits.
        </p>
      </details>
    );
  }
  return (
    <section className="panel hp-help">
      <h2>Estimate the 2026 premium tax credit</h2>
      <p>
        Try a coverage decision for each period using planner income. Check employer offers, minimum
        coverage, premium payments and the correct Silver benchmark first. Split months when
        eligibility changes. Shared allocations and special rules need separate review.
      </p>
      {claimNotice && <p className="hp-warn">{claimNotice}</p>}
      {fields}
      {issues.length > 0 && (
        <ul className="hp-warn">
          {issues.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      )}
      {detail && (
        <>
          <div className="hp-metrics" role="status">
            <Metric name="Credit allowed" value={money(detail.allowedCents)} />
            <Metric name="Advance received" value={money(detail.advanceCents)} />
            <Metric name="Additional credit" value={money(detail.netCreditCents)} />
            <Metric name="Excess to repay" value={money(detail.repaymentCents)} />
          </div>
          <PremiumBreakdown detail={detail} />
        </>
      )}
      <p>
        This temporary scenario clears when you change policies, save, discard or leave the tab. It
        leaves paid premiums and reviewed credits unchanged. Save coverage and review eligibility in
        Tax preparation to use annual workpaper income.
      </p>
    </section>
  );
}

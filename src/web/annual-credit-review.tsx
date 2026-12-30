import { eicCandidates, type ClaimRow } from "../shared/dependent-credits.js";
import type { HouseholdPlan } from "../shared/household-plan.js";
import { marketplacePeriods } from "../shared/marketplace.js";
import { money } from "../shared/money.js";
import type { TaxActivity } from "../shared/tax-finance.js";
import type { taxProjection } from "../shared/tax-projection.js";
import { InvestmentLimits } from "./investment-limits.js";
import { External } from "./plan-fields.js";
import { PremiumBreakdown } from "./premium-credit.js";
import { Field } from "./ui.js";

type Projection = ReturnType<typeof taxProjection>;
type Props = {
  plan?: HouseholdPlan;
  rows: ClaimRow[];
  checks: string[];
  change: (checks: string[]) => void;
  rentals: TaxActivity[];
  showEic: boolean;
  filers: string[];
  premiums: string[];
  editPremiums: (premiums: string[]) => void;
};

export function AnnualCreditReview({
  plan,
  rows,
  checks,
  change,
  rentals,
  showEic,
  filers,
  premiums,
  editPremiums,
}: Props) {
  function choice(label: string, options: Record<string, string>, hint?: string) {
    const keys = Object.keys(options);
    return (
      <Field key={keys[0]} label={label} hint={hint}>
        <select
          value={keys.find((k) => checks.includes(k)) ?? ""}
          onChange={(e) => {
            const next = checks.filter((k) => !keys.includes(k));
            if (e.target.value) next.push(e.target.value);
            change(next);
          }}
        >
          <option value="">Needs review</option>
          {Object.entries(options).map(([key, text]) => (
            <option key={key} value={key}>
              {text}
            </option>
          ))}
        </select>
      </Field>
    );
  }
  const periods = marketplacePeriods(plan);
  return (
    <>
      {periods.length > 0 && (
        <section className="tax-claims">
          <h3>Marketplace reconciliation</h3>
          <p>
            Uses annual workpaper AGI, saved additions and required-filer dependent income. Review
            each enrolled period against Form 1095-A and all offers of other coverage. Resolve
            eligibility separately from affordability. Paid premiums and manually reviewed credits
            stay separate.
          </p>
          {periods.map((c, i) =>
            choice(
              `Period ${i + 1} · ${c.label} · months ${c.from}–${c.through}`,
              {
                ["ptc-eligible-" + (i + 1)]: "Eligible coverage for all these months",
                ["ptc-ineligible-" + (i + 1)]: "No eligible coverage · repay all advances",
              },
              "Split periods in Household planner if eligibility changes.",
            ),
          )}
        </section>
      )}
      {showEic && (
        <section className="tax-claims">
          <h3>Earned income credit</h3>
          <p>
            Check timely work-valid SSNs for all filers, U.S. residence and filing requirements,
            prior denials and whether a filer is someone else’s qualifying child. Use ordinary wages
            and Schedule C earnings only. Check eligibility under Missouri’s January 2021 rules.
            Confirm the same federal credit applies for MO-WFTC line 5 and that required child
            details are available for filing.
          </p>
          {choice("Filer eligibility for EIC", {
            "eic-eligible": "Filer tests met · calculate income limits",
            "eic-ineligible": "Filer tests failed · no earned income credit",
          })}
          {checks.includes("eic-eligible") && (
            <>
              {eicCandidates(rows).length > 0 && (
                <p>
                  Check relationship, age or disability, U.S. home for more than half the year,
                  joint return, competing filers and timely work-valid SSN. A child can qualify even
                  when unclaimed. Leave exceptions open.
                </p>
              )}
              {eicCandidates(rows).map(({ position, person }) =>
                choice("EIC child " + position + " · " + person.name, {
                  ["eic-count-" + position]: "Meets the EIC child tests",
                  ["eic-omit-" + position]: "Does not qualify for this EIC",
                }),
              )}
              {rentals.length > 0 && (
                <p>
                  Check Publication 596 Worksheet 1 for 2026 and the 2024 worksheet specified by
                  Missouri. Count net positive passive rent. Rental QBI and material participation
                  alone do not decide this.
                </p>
              )}
              {rentals.map((r, i) =>
                choice("Investment income · " + r.name, {
                  ["passive-" + (i + 1)]: "Passive · include allowed income or loss",
                  ["nonpassive-" + (i + 1)]: "Nonpassive · exclude from investment income",
                }),
              )}
            </>
          )}
          <div className="planning-actions tax-claim-links">
            <External to="https://www.irs.gov/pub/irs-prior/p596--2026.pdf">
              Publication 596
            </External>
            <External to="https://dor.mo.gov/forms/MO-WFTC_2026.pdf">
              Missouri Working Family credit
            </External>
          </div>
        </section>
      )}
      {(showEic || rows.some((r) => r.under17)) && (
        <section className="tax-claims">
          <h3>Refundable credits</h3>
          <p>
            If EIC and the Additional Child Tax Credit exceed total tax, review the refunded portion
            using{" "}
            <External to="https://www.irs.gov/credits-deductions/individuals/refundable-tax-credits">
              IRS guidance
            </External>{" "}
            and the provisional 2026 Schedule 3-A. Keep ID numbers and personal status details out
            of your notes.
          </p>
          {choice(
            "Schedule 3-A outcome",
            {
              "refund-receive": "Eligibility confirmed · receive the full amount",
              "refund-exclude": "Exclude the refunded portion on line 32b",
            },
            "Required only when the refunded portion is positive. Net premium credit is separate.",
          )}
        </section>
      )}
      <details className="tax-premium-fields" open={periods.length > 0 || premiums.some(Boolean)}>
        <summary>Missouri qualified health premiums · optional</summary>
        <p>
          Enter each filer’s reviewed after-tax premiums for Form 5695 line 7. Exclude subsidies,
          pretax amounts, reimbursements, federal deductions and long-term care premiums. Review the
          effect of reconciliation separately. Enter zero for a filer with none, or leave all blank
          if no subtraction applies.
        </p>
        <div className="tax-form-grid">
          {filers.map((name, i) => (
            <Field key={i} label={"Qualified premiums · " + name + " (USD)"}>
              <input
                inputMode="decimal"
                value={premiums[i] ?? ""}
                onChange={(e) =>
                  editPremiums(premiums.map((v, j) => (i === j ? e.target.value : v)))
                }
              />
            </Field>
          ))}
        </div>
      </details>
    </>
  );
}

export function CreditResults({ result }: { result: Projection }) {
  const { totals: t, marketplace: r, refundable: info } = result;
  if (!t || !info) return null;
  const amounts = [
    ["earnedIncomeCreditCents", "Earned income credit"],
    ["additionalChildCreditCents", "Additional Child Tax Credit"],
    ["schedule3aExclusionCents", "Excluded on Schedule 3-A"],
    ["workingFamilyCreditCents", "Missouri Working Family credit"],
    ["missouriPremiumSubtractionCents", "Missouri premium subtraction"],
  ] as const;
  const active = amounts.filter(
    ([key]) => t[key] !== "0" || (key === "earnedIncomeCreditCents" && info.eicChildren !== null),
  );
  return (
    <>
      {r && (
        <section className="tax-claims">
          <h3>Marketplace reconciliation</h3>
          <dl className="tax-totals">
            <div>
              <dt>Allowed credit</dt>
              <dd>{money(r.allowedCents)}</dd>
            </div>
            <div>
              <dt>Advance received</dt>
              <dd>{money(r.advanceCents)}</dd>
            </div>
            <div>
              <dt>Added to refundable credits</dt>
              <dd>{money(r.netCreditCents)}</dd>
            </div>
            <div>
              <dt>Added to federal tax</dt>
              <dd>{money(r.repaymentCents)}</dd>
            </div>
          </dl>
          <PremiumBreakdown detail={r} />
        </section>
      )}
      {(active.length > 0 || info.eicChildren !== null) && (
        <section className="tax-claims">
          <h3>Earned income, refundable credits and Missouri relief</h3>
          <dl className="tax-totals">
            {active.map(([key, label]) => (
              <div key={key}>
                <dt>{label}</dt>
                <dd>{money(t[key])}</dd>
              </div>
            ))}
          </dl>
          {info.eicChildren !== null && (
            <p>
              {money(info.earnedCents)} earned · {info.eicChildren} qualifying EIC{" "}
              {info.eicChildren === 1 ? "child" : "children"} · {money(info.investmentCents!)}{" "}
              investment income.{" "}
              {t.earnedIncomeCreditCents === "0"
                ? "No EIC after applying earned income, AGI and investment limits."
                : t.workingFamilyCreditCents === "0"
                  ? "No Working Family credit after the investment and state tax limits."
                  : "The Working Family credit is limited to remaining Missouri tax."}
            </p>
          )}
          {info.investmentCents !== null && (
            <InvestmentLimits year={2026} amount={BigInt(info.investmentCents)} />
          )}
          {t.additionalChildCreditCents !== "0" && (
            <p>
              Schedule 8812 · {money(info.additionalLimitCents)} available before the earnings test
              · {money(info.earningsAllowanceCents)} earnings allowance
              {info.payrollAlternativeCents !== null && (
                <> · {money(info.payrollAlternativeCents)} payroll alternative</>
              )}
              .
            </p>
          )}
          {info.refundedPortionCents !== "0" && (
            <p>
              Provisional Schedule 3-A · {money(info.refundedPortionCents)} refunded portion{" "}
              {t.schedule3aExclusionCents === "0" ? "included" : "excluded"}. Check the final form
              before filing.
            </p>
          )}
        </section>
      )}
    </>
  );
}

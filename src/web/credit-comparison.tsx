import { useState } from "react";
import {
  childCreditLimits,
  creditIllustration,
  type ClaimRow,
} from "../shared/dependent-credits.js";
import {
  eicIncomeLimit,
  federalInvestmentLimit,
  investmentWorksheet,
  earnedIncomeCredit,
  workingFamilyCredit,
} from "../shared/earned-income.js";
import { wholeDollars } from "../shared/tax-projection-rules.js";
import {
  amount,
  incomeTotal,
  type HouseholdPlan,
  type SupportSources,
} from "../shared/household-plan.js";
import { money } from "../shared/money.js";
import { InvestmentLimits } from "./investment-limits.js";
import { ChildIdentification } from "./child-identification.js";
import { External, fields, Metric } from "./plan-fields.js";

const empty = { capacity: "", earned: "", alternative: "" };
const usd = (v: bigint | null | undefined) => (v == null ? "—" : money(v));

export function CreditComparison({
  plan,
  trial,
  sources,
  original,
  changed,
}: {
  plan: HouseholdPlan;
  trial: HouseholdPlan;
  sources: SupportSources;
  original: ClaimRow[];
  changed: ClaimRow[];
}) {
  const [checks, setChecks] = useState<string[]>([]);
  const [values, setValues] = useState(empty);
  const { input } = fields(values, (patch) => setValues({ ...values, ...patch }));
  const limits = childCreditLimits[plan.year];
  const children = original.filter((r, i) => r.under17 || changed[i]!.under17);
  const calculate = (p: HouseholdPlan) =>
    creditIllustration(p, sources, checks, values.capacity, values.earned, values.alternative);
  const a = calculate(plan),
    b = calculate(trial);
  const delta = a?.combined == null || b?.combined == null ? null : b.combined - a.combined;
  return (
    <details className="hp-detail hp-credits">
      <summary>Compare {plan.year} dependent credits</summary>
      <p>
        Compare claims and annual support after any changes above. Hold filer AGI, the tax limit and
        earnings fixed. Use this illustration only for a single, head of household or joint return
        with no Schedule 8812 income add-backs or special territory rules. Confirm all residency and
        ID requirements. Never enter ID numbers.
      </p>
      <p>
        Up to {money(limits.child)} per qualifying child, including up to {money(limits.refundable)}{" "}
        refundable. Each other qualifying dependent adds $500 before limits.
        {plan.year === 2027 && (
          <>
            {" "}
            This preview uses{" "}
            <External to="https://www.irs.gov/irb/2026-48_irb">2027 federal amounts</External> with
            the 2026 worksheet layout. Confirm the final forms before filing.
          </>
        )}
      </p>
      {(!plan.filers || incomeTotal(plan) === null) && (
        <p className="hp-warn">Complete filer count and annual AGI under Income.</p>
      )}
      {original.map((row, i) => {
        const other = changed[i]!;
        const shared = row.problems.filter((problem) => other.problems.includes(problem));
        return (
          [
            ["Both cases", shared],
            ["Plan", row.problems.filter((problem) => !shared.includes(problem))],
            ["Trial", other.problems.filter((problem) => !shared.includes(problem))],
          ] as const
        ).map(
          ([label, problems]) =>
            problems.length > 0 && (
              <p key={row.person.key + label} className="hp-warn">
                <strong>
                  {row.person.name || "Unnamed person"} · {label}
                </strong>{" "}
                {problems.join(" ")}
              </p>
            ),
        );
      })}
      {children.length > 0 && (
        <>
          <p>
            For the child credit, at least one filer and each applicable child need work-valid SSNs
            issued before the filing deadline including extensions. Check timely alternative tax IDs
            for other dependents.
          </p>
          <div className="hp-grid">
            {children.map((row) => (
              <ChildIdentification
                key={row.person.key}
                row={row}
                checks={checks}
                change={setChecks}
              />
            ))}
          </div>
        </>
      )}
      <div className="hp-grid">
        {input(
          "capacity",
          "Tax available for credits",
          "Schedule 8812 line 13 after earlier credits. Exclude SE tax and withholding.",
        )}
        {input(
          "earned",
          "Earned income for ACTC",
          "Schedule 8812 line 18a. Use reviewed earnings, including applicable self-employment adjustments.",
        )}
        {(a?.needsPayroll || b?.needsPayroll) &&
          input(
            "alternative",
            "Payroll alternative",
            "Schedule 8812 line 25 after earned income credit and applicable adjustments.",
          )}
      </div>
      <p>
        Enter a confirmed zero where applicable. A dash means a limit, claim or other input still
        needs review.
      </p>
      <table aria-label="Dependent credit comparison">
        <thead>
          <tr>
            <th scope="col">{plan.year} credits</th>
            <th scope="col">Plan</th>
            <th scope="col">Trial</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Child credit count</th>
            <td>{a?.children ?? "—"}</td>
            <td>{b?.children ?? "—"}</td>
          </tr>
          <tr>
            <th scope="row">Other dependents</th>
            <td>{a?.others ?? "—"}</td>
            <td>{b?.others ?? "—"}</td>
          </tr>
          {(
            [
              ["After phaseout", "available", "Line 12"],
              ["Tax offset", "used", "Line 14"],
              ["Possible ACTC", "additional", "Line 27"],
              ["Combined", "combined", "Before Schedule 3-A"],
            ] as const
          ).map(([name, key, hint]) => (
            <tr key={key}>
              <th scope="row">
                {name}
                <small>{hint}</small>
              </th>
              <td>{usd(a?.[key])}</td>
              <td>{usd(b?.[key])}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {delta !== null && (
        <p className="hp-notes" role="status">
          <strong>
            Change in credits ·{" "}
            <span>
              {delta > 0n ? "+" : ""}
              {money(delta)}
            </span>
          </strong>{" "}
          {delta === 0n &&
            a?.available !== b?.available &&
            "The tax and refund limits leave the combined amount unchanged."}
        </p>
      )}
      <p>
        The Additional Child Tax Credit (ACTC) uses unused credit, earnings and a per-child cap.
        This temporary worksheet stops before Schedule 3-A. Check any change in earned income
        credit, coverage, care and Missouri tax separately. Nothing is added to cash or annual
        projections.
      </p>
      <External to="https://www.irs.gov/pub/irs-pdf/f1040s8.pdf">Open IRS Schedule 8812</External>
    </details>
  );
}

// EIC qualification can differ from both the plan and trial claim lists.
// Keep the worksheet usable with reviewed amounts before annual books close.
export function EarnedCreditScenario({ plan }: { plan: HouseholdPlan }) {
  const [values, setValues] = useState({
    children: "",
    earnings: "",
    method: "total",
    investment: "",
    passive: "",
    losses: "",
    other: "",
    remaining: "",
  });
  const { input, pick } = fields(values, (patch) => setValues({ ...values, ...patch }));
  const breakdown = values.method === "worksheet";
  const investmentEntries = breakdown
    ? [values.passive, values.losses, values.other]
    : [values.investment];
  const worksheet = investmentWorksheet(
    amount(values.passive),
    amount(values.losses),
    amount(values.other),
  );
  const agi = incomeTotal(plan),
    earned = amount(values.earnings),
    investment = breakdown ? worksheet.total : amount(values.investment),
    remaining = amount(values.remaining);
  const joint = plan.filers === "2",
    count = Number(values.children);
  const annual = plan.year === 2026;
  const eic =
    annual &&
    plan.filers &&
    values.children &&
    agi !== null &&
    earned !== null &&
    investment !== null
      ? earnedIncomeCredit(joint, count, earned, agi, investment)
      : null;
  const stateCredit =
    eic !== null && remaining !== null && investment !== null
      ? workingFamilyCredit(eic, investment, wholeDollars(remaining))
      : null;
  return (
    <details className="hp-detail">
      <summary>
        {annual ? "Estimate 2026 earned income credits" : "Check 2027 EIC investment income"}
      </summary>
      {annual ? (
        <>
          <p>
            Use the filer count and AGI under Income. Assume eligible single, head of household or
            joint filers aged 25–64, timely work-valid SSNs, and the same qualifying credit under
            Missouri rules. Review{" "}
            <External to="https://www.irs.gov/pub/irs-prior/p596--2026.pdf">
              Publication 596
            </External>{" "}
            before choosing children. A change in who you claim above does not automatically change
            EIC.
          </p>
          <div className="hp-grid">
            {pick("children", "Qualifying children for EIC", {
              "": "Choose a count",
              "0": "None",
              "1": "One",
              "2": "Two",
              "3": "Three or more",
            })}
            {input(
              "earnings",
              "Annual EIC earnings",
              "Ordinary wages plus business profit less half SE tax. Exclude rental income.",
            )}
            {input(
              "remaining",
              "Remaining Missouri tax",
              "Optional. Use MO-WFTC line 9 before payments.",
            )}
          </div>
        </>
      ) : (
        <p>
          Check the{" "}
          <External to="https://www.irs.gov/irb/2026-48_irb">
            2027 federal investment limit
          </External>{" "}
          only. This preview uses the 2026 worksheet categories. Credit amounts and Missouri limits
          are unavailable for 2027.
        </p>
      )}
      <div className="hp-grid">
        {pick("method", "Investment income method", {
          total: "Use a reviewed total",
          worksheet: "Itemize passive income",
        })}
        {breakdown ? (
          <>
            {input(
              "passive",
              "Passive income",
              "Worksheet 1 line 11. Include applicable net rental income.",
            )}
            {input(
              "losses",
              "Allowed passive losses",
              "Line 12 as a positive amount. Exclude suspended losses.",
            )}
            {input(
              "other",
              "Other investment income",
              "Combined lines 1–4, 7 and 10, including interest, dividends and applicable gains.",
            )}
          </>
        ) : (
          input(
            "investment",
            "EIC investment income",
            "Use the reviewed Worksheet 1 total, including net passive income. Enter zero for none.",
          )
        )}
      </div>
      {breakdown && (
        <>
          <p>
            Enter 0 for none. Use the amounts reportable by the filers after reviewing Schedule E,
            trust statements and loss limits. Exclude gross receipts and anything already counted
            elsewhere. Passive losses can reduce the passive subtotal to zero. Recheck AGI
            separately when amounts change.
          </p>
          <div className="hp-totals">
            <Metric name="Net passive income" value={usd(worksheet.passive)} />
            <Metric name="Investment income total" value={usd(investment)} />
          </div>
        </>
      )}
      {investmentEntries.some((v) => v !== "" && amount(v) === null) && (
        <p className="hp-warn" role="status">
          Check investment amounts. Enter zero or more with up to two decimal places.
        </p>
      )}
      {investment !== null && <InvestmentLimits year={plan.year} amount={investment} />}
      {annual && (
        <div className="hp-totals" role="status">
          <Metric name="Filer AGI" value={usd(agi)} />
          <Metric
            name="Earned income and AGI must each be below"
            value={plan.filers && values.children ? money(eicIncomeLimit(joint, count)) : "—"}
          />
          <Metric name="Federal EIC" value={usd(eic)} />
          <Metric name="Working Family credit" value={usd(stateCredit)} />
        </div>
      )}
      <p>
        Federal EIC stops above {money(federalInvestmentLimit[plan.year])} of investment income.
        {annual && (
          <>
            {" "}
            The <External to="https://dor.mo.gov/forms/MO-WFTC_2026.pdf">
              Missouri credit
            </External>{" "}
            has a separate $4,500 limit and cannot exceed remaining Missouri tax. For Schedule E,
            confirm the same total using the state’s specified 2024 worksheet. This estimate stops
            before Schedule 3-A.
          </>
        )}{" "}
        A dash means more information is needed.
      </p>
    </details>
  );
}

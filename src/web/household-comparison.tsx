import { useState } from "react";
import {
  expansionIncome,
  newSupportChange,
  relativeMargins,
  remainingAdvances,
  supportBudget,
  type SupportChange,
  type supportTrial,
} from "../shared/household-comparison.js";
import {
  amount,
  dependentMarketplaceIncome,
  householdEstimate,
  monthlyScenario,
  retainedMarketplaceAmounts,
  supportEstimate,
  type Dependent,
  type HouseholdPlan,
  type PlanYear,
  type SupportSources,
} from "../shared/household-plan.js";
import { money } from "../shared/money.js";
import { External, fields, Metric, months } from "./plan-fields.js";

const usd = (v: bigint | null) => (v === null ? "—" : money(v));
function distance(n: bigint | null) {
  if (n === null) return "—";
  if (n === 0n) return "At limit";
  return n > 0n ? money(n) + " below" : money(-n) + " over";
}

export function RelativeChecks({
  year,
  person,
  sources,
}: {
  year: PlanYear;
  person: Dependent;
  sources: SupportSources;
}) {
  if (person.relation !== "relative" && person.relation !== "other") return null;
  const { income, support } = relativeMargins(year, person, sources);
  return (
    <div className="hp-totals">
      <Metric
        name="Gross income limit"
        value={distance(income)}
        hint={
          income === null
            ? "Enter full-year gross income to check this limit."
            : income > 0n
              ? "Income must stay strictly below the limit."
              : "This income test is unmet."
        }
      />
      <Metric
        name="Your support vs. all other payers"
        value={
          support === null
            ? "—"
            : support === 0n
              ? "Exactly half"
              : support > 0n
                ? money(support) + " more"
                : money(-support) + " less"
        }
        hint={
          support === null
            ? "Check all full-year support amounts."
            : support > 0n
              ? "Above half of annual support."
              : "The ordinary test requires more than half."
        }
      />
    </div>
  );
}

export function SupportChanges({
  plan,
  trial,
  sources,
  changes,
  update,
}: {
  plan: HouseholdPlan;
  trial: HouseholdPlan;
  sources: SupportSources;
  changes: Map<string, SupportChange>;
  update: (changes: Map<string, SupportChange>) => void;
}) {
  return (
    <details className="hp-detail">
      <summary>
        Try monthly support or a change in dependent income
        {changes.size > 0 && " · " + changes.size + " active"}
      </summary>
      <p>
        Try a move, a new expense or a change in a person’s annual income. Start with their
        worksheet under Dependents, including any support before a move. Enter 0 for none.
      </p>
      {plan.people.map((d, index) => {
        if (d.archived) return null;
        const change = changes.get(d.key);
        const person = trial.people[index]!;
        const label = d.name || "Unnamed person";
        function set(row?: SupportChange) {
          const next = new Map(changes);
          if (row) next.set(d.key, row);
          else next.delete(d.key);
          update(next);
        }
        if (!change)
          return (
            <div key={d.key} className="hp-line">
              <b>{label}</b>
              <button className="secondary" onClick={() => set(newSupportChange())}>
                Try changes for {label}
              </button>
            </div>
          );
        const { input, pick } = fields(change, (patch) => set({ ...change, ...patch }));
        const before = supportEstimate(d, sources);
        const after = supportEstimate(person, sources);
        return (
          <section className="hp-row" key={d.key} aria-label={"Trial support for " + label}>
            <div className="planning-heading">
              <h3>{label} · trial</h3>
              <button className="text-button" onClick={() => set()}>
                Remove trial for {label}
              </button>
            </div>
            <div className="hp-grid">
              {pick("scope", "Change in trial", {
                support: "Monthly support",
                income: "Annual income",
                both: "Support and income",
              })}
            </div>
            {change.scope !== "support" && (
              <>
                <p>
                  Replace the full-year amounts for this person. Check whether income requires a
                  return independently of the claim. A refund-only filing does not count.
                </p>
                <div className="hp-grid">
                  {d.relation !== "child" &&
                    input(
                      "gross",
                      "Trial gross income",
                      "Include taxable pensions and interest. Exclude savings principal and nontaxable Social Security.",
                    )}
                  {pick("files", "Trial income requires a return?")}
                  {change.files === "yes" &&
                    input(
                      "magi",
                      "Trial Marketplace MAGI",
                      "Include nontaxable Social Security. Exclude SSI.",
                    )}
                </div>
                {person.claim !== "yes" ? (
                  <p>
                    Choose Yes for this claim above to include the person in trial Marketplace
                    estimates.
                  </p>
                ) : (
                  <div className="hp-line">
                    <span>Trial income added to Marketplace MAGI</span>
                    <b>{usd(dependentMarketplaceIncome(person))}</b>
                  </div>
                )}
              </>
            )}
            {change.scope !== "income" && (
              <>
                <p>
                  Add only amounts missing from the annual worksheet. Each monthly amount runs
                  through December.
                </p>
                <div className="hp-grid">
                  {pick("start", "First month of support", { "": "Select month", ...months })}
                  {input(
                    "paid",
                    "Your added cash cost",
                    "After reimbursements. Only this amount enters the cash comparison.",
                  )}
                  {input(
                    "lodging",
                    "Their share of lodging",
                    "Monthly fair rental value you provide, including utilities. Exclude mortgage payments.",
                  )}
                  {input("own", "Their spending from income", "Include benefits spent on support.")}
                  {input("savings", "Their spending from savings", "Principal spent on support.")}
                  {input(
                    "others",
                    "Other payers’ contributions",
                    "Include reimbursements they pay.",
                  )}
                </div>
                <div className="hp-line">
                  <span>Annual support from you · plan → trial</span>
                  <b>
                    {usd(before.household)} → {usd(after.household)}
                  </b>
                </div>
                <div className="hp-line">
                  <span>Total annual support · plan → trial</span>
                  <b>
                    {usd(before.total)} → {usd(after.total)}
                  </b>
                </div>
                {after.review && <p className="hp-warn">{after.review}</p>}
                {after.majority === null ? (
                  <p className="hp-warn">
                    Check the first month, monthly additions and annual worksheet, including support
                    before the change.
                  </p>
                ) : (
                  <p>
                    <strong>Your trial share · {after.percent!.toFixed(1)}%</strong> ·{" "}
                    {after.majority ? "More than half" : "Half or less"} using exact amounts.
                  </p>
                )}
              </>
            )}
            <RelativeChecks year={plan.year} person={person} sources={sources} />
          </section>
        );
      })}
      <p>
        Check the trial’s Marketplace figures above, then review credits and cash below. Revisit
        residence and coverage separately if the moving date changes.
      </p>
    </details>
  );
}

const emptyCase = { costs: "", help: "", lost: "", start: "1", reserve: "", draw: "", months: "3" };
export function CashComparison({
  cash,
  hasChanges,
}: {
  cash: ReturnType<typeof supportTrial>["cash"];
  hasChanges: boolean;
}) {
  const [scenario, set] = useState(emptyCase);
  const { input, pick } = fields(scenario, (patch) => set({ ...scenario, ...patch }));
  const extra = monthlyScenario(scenario.costs, scenario.help, scenario.lost, scenario.start);
  const result = supportBudget(cash, extra, scenario.reserve, scenario.draw, scenario.months);
  const { calendar } = result;
  return (
    <>
      <div className="hp-divider" />
      <h2>Monthly cash impact</h2>
      {hasChanges &&
        (cash ? (
          <div className="hp-line">
            <span>New support costs included</span>
            <b>
              {money(cash.monthly)} monthly by December · {money(cash.throughDecember)} this year
            </b>
          </div>
        ) : (
          <p className="hp-warn">Complete each trial’s first month and cash cost above.</p>
        ))}
      <p>
        Enter other new monthly amounts only. Exclude costs and reimbursements already counted in
        the support trial. Enter 0 for none. This leaves income estimates and balances unchanged.
      </p>
      <div className="hp-grid">
        {pick("start", "Starting month", months, "Applies to these three amounts only.")}
        {input("costs", "Added costs")}
        {input("help", "Contributions received")}
        {input("lost", "Lost pay")}
        {input("reserve", "Available savings", "At the start of the year, for these changes only.")}
      </div>
      {!scenario.costs && !scenario.help && !scenario.lost && (
        <button
          className="secondary"
          onClick={() => set({ ...scenario, costs: "0", help: "0", lost: "0" })}
        >
          No other cash changes
        </button>
      )}
      {[scenario.costs, scenario.help, scenario.lost, scenario.reserve, scenario.draw].some(
        (v) => v !== "" && amount(v) === null,
      ) && (
        <p className="hp-warn">
          Check cash amounts. Use zero or more with up to two decimal places.
        </p>
      )}
      <div className="hp-totals" role="status">
        <Metric
          name="Monthly change"
          value={usd(result.change)}
          hint="Once all changes have started"
        />
        <Metric
          name="Through December"
          value={usd(result.yearChange)}
          hint="Each change starts in its own month"
        />
        <Metric
          name="Starting cash needed"
          value={usd(calendar?.needed ?? null)}
          hint={
            calendar?.peakMonth
              ? "Lowest balance in " + months[calendar.peakMonth]
              : "To cover all month ends"
          }
        />
        <Metric
          name="Savings shortfall"
          value={usd(calendar?.shortfall ?? null)}
          hint={
            !calendar
              ? "Complete monthly amounts"
              : calendar.shortfall === null
                ? "Enter available savings"
                : calendar.firstShortfall
                  ? "First short in " + months[calendar.firstShortfall]
                  : "All month ends covered"
          }
        />
      </div>
      {calendar && (
        <details className="hp-detail hp-credits hp-cash">
          <summary>Cash changes by month</summary>
          <p>
            Positive changes carry forward. A negative balance shows how much extra cash you would
            need by month end. Check earlier payment dates in Support forecast.
          </p>
          <div className="table-scroll">
            <table aria-label="Cash changes by month">
              <thead>
                <tr>
                  <th scope="col">Month</th>
                  <th scope="col">Net change</th>
                  <th scope="col">Year to date</th>
                  <th scope="col">Savings left</th>
                </tr>
              </thead>
              <tbody>
                {calendar.rows.map(({ month, change, cumulative, left }) => (
                  <tr key={month}>
                    <th scope="row">{months[month]}</th>
                    <td>{money(change)}</td>
                    <td>{money(cumulative)}</td>
                    <td className={left !== null && left < 0n ? "hp-over" : ""}>{usd(left)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      <h3>Reserve for an ongoing shortfall</h3>
      <p>
        Separately, check how long the same starting savings would last at a constant draw without
        interest. Leave monthly draw blank to use the December shortfall. Check earlier gaps above.
      </p>
      <div className="hp-grid">
        {input("draw", "Monthly draw", "Optional override in dollars.")}
        {pick("months", "Reserve target", {
          "1": "1 month",
          "3": "3 months",
          "6": "6 months",
          "9": "9 months",
          "12": "12 months",
        })}
      </div>
      <div className="hp-totals" role="status">
        <Metric
          name="Draw used"
          value={usd(result.draw)}
          hint={scenario.draw ? "Manual override" : "From monthly change"}
        />
        <Metric
          name="Full months covered"
          value={result.draw === 0n ? "No steady draw" : (result.covered?.toString() ?? "—")}
        />
        <Metric name="Target amount" value={usd(result.target)} />
        <Metric name="Still needed" value={usd(result.gap)} />
      </div>
    </>
  );
}

const healthInputs = {
  month: "",
  method: "plan",
  size: "",
  trialSize: "",
  income: "",
  same: "same",
  trialIncome: "",
};
export function HealthNetComparison({
  plan,
  trial,
  claimNotice,
}: {
  plan: HouseholdPlan;
  trial: HouseholdPlan;
  claimNotice: string | null;
}) {
  const [values, set] = useState(healthInputs);
  const { pick, input } = fields(values, (patch) => set({ ...values, ...patch }));
  const manual = values.method === "custom";
  const size = (s: string, p: HouseholdPlan) =>
    manual ? (/^[1-9]\d{0,2}$/.test(s) ? Number(s) : null) : householdEstimate(p).size;
  const a = expansionIncome(plan.year, values.month, size(values.size, plan), values.income);
  const b = expansionIncome(
    plan.year,
    values.month,
    size(values.trialSize, trial),
    values.same === "same" ? values.income : values.trialIncome,
  );
  const advances = remainingAdvances(plan, values.month);
  const marketplace = plan.coverage.some(
    (c) => c.kind === "marketplace" || retainedMarketplaceAmounts(c),
  );
  return (
    <details className="hp-detail hp-credits">
      <summary>Compare MO HealthNet monthly income limits</summary>
      <p>
        Check one Missouri expansion adult age 19–64 without Medicare. For a filer, start with the
        tax families above. Confirm who counts for this applicant, including a spouse and
        dependents, or enter separate sizes.
      </p>
      <div className="hp-grid">
        {pick("month", "Coverage month in " + plan.year, { "": "Select month", ...months })}
        {pick("method", "Household sizes", {
          plan: "Use tax families",
          custom: "Enter sizes",
        })}
        {manual && input("size", "Plan household size", "Include the applicant.", "age")}
        {manual && input("trialSize", "Trial household size", "Include the applicant.", "age")}
        {input(
          "income",
          "Countable monthly income",
          "Use projected monthly MAGI under DSS rules. Check variable earnings and dependent income separately.",
        )}
        {pick("same", "Trial monthly income", {
          same: "Hold income fixed",
          change: "Use a different amount",
        })}
        {values.same === "change" && input("trialIncome", "Trial countable monthly income")}
      </div>
      {values.month &&
        (a.unavailable ? (
          <p className="hp-warn">No reviewed limit after March 2027. Check the latest DSS table.</p>
        ) : (
          <>
            {!manual && claimNotice && <p className="hp-warn">{claimNotice}</p>}
            <table aria-label="MO HealthNet income comparison">
              <thead>
                <tr>
                  <th scope="col">Monthly check</th>
                  <th scope="col">Plan</th>
                  <th scope="col">Trial</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">People</th>
                  <td>{a.size ?? "—"}</td>
                  <td>{b.size ?? "—"}</td>
                </tr>
                <tr>
                  <th scope="row">Income</th>
                  <td>{usd(a.monthly)}</td>
                  <td>{usd(b.monthly)}</td>
                </tr>
                <tr>
                  <th scope="row">DSS limit</th>
                  <td>{usd(a.limit)}</td>
                  <td>{usd(b.limit)}</td>
                </tr>
                <tr>
                  <th scope="row">Distance to limit</th>
                  {[a, b].map((r, i) => (
                    <td
                      key={i}
                      className={r.difference !== null && r.difference < 0n ? "hp-over" : ""}
                    >
                      {distance(r.difference)}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
            {(a.limit === null || b.limit === null) && (
              <p className="hp-warn">
                Resolve unknown claims and filers or enter reviewed sizes. The table covers 1–22
                people.
              </p>
            )}
            {(a.monthly === null || b.monthly === null) && (
              <p>Enter a valid monthly amount for both cases. Use 0 for none.</p>
            )}
          </>
        ))}
      <p>
        Limits include the 5% disregard. Check monthly income separately, especially after a change
        in dependent income. Ask DSS to confirm eligibility and effective dates before changing
        coverage.
        {plan.year === 2027 && (
          <>
            {" "}
            Check{" "}
            <External to="https://dss.mo.gov/community-engagement-exclusions-exceptions">
              2027 work and caregiver exceptions
            </External>
            .
          </>
        )}
      </p>
      <div className="planning-actions">
        <External to="https://dssmanuals.mo.gov/wp-content/uploads/2019/03/MAGIappendix-a.pdf">
          DSS monthly limits
        </External>
        <External to="https://dssmanuals.mo.gov/family-mo-healthnet-magi/1805-000-00/1805-030-00/1805-030-25/">
          Monthly income rules
        </External>
        <External to="https://dss.mo.gov/healthcare/apply">Apply for MO HealthNet</External>
        <External to="https://dss.mo.gov/healthcare/seniors-disabled">Senior coverage</External>
      </div>
      {marketplace && values.month && (
        <div className="hp-notes">
          <h3>What if Marketplace assistance stops?</h3>
          {advances === null ? (
            <p>
              Check Marketplace enrollment, overlapping periods and advance amounts in Coverage.
            </p>
          ) : advances.months === 0 ? (
            <p>No enrolled Marketplace months from {months[values.month]} through December.</p>
          ) : (
            <p>
              If no credit were allowed from {months[values.month]} through December,{" "}
              <strong>{money(advances.advanced)}</strong> in entered advances across{" "}
              {advances.months} enrolled {advances.months === 1 ? "month" : "months"} would be at
              risk.
            </p>
          )}
          <small>
            Independent stress test. Actual eligibility and annual reconciliation may differ.
            <External to="https://www.healthcare.gov/reporting-changes/">
              {" "}
              Report changes to the Marketplace
            </External>{" "}
            and review Form 8962.
          </small>
        </div>
      )}
    </details>
  );
}

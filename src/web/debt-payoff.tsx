import { useState } from "react";
import type { State } from "../shared/domain.js";
import { debtPayoffComparison } from "../shared/debt-payoff.js";
import { money } from "../shared/money.js";
import { Field } from "./ui.js";

export function DebtPayoff({ state, asOf }: { state: State; asOf: string }) {
  const [extra, setExtra] = useState("0.00");
  let result: ReturnType<typeof debtPayoffComparison> | null = null;
  let error = "";
  try {
    result = debtPayoffComparison(state, asOf, extra);
  } catch (cause) {
    error = cause instanceof Error ? cause.message : "Unable to calculate this scenario.";
  }
  return (
    <section className="panel" aria-labelledby="debt-payoff-heading">
      <div className="planning-heading">
        <div>
          <h2 id="debt-payoff-heading">Debt payoff scenarios</h2>
          <p className="quiet">Compare repayment plans using recorded principal as of {asOf}.</p>
        </div>
        <Field
          label="Extra monthly payment"
          hint="USD, in addition to all planned monthly payments."
        >
          <input
            inputMode="decimal"
            value={extra}
            onChange={(event) => setExtra(event.target.value)}
          />
        </Field>
      </div>
      <p>
        Snowball targets the smallest balance. Avalanche targets the highest annual rate. Both pay
        every planned monthly payment first, then direct the extra budget to the target. Freed
        payments roll forward, keeping the monthly budget fixed.
      </p>
      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
      {result &&
        (result.principal === 0n ? (
          <p className="empty-state">
            No outstanding active debts with recorded balances on this date.
          </p>
        ) : (
          <>
            <p>
              Starting principal: <strong>{money(result.principal)}</strong> · Monthly budget:{" "}
              <strong>{money(result.monthlyBudget)}</strong>
            </p>
            <div className="table-wrap">
              <table>
                <caption>Estimated payoff comparison</caption>
                <thead>
                  <tr>
                    <th scope="col">Strategy</th>
                    <th scope="col">Debt-free date</th>
                    <th scope="col">Months</th>
                    <th scope="col">Interest</th>
                    <th scope="col">Total paid</th>
                  </tr>
                </thead>
                <tbody>
                  {[result.snowball, result.avalanche].map((plan) => (
                    <tr key={plan.strategy}>
                      <th scope="row">{plan.strategy === "snowball" ? "Snowball" : "Avalanche"}</th>
                      <td>{plan.payoffDate}</td>
                      <td>{plan.months}</td>
                      <td>{money(plan.interest)}</td>
                      <td>{money(plan.totalPaid)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <details>
              <summary>Payoff dates by debt</summary>
              <div className="table-wrap">
                <table>
                  <caption>Estimated final payment and interest for each debt</caption>
                  <thead>
                    <tr>
                      <th scope="col">Debt</th>
                      <th scope="col">Snowball date</th>
                      <th scope="col">Snowball interest</th>
                      <th scope="col">Avalanche date</th>
                      <th scope="col">Avalanche interest</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.snowball.debts.map((debt, index) => {
                      const other = result!.avalanche.debts[index]!;
                      return (
                        <tr key={debt.id}>
                          <th scope="row">{debt.name}</th>
                          <td>{debt.payoffDate}</td>
                          <td>{money(debt.interest)}</td>
                          <td>{other.payoffDate}</td>
                          <td>{money(other.interest)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        ))}
      {result && result.excluded.length > 0 && (
        <p className="quiet">Excluded: {result.excluded.join("; ")}.</p>
      )}
      <details>
        <summary>Assumptions and limits</summary>
        <p>
          This is a read-only estimate; it creates no payments, postings or schedules. The selected
          wealth date is the scenario start. Future start dates use only records already entered
          through that date; no balance or interest is projected before the start.
        </p>
        <p>
          The first payment is one month after the start, on the same day or the month's last day.
          Interest is annual rate divided by 12, rounded half up to cents each month before payment.
          Rates and planned payments stay fixed. An explicit rate (including 0%) and a positive
          planned monthly payment that reduces principal are required for every included debt.
          Original term length does not establish a payment or impose a maturity deadline here.
        </p>
        <p>
          Only active debts opened by the selected date are included. Paid-off debts are ignored. No
          new borrowing, future recorded payments, variable rates, daily accrual, fees, escrow,
          insurance, taxes, penalties or lender-specific minimums are modeled after the start. Equal
          priorities follow debt list order. Estimates stop at 1,200 months or year 9999. Check
          lender terms before acting.
        </p>
      </details>
    </section>
  );
}

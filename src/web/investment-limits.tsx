import { federalInvestmentLimit, missouriInvestmentLimit2026 } from "../shared/earned-income.js";
import type { PlanYear } from "../shared/household-plan.js";
import { money } from "../shared/money.js";

export function InvestmentLimits({ year, amount }: { year: PlanYear; amount: bigint }) {
  function margin(limit: bigint) {
    if (amount === limit) return "at the limit";
    return amount < limit ? money(limit - amount) + " below" : money(amount - limit) + " over";
  }
  return (
    <p>
      <strong>Investment income limits</strong> · Federal EIC {margin(federalInvestmentLimit[year])}
      {year === 2026 && (
        <> · Missouri Working Family credit {margin(missouriInvestmentLimit2026)}</>
      )}
      .
      {year === 2026 &&
        amount === missouriInvestmentLimit2026 &&
        " Missouri guidance differs at $4,500 of investment income. Review eligibility separately."}
    </p>
  );
}

import type { State } from "./domain.js";
import { parseMoney } from "./money.js";
import { check, validDate } from "./validation.js";
import { debtBalance, wealthData } from "./wealth-finance.js";

export const DEBT_PAYOFF_MAX_MONTHS = 1200;
export type PayoffStrategy = "snowball" | "avalanche";
export interface PayoffDebt {
  id: string;
  name: string;
  balance: bigint;
  ratePercent: string;
  plannedPayment: string;
}
export interface PayoffResult {
  strategy: PayoffStrategy;
  months: number;
  payoffDate: string;
  interest: bigint;
  totalPaid: bigint;
  debts: { id: string; name: string; payoffDate: string; interest: bigint }[];
}

/** Monthly anniversaries keep the original day, clamped to the destination month's end. */
export function payoffDate(start: string, months: number): string {
  validDate(start);
  check(
    Number.isInteger(months) && months >= 0 && months <= DEBT_PAYOFF_MAX_MONTHS,
    "Payoff month is outside the 1,200-month limit.",
  );
  const [year, month, day] = start.split("-").map(Number) as [number, number, number];
  const index = year * 12 + month - 1 + months;
  const y = Math.floor(index / 12),
    m = (index % 12) + 1;
  check(y <= 9999, "Payoff date exceeds the supported year 9999 boundary.");
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(Math.min(day, days[m - 1]!)).padStart(2, "0")}`;
}

function rateUnits(rate: string, name: string): bigint {
  check(
    /^(0|[1-9]\d?)(\.\d{1,4})?$/.test(rate) || rate === "100",
    `${name}: enter an annual rate from 0 to 100 percent; a missing rate is not zero.`,
  );
  const [whole = "0", fraction = ""] = rate.split(".");
  return BigInt(whole) * 10000n + BigInt(fraction.padEnd(4, "0"));
}
const monthlyInterest = (balance: bigint, rate: bigint) => (balance * rate + 6000000n) / 12000000n;

/** Read-only estimate. Amounts and monthly half-up interest rounding are exact cents. */
export function simulateDebtPayoff(
  debts: readonly PayoffDebt[],
  start: string,
  extraMonthlyPayment: string,
  strategy: PayoffStrategy,
): PayoffResult {
  validDate(start);
  check(strategy === "snowball" || strategy === "avalanche", "Choose a payoff strategy.");
  const extra = parseMoney(extraMonthlyPayment);
  check(new Set(debts.map((d) => d.id)).size === debts.length, "Debt IDs must be unique.");
  const rows = debts
    .map((debt, index) => {
      check(debt.balance >= 0n, `${debt.name}: principal cannot be negative.`);
      if (debt.balance === 0n) return null;
      const rate = rateUnits(debt.ratePercent, debt.name);
      check(
        debt.plannedPayment !== "",
        `${debt.name}: enter a planned monthly payment. A term alone does not establish a payment.`,
      );
      const payment = parseMoney(debt.plannedPayment);
      check(payment > 0n, `${debt.name}: planned monthly payment must be greater than zero.`);
      check(
        payment > monthlyInterest(debt.balance, rate),
        `${debt.name}: planned payment does not reduce principal (negative amortization or interest-only). Increase the planned payment before comparing.`,
      );
      return { ...debt, index, rate, payment, interest: 0n, payoffDate: "" };
    })
    .filter((d) => d !== null);
  const principal = rows.reduce((n, d) => n + d.balance, 0n);
  const budget = rows.reduce((n, d) => n + d.payment, extra);
  let months = 0,
    interest = 0n,
    totalPaid = 0n;
  while (rows.some((d) => d.balance > 0n)) {
    check(
      months < DEBT_PAYOFF_MAX_MONTHS,
      "Payoff exceeds the 1,200-month limit. Increase the monthly payment.",
    );
    const date = payoffDate(start, ++months);
    let remaining = budget;
    const active = rows.filter((d) => d.balance > 0n);
    // Rank on opening principal for this month, before adding interest.
    active.sort((a, b) => {
      const first = strategy === "snowball" ? a.balance - b.balance : b.rate - a.rate;
      return first < 0n ? -1 : first > 0n ? 1 : a.index - b.index;
    });
    for (const debt of active) {
      const charge = monthlyInterest(debt.balance, debt.rate);
      debt.balance += charge;
      debt.interest += charge;
      interest += charge;
      const payment = debt.balance < debt.payment ? debt.balance : debt.payment;
      debt.balance -= payment;
      remaining -= payment;
      totalPaid += payment;
    }
    for (const debt of active) {
      const payment = debt.balance < remaining ? debt.balance : remaining;
      debt.balance -= payment;
      remaining -= payment;
      totalPaid += payment;
      if (debt.balance === 0n) debt.payoffDate = date;
    }
  }
  check(totalPaid === principal + interest, "Payoff totals do not reconcile.");
  return {
    strategy,
    months,
    payoffDate: payoffDate(start, months),
    interest,
    totalPaid,
    debts: rows.map(({ id, name, payoffDate, interest }) => ({ id, name, payoffDate, interest })),
  };
}

export function debtPayoffComparison(state: State, asOf: string, extraMonthlyPayment: string) {
  validDate(asOf);
  check(asOf >= state.openingDate, "Scenario start cannot precede the household opening date.");
  const data = wealthData(state);
  const debts: PayoffDebt[] = [];
  const excluded: string[] = [];
  for (const debt of data.debts) {
    if (debt.archived || debt.openingDate > asOf) {
      excluded.push(
        `${debt.name} (${debt.archived ? "archived" : "starts after the scenario date"})`,
      );
      continue;
    }
    check(
      data.openings.some(
        (o) =>
          o.debtId === debt.id && o.date <= asOf && !state.voids.some((v) => v.targetId === o.id),
      ),
      `${debt.name}: record an opening balance before comparing payoff scenarios.`,
    );
    debts.push({ ...debt, balance: debtBalance(state, debt.id, asOf) });
  }
  return {
    principal: debts.reduce((n, d) => n + d.balance, 0n),
    monthlyBudget: debts
      .filter((d) => d.balance > 0n)
      .reduce((n, d) => n + parseMoney(d.plannedPayment || "0"), parseMoney(extraMonthlyPayment)),
    snowball: simulateDebtPayoff(debts, asOf, extraMonthlyPayment, "snowball"),
    avalanche: simulateDebtPayoff(debts, asOf, extraMonthlyPayment, "avalanche"),
    excluded,
  };
}

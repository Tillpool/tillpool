import { positive, ratio, wholeDollars } from "./tax-projection-rules.js";

export const federalInvestmentLimit = { 2026: 1220000n, 2027: 1260000n };
export const missouriInvestmentLimit2026 = 450000n;

// Publication 596 Worksheet 1 lines 11–14. Losses are entered as a
// positive amount and cannot offset interest or other nonpassive items.
export function investmentWorksheet(
  passiveIncome: bigint | null,
  passiveLoss: bigint | null,
  other: bigint | null,
) {
  const passive =
    passiveIncome === null || passiveLoss === null ? null : positive(passiveIncome - passiveLoss);
  return { passive, total: passive === null || other === null ? null : passive + other };
}

// Publication 596 (2026). Dollar values, rates in basis points. The last
// partial $50 interval of each column has its own printed footnote.
const columns = [
  { up: 765, down: 765, peak: 8680, max: 664, single: [10860, 19540, 2], joint: [18140, 26820, 1] },
  {
    up: 3400,
    down: 1598,
    peak: 13020,
    max: 4427,
    single: [23890, 51593, 3],
    joint: [31160, 58863, 1],
  },
  {
    up: 4000,
    down: 2106,
    peak: 18290,
    max: 7316,
    single: [23890, 58629, 3],
    joint: [31160, 65899, 5],
  },
  {
    up: 4500,
    down: 2106,
    peak: 18290,
    max: 8231,
    single: [23890, 62974, 2],
    joint: [31160, 70244, 5],
  },
] as const;
function column(joint: boolean, children: number) {
  const rates = columns[Math.min(3, children)]!;
  const [start, end, last] = joint ? rates.joint : rates.single;
  return { ...rates, start, end, last };
}
export function eicIncomeLimit(joint: boolean, children: number) {
  return BigInt(column(joint, children).end) * 100n;
}
export function eicTable(joint: boolean, children: number, income: bigint) {
  if (income < 100n || income >= eicIncomeLimit(joint, children)) return 0n;
  const { start, end, last, up, down, peak, max } = column(joint, children);
  const lower = Number(income / 5000n) * 50;
  if (lower + 50 > end) return BigInt(last) * 100n;
  if (lower + 50 > peak && lower <= start) return BigInt(max) * 100n;
  const midpoint = BigInt(lower + 25);
  const dollars =
    lower < peak
      ? ratio(midpoint, BigInt(up), 10000n)
      : BigInt(max) - ratio(midpoint - BigInt(start), BigInt(down), 10000n);
  return dollars * 100n;
}
export function earnedIncomeCredit(
  joint: boolean,
  children: number,
  earned: bigint,
  agi: bigint,
  investment: bigint,
) {
  if (investment > federalInvestmentLimit[2026]) return 0n;
  const first = eicTable(joint, children, earned);
  if (agi <= earned || agi < BigInt(column(joint, children).start) * 100n) return first;
  const second = eicTable(joint, children, agi);
  return second < first ? second : first;
}

// Ordinary MO-WFTC line 5 cases only. At exactly $4,500 the FAQ and form
// disagree. The caller must resolve that conflict before showing a balance.
export function workingFamilyCredit(eic: bigint, investment: bigint, tax: bigint) {
  if (investment > missouriInvestmentLimit2026 || !tax || !eic) return 0n;
  if (investment === missouriInvestmentLimit2026) return null;
  const credit = wholeDollars(ratio(eic, 1n, 5n));
  return credit < tax ? credit : tax;
}

// Schedule 3-A, Part I. Net PTC (1040 line 31) is outside the affected
// credits. No adoption, education or Schedule 2 line 20 amounts in scope.
export function refundablePortion(eic: bigint, additional: bigint, totalTax: bigint) {
  return positive(eic + additional - totalTax);
}

/** Annual planning rules, not return tax tables or an installment/penalty engine. */
export const PROJECTION_RULES = {
  id: "US-MO-2026.3",
  year: 2026,
  reviewed: "2026-12-28",
  status: "2026 annual planning; final return interviews and forms not certified",
  sources: [
    {
      title: "IRS Net Investment Income Tax, rental income and MAGI thresholds (unsupported gate)",
      url: "https://www.irs.gov/individuals/net-investment-income-tax",
    },
    {
      title: "IRS Revenue Procedure 2025-32, §§4.01, 4.05–06, 4.14, 4.23–24",
      url: "https://www.irs.gov/pub/irs-drop/rp-25-32.pdf",
      sha256: "e9ada115fb43a4af5ea326ca91edd40ab0bf29b9be01d2c13d7b8fa96214635b",
    },
    {
      title: "IRS Publication 505 (2026), Worksheet 2-3 and 2026 changes",
      url: "https://www.irs.gov/pub/irs-prior/p505--2026.pdf",
      sha256: "c69e87caa93cdefa4493f0ec1d8478b1ff9ec1329ee18c7b9d442f2dcb79c621",
    },
    {
      title: "Public Law 119-21, §70105 (2026 active QBI minimum)",
      url: "https://www.govinfo.gov/content/pkg/PLAW-119publ21/html/PLAW-119publ21.htm",
      sha256: "84000b07c382db50ead04ce65b70983e2dcd699a931d80cd3d2edac584e9004d",
    },
    {
      title: "Missouri 2026 MO-1040ES, worksheet and tax rate chart",
      url: "https://dor.mo.gov/forms/MO-1040ES_2026.pdf",
      sha256: "660f9c44610bb911f5652c42710cf86d49f693eb151dff35640932e7cae58793",
    },
    {
      title: "RSMo 143.171, federal income tax deduction",
      url: "https://revisor.mo.gov/main/OneSection.aspx?section=143.171",
      sha256: "c89891e05bdc5d74b6b7bcae043bbdc7dbaa6cd93e06e249e81144ea616dc701",
    },
    {
      title: "RSMo 143.022, Missouri business income deduction",
      url: "https://revisor.mo.gov/main/OneSection.aspx?section=143.022",
    },
    {
      title: "Missouri MO-1040 instructions (2026), lines 9–21 and tax chart",
      url: "https://dor.mo.gov/forms/MO-1040%20Instructions_2026.pdf",
      sha256: "2c5cdf7d47b740dd3423c735e375271bd19ce744647d8aa8204eab4151bf84b8",
    },
    {
      title: "IRS Schedule 8812 (2026), child and other dependent credits",
      url: "https://www.irs.gov/pub/irs-pdf/f1040s8.pdf",
      sha256: "05b96bd809b37cfd0c223ac0909d2d82645eb8bfd6244701189f40ab8a4ab45c",
    },
    {
      title: "26 USC §24, identification and credit rules",
      url: "https://uscode.house.gov/us/usc/t26/s24/",
    },
    {
      title: "26 USC §152, qualifying children and relatives",
      url: "https://uscode.house.gov/us/usc/t26/s152/",
    },
    {
      title: "26 USC §2, head of household",
      url: "https://uscode.house.gov/us/usc/t26/s2/",
    },
    {
      title: "IRS Publication 596 (2026), earned income credit screening",
      url: "https://www.irs.gov/pub/irs-prior/p596--2026.pdf",
      sha256: "b849a1a05a4f99dc45923eb490a7ef70badc6f58024b9fb5be9f4ef68e52fa22",
    },
    {
      title: "IRS refundable credit and Schedule 3-A review",
      url: "https://www.irs.gov/credits-deductions/individuals/refundable-tax-credits",
    },
    {
      title: "IRS Topic 560, Additional Medicare threshold (unsupported gate)",
      url: "https://www.irs.gov/taxtopics/tc560",
    },
  ],
  rounding:
    "All source values retain cents. Rate products round half up to cents. The combined child and other dependent credit phaseout rounds positive excess income up to each $1,000. Missouri AGI, deductions and allocated taxable income round half up to dollars; spouse shares round to whole percentages, totaling 100%. Missouri chart tax rounds to dollars. Federal annual rate schedules are used, not filing tax tables. Differences from filing software are expected.",
} as const;
const min = (a: bigint, b: bigint) => (a < b ? a : b);
export const positive = (n: bigint) => (n > 0n ? n : 0n);
/** Symmetric half-up rounding, exact integer arithmetic. */
export function ratio(n: bigint, numerator: bigint, denominator: bigint) {
  const sign = n < 0n ? -1n : 1n;
  return sign * ((sign * n * numerator + denominator / 2n) / denominator);
}
export const wholeDollars = (n: bigint) => ratio(n, 1n, 100n) * 100n;
export function federalRateTax(taxable: bigint, joint: boolean, head = false) {
  const ends = joint
    ? [24800, 100800, 211400, 403550, 512450, 768700]
    : head
      ? [17700, 67450, 105700, 201750, 256200, 640600]
      : [12400, 50400, 105700, 201775, 256225, 640600];
  const rates = [10n, 12n, 22n, 24n, 32n, 35n, 37n];
  let lower = 0n,
    numerator = 0n;
  for (let i = 0; i < rates.length; i++) {
    const upper = i < ends.length ? BigInt(ends[i]!) * 100n : taxable;
    numerator += positive(min(taxable, upper) - lower) * rates[i]!;
    lower = upper;
    if (taxable <= upper) break;
  }
  return ratio(numerator, 1n, 100n);
}
export function missouriRateTax(taxable: bigint) {
  const n = positive(wholeDollars(taxable));
  if (n <= 134800n) return 0n;
  const rows = [
    [269600n, 134800n, 0n, 200n],
    [404400n, 269600n, 2700n, 250n],
    [539200n, 404400n, 6100n, 300n],
    [674000n, 539200n, 10100n, 350n],
    [808800n, 674000n, 14800n, 400n],
    [943600n, 808800n, 20200n, 450n],
  ];
  const row = rows.find(([upper]) => n <= upper!) ?? [n, 943600n, 26300n, 470n];
  return wholeDollars(row[2]! + ratio(n - row[1]!, row[3]!, 10000n));
}
export function selfEmploymentTax(profit: bigint, ssWages: bigint) {
  const earnings = ratio(positive(profit), 9235n, 10000n);
  if (earnings < 40000n)
    return { earnings: 0n, socialSecurity: 0n, medicare: 0n, total: 0n, deduction: 0n };
  const socialSecurity = ratio(min(earnings, positive(18450000n - ssWages)), 124n, 1000n);
  const medicare = ratio(earnings, 29n, 1000n);
  const total = socialSecurity + medicare;
  return { earnings, socialSecurity, medicare, total, deduction: ratio(total, 1n, 2n) };
}
export function qbiDeduction(qbi: bigint, activeQbi: bigint, beforeQbi: bigint) {
  const regular = min(ratio(positive(qbi), 1n, 5n), ratio(positive(beforeQbi), 1n, 5n));
  return activeQbi >= 100000n && regular < 40000n ? 40000n : regular;
}
export function missouriFederalDeduction(moAgi: bigint, federalIncomeTax: bigint, joint: boolean) {
  const income = wholeDollars(moAgi);
  const percent =
    income <= 2500000n
      ? 35n
      : income <= 5000000n
        ? 25n
        : income <= 10000000n
          ? 15n
          : income <= 12500000n
            ? 5n
            : 0n;
  return min(wholeDollars(ratio(federalIncomeTax, percent, 100n)), joint ? 1000000n : 500000n);
}

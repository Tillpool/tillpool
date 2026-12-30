import { PROJECTION_RULE_ID } from "./projection-validation.js";
/** Annual planning rules, not return tax tables or an installment/penalty engine. */
export const PROJECTION_RULES = {
  id: PROJECTION_RULE_ID,
  year: 2026,
  reviewed: "2026-12-28",
  status: "2026 planning with provisional Form 8962 instructions and draft Schedule 3-A",
  sources: [
    {
      title: "IRS Schedule E (2026), Parts I and III",
      url: "https://www.irs.gov/pub/irs-prior/f1040se--2026.pdf",
      sha256: "e42733cb9e7e8de228a0d8d98a0194600d62d344db5e41c77fe3f8b66e64dafa",
    },
    {
      title: "IRS Form 1041 instructions (2025), grantor reporting",
      url: "https://www.irs.gov/pub/irs-prior/i1041--2025.pdf",
      sha256: "46b0412208e267bc26c3fd1542983a9a376c2685279286f5e285773b3196ffbb",
    },
    {
      title: "IRS Schedule 1 (2026), line 17",
      url: "https://www.irs.gov/pub/irs-prior/f1040s1--2026.pdf",
      sha256: "975a0829bf951d2fd8e9120a7e24b795eed4d7651b0fd5969cca2c7188cb62c7",
    },
    {
      title: "IRS Form 7206 (2026), business earnings limit",
      url: "https://www.irs.gov/pub/irs-prior/f7206--2026.pdf",
      sha256: "863c82bd31b674d693653546a6479c34b8fa0b2e8a2a97a7a11d0d4f5030c9bb",
    },
    {
      title: "IRS Form 7206 instructions (2026), eligible months",
      url: "https://www.irs.gov/pub/irs-prior/i7206--2026.pdf",
      sha256: "db62a53a54bd570d2aed76d9946e6ef885072503e952d93d7306db5db88bd9fd",
    },
    {
      title: "IRS Revenue Procedure 2014-41, §§5–6",
      url: "https://www.irs.gov/pub/irs-drop/rp-14-41.pdf",
      sha256: "c69d61b2fc4c4c84ed6c8309ac7b3f79688deab554b806898532aa6d2133827f",
    },
    {
      title: "IRS Publication 974 (2025), coordination methods only",
      url: "https://www.irs.gov/pub/irs-prior/p974--2025.pdf",
      sha256: "e17265a7ff82e0b2541dbf7bd90797bdaa1eb5678c3d23d059f42939274f0845",
    },
    {
      title: "26 CFR §1.671-3, trust ownership",
      url: "https://www.law.cornell.edu/cfr/text/26/1.671-3",
    },
    {
      title: "IRS Schedule K-1 (Form 1041), box 7",
      url: "https://www.irs.gov/pub/irs-prior/i1041sk1--2025.pdf",
      sha256: "516ed87ce8108a138c8b978512e50bf8af500ba0ea1ea1aa6462991ddca9f6f4",
    },
    {
      title: "26 CFR §1.199A-3, deductions attributable to a business",
      url: "https://www.law.cornell.edu/cfr/text/26/1.199A-3",
    },
    {
      title: "IRS Form 1040 (2026), lines 16–33",
      url: "https://www.irs.gov/pub/irs-pdf/f1040.pdf",
      sha256: "b9c7d6f6027374fdd5dc4688bd9c8b1098084fabe719910aa2607c8e897ee2ef",
    },
    {
      title: "IRS Schedule 2 (2026), excess advances",
      url: "https://www.irs.gov/pub/irs-pdf/f1040s2.pdf",
      sha256: "f77ecdf5d4cd5096e544e4f93c3263bbb0bd444f4dc20b08c627b6d01190ae88",
    },
    {
      title: "IRS Schedule 3 (2026), net premium tax credit",
      url: "https://www.irs.gov/pub/irs-pdf/f1040s3.pdf",
      sha256: "86c6d0c15c80a287c61cbc01fa9c15690aaa4bec6f4d5a918eef2c3b1703f92c",
    },
    {
      title: "IRS Schedule 3-A (2026 draft), refunded portion",
      url: "https://www.irs.gov/pub/irs-dft/f1040s3a--dft.pdf",
      sha256: "787e1ae1eaa3e23a184074d0f437f6b2a8fe3f01290f366201f14eeecc82b8db",
    },
    {
      title: "IRS Schedule 8812 instructions (2026), credit limit and earnings",
      url: "https://www.irs.gov/pub/irs-pdf/i1040s8.pdf",
      sha256: "8be36c33bc2a1607e5cbf6665d41e6cba1e83927b4c903490c31725166009105",
    },
    {
      title: "IRS Form 8962 (2026), premium tax credit reconciliation",
      url: "https://www.irs.gov/pub/irs-pdf/f8962.pdf",
      sha256: "19388aeb13202fbffcc118935845fdf8d5499d17e832a4476997e65a3a8cca53",
    },
    {
      title: "IRS Form 8962 instructions (2026 draft), Tables 1-1 and 2",
      url: "https://www.irs.gov/pub/irs-dft/i8962--dft.pdf",
      sha256: "06eb732540186302b2146e0ac61d86e39e4c9d28dc8b05969043e940797459fe",
    },
    {
      title: "IRS Revenue Procedure 2025-25, 2026 applicable percentages",
      url: "https://www.irs.gov/pub/irs-drop/rp-25-25.pdf",
      sha256: "ba950034c6d6d7f6ca70b9dc94754d923acc34f3d5646593fd12340fb6b67697",
    },
    { title: "26 USC §32, earned income credit", url: "https://uscode.house.gov/us/usc/t26/s32/" },
    {
      title: "Missouri Working Family Tax Credit (2026), lines 1–10",
      url: "https://dor.mo.gov/forms/MO-WFTC_2026.pdf",
      sha256: "89d5b0557cbff582e064b36f94e4fef11b1407d29a76b2d0de1461e11e87d1ec",
    },
    {
      title: "Missouri Working Family Tax Credit FAQ, investment limit",
      url: "https://dor.mo.gov/faq/taxation/individual/missouri-working-family-tax-credit.html",
    },
    {
      title: "RSMo 143.177, Working Family credit",
      url: "https://www.revisor.mo.gov/main/OneSection.aspx?section=143.177",
    },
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
      title: "Missouri MO-1040 instructions (2026), lines 9–21, MO-A, Form 5695 and tax chart",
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
      title: "IRS Publication 596 (2026), earned income table and investment worksheet",
      url: "https://www.irs.gov/pub/irs-prior/p596--2026.pdf",
      sha256: "b849a1a05a4f99dc45923eb490a7ef70badc6f58024b9fb5be9f4ef68e52fa22",
    },
    {
      title: "IRS Publication 596 (2024), Missouri investment income cross-check",
      url: "https://www.irs.gov/pub/irs-prior/p596--2024.pdf",
      sha256: "e422d1fa90fe8b6eef48b6b2b474dc7081f7d092f932bec0b93e5cfb77ba00e6",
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
    "All source values retain cents. Rate products round half up to cents. Each owner’s half-SE adjustment is allocated by cumulative trade profit, active trades first. The combined child and other dependent credit phaseout rounds positive excess income up to each $1,000. Missouri AGI, deductions and allocated taxable income round half up to dollars; spouse shares round to whole percentages, totaling 100%. Missouri chart tax rounds to dollars. Federal income tax uses rate schedules. EIC uses the published $50 bands. Form 8962 checks the 400% cutoff before truncation, then rounds annual and monthly contributions to whole dollars. Missouri premium shares use exact proportions with whole-dollar allocations. Differences from filing software are expected.",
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

# Annual credit calculations for 2026

Reviewed December 28, 2026. These are planning rules for ordinary full-year
Missouri residents. Recheck the final instructions before filing. The draft
Form 8962 instructions and Schedule 3-A are provisional.

## Premium tax credit

[Form 8962](https://www.irs.gov/pub/irs-pdf/f8962.pdf),
[2026 draft instructions](https://www.irs.gov/pub/irs-dft/i8962--dft.pdf)
and [Rev. Proc. 2025-25](https://www.irs.gov/pub/irs-drop/rp-25-25.pdf)
supply the reconciliation steps and applicable percentages. Use tax family
size, filer AGI plus Marketplace additions, and modified AGI of dependents
required to file because of income. Use the contiguous-state poverty line
for the coverage year ($15,650 plus $5,500 per extra person). Compare income
with four times that line **before** truncating the percentage. Below 100%
needs an exception review. Above 400%, the ordinary calculation allows no
credit. The 2026 form has no repayment cap.

Confirm eligibility month by month, including other coverage and corrected
benchmarks. Divide periods when enrollment, amounts or eligibility change.
Use line 11 for one unchanged full-year policy with the same A and B amounts.
Otherwise use the monthly contribution. Round the annual contribution to
dollars, then divide by 12 and round again. Each eligible credit is limited
by both premium and positive benchmark less contribution. Preserve cents on
statement amounts. Count all advances even in ineligible months. Only the
difference goes to [Schedule 3](https://www.irs.gov/pub/irs-pdf/f1040s3.pdf)
line 9 or [Schedule 2](https://www.irs.gov/pub/irs-pdf/f1040s2.pdf) line 1a.
Keep cash paid and independently reviewed credit amounts separate.

As a check, a single filer at $31,300 has a 6.60% rate, a $2,066 annual
contribution and a $172 monthly contribution. Constant monthly A/B/C of
$500/$550/$400 give $4,534 allowed and $266 excess on the annual method.

## Earned income and children

[Publication 596](https://www.irs.gov/pub/irs-prior/p596--2026.pdf),
[26 USC 32](https://uscode.house.gov/us/usc/t26/s32/) and
[Rev. Proc. 2025-32](https://www.irs.gov/pub/irs-drop/rp-25-32.pdf) cover
the income tests, rates and table. Use ordinary wages and qualifying business
profit less the half-SE adjustment. Keep allowed rental income in AGI, with
net positive passive rental income in Worksheet 1. Never count earned income
again as investment income. The federal investment limit is $12,200. Check
qualifying children separately, including unclaimed children. EIC has no
dependent support test. Use the smaller applicable table result for earned
income and AGI. The table uses $50 bands, a plateau and eight partial final
bands with footnotes.

[Schedule 8812](https://www.irs.gov/pub/irs-pdf/f1040s8.pdf) and its
[instructions](https://www.irs.gov/pub/irs-pdf/i1040s8.pdf) apply the combined
nonrefundable credit after adding excess advances to income tax. Only the
unused amount can flow to Part II, capped at $1,700 per qualifying child.
Compare 15% of earnings over $2,500 with the alternative when applicable
for three or more qualifying children. The alternative uses W-2 boxes 4
and 6 and the half-SE deduction less EIC in this scope.

[Form 1040](https://www.irs.gov/pub/irs-pdf/f1040.pdf) and
[draft Schedule 3-A](https://www.irs.gov/pub/irs-dft/f1040s3a--dft.pdf)
separate the portion of EIC and ACTC exceeding total tax from net premium
credit and payments. A reviewed decision determines whether that portion is
excluded on line 32b. Do not infer eligibility or collect identity documents.

## Missouri

[MO-1040 instructions](https://dor.mo.gov/forms/MO-1040%20Instructions_2026.pdf)
lines 9–13 subtract federal EIC and net premium credit in the federal deduction
base. The Schedule 2 line 3 subtraction and addition cancel. ACTC does not
reduce this base. [MO-WFTC](https://dor.mo.gov/forms/MO-WFTC_2026.pdf) limits
20% of federal EIC to remaining state tax. Restrict estimates to reviewed
cases where the state reference to [January 2021 law](https://www.revisor.mo.gov/main/OneSection.aspx?section=143.177)
and the form's use of current EIC agree. The [state FAQ](https://dor.mo.gov/faq/taxation/individual/missouri-working-family-tax-credit.html)
and form differ at exactly $4,500 of investment income. Leave affected
balances open there. Other state credits and separate health premium
deductions require their own review. For Schedule E, Missouri specifies
[the 2024 investment worksheet](https://www.irs.gov/pub/irs-prior/p596--2024.pdf).
Both worksheet versions include net positive passive income on line 13 and
exclude amounts already counted as earned. The ordinary model allows no
other investment sources.

For [MO-A line 13 and Form 5695](https://dor.mo.gov/forms/MO-1040%20Instructions_2026.pdf),
use reviewed after-tax premiums per filer. Cap the sum at federal taxable
income and apportion that amount by the filers’ shares. Round the first
allocation to dollars and assign the remainder to the second filer. The
standard deduction scope excludes federal itemized premium adjustments.
Keep Social Security premium withholding, self-employed health deductions
and complex allocations in separate review.

## Reproducible cross-checks

The independent table digests in [annual-credits.test.ts](../../test/annual-credits.test.ts)
use compact JSON with no terminal newline. Extract the 1,405 Publication 596
bands in income order, substituting the stated footnote amounts for stars.
Each row contains eight whole-dollar credits, non-joint then joint, zero
through three children in each group. For Form 8962 Table 2 use a flat list
of basis points ordered from 133 through 299. Check both flat segments and
the exact 400% boundary separately. Recheck against final forms before
changing any expected digest.

## Annual scenario checks

The [temporary comparison](../reference/tax-preparation.md#compare-annual-scenarios)
uses the same US-MO-2026.6 calculation as the annual projection. Validate
against the saved review before changing any inputs in memory. These checks
use synthetic data, ordinary coverage, no other credits or income and zero
payments unless specified.

- **A new adult claim.** A single filer has $45,000 wages, one eligible
  Marketplace policy with annual enrollment premiums of $4,920, a $4,800
  benchmark and $3,900 advances. A qualifying adult outside that policy
  has a $100 modified AGI input in this arithmetic test. The test supplies
  the required-filer flag independently. A $100 amount alone cannot establish
  [that filing requirement](https://www.irs.gov/affordable-care-act/individuals-and-families/questions-and-answers-on-the-premium-tax-credit).
  The [dependency tests](https://www.irs.gov/publications/p501) use annual
  support and separate gross income. The [2026 limit](https://www.irs.gov/pub/irs-drop/rp-25-32.pdf)
  for a qualifying relative is strictly below $5,300.
- **Federal reconciliation.** Before the claim, $45,000 divided by $15,650
  gives 287% after truncation. At 9.56%, the annual contribution is $4,302.
  Allowed credit is $498 and repayment is $3,402. With the claim, household
  income of $45,100 divided by $21,150 gives 213%. At 7.08%, contribution
  rounds to $3,193, allowed credit is $1,607 and repayment is $2,293. Federal
  income tax before credits stays $3,220. With the additional $500 on
  [Schedule 8812](https://www.irs.gov/pub/irs-prior/f1040s8--2026.pdf),
  the federal balance falls from $6,622 to $5,013.
- **Missouri effect.** The [MO-1040 federal deduction](https://dor.mo.gov/forms/MO-1040%20Instructions_2026.pdf)
  at 25% falls from $1,656 to $1,253. State taxable income increases from
  $27,244 to $27,647. The state balance rises from $1,100 to $1,119. The
  combined change is −$1,590. With profit held fixed, that leaves $1,590
  more after tax before any cost of support.
- **Filing requirement matters.** Keeping all other facts the same, a
  qualifying adult with no filing requirement adds no income to the
  calculation. At $45,000 and 212%, contribution is $3,168. The federal
  balance is $4,988. If the adult instead has a confirmed filing requirement
  with $2,500 modified AGI, $47,500 at 224% gives a $3,553 contribution
  and a $5,373 federal balance. Recheck the support test independently.
- **Business income.** Raise the $39,000 profit in the
  [Form 7206 example](2026-12-28-trust-rentals-and-health.md#independent-checks)
  to $80,000. [Schedule SE](https://www.irs.gov/pub/irs-prior/f1040sse--2026.pdf)
  yields $73,880 net earnings and $11,303.64 tax. Subtract $5,651.82 and
  $4,920 of eligible premiums from profit. The resulting $69,428.18 exceeds
  the $62,600 limit by $6,828.18, so all $3,900 advances are repayable.
  Reversing the comparison must exchange the two columns exactly.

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

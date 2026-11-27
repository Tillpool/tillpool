# 2026 federal/Missouri annual projection review

Reviewed October 30, 2026. Implementation edition `US-MO-2026.1` is a planning
rate-schedule model, not final return preparation or an estimated-payment timing
engine. Primary links and response fingerprints are embedded in every checkpoint.
The original [2026 federal rates](primary/irs-revenue-procedure-2025-32.pdf) and
[Missouri estimated worksheet](primary/mo-1040es-2026.pdf) are retained locally.
No draft IRS form is a rule authority in this edition.

## Authorities and decisions

- [IRS Rev. Proc. 2025-32](https://www.irs.gov/pub/irs-drop/rp-25-32.pdf), §4:
  2026 single/joint ordinary rates, $16,100/$32,200 standard deductions,
  simplified QBI thresholds $201,750/$403,500 and no-child EITC phaseout limits
  $19,540/$26,820. Filing tax tables are intentionally outside this rate model.
- [Final 2026 Publication 505](https://www.irs.gov/pub/irs-prior/p505--2026.pdf),
  Worksheet 2-3: 92.35% SE earnings, $400 net-earnings floor, $184,500 individual
  Social Security wage base, 12.4% Social Security plus 2.9% Medicare and half-SE
  adjustment. Aggregate multiple Schedule C trades **per member**, after that
  member's W-2 Social Security wages. Ordinary rental income is separate.
- [Public Law 119-21 §70105](https://www.govinfo.gov/content/pkg/PLAW-119publ21/html/PLAW-119publ21.htm):
  2026 deduction is the greater of normal §199A deduction and $400 when aggregate
  QBI of materially participating trades is at least $1,000. The exception amends
  §199A(a); the minimum can exceed the ordinary taxable-income cap. QBI is reduced
  by attributable half-SE adjustments. With mixed active/passive trades, allocate
  that adjustment by profit share. This edition has no other QBI adjustments,
  carryforwards, REIT/PTP/cooperative income or above-threshold computation.
- [2026 MO-1040ES](https://dor.mo.gov/forms/MO-1040ES_2026.pdf): eight chart bands,
  $1,348 exempt first band and 4.7% top marginal rate. Retain the printed chart's
  base amounts; do not invent continuous unrounded bracket bases. Joint filers
  allocate combined taxable income by each spouse's Missouri AGI share and tax
  the allocations separately.
- [RSMo 143.022](https://revisor.mo.gov/main/OneSection.aspx?section=143.022) and
  [current final MO-1040 instructions, 2025 pp.7–8,16](https://dor.mo.gov/forms/MO-1040%20Instructions_2025.pdf):
  20% Missouri-source Schedule C net business subtraction, separate from federal
  QBI. Ordinary Schedule E **Part I** rentals are not the statute's Part II
  business-income base. This model requires all income to be Missouri-source.
- [RSMo 143.171](https://revisor.mo.gov/main/OneSection.aspx?section=143.171):
  Missouri's deduction for federal **income tax**, excluding SE tax, after credits
  (this scope permits no credits). Apply 35/25/15/5/0% at Missouri AGI up to
  $25,000/$50,000/$100,000/$125,000/above, capped at $5,000/$10,000 single/joint.
  The 2026 estimated worksheet does not provide a distinct line for this item;
  omission from that shortened worksheet does not repeal the statute. The 2025
  final instructions explain the continuing deduction and whole-percent spouse
  allocation. They are explicitly a 2025 edition; final 2026 return instructions
  and interviews need a later comparison before any filing-use claim.
- [IRS Topic 560](https://www.irs.gov/taxtopics/tc560): additional Medicare tax
  threshold $200,000 single/$250,000 joint. Block above-threshold combined wages
  and SE earnings, and a W-2 Medicare wage amount over $200,000 because withholding
  can differ from final joint liability. Excess Social Security withholding also
  blocks instead of silently omitting a possible credit.

## Defined household and calculation boundaries

Single or married filing jointly; one/two named members; age 25–64, not blind or
someone else's dependent; full-year Missouri resident; standard deduction;
ordinary W-2 and domestic individually owned Schedule C profits. No other income,
credits/credit eligibility, dependents, AMT preferences, deductions, state
modifications or business/QBI carryforwards. Cash charity, tips/overtime/car-interest
deductions, retirement contributions and SE health insurance are outside scope.
Potential no-child EITC eligibility blocks based on both earned income and AGI.
Business losses, negative rental QBI, archived activities and negative member AGI
need separate treatment. Unknown/unchecked scope is never a confirmed zero.

Long-term directly owned rentals without personal use or substantial services can
contribute **externally reviewed allowed income/loss and QBI**, with a required
source worksheet explanation and complete property/loss history. The app does not
calculate depreciation, basis, at-risk/passive loss limitations, released losses,
QBI eligibility or material participation. Entered rent-minus-expense totals are
shown in source workpapers, never relabeled allowed income. Document a reviewed
ineligible rental when entering zero QBI. Negative allowed rental income is
permitted only while resulting member AGI remains nonnegative; negative QBI is
outside scope.

All source facts retain exact cents. Federal planning rate products round half up
to cents; SE component taxes round separately and their half-tax adjustment rounds
to cents. Missouri uses rounded dollars for member AGI, business subtraction,
federal-income-tax deduction, allocated taxable income and tax. Spouse shares
round to whole percentages and the second share is the complement. Rate-schedule
estimates can differ from filing tax tables and a filing product's line rounding.
They are not guaranteed refund amounts or required quarterly payments.

## Independent examples and release gate

[Financial tests](../../test/tax-projection.test.ts) retain hard-coded expected
results, rather than obtaining expected amounts from the engine under test:

| Worksheet | Independent calculation | Expected |
| --- | --- | --- |
| Official Missouri example, $4,000 taxable | $27 + 2.5% × ($4,000 − $2,696) = $59.60 | $60 |
| Official Missouri example, $12,300 taxable | $263 + 4.7% × ($12,300 − $9,436) = $397.608 | $398 |
| Single $60,000 wages | Federal taxable $43,900; $1,240 + 12% × $31,500 | $5,020 federal income tax |
| Same single case, Missouri | Federal deduction $753; taxable $43,147; $263 + 4.7% × $33,711 | $1,847 state tax |
| Joint $60,000/$40,000 wages | Federal taxable $67,800; income tax $7,640; MO deduction $1,146; MO taxable $66,654; 60%/40% → $39,992/$26,662 | $2,772 MO tax ($1,699 + $1,073) |
| Single $100,000 Schedule C | $92,350 SE earnings; $14,129.55 SE; $7,064.78 adjustment; AGI $92,935.22; QBI income cap $15,367.04 | $22,364.55 federal including SE; $2,433 MO |
| $1,000 active QBI, $100 pre-QBI taxable | Statutory minimum replaces $20 ordinary deduction | $400 deduction; taxable clamped at zero |

The Schedule C and joint-allocation worksheets were also recomputed independently
with Python Decimal (half-up cents/dollars), without importing the application or
using its outputs as intermediate inputs; both agree with the amounts above.
Remote 2026 rate PDFs were re-fetched October 30 and still match the retained
SHA-256 fingerprints.

Also require printed federal bracket-base amounts, SE floor/cap, deduction
threshold/rounding boundaries, joint allocations, excluded/draft/unknown inputs,
zero income, withholding/payment balances, correction/stale-source rejection,
strict replay and encrypted backup roundtrip. Scope confirmations cannot override
an independently detected unsupported case. Four engine/mode browser checks must
exercise actual review controls, blank rental amounts, downloads/hashes, reload,
320px layouts and stale-source draft retention. No real household is a test case.

Before widening scope, add a new versioned rule decision, primary authority and
independent cases. Recheck final 2026 instructions when available; do not silently
apply this pack to another year or claim a filing-software calculation is verified.

## Review correction — US-MO-2026.2

The first edition missed potential NIIT when positive rental income takes AGI
over $200,000 single/$250,000 joint while wages and SE earnings stay below the
Additional Medicare threshold. The [IRS NIIT reference](https://www.irs.gov/individuals/net-investment-income-tax)
identifies rental income and these MAGI thresholds. Within the supported scope,
there are no foreign/excluded-income MAGI adjustments. Block this case for
separate treatment, irrespective of the material-participation checkbox; that
checkbox alone does not establish an NIIT rental exception. Independent boundary
cases cover each filing status at the threshold and one cent above, without
triggering either the Medicare or QBI gates. Edition `.1` remains readable for
history/recovery but must be re-reviewed to obtain current estimates.

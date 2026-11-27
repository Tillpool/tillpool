# Federal, Missouri and household rental tax support

Reviewed: 2026-10-24. Confirmed scope: U.S. federal and Missouri taxes, sole
proprietors, single-member LLCs and household rental income reported on Schedule E.
Prioritize **long-term residential rentals**. Support any number of businesses
and properties. Co-owned LLC tax preparation, partnership
returns, member K-1 preparation and Missouri pass-through entity elections are
outside this first scope. Existing ownership bookkeeping remains available.

This extends the [October 12 research](2026-10-12-research.md), including its
research on business books and sales channels. These are researched
requirements and proposed features, not shipped tax calculations or filing.
Official authorities support the findings; implementation choices are proposals.
Sources labeled 2025 explain structure and must not silently become 2026 rules.

## Recommended direction

Start with a tax workspace over the audited books: annual household facts,
Schedule C workpapers by business, Schedule E workpapers by rental property,
reviewed adjustments, and federal/Missouri payment tracking. Export preparation
packages for existing filing software or a preparer. Add deterministic estimates
after those inputs and independently checked rules are dependable.

Reuse the inbox, OCR, Secretary, document links, transactions and reconciliations.
Keep calculations in shared TypeScript with versioned rules. This foundation
does not require another runtime dependency or a tax-provider account.

## Verified findings and design implications

### Activities and tax reporting need explicit associations

An individual-owned single-member LLC ordinarily is disregarded for federal
income tax unless corporate treatment is elected. Reporting can be on Schedule
C, E or F according to the activity. LLC status alone does not establish that
rental receipts are Schedule C income.
[IRS single-member LLC guidance](https://www.irs.gov/businesses/small-businesses-self-employed/single-member-limited-liability-companies).

Schedule E covers several kinds of supplemental income, not just real estate.
The initial feature should explicitly support its rental-property workflow,
rather than imply that every part of Schedule E is implemented.
[IRS Schedule E overview](https://www.irs.gov/forms-pubs/about-schedule-e-form-1040).

Proposal: record an activity's reporting person/filing unit, legal ownership,
actual tax classification and effective dates. Household membership is an access
group, not automatic membership of one tax return. A bank account or bookkeeping
book is not necessarily one entity, one property or one return. Preserve separate
business activities even when they have the same owner.
[2025 Schedule C instructions](https://www.irs.gov/instructions/i1040sc).

Direct co-ownership of maintained rental property is not automatically a
partnership. Its facts differ from ownership through a multi-member LLC.
[Publication 541, December 2025](https://www.irs.gov/publications/p541).
Proposal: retain the recorded ownership and existing reporting treatment of a
household rental without inferring a new LLC, partnership or joint-venture
election. Unresolved classification remains a review item. Deferred LLC support
must not exclude an ordinary rental merely because spouses hold title together.

### Rental cash needs more detail than an income category

Real-estate rent generally goes on Schedule E; substantial tenant services can
change the reporting path. Advance rent generally belongs to the year received.
Refundable security deposits generally are excluded from income; amounts later
retained need their own treatment. Tenant-paid owner expenses can require both
income and expense recognition.
[IRS rental income and expenses](https://www.irs.gov/taxtopics/tc414).

Proposal: give every rental a stable property ID with units, address/location,
ownership, rental start/end dates and reporting treatment. Link transactions and
documents at property level, including when one bank account serves several
properties. Do not require a business book or a separate account for each rental.

The first preparation workflow should distinguish rent, advance rent, deposits
held, deposits returned/applied/retained, refunds, manager fees and reimbursements.
Property-manager statements should reconcile gross receipts and fees to the net
deposit. A bank deposit, manager statement and information return can describe
one receipt; importing all three must not book it three times.

Code inspection: the current shared model has no rental-property register or
property-to-transaction association. Household deposits, debt splits and asset
valuations provide useful foundations, but none supplies a Schedule E workpaper.
Adding a rental income category alone would leave those associations unresolved.

### Property use and rental losses affect the result

Schedule E requests fair-rental and personal-use days. Ordinary rental real-estate
income generally is outside self-employment earnings. A paper form's three
property columns do not limit the number of properties that can be reported.
[2025 Schedule E instructions](https://www.irs.gov/instructions/i1040se).

Publication 527 distinguishes vacancy, personal use and renting part of a home.
Personal use can change expense limits; a dwelling used as a home and rented for
fewer than 15 days has a separate rule. Property becoming ready and available for
rent matters independently of the first tenant payment.
[Publication 527, 2025](https://www.irs.gov/publications/p527).

Rental-loss treatment can require at-risk and passive-activity limitations,
participation facts and activity-level prior-year suspended losses. The special
active-participation allowance is conditional, not an automatic deduction for
every landlord. Preserve current loss, allowed loss and carryforward separately.
[2025 Form 8582 instructions](https://www.irs.gov/instructions/i8582),
[Publication 925, 2025](https://www.irs.gov/publications/p925).

Proposal: start automated calculations, when introduced, with supported long-term
residential cases. Collect use dates, vacancy, rental/personal-use days, ownership,
participation and reviewed opening loss carryovers. Accept sourced, reviewed
depreciation and allowed-loss figures before implementing full calculations.
Missing carryover history is unknown, not zero. Flag short stays, significant
services, mixed personal use, below-market/family arrangements, self-rentals,
disposals and other unresolved cases for review. Do not infer Schedule C treatment
from stay length alone or deduct every rental loss against wages.

### Assets and financing need separate workpapers

Land is not depreciable. Rental building depreciation depends on basis,
in-service dates, method and convention; improvements and equipment can have
their own schedules. Ordinary residential property under GDS generally uses
27.5-year straight-line depreciation with the mid-month convention.
[Publication 946, 2025](https://www.irs.gov/publications/p946),
[Publication 527, 2025](https://www.irs.gov/publications/p527).

Proposal: retain acquisition/closing documents, land/building allocation,
conversion-to-rental facts, improvements, historical methods, accumulated
depreciation, reviewed annual deductions and disposals. Existing net-worth market
valuations must never become tax basis. Carry prior depreciation forward instead
of restarting it when the property is entered in Tillpool.

The mortgage workpaper should reconcile principal, interest, fees, escrow funding
and actual escrow disbursements to statements and Form 1098. Map reviewed
deductible costs separately from cash principal reductions, transfers and capital
improvements. Repairs and capital improvements require different handling.
[2025 Schedule E instructions, lines 12–18](https://www.irs.gov/instructions/i1040se).
Keep allocation evidence for shared household/property costs so no cost is claimed
twice. Ordinary mortgage and bill totals alone are insufficient deduction inputs.

### Rental tax treatment must remain separate from other business rules

Eligible self-employment earnings from multiple businesses are combined by
person. Spouses with such earnings use separate Schedules SE even when filing
jointly. Ordinary rental income must not be swept into that calculation merely
because it appears alongside business income in the app.
[2025 Schedule SE instructions](https://www.irs.gov/instructions/i1040sse).

Rental eligibility for the federal QBI deduction has its own trade-or-business
analysis and an optional safe harbor with recordkeeping requirements. Do not
derive eligibility from a Schedule E label or from self-employment treatment.
[Revenue Procedure 2019-38](https://www.irs.gov/pub/irs-drop/rp-19-38.pdf).

Missouri also needs its own calculation. Its 2025 business-income deduction
worksheet explicitly uses Schedule E **Part II, line 32**, not all Schedule E
rental income. Do not apply that 20% deduction to Part I rentals just because
they are described as business income. The final target-year worksheet and
state modifications must be reviewed before calculations are released.
[2025 MO-1040 instructions, page 16](https://dor.mo.gov/forms/MO-1040%20Instructions_2025.pdf).
The state's 2026 legislative summary is another review input, not a replacement
for the final forms.
[2026 Missouri legislative changes](https://dor.mo.gov/taxation/individual/tax-types/income/year-changes/documents/2026-Tax-Legislative-Changes.pdf).

Proposal: keep federal taxable rental income, SE inclusion, QBI eligibility,
Missouri sourcing and state adjustments as separately reviewed facts. Collect
property locations and residency before determining other-state or local
obligations. Missouri residency does not establish that every rental is in
Missouri. New jurisdictions require their own researched support.

### Payments, wages and annual forms need better source facts

Federal 2026 estimated-payment guidance distinguishes annual targets, installment
timing, withholding and uneven income. The usual annual target compares 90% of
current-year tax to 100% of prior-year tax, with 110% substituted in specified
higher-income cases. Regular installments fall on April 15, June 15, September 15
and January 15, 2027, rather than equal calendar quarters.
[Publication 505, 2026](https://www.irs.gov/publications/p505).

Missouri's 2026 instructions use a $100 declaration threshold after credits and
withholding, separate installment tests and spouse columns. Its worksheet is not
the federal worksheet with a different rate.
[2026 MO-1040ES](https://dor.mo.gov/forms/MO-1040ES_2026.pdf).

Proposal: distinguish projected liability, installment targets, cash reserves
and actual dated payments. Record jurisdiction, tax year, payer, period,
confirmation, overpayment credit and optional existing ledger link. January
payments for the previous tax year stay with that year. Linking a payment must
not debit bank cash again. Display payment deadlines separately from filing
extensions.

W-2 instructions distinguish income-tax wages/withholding, Social Security,
Medicare, coded benefits and state/local fields.
[2026 W-2/W-3 instructions](https://www.irs.gov/instructions/iw2w3).
Code inspection: `Paycheck` in `src/shared/portfolio.ts` has aggregate gross,
withholding, deductions, net and plan contributions; it lacks these box-level
wage bases and tax splits. Benefit goals do not establish deductible amounts.
Add reviewed person/year/employer facts; retain paystub forecasts separately.

Annual W-2/1099/1098 documents should reconcile to recorded activity. OCR and the
Secretary may propose fields and highlight differences; they should not silently
create new income, elect tax treatments or overwrite reviewed carryovers. A
1099-K is payment information, not an additional taxable receipt by itself.
[IRS 1099-K guidance](https://www.irs.gov/businesses/understanding-your-form-1099-k).

Keep original, corrected and amended document versions with reviewed values and
source locations. Retention depends on the record and events, including property
disposition; do not use a universal three-year deletion rule. Offer Permanent
protection for basis, depreciation history, elections and filed-return evidence.
[IRS retention guidance](https://www.irs.gov/businesses/small-businesses-self-employed/how-long-should-i-keep-records).

## Proposed first release and later stages

1. **Tax workspace and source checklist.** Annual filing profiles, activity/property
   register, book/transaction associations, prior-return inputs, W-2 facts,
   documents, federal/Missouri payments and reminders. Preserve unknown values.
2. **Schedule C and E preparation workpapers.** Category mappings plus reviewed
   overrides; property-level rent/expense summaries; deposit and mortgage
   reconciliation; asset/depreciation and suspended-loss opening schedules.
   Support reviewed annual adjustments before full calculations. Export readable
   reports, CSVs, source references and unresolved items with frozen versions.
3. **Bounded federal/Missouri projections.** Introduce only independently tested
   supported cases. Aggregate SE earnings by person, exclude ordinary rent from
   SE, and use reviewed rental depreciation/allowed losses until those modules
   exist. QBI, benefits, credits and other material items need explicit support
   or sourced adjustments. Incomplete inputs cannot yield a complete estimate.
4. **Broader calculations and handoffs.** Add tested depreciation, loss limitation,
   mixed-use and other special schedules as needed. Co-owned LLC/partnership
   workflows, PTE elections and return transmission remain separate future work.

Use a tax-year selector and views for **Household**, **Businesses**, **Rentals** and
**Payments**. Let a workpaper link to filtered supporting transactions and their
documents. Property selection should be available during review and bulk mapping,
without re-entering existing bank activity. Show **Needs information**, **Ready for
review**, **Reviewed** and **Superseded**. Record **Filed** only for an actual filing.

The existing [accountant archive](../reference/business-reports-and-year-end.md)
is a starting point, not a versioned Schedule C/E tax package. Reuse its complete
exports and evidence index; add property/workpaper scopes and frozen inputs.
FreeTaxUSA advertises Schedule E rental preparation. Verify target-year
TurboTax/FreeTaxUSA entry and import workflows before promising automated import;
this research establishes no general ledger-CSV or tax-filing API contract.
[FreeTaxUSA rental workflow](https://www.freetaxusa.com/rental-income/).

## Engineering boundaries and acceptance

Proposed records: `TaxFilingUnit`, `TaxActivity`, `RentalProperty`, `TaxFact`,
`TaxMapping`, `TaxAdjustment`, `TaxPayment`, `TaxRulePack` and `TaxPackageSnapshot`.
These are design names, not current schema. Use stable IDs, source fields,
effective dates, reviewed versions and person/year/activity associations. Full
SSNs are unnecessary for planning. Unit/property mappings need explicit rules so
units are neither silently combined nor counted twice.

Tax adjustments form a separate append-only layer; they do not change reconciled
cash or silently reopen closed months. New actual cash events use ledger commands
with source links and idempotent retries. A deposit reclassification or noncash
adjustment must not become another bank movement. Changed facts, mappings or rules
invalidate dependent estimates; saved packages remain immutable and superseded.

Both builds should execute the same rules with exact source cents and explicit
form-specific rounding. Each rule pack needs year, jurisdiction, edition,
source checksum, effective/review dates, supported cases and independent expected
results. Live C/E/SE/8582 instructions reviewed here are 2025 editions; 505,
MO-1040ES and W-2 guidance include 2026 editions. Production 2026 calculations
require final target-year instructions and later-change checks.

Required synthetic cases:

- Four-plus business activities and four-plus rentals, two people, shared bank
  accounts, separate property summaries and no form-column limit on the app.
- Schedule C earnings aggregate once per person; ordinary Schedule E rental
  income affects the correct return totals without automatic SE or QBI treatment.
- Direct household property ownership is supported without silently classifying
  it as an LLC; a deferred classification remains visible and blocks unsupported
  calculations rather than being forced into a supported schedule.
- Refundable deposit received, returned, applied or retained; advance rent across
  years; manager fees and net deposits; no duplicate cash from annual statements.
- One mortgage movement split into components; actual escrow disbursements;
  repairs versus improvement review; shared-cost allocations that total exactly.
- Midyear availability, vacancy, personal use, historical depreciation, land
  exclusion and missing opening history. Market valuation changes cannot change
  depreciation basis.
- Passive losses allowed versus suspended, sourced opening carryovers, corrected
  schedules and unsupported loss cases; a negative property total alone cannot
  create an unrestricted wage offset.
- Federal/Missouri treatment differences, spouse columns and a January payment
  assigned to the prior tax year; reserves remain separate from paid amounts.
- Corrected W-2/1099/1098 facts supersede earlier values without deleting evidence
  or reposting income/expenses. Refunds and voids update the right workpaper.
- Shared-runtime agreement, recovery, stale-editor rejection, explicit missing
  inputs and reproducible frozen packages after later edits.

Remaining discovery: property count/location/units, title and actual reporting
treatment, accounting methods, prior Schedule E and depreciation schedules,
suspended losses, mortgages/escrow, existing property categories, personal use,
other household tax inputs and final target-year forms. The confirmed long-term
residential focus is sufficient to design synthetic preparation workflows now.

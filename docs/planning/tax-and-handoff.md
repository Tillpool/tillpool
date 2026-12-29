# Tax planning and filing handoff

Prepare U.S. federal and Missouri household workpapers, with Schedule C business
activities and Schedule E long-term residential rentals. Support configurable
business and property counts. Sole proprietors and individual-owned single-member
LLCs are in scope; co-owned LLC tax preparation, partnership returns and PTE
elections are deferred. The [first preparation release](../reference/tax-preparation.md)
now supplies annual profiles, manual/linked business and rental workpapers,
payment records, source guides and preparation exports. Bounded 2026 annual
projections are also delivered; broader return coverage and installment payment
calculations below remain design targets. A unified revision-stamped annual
archive with source history, cash-ledger reconciliation, unresolved items and
manual vendor entry guides is now available; see the reference for its scope.

The [child and adult dependent plan](dependents.md) sequences annual support
worksheets, credit review and Missouri projections. Its
[December 28 research](../research/2026-12-28-dependents.md) includes a joint
wage example. The [annual credit worksheets](../research/2026-12-28-annual-credits.md)
cover ordinary reconciliation and refundable credit interactions.

The [October 24 research](../research/2026-10-24-tax-support.md) records the updated
scope, official sources, delivery sequence and acceptance cases. The
[October 12 research](../research/2026-10-12-research.md) preserves earlier product-scope
and channel research. Calculations require supported rules and complete
inputs; reconciliation does not establish deductibility.

## Workpapers and support

| Component | Required behavior | Local reference |
| --- | --- | --- |
| Business income/expenses | Separate activity/person workpapers; distinguish book totals, nondeductible portions, timing adjustments, and tax totals | [Activity/reporting associations](../research/2026-10-24-tax-support.md#activities-and-tax-reporting-need-explicit-associations) |
| Rental property | Property/unit register and source links; rent/deposit/manager reconciliation, mortgage components, shared costs, use dates and reviewed Schedule E totals | [Rental cash](../research/2026-10-24-tax-support.md#rental-cash-needs-more-detail-than-an-income-category) |
| Rental assets and losses | Land/building basis, prior depreciation, improvements, participation and suspended-loss opening history; reviewed annual deductions and allowed losses until calculation support exists | [Property use/losses](../research/2026-10-24-tax-support.md#property-use-and-rental-losses-affect-the-result), [assets/financing](../research/2026-10-24-tax-support.md#assets-and-financing-need-separate-workpapers) |
| Inventory/assets/development | Summary schedules, prior balances, evidence, policy/elections, reviewed annual adjustments | [R09](../research/2026-10-12-research.md#r09--inventory-and-accounting-method), [R18](../research/2026-10-12-research.md#r18--gamesoftware-development-costs) |
| Wages and self-employment | Person-specific W-2 wage bases and tax splits, eligible earnings aggregated by person, ordinary rent kept separate from SE | [Business/rental tax distinctions](../research/2026-10-24-tax-support.md#rental-tax-treatment-must-remain-separate-from-other-business-rules) |
| Deductions/credits | QBI/carryovers, dependent/benefit eligibility, employer-coverage review; applicable unsupported items remain visible | [R04](../research/2026-10-12-research.md#r04--employer-coverage-and-the-insurance-deduction), [R14](../research/2026-10-12-research.md#r14--qualified-business-income), [R15/R16](../research/2026-10-12-research.md#r15--childdependent-credits) |
| Payments | Separate federal/Missouri dates/targets; liability, balance due, and reserve are distinct | [R05](../research/2026-10-12-research.md#r05--federal-estimated-payments-and-withholding), [Missouri instructions](../research/primary/mo-1040es-2026.pdf) |
| Sales/use/local taxes | Jurisdiction, registration, responsible party, periods, remittances, and unresolved obligations | [R10–R13](../research/2026-10-12-research.md#r10--missouri-physical-presence-and-registration), [R22](../research/2026-10-12-research.md#r22--missouri-city-obligations) |

Ask about accounting methods and opening balances. Annual totals cannot
reconstruct missing inventory, depreciation or suspended losses. Start with summary
workpapers and sourced, reviewed adjustments.

Track rental activity independently of the bank account or business book. A
household can own a rental directly; do not create an LLC or require a separate
business book to prepare its workpaper. Record the actual title/reporting
treatment and flag unresolved classifications. Several properties may share an
account. Deposits held, principal, escrow funding and capital costs must remain
distinguishable from reviewed rental expenses. Each allocated source cost must
be claimed at most once across business, rental and personal workpapers.

Each rule needs year/jurisdiction, effective dates, source edition/checksum,
review dates, supported conditions, formulas/rounding and independently checked
expected results. Verify final 2026 instructions and amendments before release.
Both runtimes execute the same rule logic and installed packs. Separate federal
SE/QBI and Missouri adjustments; a generic income category cannot determine all
three treatments.

Estimate states: **incomplete**, **supported**, or **uses reviewed adjustments**. Name assumptions and gaps. Changed inputs invalidate a result; updated rules create a new version. Externally determined adjustments retain evidence and reviewer/date, and remain distinguishable from calculated values and book entries.

Scenarios change future assumptions, not actuals. Display the last reconciled period. Payments retain payer/date/jurisdiction/period/confirmation; earmarked cash becomes a payment only when paid.

Tax year is independent of payment date. Linking existing payments, annual forms
or property-manager statements must not post bank movements again. Tax adjustments
use a separate audited layer, preserving reconciled ledger history. Corrections
supersede reviewed facts and invalidate dependent estimates without altering
previously frozen packages.

## Income worksheets for planning

Proposed December 28, 2026. First let users reconcile income measures and
identify missing evidence. Then add specialized worksheets independently.
Keep the [existing projection limits](../reference/tax-preparation.md#bounded-2026-annual-projection)
until each new combination has passed its own calculation tests.

### First release

The [annual comparison](../reference/tax-preparation.md#compare-annual-scenarios)
now tests Schedule C profit and adult claims together for a reviewed 2026
estimate. Source-by-source forecasts, dated installments and automatic income
ranges remain separate work.

Start each year with actuals through an explicit date. Offer a separate
remaining-year estimate by source, including a low and high scenario for
irregular income. Do not extrapolate deposits or overwrite statement facts.
Make each subtotal expandable to the source, reporting person, adjustments,
missing periods and review status.

| Show separately | Include and check |
| --- | --- |
| Spendable cash | Take-home deposits, actual settlements, operating and household outflows, debt service, reserves and anticipated payments. Explain transfers and earmarks. |
| Federal AGI | Reviewed taxable wages, business results by owner, allowed property results, other taxable income and applicable adjustments. Keep unreviewed losses visible outside calculated totals. |
| Program income | Build [Marketplace household income](../research/2026-12-28-health-coverage.md) from AGI. Maintain separate worksheets for earned income, EITC investment income, passive loss limits and each person's dependency tests. |
| Taxable income and payments | Apply standard or itemized deductions and qualified business income (QBI) at their proper steps. Show Missouri adjustments separately. Compare actual withholding, tax payments and planned reserves without counting any twice. |

Changing an estimate should flag the affected coverage or payment review.
Leave unknown amounts blank. Let users compare forecast ranges while a full
liability estimate is blocked. The preparer export must distinguish actuals,
user estimates and externally reviewed amounts. For payment planning, compare
additional wage withholding with dated installments under the separate
[federal](https://www.irs.gov/pub/irs-pdf/f1040es.pdf) and
[Missouri](https://dor.mo.gov/forms/MO-1040ES_2026.pdf) worksheets.

### Activity workpapers

- **Owner and activity.** Confirm filing classification and ownership dates.
  Group [Schedule C](https://www.irs.gov/instructions/i1040sc) activity by
  trade and [Schedule SE](https://www.irs.gov/instructions/i1040sse) by earner.
  Reconcile gross receipts, returns, withheld fees, [information returns](https://www.irs.gov/businesses/what-to-do-with-form-1099-k)
  and deposits. Keep sales tax collected or remitted by another party identifiable.
  Check [MO-A line 17](https://dor.mo.gov/forms/MO-1040%20Instructions_2026.pdf)
  separately from QBI. Its 2026 worksheet uses 20% of the qualifying
  Missouri-source base and distinguishes Schedule E Part II from Part I.
- **Inventory.** Track the accounting method, opening and closing quantities
  and values, purchases, production costs, personal withdrawals and write-offs.
  Allow batch costing and separate raw materials, work in progress and finished
  goods. Reconcile the result to Schedule C Part III. A small-business method
  still needs a documented recognition rule. Block duplicate expense claims.
- **Project costs.** Distinguish client services, licensing and other product
  receipts from the treatment of costs. Record who owns the rights and bears
  financial risk, work location, project dates, current expenditures, prior
  capitalized balances and elections. [26 USC §174A](https://uscode.house.gov/us/usc/t26/s174A/)
  addresses domestic research and software development. Separate foreign work,
  acquired assets and unresolved contracts for review. Do not infer treatment
  from a platform, payer or product label.
- **Shared space.** Capture business-use areas and dates, changes of use and
  allocation methods. Review ordinary exclusive-use requirements separately
  from the [inventory storage exception](https://www.irs.gov/taxtopics/tc509).
  Prevent overlap across expense, home office and personal deduction schedules.

### Property and financing

Use separate identifiers for property, debt, legal owner, tax reporting party
and cash account. Permit several loans and changes of servicer. Link existing
[debt payments](../reference/debts-and-net-worth.md) to statement splits for
principal, interest, fees and escrow. Track later escrow disbursements, annual
interest statements, taxes and insurance. A new escrow posting needs explicit
ledger and recovery tests. Do not hide it in interest or fees. Route personal
costs to [itemization review](https://www.irs.gov/publications/p530) and rental
costs to the appropriate [Schedule E](https://www.irs.gov/instructions/i1040se)
activity without allocating a dollar twice.

For [trust rentals](../reference/tax-preparation.md#trust-owned-rentals), record the reviewed reporting method, owner shares,
effective dates and type of tax statement available. [Form 1041 instructions](https://www.irs.gov/instructions/i1041)
distinguish grantor, partial grantor and other reporting. Do not infer ownership
percentages, entitlement to losses or the need for a K-1 from title alone.
Keep unresolved treatment outside direct-owner calculations and avoid storing
legal instruments in the worksheet.

Track [placed-in-service dates, land and building basis](https://www.irs.gov/publications/p527),
improvements, repairs, prior depreciation, personal-use days and carryovers. Separate active
participation, material participation, allowed loss and QBI decisions. Review
[Form 8582](https://www.irs.gov/instructions/i8582) across activities, then
recheck passive income under [Publication 596, Worksheet 1](https://www.irs.gov/publications/p596)
and [MO-WFTC](https://dor.mo.gov/forms/MO-WFTC_2026.pdf). A positive bank
balance cannot establish a taxable profit. Verify target-year editions of
Publications 527 and 530 and Form 1041 before automating these treatments.

### Independent acceptance examples

- A $960 payout after $40 of fees reconciles to $1,000 of gross receipts in
  a simple sale. A matching information return adds no further income.
- Under a standard inventory worksheet, $300 opening plus $900 of allowable
  additions less $450 closing gives $750 cost of goods sold. Do not deduct
  the purchases a second time.
- A $900 loan payment split into $250 principal, $500 interest and $150 escrow
  reduces cash by $900 once and loan principal by $250. A later tax payment
  from escrow does not reduce checking again.
- A change in reporting party, a restated opening balance or a newly allowed
  loss reopens dependent reviews while preserving the ledger and previous
  exports. Test owner allocation, reversals, stale drafts and recovery separately.

## Delivery order

The first implementation is a preparation release: annual profiles, activity and
property records, manually reviewed/transaction-linked workpaper lines, payment
metadata, source references and portable preparation exports. Supported W-2 boxes
and explicit Schedule C expense categories are now available. Automatic category
mapping, full asset/deposit subledgers, stored filing
snapshots and liability/penalty calculations follow separately. A downloaded
preparation snapshot records its revision and inputs; it does not mark a return
filed or certify that every transaction is mapped.

Linked amounts are allocated against a source's actual income/expense postings
for the selected book and year, including refunds. Duplicate claims across
activities must be rejected. Changes to a linked source invalidate its review;
editing a source never silently changes a reviewed amount. Manual summaries need
an explanation and remain distinguishable from linked amounts. Metadata writes
must pass the same captured-version and recovery checks as other audited changes.

1. Tax-year workspace, household/business/property profiles, source checklist,
   reviewed annual facts and federal/Missouri payment register.
2. Schedule C/E workpapers, property-level mappings, reviewed depreciation/loss
   inputs, evidence-linked adjustments and reproducible preparation packages.
3. Independently verified federal/Missouri estimates for supported cases; widen
   calculation coverage only with complete inputs and target-year fixtures.

Long-term residential rentals are the first rental calculation target. Short-term
stays, substantial services, mixed personal use, complex losses and disposals need
explicit review/support. Store facts and reviewed adjustments for such cases;
never label an incomplete calculation a complete estimate.

## Filing handoff

Export each business's Schedule C workpaper, each rental's Schedule E workpaper,
household facts, asset/depreciation and loss-carryover support, payments,
information-return reconciliation and unresolved items. Add separate
TurboTax/FreeTaxUSA entry guides; verify their target-year workflows before
promising automated import. [R29](../research/2026-10-12-research.md#r29--freetaxusa-import-capabilities).

Readiness requires source coverage, reconciled balances or named exceptions, resolved mappings/adjustments, and explained information-return differences. Link documents to income already booked rather than adding it again.

Freeze readable reports, CSV workpapers, evidence index, inputs, book/policy/rule versions, and review notes. Later edits mark the package superseded without altering it. Filed totals are a separate record; the handoff itself is not a filed return.

## Next projection release gate

The readable handoff now includes source-linked annual W-2 boxes, separate
withholding facts, explicit Schedule C categories, correction history and stale
evidence flags. Supported-box entry closes this part of the annual-input gap;
other return facts and full employer/statement coverage still require review. Do not derive tax withholding from the
combined paycheck field or re-post bank deposits as wages.

Choose a named supported scope and rule year first (for example full-year Missouri
residents with one explicitly supported filing status). Version the exact federal
and Missouri rules and assumptions. Explicitly reject unsupported residency,
co-owned entities, credit/AMT situations and unresolved rental/other loss treatment.
Require independently calculated examples for each filing status, thresholds,
rounding boundaries, zero income, refunds/credits and unsupported-case rejection.
Results must retain input sources/revisions, rule edition, included/excluded income,
withholding and payments, assumptions and unresolved evidence. A projection may
not call an entered rental loss allowed without implementing its limitations.
The first bounded engine is now delivered as `US-MO-2026.1`; see the
[scope, authorities and independent release cases](../research/2026-10-30-projection-rules.md).
It consumes separately reviewed allowed rental amounts. Edition `.3` adds
[dependent credits and Missouri effects](../reference/tax-preparation.md#dependent-credit-review)
with [independent examples](../research/2026-12-28-dependents.md#projection-edition-us-mo-20263).
Edition `.4` adds
[Marketplace and refundable credits](../reference/tax-preparation.md#marketplace-and-refundable-credits).
Edition `.5` adds [trust rental reporting and coordinated Form 7206 deductions](../research/2026-12-28-trust-rentals-and-health.md).
Further expansion must repeat this gate. Filing and installment calculations
remain outside this estimate.

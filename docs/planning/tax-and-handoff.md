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

Current spreadsheets hold totals without inventory tracking. Intake must establish
accounting methods and earlier balances; the app cannot reconstruct missing
inventory, depreciation or suspended losses from totals. Start with annual summary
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
It consumes separately reviewed allowed rental amounts rather than deciding loss
limitations. Expansion must repeat this gate; the current estimate is not a return
or an installment/penalty engine.

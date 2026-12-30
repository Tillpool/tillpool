# Federal and Missouri tax preparation

**Tax preparation** is under Planning in both builds. It prepares annual household
records, Schedule C business workpapers, Schedule E long-term residential rental
workpapers and federal/Missouri payment records. Its **Guides & references** section
explains the workflow and links to official IRS and Missouri DOR instructions,
with the edition and reference-review date visible. References remain accessible
before an annual profile is created.

Preparation workpapers record exact-cent inputs before tax limitations. The
separate [bounded projection](#bounded-2026-annual-projection) estimates 2026
federal/Missouri tax for an explicit supported scope. It does not prepare or file
a return, determine depreciation/allowed losses/deduction eligibility, calculate
required installments or penalties, or pay taxes. The [research](../research/2026-10-24-tax-support.md) and
[delivery plan](../planning/tax-and-handoff.md) distinguish later calculation and
filing-handoff work.

The [Household planner](household-planner.md) links by year. Saving a plan
changes the projection review context. For 2026, use the
[dependent credit review](#dependent-credit-review) to include supported claims.
The projection uses tax workpapers for income. Neither the planning AGI nor
a dependent's earnings flow into the filers' return. The annual handoff keeps
aliases, support amounts and coverage worksheets out of the projection.
Check your own notes, ledger text and evidence before sharing any export.

## Annual profiles and activities

Choose a tax year and create its profile. This release permits **one household
preparation profile per year**. A joint profile contains two household members;
other confirmed filing statuses contain one. Unknown status allows one or two
while facts are gathered. Separate returns for several household members are
not yet separate preparation workspaces. Status/residency selections record
facts without establishing eligibility.

Creating a new profile requires an active household member. If all members are
archived, the setup links to Workspace to add or restore one. Existing profiles
retain their historical member associations.

Add any number of business or rental activities within the workspace limits.
Business activities select a business book and reporting member. The supported
initial classifications are sole proprietor and individual-owned single-member
LLC. Co-owned LLC return preparation is deferred; use Needs classification
review for unresolved treatment.

Rental activities can use household accounts and need no business book or LLC.
Several properties may share a book. Leave the book unrestricted to select sources
individually, or constrain the activity to a particular book. Record the actual
ownership/reporting treatment, address, ready-for-rent date, fair-rental and
personal-use days, prior accumulated depreciation and prior suspended passive
losses. Unknown opening amounts remain blank; confirmed zero is distinct. These
opening figures are history, not current deductions. Personal use raises a
separate review reminder.

An activity retains its original year, schedule type and book. Create a replacement
activity for a mistaken association and exclude the old lines. Archival retains
existing totals, evidence, history and review gaps; it prevents adding/reviewing
lines until the activity is restored. There is no destructive delete.

A link to an unavailable activity, including one belonging to another tax year,
shows a warning and does not select a different property or offer a Secretary
review with a broader scope. Select an available activity or use **Show this
year's preparation** to leave the unavailable scope explicitly.

### Trust-owned rentals

Under **Businesses & rentals**, add a rental or edit its activity. Select
**Trust-owned rental** and the reporting member. Review the tax records for
the reporting method, statement type and effective dates within this year.
Use an alias and summarize the evidence without copying trust instruments
or tax identification numbers. Editing an existing activity requires a fresh
review of its tax entries.

- **Grantor**. Confirm the owner statement or records under optional reporting.
  Record the entire property's cash and tax entries once. Enter the primary
  reporter's share up to two decimal places. Enter 100 for one tax owner.
  On joint profiles the other filer receives the remainder. Enter full-property
  allowed Schedule E income or loss and qualifying business income (QBI) in
  the projection. Both use the same percentages. The estimate shows the
  allocated amounts for each owner.
- **Beneficiary K-1**. Select the beneficiary. Use one activity per rental
  item and **Add K-1 rental item** to record the signed box 7 amount on
  Schedule K-1 (Form 1041). Use the separate statement detail. This amount
  is already allocated. Omit cash distributions and the property's underlying
  rents, costs and depreciation. Use the separately reviewed allowed share
  and documented QBI for the estimate. Check Schedule E Part III.
- **Unresolved, part grantor or trust reports income**. Retain workpapers
  for handoff. No household estimate is available until the treatment is
  resolved. Mixed treatment, changes during the year and ownership outside
  the filing unit need separate review. Tillpool does not prepare federal
  or Missouri fiduciary returns.

Exclude existing entries before changing between property and beneficiary
reporting. Review the retained history for duplicate activities. The title
and mortgage alone do not determine who reports income or can deduct a loss.

Changing the reporting member clears the statement selection and any owner
split in the editor. Confirm the statement and enter the new reporter's share.
When you reopen the projection after editing a rental or its tax entries,
review participation and enter fresh allowed income and QBI for that rental.
The prior worksheet notes and saved review history stay available.

## Workpapers and source allocation

**Add income or expense** opens a tax preparation entry. **What should I enter?**
offers starting points for rent/receipts, expenses and amounts needing separate
treatment, with links to this year's source transactions and the document inbox.
Category guidance in the editor explains common source and allocation questions
and links directly to the relevant official edition. Rental-day and opening-history
hints distinguish unknown from confirmed zero. The review-status hint distinguishes
Draft totals, a human-reviewed entry and an actual filing. The Outside
income/expenses category remains active outside the net; the Excluded review
status instead removes a line from active totals. New entry/payment amounts start
blank, and opening an editor brings its heading and guidance into view.

Add a manual summary/adjustment or select a saved transaction. Selection prefills
the remaining allocable amount and source book. The user chooses its preparation
category and may allocate part of that amount. Source pickers support search,
native pointer selection and stable record identifiers. Source links open the
transaction browser with voided activity visible, or the supporting inbox item.

Schedule C has business receipts, explicit expense categories, unclassified general
expenses, reviewed COGS and depreciation inputs. It is a preparation summary, not
a completed line-by-line Schedule C. Rental categories cover rent and the ordinary Schedule E
expense groupings. Annual depreciation is a separately reviewed input. The
Outside income/expenses category keeps deposits, principal and capital amounts
out of income, expenses and the entered net result; it does not determine their
tax treatment.

Linked workpaper amounts must match the source's year, book and income/expense
direction. Capacity uses actual ledger postings for that book, including the
personal/business split and negative refunds. Active draft and reviewed lines
reserve that capacity across activities. A second linked allocation exceeding
the source is rejected atomically. Excluded records release capacity. General
manual summaries cannot be automatically checked for overlap with other manual
or linked lines; the preparation checklist always identifies that review gap.

Draft, Reviewed and Excluded are explicit statuses. Reviewed requires an inbox
source or explanatory notes. Amounts are never silently updated when evidence
changes. Source voids, edits to the annual profile/activity, and changes to linked
inbox evidence make prior reviews stale. This includes evidence attached to the
annual profile or activity. Source text, document references and instructions are
compared with their content at the time each preparation record was saved, using
existing audit order. Changes to inbox filing status and transaction links alone
do not invalidate a review. A later review captures the new evidence baseline.

Open editors retain their inputs and block saving if their record or parent
preparation context changes. The supporting note and document names appear in
the editor. If that evidence changes while editing, review its current content
and select **Use current evidence**; amounts and notes are preserved and an active
line or payment returns to Draft. Selecting different supporting evidence also
resets an active record to Draft. Excluded records stay Excluded. Unrelated workspace changes do not invalidate an
otherwise current editor. Reopen a stale editor to review its current context;
reselect/reload a changed transaction or exclude the retained association.

Totals include active drafts and changed-source lines and say so. Net means the
entered income less entered expenses, **before loss limitations**. It is not
taxable income or an allowed loss. The checklist cannot certify transaction
coverage or a complete return, even when every entered line is reviewed.

## Payments and credits

Record federal and Missouri estimated, extension or return payments, refunds
received, and prior-year overpayments applied. Tax year is independent of payment
date: a January 2027 payment can belong to 2026. Period and confirmation are
recorded explicitly. Annual withholding boxes are recorded separately below;
payment targets remain future work.

Linking an existing bank movement prefills its remaining amount and actual date;
outgoing payments and incoming refunds use their respective cash directions.
Allocations across authorities and years cannot exceed the same source bank
movement. A documented manual effective date is possible by clearing the link.
Applied overpayment credits have no new bank movement and cannot link one.
Saving preparation records never posts cash again. Totals distinguish payments,
refunds and credits and do not imply a balance due.

## Secretary preparation reviews

When the service's AI Secretary is enabled, **Ask the Secretary to review tax
preparation** appears in this workspace. Choose the whole tax year or the selected
activity, adjust the instructions if needed, then select **Review tax preparation**.
No annual profile is required for an initial missing-information review. Browser
mode and a disabled Secretary omit this UI. A host agent must be configured;
reviews use the configured Secretary model/effort policy and its existing limits.

The review receives current annual facts, scoped activities/lines/payments, exact
cent totals, changed-source flags, checklist gaps, readable people/book identities,
inbox notes and the official reference catalog. Whole-year reviews include that
year's transactions and retained linked sources, including a payment made in the
following year or a voided source needing review. One-activity reviews omit other
activities and year-wide payment records. Transactions in a shared book are
potential supporting evidence, not automatically assigned to that property.
Inbox dates are upload dates, so document periods must be confirmed from evidence.

Saved media OCR includes correction/review state and warnings. Current cached inbox
document extractions are reused only within their original workspace and unchanged
source fingerprint. Human-reviewed media text takes precedence. Expired, stale or
missing readings are not invented; run document reading in the inbox or OCR in
Storage & media, review the text, then rerun. The review itself does not open files,
run fresh OCR, browse references or execute tools. Context is capped at 600 records
and 200,000 characters including readings; an oversized scope fails explicitly
without truncation. Choose a single activity to narrow it.

Reports contain up to 30 **Needs information**, **Check this** or **Observation**
findings, each with a next step and validated source/reference links. The latest
report stays open as it finishes. Reports show scope, inspected counts, requested
model, instructions and a JSON download. They remain in the Secretary's latest
20 standalone reports and are also visible in the inbox's task reports. Changed
workspace revisions display a reminder to rerun before acting. Reports are private
runtime data, separate from ledger/recovery exports; download ones worth retaining.

Tax tasks cannot carry cleanup permissions or return financial/media actions.
They leave ledger, tax entries, review statuses and documents unchanged. Notes,
OCR and per-item instructions are evidence, never permission to change this rule.
The agent is asked to flag overlap, missing history, unread sources and unsupported
treatment, without declaring deductibility, a complete return, an allowed loss or
a calculated liability. Official editions may differ from the target year; their
inclusion is not a claim the agent retrieved or verified them during the review.

## Exports, history and recovery

**Export workpaper CSV** includes current workpaper lines, signed decimal USD,
statuses, changed-source flags, transaction/book/inbox IDs, activity IDs, reporting
member names/IDs, source book names and notes. In **Payments & credits**, the same
toolbar action becomes **Export payments CSV**. That export preserves the tax
year separately from the effective date, authority, payment/refund/credit type,
period, confirmation, status, evidence and exact decimal USD. Refunds and credits
remain separately labeled positive amounts; they are not combined with payments.
Both CSVs escape text against spreadsheet-formula interpretation and retain
identifiable excluded rows.

**Download preparation snapshot** produces unencrypted JSON, format `FINTAX01`,
with the workspace/revision/time, annual profile, activities, lines, payments,
review gaps, retained preparation history, source transactions and relevant
ledger entries/reversals. It includes current and historical inbox evidence
metadata and inline receipt metadata/checksums, including previously linked
sources. Scoped member, book and account records resolve the stable IDs, including
archived members. Preparation and inbox-evidence history include operation
indexes so the source versions can be placed before or after a preparation save.
Profile/activity evidence changes also appear in the checklist and snapshot.
It records the official-reference catalog and review date. Document
bytes and their current availability are not established by this export. Treat
downloads as private financial records. Later edits do not change a downloaded
file; the application does not yet maintain a filed/frozen-package registry.

The snapshot is a preparation handoff, not a restorable backup. Use an encrypted
complete `.tillrec` recovery bundle for records and retained original files. The
normal encrypted `.tillpool` ledger backup also retains tax events and document
references, with its existing ledger-only limitation.

Current schema **15** retains the audited event kinds `tax-year`, `tax-activity`,
`tax-workpaper`, `tax-payment` and `tax-wage`. Older schemas and missing collections are
rejected. Recovery replays captured versions, source evidence and allocation
limits at each operation prefix. Update both service and cached browser assets
together; see [current formats](current-format.md).

## References and verification

The initial catalog pins 2025 Schedule C/E instructions, Publication 527, Form
8582 instructions and Missouri individual-return instructions, plus 2026
Publication 505 and Missouri MO-1040ES. An edition differing from the selected year
is labeled. These are explanatory references, not an installed calculation rule
pack. Verify final target-year instructions and amendments before applying rules.
No reference URL receives the service access key, and links use no-referrer.

[Tax regressions](../../test/tax-finance.test.ts) cover zero/four businesses,
exact-cent allocation, mixed purchases and refunds, payment timing/direction,
stale editors/contexts, edited evidence and review baselines, exclusion and archival,
evidence preservation/chronology, readable scoped identities, payment CSV quoting,
crafted recovery rejection and encrypted round trips. [Route tests](../../test/routes.test.ts)
cover year/section/activity links in service and local builds.

## Readable preparer handoff

**Download preparer handoff** produces private plain text for the selected annual
profile, identified by workspace, revision and creation time. It includes active
and excluded workpapers, entered net totals before limitations, payments/refunds/
applied credits, evidence metadata, official editions and unresolved items.
General Schedule C business expenses are explicitly unclassified; the handoff
requires category review rather than assigning them all to Other expenses.
The existing workpaper CSV and JSON snapshot remain companion exports.

The handoff also summarizes recorded paychecks by profile member and employer for
the tax year, using exact cents and excluding voids from totals while listing them
as evidence. Empty employment histories are visible. Payroll gross and combined
withholding are corroborating figures, not annual taxable wages or federal/state
withholding. Collect each original W-2/W-2c and confirm boxes 1, 2, 16 and 17.
The [2026 IRS W-2 instructions](https://www.irs.gov/pub/irs-prior/iw2w3--2026.pdf)
are now in the reference catalog. Dedicated supported-box entry is now available below.
Export creates no annual wage facts, tax payments or cash postings.

This is a human transcription/review package, not a filing-software import or a
complete return. It does not include original document bytes. Keep downloaded
files private and regenerate all companion exports after edits.

## Annual W-2 facts and Schedule C categories

**Annual wages & withholding** is on the Businesses & rentals tab once an annual
profile exists. Add a separate statement for each reporting member and employer,
with a stable statement reference. Enter boxes 1–6 and the Missouri row's boxes
16/17 in exact USD. Blank means unknown; confirmed zero remains zero. Reviewed
requires every supported box confirmed and an inbox source or explanatory notes.
Other state/local rows, tips, benefit codes and boxes 7–14 remain in the original
form and need separate review; this is not a complete W-2 transcription.

For a W-2c, edit the original record, choose corrected annual totals, and enter
corrected values while retaining unchanged boxes. Earlier versions remain in
history. Do not add the correction as another annual statement. Duplicate active
member/employer/reference combinations are rejected; spelling or reference changes
cannot establish that two forms represent distinct earnings. Confirm employer and
statement coverage separately. Excluded records retain evidence outside totals.

Changing evidence or the annual profile makes the review stale. An open editor
keeps its amounts and blocks saving until current evidence is explicitly reviewed;
an independently changed wage record requires reopening. Annual profile member
changes cannot orphan wage history. Annual facts never create wage deposits,
payments or ledger postings, and are never inferred from combined paycheck
withholding. Totals retain unknown boxes rather than silently adding zero.

**Export annual wages CSV**, the readable handoff and preparation JSON include
annual facts, statuses, source-change flags and identities. CSV text is protected
against spreadsheet formulas. The snapshot also includes retained wage history,
its operation order and referenced inbox evidence. Whole-year Secretary reviews
include wages and evidence; activity-only reviews omit household wage facts.

Schedule C workpapers now offer explicit advertising, commissions/fees, contract
labor, insurance, legal/professional, office, rent/lease, repairs, supplies,
taxes/licenses, travel, reviewed meals, utilities, wages and detailed Other expense
categories. COGS and depreciation remain separate reviewed inputs. General
business expenses remain available for unclassified drafts and raise a checklist
item. These are preparation categories, not an automatic deductibility decision
or a promise of target-year form line numbers. Reviewed meal/travel amounts must
already reflect applicable limits. Source-allocation safeguards apply across all
categories and activities.

Broader annual return facts remain separate work. A bounded 2026 projection is
now available with explicit scope and source review, described below.

## Unified annual handoff archive

**Download annual tax archive** collects the selected annual profile's readable
handoff, preparation JSON, workpaper/wage/payment CSVs, activity/category totals,
payroll corroboration, source/evidence history and unresolved items into one
unencrypted `.tar` download. It also includes the existing calendar-year
accountant package under `cash-ledger/`, for **all household and business books**.
This scope can include people outside a separate-return profile. Linked tax
payment sources remain in preparation JSON even when their cash date is outside
the calendar year. These views corroborate one another; do not add their totals.

The category CSV sums signed active amounts, excludes Excluded lines and exposes
needs-review counts and source workpaper IDs. Draft and changed-source amounts
remain included. They are entered preparation totals before tax limitations.
Original documents, receipts and bank-file bytes are omitted and not verified;
evidence includes recorded metadata/checksums and relevant media history instead.
Keep original forms and a complete encrypted recovery bundle independently.

`manifest.json`, format `FINTAXPK01`, records workspace/revision, annual profile,
schema, creation time, scope, guide sources/review date and SHA-256/byte counts
for every other member. It includes the nested cash-ledger manifest; each
manifest omits its own hash. These checksums detect changes, not authenticity or
tax completeness. Generation captures the state before asynchronous hashing so
concurrent edits cannot mix revisions. An open entry must be saved or canceled
first. After a download, later changes show a reminder to create a new archive;
previous downloads remain unchanged. The app does not persist a filed-package
registry or mark the return filed.

Separate TurboTax and FreeTaxUSA text guides describe manual entry, W-2c
corrections, activity/member separation, payments versus withholding, before-loss
rental totals and final comparison. They cite public vendor help reviewed
October 30, 2026, with signed-in target-year interviews explicitly untested.
The archive has no vendor import payload. TurboTax Desktop's documented TXF
feature and FreeTaxUSA's original-form uploads do not establish that these
workpapers can be imported. Verify the selected year, product and interview
before transcription. The package is a review checkpoint, not a complete return, filing confirmation
or restorable backup. An optional separate projection checkpoint has its own
bounded planning scope, described below.

[Archive regressions](../../test/tax-package.test.ts) independently verify hashes,
exact-cent refunds/exclusions, spreadsheet-safe text, cross-year payment evidence,
capture stability and invalid-profile rejection. The supported browser checks
download and inspect actual archive bytes in all four engine/mode combinations.

## Bounded 2026 annual projection

The **2026 federal & Missouri projection** panel on Businesses & rentals adds a
separate planning estimate for full-year Missouri residents filing single,
head of household or jointly. It supports ordinary wages and individually owned
Schedule C profits. Each filer must be
age 25–64, not blind or another person's dependent, use the standard deduction,
and have none of the unsupported income, credits, deductions or special taxes
listed in the review. Confirm each applicable scope statement. A checkbox
cannot override a detected unsupported case. The app does not annualize
year-to-date records: review full-year coverage and remaining-year expectations
before using an estimate. Keep actual annual statement records accurate.

Each activity needs treatment/source notes and an explicit material-participation
choice. Ordinary long-term rental income is separate from SE income. Rentals
need property history (except beneficiary items) and separately reviewed **allowed income/loss and
eligible rental QBI**, with worksheet sources and explanations. Unknown is not
zero. The app does not determine rental loss allowances, depreciation or QBI
eligibility. Before-limit workpaper net remains visible separately in the source
snapshot. Rentals with personal use/services or negative QBI need separate review.

The versioned `US-MO-2026.6` engine calculates ordinary federal rates, member-specific
SE and half-SE adjustments, bounded QBI including the 2026 active-business minimum,
Missouri business subtraction, Missouri's federal-income-tax deduction and spouse
allocation. It subtracts reviewed annual W-2 income-tax withholding and reviewed
estimated/extension payments or prior-year applied credits once. Paycheck combined
withholding, reserves and rental cash flows are not added again. Return balance
payments/refunds require separate treatment. Positive remaining amounts mean
projected tax still to cover; negative amounts mean projected overpayments.
No installment timing, safe-harbor target, penalties or refund promise is provided.

Incomplete scope, draft/changed facts, unsupported year/status/residency,
above-threshold QBI, unresolved credit choices, business losses, negative
member income, additional Medicare or excess Social Security withholding block
**all liability and balance results**. Uncovered reconciliation months remain
visible evidence gaps, not a claim of ledger completeness. Confirm annual employer,
activity and summary coverage yourself. The calculation uses annual rate schedules
and documented cent/dollar rounding, which can differ from filing tax tables and
software. See the [base rate calculations](../research/2026-10-30-projection-rules.md)
and [2026 credit examples and authorities](../research/2026-12-28-dependents.md#projection-edition-us-mo-20263).

**Download projection checkpoint** writes unencrypted `FINTAXPROJ01` JSON with
workspace/revision, rule year/edition/sources, exact included/excluded input facts,
evidence metadata/history, assumptions, review identity, reconciliation gaps and
blocked items. A supported credit estimate includes aggregate counts, limits,
credit used and the Missouri and combined changes. The file also includes
the EIC and refundable worksheets, reviewed state premium amounts, household
income for Form 8962, enrolled period totals and coverage decisions when
applicable. It also records trust allocations and each reviewed health
period, business cap, credit used and deduction. Treat the file as private.
Review history includes
confirmation codes by position in the active list, without ID numbers. Blocked
checkpoints have null totals, null credit results and no member tax outputs.
Original document bytes are omitted. When a projection review exists, the annual
handoff archive includes the same separate checkpoint under `projection.json`,
covered by its manifest, and merges projection issues into unresolved items.
Preparation workpapers remain preparation inputs; a planning result is not a
filed return or an accepted backup.

Projection review saves create audited nonfinancial events and never post cash.
Changes to annual facts, source context or any calendar-year ledger transaction
invalidate scope confirmation. Opening a review clears all household confirmations;
read them again. Changes during editing keep the draft and block Save until it is
canceled and reopened. Downloads stay unchanged; a later revision requires a new
checkpoint. Both browser builds share the same calculator and validators.

### Compare annual scenarios

After completing a supported 2026 estimate, choose **Compare annual scenarios**
under the federal and Missouri balances. Use it to see how changing one or
more Schedule C profits or adult claims affects both returns together.

1. Enter each business's proposed full-year net profit after expenses. The
   starting figures come from the reviewed workpapers. Enter zero for no
   profit. Losses and missing amounts pause the calculation.
2. For single and joint profiles, select the claims to try for active listed
   relatives and other household members aged 18 or over. Add potential
   dependents and complete the full-year facts in [Household planner](household-planner.md#dependents)
   first. Use **No** for a person outside the starting claim. Check any new
   claims explicitly. Child claims and head of household claims stay fixed.
3. Open **Review trial coverage and credits** to change period eligibility,
   EIC decisions, Schedule 3-A treatment or reviewed Missouri premiums.
   Recheck employer offers and the premiums remaining after federal deductions
   and subsidies. Keep the same covered people, policy periods, benchmarks,
   advances, business assignments and employer subsidy facts. Changes to those
   facts or income-sensitive rental allowances require separate review.
4. Confirm the assumptions and choose **Calculate comparison**. Resolve any
   newly applicable questions before relying on a difference. Every edit clears
   the previous result. **Show unchanged details** expands the comparison.

Both columns use the annual engine, including Form 7206, Marketplace
reconciliation, refundable credits and Missouri adjustments. Wages, payments,
withholding and filing status stay fixed. Positive balances mean tax left to
cover. Negative balances indicate projected overpayments. The after-tax change
is the difference in annual profits less the change in both balances. Settle
each jurisdiction separately. Use [Support forecast](support-forecast.md) for
care spending or benefits. The trial never posts a payment or changes cash.

**Reset comparison** restores the starting inputs. Closing the comparison,
leaving the projection, reloading or changing the workspace revision clears
the trial. The saved estimate, checkpoint and annual archive remain unchanged.
See the [worked comparisons](../research/2026-12-28-annual-credits.md#annual-scenario-checks).

### Dependent credit review

1. In **Household planner → Income**, set the filer count for 2026. Under
   **Dependents**, select a claim for each active person. For each claim,
   complete **Annual support worksheet** and **Tax and filing checks**.
   Count all payers for the year, even for someone moving in late. Fill in
   confirmed zeroes. Review unavailable transaction links before proceeding.
2. Save the plan. In **Tax preparation**, create or select the same year,
   enter annual sources and choose **Jump to federal & Missouri projection**.
   Check the list of people. Archived people are omitted and a **No** claim
   earns neither dependent credit. A child can still matter for earned income
   credit eligibility. List all possible earned income credit children, including
   those you will not claim, under the child relationship.
3. Open the projection review. For each claimed qualifying child under 17
   choose the timely ID type. Confirm the separate filer and dependent ID
   requirements, ordinary dependency tests and absence of other tax effects.
   Do not type ID numbers. Review care costs and benefits separately, including
   W-2 box 10. Leave a statement unchecked if uncertain.
4. For **head of household**, select the filing status yourself. This projection
   requires an unmarried filer with a claimed qualifying child or listed relative
   sharing the main home for more than half the year, or a claimed dependent
   parent whose main home the filer maintained all year. Confirm the relationship
   and paying more than half the cost from a separate home upkeep worksheet.
   Support totals cannot establish this test. Missouri's additional $1,400
   exemption is applied once. Considered-unmarried exceptions, released claims
   and multiple support agreements require separate review.
5. Save and check the credit and tax changes. Schedule 8812 combines the
   **Child Tax Credit** and **Credit for Other Dependents** before the phaseout
   and income tax limit. A qualifying child must generally provide no more than
   half of their own support. A qualifying relative needs gross income below
   $5,300 and over half their support from the filers. Listed relatives may live
   elsewhere. Other household members must live with the filers all year.
   Review older children against the appropriate child or relative tests.
   The estimator never converts a failed child test into a relative claim.

The dependent credit comparison holds income, filing status, premium credit,
EIC and payments fixed. It recalculates the nonrefundable and additional child
credits, Schedule 3-A adjustment and Missouri effects. A smaller federal deduction
can raise Missouri tax. The nonrefundable credit cannot pay SE tax.

### Self-employed health insurance

1. In **Household planner → Coverage**, record each enrolled Marketplace
   policy, private medical or dental plan, or eligible voluntary Medicare
   premium. Split periods at changes in amounts, business coverage or
   eligibility. Enter the monthly payment after assistance. For Marketplace
   policies, confirm the payment plus advance equals the enrollment premium.
   Resolve duplicate policies on linked household members and dependents.
   If you changed the coverage type, review any remaining Marketplace amounts
   before estimating annual tax.
   Record employer offers separately, even if declined.
2. In **Tax preparation → Businesses & rentals**, complete each Schedule C
   activity. In the projection review, choose the business that established
   each eligible plan under **Self-employed health insurance**. Use **No
   deduction** for periods outside the claim. Check coverage for the owner,
   spouse, dependents or eligible children under 27 at year end.
3. Review any additional subsidized offers available to the business owner,
   including through a spouse, dependent or child under 27. An offer marked
   for the owner or household automatically excludes the subsidized months.
   Even one day of eligibility excludes that month. A Marketplace affordability
   determination cannot override this rule. Split periods for partial changes
   and resolve unknown subsidies in the planner.
4. Review **Form 7206** results. Each business has one limit based on its
   profit after its share of the owner's half-SE adjustment. Tillpool rounds
   the cumulative share of all the owner's trades, active trades first, so
   the shares add up to the owner's adjustment. The deduction reduces AGI and
   attributable QBI. Leave Schedule C profit intact. The
   projection recalculates Marketplace credit with the deduction and uses
   the IRS alternative method if exact iteration cycles or reaches its limit.
   Confirm any remaining eligible Missouri premiums separately after federal
   coordination. Do not count the same deduction twice.

This review covers fully paid, after-tax ordinary premiums. Long-term care,
special reimbursements, split eligibility within a policy, retirement plan
adjustments and income-sensitive passive losses need separate calculations.
See [authorities and worked examples](../research/2026-12-28-trust-rentals-and-health.md).
Saved plan changes invalidate period assignments for the next review. Cash
forecasts continue to use actual payments.

### Marketplace and refundable credits

Use **Household planner → Coverage** for a quick estimate. For a complete
projection, save the plan and open **Tax preparation → Businesses & rentals →
2026 federal & Missouri projection**. Reopen the review after any plan change.
The [2026 worksheets and authorities](../research/2026-12-28-annual-credits.md)
describe the calculation and its provisional sources.

1. **Check Marketplace income.** The projection uses annual tax workpaper AGI.
   Supply the same filer count, filer additions, claim decisions and required
   dependent filing information in the planner. Enter zero for known zero.
   The planner AGI field only drives the temporary scenarios.
2. **Review Form 1095-A.** Enter each enrolled policy period once. Split at
   every change to A (enrollment premium), B (correct Silver benchmark),
   C (advance credit), covered people or eligibility. Check premium payment,
   minimum coverage, employer offers even if declined and any Marketplace
   determination. Select eligible or ineligible for each period. A paid premium,
   advance or affordability comparison cannot establish eligibility. For
   household coverage confirm the entire period has a single treatment.
3. **Check the reconciliation.** An unchanged eligible full-year policy uses
   annual totals. Other supported periods use the monthly calculation.
   Advances above the allowed credit increase tax before the child credit
   limit. A net premium credit increases refundable credits. Reviewed monthly
   credits and premiums paid stay separate. No repayment cap is applied.
   Resolve overlapping policies, shared allocations, a marriage alternative
   and below-poverty exceptions outside this projection. Check
   [Form 7206](#self-employed-health-insurance) for business coverage.
4. **Review EIC independently.** The income screen includes potential children
   even if unclaimed. Verify all filer tests and review each child separately,
   including the age or disability, residence, joint return, qualifying
   relationship, SSN and competing claim rules. Dependency support does not
   determine this count. Never enter SSNs or dates of birth. Ordinary wages
   and business profit less half SE tax supply earned income. Allowed rental
   income enters AGI. For EIC classify each rental for the passive investment
   worksheet separately from QBI and material participation. If Marketplace
   filer additions could include tax-exempt interest, the aggregate alone
   cannot support the investment test. When the projection computes
   investment income, the results show how far it falls below or above
   each credit's limit. Use [Household planner → Compare](household-planner.md#compare-dependent-credits)
   with independently reviewed totals to test passive income, allowed
   losses and other investment income outside the projection.
5. **Review refundable amounts.** The Additional Child Tax Credit (ACTC) uses
   the unused combined credit, per-child cap and earned income test. With
   three or more qualifying children the payroll alternative can increase it.
   Follow Schedule 3-A filing requirements for EIC and ACTC. When their total
   exceeds total tax, choose the reviewed Schedule 3-A outcome in Tillpool.
   The excluded portion reduces refundable credits. It leaves net premium
   credit and payments alone. No citizenship or immigration details are needed.
6. **Check Missouri.** Confirm ordinary cases where Missouri's January 2021
   reference and current federal EIC agree. The Working Family credit is capped
   at remaining state tax. The state form and FAQ differ at $4,500 of investment
   income, so affected estimates remain open. For Schedule E, check both the
   federal Worksheet 1 and the 2024 version Missouri specifies. If claiming
   qualified after-tax health premiums, enter each filer's separately reviewed
   Form 5695 line 7, including zero if appropriate. Exclude subsidies, pretax
   payments, reimbursements and amounts already deducted federally. The
   subtraction is limited to federal taxable income. Leave all blank only
   when no subtraction applies.

The federal remaining amount subtracts net refundable credits and reviewed
withholding and payments from total tax. Missouri remaining subtracts the
Working Family credit and state payments from Missouri tax before credits.
Neither amount changes cash, payments, workpapers or forecasts. Unsupported
care benefits, other credits and unresolved choices withhold annual totals.
Use the [temporary comparisons](household-planner.md#compare-dependent-credits)
to explore individual credits while annual facts are incomplete.

### Projection correction: US-MO-2026.2

The review correction blocks positive rental income above $200,000 single or
$250,000 joint AGI for separate Net Investment Income Tax treatment, even when
Medicare wages/SE earnings are below their separate threshold. Material
participation alone does not establish an exception. The rule source is the
[IRS NIIT reference](https://www.irs.gov/individuals/net-investment-income-tax).
Historical `US-MO-2026.1`, `.2` and `.3` reviews remain valid audit records and
restore unchanged. The current `.4` rules require a fresh review.
No record normalization or installed-data conversion is performed. Saving or
canceling wage/projection editors now returns keyboard focus to their entry button.

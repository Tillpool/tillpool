# Delivery roadmap

Build in dependency order. Each milestone delivers usable behavior and must pass its gate before dependent work proceeds. Shared books, household planning, source-backed review, recovery, tax preparation workpapers and bounded 2026 annual projections are available. Named platform imports, broader tax coverage and installment payment targets remain planned. [Implemented behavior](../reference/vertical-slice.md).

| Milestone | Deliverable | Exit gate |
| --- | --- | --- |
| 0 Contracts | Account/channel mapping, opening balances, policies, synthetic examples | Sources, recognition policies, and filing workflows are explicit; missing household facts do not block the synthetic first slice |
| 1 Runtime foundation | Shared TypeScript core, Node/browser adapters, portable backup, cached static app | The same financial examples agree in Node and browser; entries/evidence survive cross-mode and offline restore |
| 2 Local books | Manual/CSV entries, splits, owner/main-account transactions, evidence, reconciliation, reports | One month for each configured business and the household ties to records; duplicate import adds nothing |
| 3 Channel preparation | Steam/Etsy adapters, invoice tracking, secondary channels, cost workpapers, filing package | Payouts reconcile; both filing-tool checklists reproduce business totals |
| 4 Tax planning | Schedule C business and Schedule E long-term rental workpapers, reviewed federal/Missouri rules, person-specific SE, household projections and payment targets | Evidence-backed inputs and independent worksheet cases pass; unsupported items remain explicit |
| 5 Release | Budget reviews, close/reopen, supported browser matrix, service users, recovery, accessibility | Both builds complete monthly/year-end workflows, with conflicts, quota failures, and recovery verified |

Use [acceptance cases](../reference/acceptance-cases.md) and [numeric examples](../reference/reconciliation-examples.json). Verify browser support and restoration. Upgrade/migration work follows when an actual version change needs it; it does not block the first slice.

The initial slice proves expense/income postings, evidence, household repayment, and portable restore across both modes. [Corrections and reports](../reference/corrections-and-reports.md) and [owner/card transfers with six setup balances](../reference/transfers-and-openings.md) now work.

[Named accounts, opening corrections, and statement reconciliation](../reference/accounts-and-reconciliation.md), and [household deposits/personal spending](../reference/household-records.md), now work in both modes.

[Bank/card CSV review and matching](../reference/csv-imports.md) now works in both modes, including browser-only posting/reload with the server stopped.

[Multi-business planning](../reference/portfolio.md), [source-backed document review](../reference/document-review.md), and [complete recovery bundles](../reference/recovery-bundles.md) now work in both modes. Ownership supports household members and outside co-owner records, with household-only access. Manual processor settlements, invoice balances, paycheck breakdowns, reserves and cash forecasts are available. [Etsy deposit comparison](../reference/csv-imports.md#etsy-payments-deposits) checks sent deposits against saved bank rows.

[Retained workspace recovery](../reference/recovery-bundles.md#retained-workspaces)
adds read-only inspection and confirmed restoration of copies kept by earlier
restores. Each activation creates a fresh slot and retains both previous copies;
server-side original-file verification is on by default. Independent encrypted
backups and broader browser compatibility coverage remain necessary.

Next priorities:

1. **Streamline review and import preparation:** batch suggestions for exact links and duplicate skips and explicit reuse of matching layouts across accounts are delivered. Use representative sanitized statements to evaluate bank-specific presets.
2. **Channel and product records:** validate Etsy monthly statement components against a representative deposit and bank row, then scope Shopify and Steam adapters, richer invoice workflows, and physical inventory/COGS workpapers. Reconcile each channel’s components to deposits before generating filing totals.
3. **Household tax inputs and filing workpapers:** the first
   [preparation release](../reference/tax-preparation.md) provides annual profiles,
   manual/linked Schedule C/E workpapers, rental facts, payment records and official
   references. Annual W-2 facts, revision-stamped handoff archives, manual vendor
   entry guides and bounded 2026 federal/Missouri projections are also delivered.
   The [household planner](../reference/household-planner.md) adds people, annual
   support, income and health coverage. [Support forecast](../reference/support-forecast.md)
   adds multi-year cash changes, assistance, savings and reserve comparisons.
   [Dependent credit review](../reference/tax-preparation.md#dependent-credit-review)
   and [Marketplace and refundable credits](../reference/tax-preparation.md#marketplace-and-refundable-credits)
   cover ordinary 2026 cases with Missouri effects. Next expand insurance
   coordination, [care credits](dependents.md) and
   [income worksheets](tax-and-handoff.md#income-worksheets-for-planning).
   Keep regional expansion on hold through
   owner testing. Broader loss support, installment targets and co-owned LLC
   tax preparation remain separate work. Follow the
   [October 24 research](../research/2026-10-24-tax-support.md) and
   [tax preparation plan](tax-and-handoff.md), with reviewed rules and independent
   cases before expanding the supported calculation scope.

## Storage and media delivery

[Storage & media](../reference/storage-and-media.md) now provides usage, image and
optional host-video optimization, durable corrected OCR, Permanent protection,
reviewable media trash and scoped Secretary maintenance. Retention defaults to
**Never**. Record schema 15 and FINREC03 preserve retained evidence and intentional
purge history. Only current-format recovery is supported; [format boundary](../reference/current-format.md).

The [design targets](storage-and-media-maintenance.md) retain follow-ups for
period-based processing-volume/token counters, backup/cache inventory, additional
variants. The [Electron desktop app and manual native release workflow](../reference/desktop.md)
are implemented; the browser-only capability boundary remains explicit.

## Household and business expansion

The [household expansion](household-expansion.md) is delivered across both builds:
[refunds and monthly close](../reference/refunds-and-monthly-review.md),
[budgets, funding and recurring matching](../reference/budgets-and-recurring-tracking.md),
[household debt and net worth](../reference/debts-and-net-worth.md), and
[business loans, ownership reports and accountant packages](../reference/business-reports-and-year-end.md).
These workflows support configurable business counts and household-only access,
with outside co-owners represented in ownership records. Planning targets and
manual asset estimates remain separate from actual cash postings. Accountant
archives index document evidence; full recovery bundles preserve source bytes.

## October 30 follow-through

Delivered a readable annual preparer handoff with exact-cent payroll
corroboration, unresolved wage/withholding and business-category evidence, backup
freshness guidance, a separate-installation restore/rollback regression and
[repeatable Chromium/Firefox checks](../reference/browser-support.md). No schema
change or automatic historical-format conversion was introduced.

Named channel adapters remain deferred until sanitized exports or a reviewed
public schema with representative fixtures is available. Do not invent Etsy or
Steam headers. Annual supported W-2 box entry and explicit Schedule C categories are now
delivered. A revision-stamped annual archive now joins preparation and all-book
ledger/reconciliation reports, source history, unresolved items, hashes and
separate source-reviewed manual filing guides. Automated filing-software imports remain separate integrations. Bounded 2026
federal/Missouri annual projections now support reviewed ordinary wages, Schedule C
profits and externally reviewed rental adjustments. The latest edition supports
[trust owner and beneficiary allocations and coordination of business health premiums with Marketplace credits](../research/2026-12-28-trust-rentals-and-health.md),
with independent worksheet examples and explicit unsupported cases. Broader credits, losses, income types,
residency and installment targets remain outside that supported scope.

The four-mode browser suite now exercises a complete synthetic month through
imports, matching, reconciliation, close/reopen, exports and original-file restore.
It includes service interruptions/authentication recovery, cached offline writes,
injected IndexedDB quota/abort failures, OPFS failures, stale previews and keyboard
focus. The browser matrix states the exact evidence and remaining manual/device
limits; this is not a screen-reader or physical disk-pressure certification.

## Follow-up delivery audit — October 30, 2026

| Requested follow-up | Delivered boundary and evidence |
| --- | --- |
| First named channel adapter | Deferred until sanitized exports or reviewed public representative fixtures are available. Generic CSV import/matching and gross/fee/net payout bookkeeping are exercised by the complete synthetic monthly browser scenario; no Etsy/Steam schema is invented. |
| Reviewable 2026 tax handoff | Audited annual wage/withholding facts, explicit Schedule C categories and an annual accountant/manual filing-software archive with source history, checksums and unresolved evidence. Original forms and remaining return facts still require preparer review; no vendor import or filing certification is claimed. |
| Routine recovery and upgrades | Backup freshness and independent-copy guidance, strict old-format rejection/handling, a documented conversion/rollback gate and an exercised two-installation current-format original-file restore/rollback drill. No arbitrary future-format converter is claimed; it must be implemented and tested before its format-changing release. |
| Bounded federal/Missouri projection | Versioned 2026 single, head of household and joint ordinary-income scope, explicit household/activity review, member SE/QBI and Missouri deductions/allocation, independent worksheet examples, source/revision checkpoints and all-or-nothing unsupported-case blocking. Rental allowances come from a separate reviewed worksheet. |
| Supported browser monthly workflow | Chromium/Firefox × service/browser-only, with desktop/phone layouts, imports/matching/reconciliation/month close, exports/recovery, interruptions, offline storage/quota failure drills and keyboard checks. Native dialogs, screen-reader certification and physical disk-pressure testing remain explicitly outside automated evidence. |

The implementation and references distinguish these delivered capabilities from
future scope expansion. Recheck final 2026 return instructions before any future
filing-use claim, and repeat the projection release gate before supporting new
income, credits, losses, deductions, residency or rule years.

## Daily workflow expansion

[Daily finance improvements](daily-finance-improvements.md) records the delivered
attention/calendar, account planning, debt scenarios, goal history, reusable import
preparation, invoice documents and setup/review additions, with explicit follow-up
product boundaries. These extend the existing books and audited workflows.

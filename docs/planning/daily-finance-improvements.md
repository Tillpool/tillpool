# Daily financial workflow improvements

Implemented in November 2026 across the shared financial core and both web modes:

| Use case | Delivered workflow |
| --- | --- |
| What needs attention? | Current invoice, schedule, renewal, import, document and statement-coverage queue with source actions |
| What is coming up? | Bill/payday/invoice calendar and explicit `.ics` download with optional calendar-app reminders |
| Can this purchase fit? | Exact-cent proposed-purchase preview at book and funding-account scope, including earmarks and known gaps |
| Will the right account have cash? | Account projections, retained transfer legs, unassigned estimates and conservative same-book funding suggestions |
| How do goals progress? | Target/earmark/remaining amounts, monthly contribution planning and retained allocation/version history |
| How could debt be repaid? | Snowball/avalanche estimates with extra payments, dates, interest and explicit missing/non-amortizing terms |
| Can imports take less work? | Reuse audited account/header-specific mappings and explicitly apply payee/category suggestions without replacing manual edits |
| What changed this month? | Exact monthly income/expense and scoped category comparisons with both months' evidence links |
| How do I invoice or follow up? | Explicit line-item composition into normal saved notes/amount, printable current statements and reviewed reminder copy/download |
| How do I get set up reliably? | Linked configuration, account/opening, schedule, first-reconciliation and independent-backup checklist |
| What matters today? | Seven-day home summary, account cash warnings and explicit recorded/import/forecast context |
| Can everyday entries take less work? | Amount-first forms, visible merchant suggestions, scoped device drafts, repeat entries and linked save/correction feedback |
| Where is that saved record? | Local literal record search alongside the existing tool finder |
| Can review keep its place? | Import/inbox progress, next-review controls and scoped filter/position memory |

These additions deliberately reuse current records, audited editing and ordinary
financial commands. They introduce no persisted record-format boundary, automatic
postings, external account connection, outbound message, or assumed financial fact.
Print-to-PDF and calendar reminders use the user's browser/calendar capabilities.
Actual cash transfers stay in the ledger; goal history describes allocation of
existing cash rather than claiming deposits occurred.

## Follow-up product boundaries

Individual accounts and accountant/collaborator roles change the existing shared
household access model. That is a separate authentication, authorization,
credential-recovery and installation-migration project; role labels alone would
not provide access separation. The current release retains household-only access.

Named platform adapters require sanitized format examples and reconciliation
cases. Automated collections, payment processing, recurring billing and credit
notes require additional invoice lifecycle records. Statistical anomaly alerts,
automatic categorization and persistent task dismissal need explicit policies to
avoid concealing unresolved records. They are not implied by the derived queue
or comparisons.

Investment performance, retirement simulations, multi-currency books, mileage
and detailed property/inventory operations remain separate domain expansions.
They do not block these household bookkeeping and cash-planning workflows.

Reference behavior: [attention/calendar](../reference/attention-and-calendar.md),
[forecast/accounts](../reference/portfolio.md), [goals](../reference/goal-progress.md),
[debt scenarios](../reference/debt-payoff.md), [imports](../reference/csv-imports.md),
and [invoice documents](../reference/invoice-documents.md). Validation evidence
and platform limits belong in the [testing matrix](../reference/testing-matrix.md).

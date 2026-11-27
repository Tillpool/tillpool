# Implemented vertical slice

The shared [ledger](../../src/shared/domain.ts) creates one household and a configurable number of separately owned business books (including none). Record bank/card-funded operating costs, a business percentage, an optional purpose, and one receipt. Household-funded business shares create reciprocal balances; full/partial repayments clear them without another expense. Business-funded personal shares reduce owner equity. Entries remain append-only; [corrections](corrections-and-reports.md) add reversals and preserve originals.

[Manual income](income-entry.md) records gross received income, withheld fees, and a single net business-bank deposit. Evidence and optional payment references travel with backups. The ledger shows income, operating expenses including fees, their difference, account balances, and household amounts owed. [Date filters and CSV summaries](corrections-and-reports.md) separate period movements from balances through the end date.

[Transfers and openings](transfers-and-openings.md) add owner funding, owner withdrawals, same-book card payments, and setup balances for each book’s checking/card accounts. Transfers leave income, expense, and purchase-linked reimbursement totals unchanged.

[Accounts and reconciliation](accounts-and-reconciliation.md) add named bank/card accounts, audited signed-opening corrections, same-book bank transfers, and manually cleared statements. Reconciled entries and openings require reopening their protecting statements before corrections.

[Household records](household-records.md) add deposited income by recipient and personal bank/card spending, separate from business revenue and deductions. The household ledger and summary CSV show deposited amounts; paycheck breakdowns track gross wages, withholding, other deductions and employee/employer contributions separately from actual take-home deposits. Household transactions support reconciliation, audited reversals, evidence, and portable backup.

[Bank/card CSV imports](csv-imports.md) preserve source files, mappings, and audited review decisions. Link existing movements or post reviewed classifications atomically; duplicate/conflict detection and pending source rows feed reconciliation. Generic CSV imports work across both storage adapters.

[Settings](settings-and-storage.md) provides browser-specific entry/report defaults, table spacing, clearer storage protection status, and local app update controls. Preferences remain separate from financial records and backups.

Both [IndexedDB](../../src/web/storage.ts) and [SQLite](../../src/server/store.ts) atomically store a validated canonical snapshot, including inline receipt bytes and external inbox document references. Current record schema is 15; only complete current snapshots are accepted. [Current-format tests](../../test/current-format.test.ts) verify rejection, financial integrity and recovery. Reads never upgrade or rewrite stored records. See the [format boundary](current-format.md) before updating an existing installation. Exact cents serialize as strings and calculate with BigInt. Version-checked commands cannot overwrite newer records or duplicate retries. Restore activates a fresh slot and retains the prior dataset. [Retained workspaces](recovery-bundles.md#retained-workspaces) in Backup & restore lets users preview and recover these copies without replacing either retained history.

The [backup implementation](../../src/shared/backup.ts) uses AES-256-GCM with a random 16-byte salt, 12-byte nonce, and PBKDF2-SHA256 (600,000 iterations; other iteration counts are rejected). Passphrases require 12 characters. Unlocking verifies authentication, supported schema, IDs/relationships, reconstructed balanced entries, and SHA-256 receipt hashes before preview. Failed restore leaves the active workspace untouched. A lost passphrase cannot be recovered.

The [service](../../src/server/http.ts) uses a private random access key, expiring HttpOnly/SameSite cookies, throttling, same-origin writes, bounded bodies, and an asset CSP. [Session hashes](../../src/server/sessions.ts) persist across restarts; logout revokes them and a changed access key invalidates them. Session data is excluded from portable backups. Reauthentication keeps an open draft mounted. Saves lock the draft during evidence preparation; unknown response outcomes retain retry IDs. Failed initial reads show recovery instead of empty setup. Household members share the key; separate identities/roles are deferred. Browser mode never contacts the financial API, and service failures never switch modes.

[Workspace and document workflows](workspace-and-documents.md) add people, custom categories, business books, employment, annual contribution plans, recurring templates, general text/document intake, configurable storage, and CSV exports.

[Multi-business planning](portfolio.md) adds dated joint ownership, owner capital/loans, exact shared allocations and repayments, invoices linked to actual receipts, processor settlements, 30/90/365-day cash forecasts, and earmarked reserves. [Document review](document-review.md) preserves sources and reviewed proposals. [Complete recovery](recovery-bundles.md) includes original files and opt-in scheduled service backups.

[Refunds and monthly review](refunds-and-monthly-review.md) add linked partial/full returns, returned-share repayments, per-book checklists and close/reopen protection. [Budgets and recurring tracking](budgets-and-recurring-tracking.md) add category rollover, annual funding schedules, irregular-income targets and links between expected occurrences and actual transactions. [Debts and net worth](debts-and-net-worth.md) track household principal, split payments and dated asset estimates. [Business reports and year-end packages](business-reports-and-year-end.md) add explicit business loans, ownership estimates, owner statements and downloadable accountant archives.

Limits: USD only; up to 100 business books during setup and 1,000 total books; 1,000 bank/card accounts; 2 MB per inline receipt; 8 MB per active ledger snapshot. Inline receipts use base64 for atomic storage. Inbox originals live separately, up to 1 GB each and 100 files per item, subject to available disk/browser quota. Complete `.tillrec` recovery bundles include every historically referenced original; current `.tillpool` backups remain ledger-only. Source-backed text review is available, with bundled PDF/OCR engines and explicit entry approval. The service can use configured host-installed agents, source-backed OCR and the scheduled AI Secretary. The [Electron desktop app](desktop.md) reuses the local service with manual ZIP release builds. Account balances reflect supplied openings and recorded entries; statements use manually supplied balances. Storage at rest is **unencrypted**; portable backups are encrypted. Detailed inventory, named platform adapters and full tax-return preparation remain outside this release. [Full scope](../planning/scope.md).

[Tax preparation](tax-preparation.md) supplies annual profiles, Schedule C business
summaries, Schedule E rental workpapers, reviewed opening history, federal/Missouri
payment records, official source guides and CSV/JSON preparation exports. These
audited preparation records do not post money or calculate depreciation or
allowed losses. A separate bounded 2026 federal/Missouri annual projection uses
reviewed inputs and blocks unsupported cases. Full tax-return preparation,
installment targets and filing remain outside this release.

`npm run check` runs typechecking, oxlint, oxfmt, and Node ledger/backup/storage/HTTP tests. `npm run build` produces `build/`, `dist/web/`, and `dist/static/`. [Browser support](browser-support.md) records repeatable checks and their coverage limits; [hosting checks](local-hosting.md) verify a configured installation.

[October 13 audit findings and verification](audit-2026-10-13.md). Host browser mode on an origin dedicated to trusted Tillpool assets; URL paths do not isolate IndexedDB from other apps.

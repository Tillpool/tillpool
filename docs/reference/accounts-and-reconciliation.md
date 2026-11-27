# Accounts and statement reconciliation

**Accounts** adds and renames bank/card accounts within a book. They are selectable for income, expenses, owner movements, bank transfers, card payments, and household repayments. Book summaries and CSV totals aggregate every bank/card account. IDs stay stable when names change. [Account rules](../../src/shared/accounts.ts), [financial postings](../../src/shared/domain.ts).

Each account has a compact card showing its type, recorded balance, statement
coverage and **Transactions** link. Negative card balances are labeled **Card
credit**. Expand **Manage account** for its opening balance, **Move money** /
**Pay card**, **Reconcile**, **Rename** and **Correct opening**. Opening an account
editor brings the form into view. The account change history remains below each
book. Cards stack on narrow screens.

Opening balances accept signed USD amounts: a negative bank balance means an overdraft; a negative card balance means a credit. Each account has its own opening date. **Correct opening** requires a reason and appends a reversal at the old date plus the corrected opening at the new date; original entries remain. Income and expense totals do not change. Creating or renaming accounts and correcting openings use revision checks and retry IDs. An open rename or opening editor retains its original editable values. If those values change after a record refresh, saving is blocked and the local draft remains visible; cancel and reopen to review the current values. Unrelated account or ledger changes do not invalidate the draft. A retry of an already-applied operation remains idempotent.

**Reconcile** selects one account and a statement ending date/balance. The first starting balance comes from that account’s effective opening; later statements start the day after the prior completed statement and use its ending balance. Mark only entries present on the statement, including older uncleared movements that appear in a later period.

`cleared ending = starting balance + selected balance changes`

Completion requires an exact zero difference from the supplied statement ending balance. It creates no financial adjustment. Book balance and uncleared movements remain visible separately. A card payment clears independently on the bank and card statements. Completed statements retain dates, balances, selected entry IDs, and recording time; **View cleared entries** exposes the selection.

The movement toolbar, balance note and completion footer share the section
header's inset, including on narrow screens. Bulk selection controls are hidden
when there are no movements or retained selections. If a refresh removes a
selected movement, **Clear selection** remains available even when the list is
empty. Missing or too-early ending dates show date guidance; an unentered ending
balance shows a neutral difference placeholder.

Voiding a selected financial record requires reopening every protecting statement. Opening corrections require reopening all completed statements for that account. Reopen the latest statement first and supply a reason. Original statements and selections remain in history; the next reconciliation creates a new record. These controls protect reconciled selections, not entire closed accounting periods. Backdated, uncleared entries can still be recorded.

[Reconciliation rules and history validation](../../src/shared/reconciliation.ts), [invariant/storage cases](../../test/accounts-reconciliation.test.ts). Current schema 15 requires account metadata/change history, explicit transfer/repayment account references, statements, and reopen history. Missing metadata is rejected rather than inferred. See [current formats](current-format.md).

Use **Reconcile** beside an account to open its statement workflow directly. Account selection persists in the URL through reload and Back/Forward. **Open Imports** opens bank imports for the same account and selects its latest file needing review before a completed file. Imports offers a return link to reconciliation. A missing account in either view requires choosing an available account.

Use **Transactions** beside an account to browse its expenses, income, transfers and repayments, with filters and sorting. [Transaction browsing](transactions.md) uses actual ledger postings and preserves account scope in shareable links.

Statement ending dates also persist in reconciliation URLs. Monthly review opens
the selected month's end date for the chosen account. Changing the date updates
the link; Back/Forward and reload restore it. These links do not retain ending
balances or cleared selections. Changing dates within an open form keeps its
entered balance while resetting cleared selections. Browser history opens a
fresh form for its linked account/date. Unresolved import warnings include
duplicate rows awaiting acknowledgment.

Limits: 1000 bank/card accounts, USD, and the existing snapshot/evidence limits. Households support multiple business books, household deposits and personal spending. Bank CSV/TSV review supports column mapping, candidate matching and selected posting. No account deletion/archive, statement attachments, direct bank connection, or persistent reconciliation drafts yet. Selections in an unfinished form are local to the open page. Completed statements use manually supplied balances; no bank connection is implied.

October 13 verification:

- 57 tests pass: added account routing, signed openings, opening-date reversals, carryover clearing, independent card/bank clearing, locks/reopening order, tampered history, retries/conflicts, SQLite, and encrypted restore.
- T3 preview on an isolated HTTPS origin created a savings account, renamed checking, corrected openings, posted income/expenses and transfers, and repaid a household expense from savings. A $5 difference blocked completion; the matching statement saved five entries. Reconciled income/opening corrections were blocked until reopening; corrected records then reconciled again.
- Reload preserved service records. Encrypted service export restored into browser storage with identical canonical-state SHA-256, seven bank/card accounts, four account changes, two statements, and one reopen.
- Desktop and 390-pixel CSS layouts inspected. Mobile routes stay visible, reconciliation totals use two columns, and wide tables scroll within containers. Explicit **Update app** activated the waiting worker and retained records.
- With the test Node service stopped (gateway health returned 502), browser mode reopened a statement, saved revision 17, and reloaded the cached app with balances intact and no financial API requests. This tests a cached profile with the upstream unavailable; it does not establish cold-start or other-engine support.
- Native select keys sometimes changed the selection while their acknowledgment timed out; the selected values and committed results were inspected. A preview reconnect interrupted an initial restore attempt; a fresh tab completed the ordinary restore flow. OS file-picker/download UI was not part of this increment’s verification.

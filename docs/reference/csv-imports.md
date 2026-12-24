# Bank and card CSV imports

**Statement account** scopes saved files and the selected review. Account links
from Reconcile open this view directly; the latest file needing review in that
account is selected first. A new upload starts with that account selected. An
account without files opens the upload form; unavailable accounts require a new
selection. **Reconcile this account** returns to the matching statement workflow.

Opening a row review or reopening a decision brings its editor into view. Closing
returns focus to the source row. With no matching movement, the action starts
unselected so the user explicitly chooses a classification. Common skip reasons
are available as buttons, with editable text for other reasons. Staged rows show
the proposed action and “Not saved yet”; finish or cancel an open editor before
saving or discarding the staged group.

[CSV parsing](../../src/shared/csv.ts) supports UTF-8, BOM, comma/semicolon/tab delimiters, quoted fields/newlines, ISO/US/day-first dates with four-digit years, signed amounts, or separate increase/decrease columns. Map the account, date, description, optional transaction ID/currency, and amount convention before saving. A supplied currency column must contain USD. A matching account/header layout reuses the last saved mapping. Limits: 1 MB/500 source rows and 50 reviewed rows per atomic save; the overall snapshot remains bounded at 8 MB.

Saved source files also act as reusable mapping presets. **Reuse a saved mapping**
offers distinct mappings from prior files, with the selected account first.
The fingerprint requires identical ordered header text (including case and empty
columns) and delimiter. Only a mapping from the selected account can load
automatically. To copy a compatible mapping from another account, choose it
under **Other accounts of the same type**. Check signs, date order and the
normalized preview before saving. Saving a file retains its mapping through
normal audited storage, backup and reload. Unsaved column edits are preview
drafts.

The import page includes **Payee & category review rules**, sharing the audited
workspace rules used by document review. Add, edit, enable or disable a literal,
case-insensitive payee phrase and optional payee/category suggestions there.
Rules remain workspace-wide; their income/expense filter does not choose a book
or account. In a row editor, first choose the transaction type and, for a
household-funded business expense, the business. Matching suggestions then show
the explicit target account/book. A category must be active for that transaction
type; unavailable categories are labeled and never applied. Transfers,
reimbursements, invalid, duplicate/conflicting and resolved rows get no posting
suggestions. Multiple matches remain separate choices, without precedence or
automatic application.

**Apply suggestion** updates only payee/category fields that have not been manually
edited in this row editor. It leaves dates, exact movement, fees, business use,
recipient, notes and duplicate reasons intact. Source text remains inspectable.
The normal **Add to review** and **Save reviewed rows** steps are still required;
saving or applying a rule alone never posts a transaction. Rule edits persist
after reload; unsaved row form edits and staged decisions remain session drafts.

[Import history](../../src/shared/imports.ts) preserves original CSV text/checksum, mapping, normalized rows, and audited decisions. Saving a file creates no financial entry. Review rows to link an existing movement, create a supported income/expense/transfer/reimbursement, or skip with a reason. Invalid/unsupported rows remain visible. [Review UI](../../src/web/imports.tsx) includes pagination, original-file download, formula-safe review export, and reopen/correction workflows.

Duplicate rows stay in the needs-review filter and saved-file counts until
explicitly skipped with a reason. Their row editor offers only that skip action;
it cannot link or post the already-used source again. Opening bank imports
prefers an unresolved file, including duplicates, over a completed file. Monthly
review and reconciliation also count these unresolved rows.

**Review suggested rows** groups exact links and confirmed duplicate skips.
An exact link needs a same-day movement of the exact signed amount and a
one-to-one match. Other possible movements or competing statement rows for the
account keep the decision in individual review, including rows outside the
displayed date range. A duplicate skip records the prior file and source row
as its reason. Select each suggestion or choose **Select all shown**, then
**Stage selected rows**. Save the staged decisions together. If the evidence
for a staged duplicate changes, remove that decision and review the row again.

Identical file/account/mapping uploads add nothing. A previously linked transaction ID on the same account is duplicate only when date/amount agree; conflicts remain flagged. Without IDs, equal amounts and dates are suggestions only. Existing matches require the exact account movement and a date within seven days. Matches also require the record date to be on or before the statement row: a later record date can put the movement outside the statement and prevent reconciliation. Later-dated candidates are labeled in review; correct the record date in the ledger or choose another movement before linking. Linking preserves the original posting date, including earlier dates. Saved matches must meet the same date rule during recovery. Creating an additional record despite possible matches requires a reason. Queued matches reserve their movements for other draft rows; removing or replacing a draft releases its claim. Claims are per account and entry, so the bank and card sides can link one transfer without posting twice.

Reviewed postings use the existing financial commands; their account/date/movement must agree exactly with the source row. Source/review metadata and chronology validate on restore; adapters verify source SHA-256 alongside receipt evidence. Retried batches retain operation IDs, stale reviews fail, and storage commits the entire reviewed group atomically. Voiding a linked record returns its row to review. Reopening an import decision releases only its source link; financial records and statement protection remain intact. Ledger details show source history and reconciliation flags pending source rows.

This generic importer does not infer tax classifications or reconstruct marketplace payout components. Refunds, returned payments, loans, inventory/COGS, and non-USD postings remain outside the supported posting choices. Leave unresolved rows pending. Channel adapters follow [the roadmap](../planning/roadmap.md).

## Etsy Payments deposits

In **Import & export → Etsy deposits**, choose the receiving bank account and
open the **Etsy Payments Deposits** CSV. Etsy provides this export from
**Shop Manager → Settings → Options → Download Data**. The file must include
the date, amount, currency, status and bank account ending-digits columns.
Choose the date order that matches the export. Tillpool processes files with up
to 500 rows and 1 MB in the current tab. [Etsy export instructions](https://help.etsy.com/hc/en-us/articles/360000343328-How-to-Download-a-Spreadsheet-of-Your-Sold-Transactions)

For positive USD deposits marked **Sent**, the comparison looks for the exact
amount in saved bank rows dated from the sent date through seven calendar days
later. Multiple candidate rows or deposits competing for one bank row remain
ambiguous. Check the receiving account and bank description even if there is
only one candidate. The comparison links to the saved bank file for normal
review. Opening that file and returning within **Import & export** keeps the
comparison in memory. Reloading clears it. [Etsy deposit CSV format and amount](https://help.etsy.com/hc/en-us/articles/360016389293-How-Is-the-Total-on-My-1099-K-Calculated)

The comparison is read-only. Use Etsy's separate monthly statement to review
the sales, refunds, fees, taxes and reserves behind a deposit. [Etsy monthly statement guidance](https://help.etsy.com/hc/en-us/articles/360016389113-How-to-Calculate-Your-Etsy-Payments-Deposit-Amount)

## Transaction CSV exports

The **Income, expenses, transfers & reimbursements** export selects records by
their actual ledger participation in the chosen book. A household selection
therefore includes owner funding and withdrawals, household-paid business
purchases and repayments, named-owner movements using a tracked household
account, shared expenses funded by or allocated to the household, and shared
expense repayments. A business-paid purchase with personal use also participates
in the household ledger. An owner movement outside tracked household accounts
does not qualify merely because the owner belongs to the household.

The **Book** column retains the record's primary business for purchases,
repayments, transfers, and named-owner movements, even in a household-filtered
export. Purchase gross remains the full payment and net remains its business
share. Other existing gross, fee, and net meanings remain unchanged; these
columns are not signed bank movements or interchangeable expense totals.

Shared expenses retain one **Shared expense allocation** row per selected
allocation book, with that share in both gross/expense and net/allocated. If a
selected book funded the expense but has no allocation, it instead receives one
**Shared expense funding** row: gross/expense and fees are zero, and net/allocated
is the full payment. This represents funding rather than an additional expense.
A funder with its own allocation receives only its allocation row. All-books
exports retain only allocation rows, whose amounts sum to the original expense;
the repeated record ID identifies the shares of one operation. Funding rows do
not add duplicate IDs or full-payment amounts alongside those allocations.
Use detailed ledger postings to inspect the complete funding and repayment sides.

The transaction browser's **Export results**, including an individual linked
record, uses its separate schema: one row per matching operation, all participating
book names, and the full gross/total amount. It does not substitute a selected
allocation for that total. Both exports retain original transaction dates and
label voids; inclusive date filters use the transaction date, not the later void
timestamp. Text cells neutralize spreadsheet formulas and monetary values retain
exact cents. [Synthetic export regressions](../../test/exports.test.ts) cover these
contracts with four business books and household funding.

[Automated cases](../../test/imports.test.ts) cover parsing/signs/currency, duplicates/overlap, matching, card-payment sides, household/business isolation and fees, reimbursements, atomic failure/retry/conflicts, corrections/reopening, corrupted history, source checksums, SQLite/HTTP, encrypted restore, safe CSV export, and 50-row review performance. The original CSV release passed 85 tests. Its T3 browser checks covered preview/mapping, an atomic five-row review (one match, three new records, one skip), unchanged identical reimport, bank/card links to one transfer, duplicate/conflicting IDs, invalid/USD-only rows, source history, and layouts at 1280 and 375 CSS pixels. The hosted example ended at $3,254.60 checking, −$100 card balance, $2,500 household deposits, and $145.40 personal spending. Browser-only posting and reload survived a stopped staging server (HTTPS returned 502), then a −$42.25 statement reconciled to zero difference. Automated tests cover encrypted cross-mode restoration; this CSV release did not repeat its browser file-upload path or establish a Brave-specific support matrix.

Run `npm test -- import-settings imports` for focused synthetic regressions and
`npm run build && node scripts/import-settings-browser-check.mjs` for persisted
rule management, mapping fingerprints/reuse, manual edits, exact reviewed posting,
reload and 1280/320px checks in Chromium/Firefox service and browser-only modes.

When Monthly review opens Imports, rows are filtered to the selected book and
month. The full source and review exports remain available. **Clear review
filters** returns to the account's full statement history.

**Next unresolved row** opens its editor. **Add and review next** stages that
decision and opens the next row without posting either one. Save the reviewed
rows when ready.

Row review shows persisted resolved/total progress; linked, posted and skipped
rows count as resolved. The next-row controls skip staged decisions. Once the
shown rows are resolved, a link offers another file needing review within the
current filters and retains that file's account and identity.

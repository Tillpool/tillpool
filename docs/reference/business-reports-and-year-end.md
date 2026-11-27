# Business reports, loans and accountant packages

Current schema 15 stores these workflows in append-only `financeEvents`. The parent finance
dispatcher admits and replays the same validators and compares generated postings.
Existing ownership snapshots and owner movements remain in `portfolioEvents`.

## Loans between businesses

`business-loan` defines a stable entity ID, name, distinct lender/borrower business
books, explicit bank account in each book, start date, archived flag and notes.
Every edit has a new operation/event ID. Books, bank accounts and start date become
fixed after the first advance, including an advance later voided. Names, notes
and archival status remain editable. Archival blocks advances and permits
repayments. A new agreement is required to change an established route.

`business-loan-advance` is immutable and uses its operation ID as `value.id`. It
contains `loanId`, date, positive decimal principal, both explicit account IDs
matching the definition, and memo. Principal debits a receivable in the lender's
book and credits its bank; the borrower's bank is debited and its payable credited.
Each book balances separately. No transfer is inferred from another transaction.

`business-loan-repayment` adds `advanceId`, nonnegative explicit interest, and a
positive bank total. Principal may be zero for an actual interest-only payment.
Principal plus interest must equal the bank total exactly. Each repayment names
one active advance on the same loan, cannot precede it, and cannot exceed its
remaining principal. To repay multiple advances, enter their separate actual
movements; the current model does not split one bank movement among advances.
There is no inferred interest, scheduled accrual or amortization.

Repayments debit the lender bank once, credit principal receivable and credit
explicit interest income. They debit the borrower principal payable and interest
expense, then credit its bank once. Principal remains outside income/expenses.
Generated accounts use book-prefixed IDs and have no payment type. Generated
entries use `kind: portfolio` and link to their financial operation.

Void every repayment linked to an advance before voiding that advance. This rule
also applies to interest-only payments and to repayments whose principal was
fully settled. `module.validateHistory` verifies the ordering of these voids in
recovery, so a later repayment void cannot conceal an earlier invalid advance
void. The same field, identity, exact-total, reference and chronology validation
runs during admission and recovery. Corrections use the existing Transactions
workflow; source records, original postings and reversal history remain visible.

Shared helpers are `businessFinanceData`, `businessLoanAccounts`,
`advanceOutstanding`, `businessLoanOutstanding` and the exported `module`.
Outstanding helpers return bigint cents and can take an inclusive through date.
They use current void status, consistent with the ledger's reversal behavior.

## Business and owner reports

`BusinessReportsPage` receives `{ state, busy, submit, navigate, route }`. Its
**Performance**, **Owners** and **Loans** views share a business filter. The default
period is **Year to date**; calendar presets, **All dates** and explicitly applied
custom dates are available for performance and owner statements. The selected
view, business and applied dates remain in the URL for reload, sharing and browser
history. Loans include agreements where the selected business is either lender or
borrower. Their balances and history always cover all dates, independently of the
reporting period; the period control is hidden in that view.

Performance leads with whole-business income, expenses and net income. Each
business links to its complete transaction activity for the selected period,
including voided history. Household ownership estimates expand separately, while
missing ownership stays flagged in the primary table. Owners has a dedicated
statement table and links to ownership management. An unavailable business shows
an explanation and a way to show all businesses.

The Loans view provides definition, advance and repayment forms. Open drafts
retain their original businesses, accounts, dates and amounts when switching
views, filters or history within this page; links and reloads do not save drafts.
Choosing a lender that was the borrower clears the incompatible borrower and
account selections. Repayments offer **Use remaining principal**, leaving explicit
interest and the actual bank total for the user to confirm. Selecting an advance
moves an earlier draft date up to its date, but preserves later payment dates.
Fully repaid advances remain available for interest-only payments.

Failed submissions retain drafts and stable financial IDs. A captured loan
definition version prevents a stale editor from overwriting a changed definition
or submitting a movement under an outdated agreement. Forms disable while
submitting, and narrow screens scroll tables while keeping controls in one column.

`businessReports` sums income and expense postings across each business's ledger
accounts. Owner contributions/draws and loan principal do not become profit.
Refund/reversal postings reduce the actual affected income/expense totals.
Each dated entry uses the ownership snapshot effective on that date. Its income
and expenses are allocated separately in exact cents using largest remainders;
ties follow declared owner order. Negative postings use symmetric rounding, so
an original entry and its reversal cancel exactly. Detailed allocations retain
entry, transaction, ownership snapshot, owner and household person IDs.

Only owners linked to household people contribute to the household estimate.
Outside owners remain separate owner records. Missing ownership is explicitly
flagged, with affected amounts unallocated; the book owner label never
implies a share. An initial gap is flagged even if there is no activity. Reports
reflect current owner/person links and current void status; they are ownership
estimates rather than cash distributions or tax allocations.

`ownerStatements` reports contributions, draws, loans received/repaid,
owner-paid expenses and reimbursements in the chosen period. It also carries
opening and closing outstanding owner loans and reimbursements from prior
history. The interface labels household and outside owners separately. Unassigned
household reimbursements without a named owner remain in the ledger and are not
silently attributed to a person. Complete owner activity, including voided rows,
is retained in the package.

## Downloadable year-end package

`YearEndPage` receives the same page props. Choose a calendar year and all books
or one book, then download an uncompressed, standalone POSIX ustar `.tar` archive.
An unavailable book link retains that selection and blocks downloading until the
user explicitly chooses an existing book or all books. It never broadens an
unavailable single-book link into a whole-household package.
The selected book and year remain in the URL.
It opens with standard archive tools; no new archive dependency is required.
`buildYearEndPackage` uses only the supplied state and local Web Crypto hashing.
It performs no document, provider, account or other service calls and does not
change state. Its returned files, evidence, reports, coverage and review items
also support synthetic testing.

The archive contains:

- `README.txt`: scope, revision, accounting/review limitations and extraction use.
- `summary.csv`: existing ledger/cash summary.
- `business-summary.csv`: whole-business totals, household estimates, unallocated
  amounts and missing ownership dates.
- `transactions.csv`: full in-period financial records through
  `transactionRecords`/`transactionsCsv`, including new loan movements and voids.
  Appended income, expense and bank-effect columns use the package's selected
  book scope; the original full payment amounts and participating books remain.
  Voided effects are zero. Signed numeric refund amounts remain spreadsheet
  numbers. Account-effect columns are empty because packages select books,
  rather than an individual payment account.
- `ledger.csv` and `accounts.csv`: existing full posting/account export helpers.
- `ownership.csv`: all snapshots through year end, including earlier effective
  periods; `ownership-allocations.csv` retains each allocated ledger entry.
- `owner-statements.csv` and `owner-activity.csv`: period activity and cumulative
  owner balances, with owner IDs and household person links.
- `business-loans.csv`: agreements, explicit routes and year-end principal owed.
- `evidence-manifest.csv`: original record/source/document IDs, filenames,
  recorded checksums, current inbox/media status, replacement metadata and links.
- `reconciliation.csv`: active statement IDs, coverage through, uncovered months
  and outstanding uncleared entry IDs. Reopened statements do not count.
- `unresolved-review.csv`: missing ownership, statement gaps, pending/conflicting
  or rejected bank rows, new inbox items and missing/retired/deleted evidence.
- `manifest.json`: workspace, scope, year, revision and SHA-256/byte counts for
  every other member. It deliberately excludes its own checksum.

A cross-book transaction appears once and retains all participating book names.
A single-book ledger export contains only that book's postings. Financial record
and ledger exports are complete for the selected period, with no screen limits.
Snapshots effective before the reporting year are retained in ownership exports.

Evidence follows historical intake revisions so later relinking does not erase
an original transaction's source. Original and replacement document identities
and recorded checksums remain distinct. The page supplies its workspace URL for absolute document links, stripping
userinfo, query and fragment so access keys never enter the package. Callers
omitting the optional workspace URL receive relative links. Server links require
the original authenticated service; browser/folder documents link to the inbox
and require their original storage. Embedded receipt references link to their
transaction. The Pages edition uses fragment links for both cases, including server document
references retained by an imported ledger. Opening an evidence link on Pages keeps
the record ID out of the HTTP request. Bank import evidence retains source row IDs, original filename,
batch checksum and current review status. Historical match/post associations
remain attached to their original financial records after reopening or rematching
a row, including across calendar years. The manifest labels superseded
associations **historical record link**, separately from the row's current review
status. Historical links do not restore a current bank match. Undated rows use the import date for
year selection. Outstanding inbox items from prior years retain their document
metadata through the selected year end, with the same book scope as the review list.

Source file bytes are not bundled or read, and their availability/checksums are
not reverified. Preserve original documents and the full recovery backup
separately. Source metadata, configuration, void status and review status reflect
the exported workspace revision, rather than a frozen historical year end.
Reconciliation coverage and unresolved items are review aids, not a completeness
certification. No tax-return, tax-basis, depreciation, filing, tax-allocation or
accrual logic is supplied.

## Verification boundary

Focused synthetic tests cover paired principal/interest postings, exact cents,
multiple advances, invalid totals/references/dates/identity, archival, immutable
history, recovery tampering and void dependencies. Reports cover four businesses,
multiple ownership periods, outside owners, missing shares, shared allocations,
reversals and owner balances across years. Archive tests independently parse TAR
headers and every member checksum, check full cross-book CSV rows, historical
ownership and evidence replacements, reconciliation reopen behavior, and an empty
business workspace. See [browser checks](browser-support.md) for repeatable
scenarios and [hosting checks](local-hosting.md) for deployment verification.

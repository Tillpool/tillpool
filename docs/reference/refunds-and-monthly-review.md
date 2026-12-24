# Refunds and monthly review

**Refunds & returns** records real money returned after an original personal, business or shared expense, or repaid after household/business income. Choose an original transaction, date, amount, account and reason. Transactions link directly to this screen. Original evidence remains attached to its original record, with navigation in both directions. Mistaken entries still use audited voids.

Partial returns cannot exceed the unreturned original amount. Each return divides exact cents across the remaining original allocation using largest remainders and stable ties. Full returns clear every remaining allocation cent. Bank refunds increase cash; card refunds reduce card debt. Income returns reduce recorded income while preserving original processing fees. For an income receipt already allocated to invoices, unlink its allocations first and reallocate the remaining amount afterward; the app does not guess which invoice a return belongs to. Processor-settlement refunds continue using their existing settlement workflow.

Household-funded mixed purchases and shared expenses reduce unpaid reimbursements. If a share has already been reimbursed, its returned portion creates a paired receivable/payable back to that book, shown in return history. **Repay returned share** records the actual bank movement and clears that obligation without another expense. Void returned-share payments before their return, and returns before the original transaction. Financial entries, browsing, CSV export, statement reconciliation and portable recovery retain these relationships. Existing purchase-linked repayments remain separate from returned-share repayments.

Repayment limits follow each original transaction and book's refund-adjusted obligation. Another transaction's unpaid balance cannot cover an overpayment, even when both use the same ledger account. Recovery checks every operation prefix and dated balance, including voids, so a later correction cannot hide an invalid earlier repayment. Returned-share balances are tracked separately for each refund and book.

Generated ledger summaries, including the `Void: ` prefix on reversals, are limited to 200 characters. Full source notes remain in their original records; ordinary summaries that fit the limit retain their labels.

**Monthly review** provides a checklist for each book and calendar month: statements, source documents/imports, transactions/categories and balances/owner activity. Account balances, statement coverage, pending import rows and inbox links support the review. Checklist acknowledgement is manual; the app does not claim that a checkbox establishes accounting correctness or that every account has a monthly statement.

Previous month, Next month and This month buttons provide calendar navigation.
Book/month selections work with links, reload and browser history. The review
checklist stays hidden when a linked book is unavailable; choose a book explicitly
instead of silently switching to the household. The activity
summary uses exact ledger effects for that book and month, including splits,
fees and returns. Voided records contribute zero; opening balances are outside
the bank-change total. Transaction links include voided evidence.

Each bank/card account shows its month-end ledger balance, statement coverage,
and count of active movements in that month that remain uncleared. Statement
coverage and cleared movements are distinct: backdated records can remain
uncleared after a statement was completed. Coverage distinguishes partial
statements, accounts opening after month end, and accounts reconciled from a
midmonth opening. Reopened statements no longer count as coverage. Account
actions open scoped transactions, statement history/reconciliation with the
selected month-end date, or imports for that exact account.

Unresolved imports follow their current row status, including duplicates,
conflicts, invalid rows and links to subsequently voided transactions. Undated
rows use their file's intake date. The overall import action opens an account
that actually has unresolved rows; each account also has its own action. Import
handoffs keep the selected book, account and month. The import page carries the
month end into reconciliation and links back to the same monthly review. Inbox
links show the selected book's current backlog across all dates. Unassigned
items are counted separately with a link to the full inbox.

Checklist progress shows the number of manual acknowledgments. A save conflict
retains entered notes and checks. After refreshing a review changed elsewhere,
the stale editor requires loading the saved checklist before another save.
History labels distinguish checklist saves, closing and reopening.

Save partial progress or acknowledge all four checks and **Close month**. Closing prevents later postings, opening corrections and voids dated within that book/month. A later refund can be recorded in an open later month. **Reopen month** requires a reason and preserves the previous close and checklist history. Reopening a month does not reopen reconciled statements; both protections must be satisfied independently. Checks apply during live entry and restored-history validation, including child operations of source-backed corrections.

An opening correction requires both its previous and replacement opening months to be open in the account's book. This also applies when either balance is zero, including date-only corrections that produce no ledger postings.

Current schema 15 requires the append-only `financeEvents` collection, including when it is empty. Older versions and incomplete current records are rejected. Each accepted command retains its identity for safe retries; reconstructed postings and operation order are checked during recovery.

Automated synthetic coverage includes partial/full/card returns, retained income fees, mixed allocations, four-business shared costs, reimbursed returned shares, reversal dependencies, encrypted round trips, current-format rejection and closed-month protection. See [repeatable browser checks](browser-support.md) for the monthly scenario and its coverage limits.

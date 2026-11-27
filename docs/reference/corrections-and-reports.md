# Corrections and period summaries

Expand an income, expense, or transfer and choose **Void mistaken record**. A reason is required. Original records, entries, and receipt bytes remain; the [shared ledger](../../src/shared/domain.ts) adds matching entries with debit/credit sides reversed. Re-enter corrected details through the ordinary form. Use this for recording mistakes; record actual refunds and returned payments through [Refunds & returns](refunds-and-monthly-review.md).

The confirmation identifies the date, amount, transaction type and payment
accounts. Business income and settlements show gross amounts; household income
shows the full deposit received. Common reasons can be selected without typing.
Completed statements block the action immediately and link to the protecting accounts in
Reconcile; reopen those statements before returning to the correction.

If a void is already recorded when refreshed, the dialog shows its saved reason
and audit date. **Close** returns to the current page; ordinary income and expense
records also offer **Prepare corrected entry**. This covers a lost success response
or a correction recorded in another tab, without repeating the void or posting a
replacement automatically.

A purchase with active repayments cannot be voided. Its details expose each repayment separately: void only mistaken repayments first. A repayment reversal restores the household amount owed and both account balances. Retry IDs and revision checks apply to corrections. Voids cannot themselves be voided; a new record can replace a mistaken void. The client supplies the UTC audit timestamp. Closed months must be reopened before changing their financial activity.

Live commands and recovery use the same financial-target eligibility rules.
Account creation, opening-balance changes and other nonfinancial changes cannot
be voided, even if they have balanced ledger postings or a completed statement.
Use the account opening workflow to correct an opening balance, reopening its
completed statements first.

Reversals use the **original transaction date**, so a later correction restates that original period. Date filters are inclusive. Income, expenses including withheld fees, and their difference use entries within the period; checking, card, and household debt use all entries through the end date. Purchase rows show debt through that same end date; repayment actions use the current outstanding amount. Missing dates mean an open-ended range. Voided rows retain their original amounts and status for inspection; their entries net to zero in summaries.

Overview presents three period totals, a compact book-balance list, the inbox,
current due/overdue items and one recent-activity list. **All books** includes
both household and business income/expenses, using every income/expense ledger
account, with refunds and reversals included. Transfers and repayments do not
inflate these totals. **What’s included?** explains deposit-based household income
and why the difference is not the bank-balance change.

The Book and Period selectors apply immediately. Choose **Custom dates** to show
the date fields and **Apply dates**; an invalid range preserves the inputs and
previously applied report. Back, Forward and reload restore applied selections.
Recent activity shows six transactions, most recently saved first, including
repayments, transfers, refunds and voided records. Each opens full transaction
details; **View all transactions** retains the book/date scope and saved order.
Book names open their filtered transactions. **Record repayment** and retained
repayment links live in purchase transaction details. Display limits do not
affect financial totals, counts or exports.

Book balances accumulate through the period end. Current due/overdue counts use
today and the selected books, independently of report dates. The inbox explicitly
covers all books; its Secretary action retains a default one-hour allowance,
with timing choices disclosed under **Change**. On narrow screens the inbox and
attention items precede the book list. Storage usage remains in a compact footer
link; detailed planning and storage controls live on their dedicated pages.

**Export summary** creates a USD CSV for the applied dates and selected books using the [same calculations](../../src/shared/reports.ts). Labels are quoted and spreadsheet formula prefixes neutralized. Bank/card totals include all accounts in each book. The summary includes cleared and uncleared activity; it is not limited to [completed statements](accounts-and-reconciliation.md) or a filing package.

[Current schema and opening/transfer behavior](transfers-and-openings.md). [Current-format checks](../../test/current-format.test.ts), [correction cases](../../test/corrections.test.ts), and [report cases](../../test/reports.test.ts) define the validated history and summary rules.

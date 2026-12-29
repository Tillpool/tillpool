# Transfers and opening balances

**Record a transfer** supports the movements below. Amounts use exact cents; each entry balances within one book. Income, expenses, and purchase-linked repayment balances remain unchanged. [Implementation](../../src/shared/domain.ts), [invariant tests](../../test/transfers.test.ts).

| Movement | Route | Book treatment |
| --- | --- | --- |
| Owner funding | Household checking → selected business checking | Business owner equity increases; household equity decreases |
| Owner withdrawal | Selected business checking → household checking | Business owner draw; household equity increases |
| Credit-card payment | A book’s checking → that same book’s card | Checking and card debt decrease equally |
| Between bank accounts | Two different bank accounts in one book | Balances move without income or expenses |

In **Accounts**, each card offers **Pay card** and each bank offers **Move money**.
These links select the exact named account and book. Transfer links retain the
book, movement and relevant account through reload, sharing and browser history;
amounts and notes are entered in the form. An incompatible or unavailable linked
book/account opens a chooser before the transfer form. Choose a valid book or
compatible account, or explicitly choose accounts manually for the selected book.
Owner movements require a business book; an incompatible household link cannot
silently switch to another business. Changing the book or movement preserves
compatible account choices and replaces incompatible ones.

Check the recorded balances through the transfer date and **After this transfer**
for both accounts before saving. The preview flags a negative source balance and
labels any overpayment as a card credit. Use a date on or after both accounts
opened. The preview uses recorded entries and excludes forecast estimates.

For card payments, **Use recorded card balance** fills the positive balance
through the selected date using exact cents. Review it against the amount
actually paid; it may differ from the statement. It does not submit the transfer.
For bank transfers, changing the source to the current destination swaps the two
accounts. A book with only one bank account provides a direct link to Accounts
and blocks saving until two different accounts are selected. Household-only
workspaces disable owner movements and link to business management in Workspace.

Repay a household-funded purchase from its expense details. General owner funding does not clear that purchase’s outstanding amount. Card interest and fees use separate expense records. [Named accounts, same-book bank transfers, opening corrections, and reconciliation](accounts-and-reconciliation.md) are implemented. [Business loans](business-reports-and-year-end.md) provide paired advances and principal/interest repayments between businesses; general direct business-to-business transfers are not part of this form.

Transfers have their own ledger table, share book/date filters, and expose postings and notes when expanded. [Voids](corrections-and-reports.md) retain the original transfer and reverse its effects on the original date. A draft keeps its operation ID across retries; stale writes fail.

Workspace creation accepts an opening date and bank/card balances for the household and each business. Use balances before that day’s first tracked activity. Zero balances create no entries; positive card amounts mean debt. Opening entries offset equity and do not create income or expenses. Accounts now supports individual dates, signed balances, and audited corrections. Movements earlier than their account’s effective opening trigger a review notice.

The transfer increment introduced record schema 4. [Current schema and account-reference rules](accounts-and-reconciliation.md).

October 13 verification: 48 automated tests pass. VM-managed Chromium on an isolated HTTPS origin created six openings, saved all three movement types, paid household and business cards, voided a withdrawal, checked book/period filters and downloaded CSV totals, and reloaded saved service records. An encrypted service backup restored into browser mode with matching displayed balances and record counts. The browser transport then closed: transfer-specific offline saves, final layout inspection, and worker update activation remain unverified in the browser; automated worker coverage still passes. No dependencies were added.

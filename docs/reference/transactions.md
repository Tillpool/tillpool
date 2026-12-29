# Browsing transactions

**Transactions** stays in everyday navigation beside Overview, Inbox and Accounts.
It combines
business and household expenses, income, transfers, repayments, shared expenses,
owner movements and marketplace settlements. Each financial operation appears
once, including operations that post to several books. Opening balances and
opening corrections remain in **Accounts**.

Search, book and transaction type are immediately visible. Expand **More filters**
for account, category, status, inclusive dates and sorting. Applied advanced
filters appear as removable labels, with an applied count beside **More filters**.
The full controls stay collapsed until opened. Removing one label preserves the
other filters and text search; removing the date label also clears unapplied date
inputs and their error. Removing the status filter restores active records, and
removing sorting restores newest first.
Date presets provide pointer-friendly shortcuts. Active records are shown by
default; select **Voided records** or **All records** to inspect corrections.
Search matches descriptions, memos, references, IDs, book names and account names.
Owner movement descriptions include the current portfolio owner name and readable
movement kind. Names remain searchable and export with the row after the owner is
archived; the movement ID and owner reference ID remain stable.
Sort by transaction date, numeric amount, description or save order. Results are
displayed 50 at a time; **Show 50 more** reveals more without changing filters.
The button shows the actual remaining count when fewer than 50 remain.

**Record expense** and **Record income** are available beside **Export results**.
They retain the selected book and start a fresh entry, leaving browse dates,
categories and account filters out of the entry. An unavailable book still needs
explicit resolution in the entry chooser; **All books** uses the usual entry
preference. With no financial records, the page keeps the book selector and
offers bank import and document-inbox links, omitting unused search controls and
zero totals. A filtered search with no matches instead offers **Reset filters**
directly in its empty state.

Account and book filters use original ledger postings. A household-funded business
purchase is visible in both affected books, but is still one payment. A repayment
is its own operation. Amounts show full purchase totals, gross business income,
gross marketplace receipts or the transferred amount, rather than a sum of
income/expense effects. Transfers and repayments must not be added to expense
totals. Expand a row for allocation and fee details, postings, correction history,
attached receipts, CSV evidence and linked inbox documents.

Expand a debt payment to check its principal, interest and fees. **View debt**
opens the loan at the transaction date, including archived loans. This link is
also available for debt openings and draws. Purchase repayments link back to
the expense, and repayments of returned shares link back to the refund.

When the results area is 760 CSS pixels wide or narrower, rows stack into a
vertical list with the date,
description, book/account, category and labeled full amount. Account-scoped views
also label their signed account or card-debt change. The same row disclosure and
details work in both layouts; table roles and column headers remain available to
assistive technology. This also applies when a sidebar narrows the results area
in a wider window. Desktop descriptions and categories wrap so long names do
not push amounts out of view. Voided rows retain a single shaded background with
only their original full amount struck through.

**Filtered totals** uses actual ledger postings for every matching record,
including results beyond the current display limit. It shows income after
returns, expenses after refunds, their difference, and net bank change. Fees and
business/personal splits follow the selected book. Transfers, principal and
repayments do not become expenses. With all books selected, transfers between
included bank accounts cancel. Card purchases affect expenses immediately;
payments affect bank cash when those payment records match the filters.
No-match views omit the zero summary so the empty-state recovery controls remain
close to the filters.

The totals heading aligns with the amounts. At narrow phone widths, totals use
one column so ordinary currency amounts retain their cents on the same line.

Selecting an account replaces net bank change with **Account change** or
**Card debt change**, and adds signed changes beside each full payment amount.
Positive bank changes mean money in; positive card changes add debt. The account
change includes that account's matching postings even when a different book is
selected, such as a household account funding a business expense. These changes
are not balances. Voided records retain their full original amounts but
contribute zero to all current effects. Opening balances remain in Accounts.

Shared expense and mixed business purchase category filters match individual
allocation categories. A purchase's business portion uses its selected business
category; a personal portion uses **Other personal expense** in the household,
under either funding route. Fully business purchases have no household expense
category, even when paid by the household. Budget activity and filtered exports
therefore include the same categorized source payments as budget spending. With a
book selected, only that book's allocation category matches: funding another
book's expense does not assign its category to the funding book. **All books**
matches any allocation. Category choices follow the selected book and preserve
category names containing literal ` · ` separators. Other transaction category
matching is unchanged. Rows and CSV retain the combined category display and full
payment amount, even when only one allocation matches; filtering never splits a
payment into duplicate financial rows. Allocation categories are derived browse
metadata and require no changes to stored financial records.
Category matching selects a whole transaction: filtered totals include its other
allocations within the selected books. The summary states this when a category
filter is active.

**Accounts → Transactions** opens the account's history. Overview offers
**Transactions** and **View all transactions** with the current book/date
range. The latter opens the most recently saved records first. Expanded rows link to each affected payment account. Secretary task reports
can link directly to an individual record, including a voided record.
Expanded rows also offer **Open transaction link**, which includes all activity
statuses and preserves the selected book/account so the record remains visible
after a correction with its account context. If filters hide a
linked record, **Clear filters and view transaction** restores it without losing
the record link. Unavailable records, books and accounts are identified explicitly
instead of silently appearing as an unfiltered selection.

Applied filters, sorting and individual record links live in URL query parameters
and work with reload, sharing, and browser history in both service and browser-only
builds. Free-text search stays out of links. **Reset filters** clears the scope and
search. **Clear search** removes only the text query, preserving other filters.
**Export results** downloads every matching row in the chosen order,
including rows beyond the current display limit. Spreadsheet formulas in text
cells are neutralized; signed numeric amounts, including refunds, remain numbers.
The original eleven columns retain their order. Additional columns contain the
readable effect book scope, income/expense effects, net bank change, and selected
account identity/change. Selected account columns are empty without an account
filter. Each effect follows the same rules as the on-screen totals.
This export is a browsing report; encrypted backups remain
the recovery format.

The shared index/filter/export cases cover multiple books, exact account routes,
partial repayments, void history, inclusive dates, numeric sorting, shared costs,
owner movements, settlements and CSV formula handling. Route tests cover portable
links, credential fragments and unsupported parameters.

Purchase details show the current amount still owed to the household and a
**Record repayment** action when positive. Each retained repayment links to its
own transaction, including voided repayments; repayments link back to the source
expense. These actions are available from Overview’s book and recent-activity
links as well as the full transaction browser.

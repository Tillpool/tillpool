# Budgets and recurring tracking

These workflows use schema 15 append-only `financeEvents`. They store planning
definitions and confirmed links. They create no ledger entries, payment accounts,
reservations, transfers or external calls. Original events remain inspectable
after edits and unlinking. The existing workspace recurring template schema is
unchanged.

## Planning views and drafts

Budgets separates **Category budgets**, **Annual bills**, and **Income target**.
Each view retains its book and month in its URL, page links and browser history.
Previous/next month buttons and **This month** reduce calendar typing; unavailable
book links retain their requested scope and show **Unavailable book**. Plans,
totals and matching actions stay unavailable until a book is explicitly selected;
**Show household plans** is an explicit alternative. Switching budget sections or
months does not silently replace that missing book. Payment tracking uses the
same month controls and follows Back/Forward without retaining an old filter value.

Only one planning editor opens at a time. Switching views, books or months keeps
its inputs and provides **Return to draft** in the original context. New/edit
buttons remain disabled until that draft is saved or cancelled. Selecting an
unavailable book also keeps the editor mounted but hidden, preserving its unsaved
inputs until **Return to draft** is selected. Leaving the page
or reloading does not persist unsaved drafts. Opening or returning to an editor
focuses its heading. New target amounts begin blank; saved zero values remain
explicit. Failed saves retain the inputs and command identity for retry. A
refreshed definition or recurring template blocks a stale editor save.

## Monthly category budgets

Each budget belongs to one household or business book and one exact expense
category. It defines a monthly target in integer cents, an explicit start month,
notes, archive status, and one rollover policy:

- **Reset each month**: the month starts with its monthly target.
- **Carry surplus only**: a positive remaining amount carries into the next month;
  overspending resets to zero before adding the next target.
- **Carry surplus and overspending**: the complete signed remainder carries.

For example, a $1.00 target with $1.03 January spending gives February $0.97 under
signed rollover and $1.00 under the other policies. Rollover starts at the start
month. Editing a definition recalculates its plan from that month; it does not
rewrite actual transactions. A book/category may have only one active budget.
Archived definitions remain viewable with the archived filter and can be edited.

Actual spending uses expense transaction records to identify categories, then
sums signed expense-account postings in the selected book and month. It never
uses a full shared transaction total for every book. Shared categories come from
`categoryAllocations`, rather than splitting a display label. Split purchases
use each book's actual expense posting. Later refunds are negative expenses:
expense credits reduce the refund month's spending, including the correct shared
allocation. Void sources and reversal entries are excluded together. Repayments,
transfers, and income fees are not category expense operations.

`categorySpend(state, bookId, category, month, records?)` is the public refund-aware
helper. Its optional record list supports focused synthetic extension fixtures.
`budgetMonth` returns target, carry, available, spend and remaining as `bigint`.
The category overview shows target plus rollover, spending and remaining amounts
for active budgets that have started by the selected month. Archived and future
plans remain inspectable without entering those totals. A separate warning shows
the number and combined shortfall of overspent categories, even if other
categories have a surplus. These totals cover budgeted categories only, not all
book spending or reserved cash. Rows show target and rollover separately under
the available amount; saved notes expand on demand. The complete expense browser
is linked for the selected book and month.

The budget editor offers a category chooser for configured and previously used
categories, alongside custom text entry. Selected books and months on Budgets and
Payment tracking remain in their URLs for sharing, reload and browser history.
The activity action navigates to the transaction page with the book, category,
month, expense type and `activity: "all"`, retaining access to voided evidence.

## Funding and income targets

An annual funding definition contains a book, purpose, year, annual target, and
exactly twelve monthly funding amounts. All amounts are integer cents and the
monthly amounts must sum exactly to the annual target. **Split evenly across the year**
divides by twelve and assigns leftover pennies to the earliest months. Users can
edit individual months, including zero funding months. The **Annual bills** editor
starts with a blank annual amount and offers **Split evenly across the year**.
A live exact-cent check reports the remaining amount or excess; saving is disabled
until all twelve months match the target. Monthly customization expands on demand
and labels each month by name. Changing the annual amount requires splitting again
or revising the custom schedule; it does not silently overwrite that schedule.
The page shows the annual target, selected month's planned funding and cumulative
planned funding.

Monthly funding is a plan, not a record of savings or a payment. No actual-funded
balance is claimed. A smoothing definition similarly records a monthly income
target from a start month and a desired buffer amount. The target and actual
income use gross amounts in business books and deposits received in the household
book. Only one active smoothing target is allowed in each book. Actual income is
the signed income-account impact of active income and settlement records in that book and
month; opening balances and owner transfers are excluded. The difference is
actual minus target. A buffer target does not earmark real cash. The linked monthly activity includes
all transaction types so income settlements and returns remain discoverable.

## Recurring occurrences and renewal metadata

`recurring-metadata` events use the existing template's stable ID and append
renewal date, cancel-by date, an optional expected amount override, and notes.
Dates may be empty; when both are set, cancel-by must precede or equal renewal.
The override supplies the expected amount on Recurring payments and fills the
prepared income or expense. Clearing it restores the template amount for new
occurrences. Editing the template still edits its base amount.
The page displays reached cancellation deadlines. There are no notifications,
background timers or automatic cancellations.

A confirmed `recurring-link` references one template, scheduled due date, and
saved real transaction. Its stable ID is independent of its event operation ID.
The occurrence captures its expected amount when first matched. Later amount,
renewal, schedule, payee, or account edits do not rewrite already confirmed
matches or their original expectations. The calendar, forecast and prepared
entry keep that captured amount for an occurrence released by a void or unlink.
Existing occurrences remain visible in
their due month even when a template moves its next date or becomes paused or
cancelled. New occurrences require an active template and a due date generated
from its current next date and frequency, using the existing calendar clamping.

Use **Match payment** on a recurring item to open Payment tracking for its due
month. Review the saved transaction before confirming. The item then shows the
matched date and amount and offers **Review match**. Advance the next date under
**Schedule & status** when ready. For consecutive matches the advance button
shows the first unmatched date. It never skips an unmatched installment.
When no later date fits in the supported calendar, edit or pause the schedule.
Matching leaves the saved schedule unchanged.

Candidates must meet all these conditions.

- The same book and payment account, with positive actual payment impact in the
  expected cash direction.
- An expense for a bill, an income or settlement for expected income, or an
  eligible [household debt payment](debts-and-net-worth.md) for **Other bill**.
- The same payee or payer after trimming, collapsing whitespace and ignoring
  case. For a debt payment, the payee must match the lender or the debt name.
- A transaction date within fourteen calendar days either side of the due date.
- A nonvoided source with positive gross/total amount, unused by another matched
  occurrence.

Amounts can differ, since utility bills and renewal prices change. Matching is
always explicitly confirmed. Candidates are suggestions; identical nearby bills
still require the user's choice. Whole transactions are allocated once, with no
partial splits across occurrences. Shared transactions can match only when the
selected book's payment account actually paid the bill. Refunds are excluded
from bill candidates.

For loan installments, select the household bank used for the payment. Check
the debt name, date, principal, interest, fees and total before confirming,
especially when a lender handles several loans. The actual amount is the whole
bank payment. Draws, opening balances and ordinary repayments are ineligible.

The table shows expected, actual transaction **gross / total**, and actual minus
expected. This basis is explicit: income fees can make the actual bank deposit
smaller than the displayed gross amount. Matching never posts duplicate cash.
Unlink clears the transaction reference in a new event and releases it for
another occurrence. Relinking keeps the original template, due date and expected
amount. A voided source becomes unmatched automatically and remains accessible
through “View source transaction,” which opens `activity: "all"`. It can be
cleared or replaced with another eligible transaction. The management action
links to existing recurring template management. Matching rules expand on demand.
An occurrence without eligible candidates explains the requirements and links to
its account's complete activity instead of displaying an empty chooser and an
unusable confirmation button. Renewal drafts remain attached to their original
book/month when navigating between contexts.

## Validation and verification boundary

All fields, references, exact totals, schedule dates, duplicate occurrence keys,
and active transaction allocations are validated during admission and replay.
Recovery uses the same prefix validation, so a later transaction cannot be
attached to an earlier link. Nonfinancial definitions use stable entity IDs;
every edit appends a new operation ID. Definitions do not participate in module
financial records; `module.records` always returns an empty list and never calls
the transaction registry recursively.

Editors keep failed drafts and command identities, and block saving definitions
changed since the editor opened. Candidate selections become stale when their
template, metadata, occurrence or source eligibility changes; users must review
and select again.
Revision checks and admission validation remain authoritative for other races.

Focused synthetic tests cover zero-business and four-business workspaces,
overspending, exact pennies, shared category scope, refund signs/dates,
annual schedules, gross income, duplicate allocation, release/relink, source
voids, amount changes and strict recovery. The planning simplification follow-up
adds URL round-trip checks and isolated
Chromium browser coverage. See [browser support](browser-support.md) for
repeatable checks and their current coverage boundary.

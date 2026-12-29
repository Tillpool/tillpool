# Attention, calendar and completeness

**Needs attention & calendar** collects current unresolved import batches, new
inbox items, overdue invoices, due recurring schedules, reached renewal and
cancellation deadlines, and bank/card statement coverage through the last full
month. Open it from Overview or All tools. By default the review date follows
local midnight, including when you change books. Selecting a date pins the review
to that day until you choose **Use today**. The book and any pinned date survive
reload, shared links and browser navigation. Unavailable books require explicit selection.
Unassigned inbox items appear only in All books. Filters change the visible list,
not the total count or stored records. Resolve tasks at their linked source;
viewing the queue never acknowledges a task or posts money.
Import tasks open the named saved file within its account, and invoice tasks and
calendar entries open the selected invoice, even when other records share the book.

The review date affects deadlines. Current statuses, links and definitions apply;
this is not a replay of past configurations. An unmatched recurring occurrence
is a request to review, not proof of nonpayment. The queue skips consecutive
confirmed dates when looking for the first unmatched payment. When that payment
is due, **Review** opens its month in Payment tracking. Until then, a matched
schedule whose saved date has arrived links to the recurring item for a date
update. That reminder carries no amount due.

Voiding a matched payment can leave an old link after the schedule has moved
on or been paused. From the original due date onward, the queue links to that
month so you can inspect the source and replace or clear its link. A correction
does not move the schedule back or insert past bills into the forecast.

Statement coverage does
not establish that all accounts exist or all movements are cleared. The setup
checklist links to people/books, accounts/openings, schedules, monthly review and
independent backup. It reports configured records, without claiming completeness.

[Support forecast](support-forecast.md) adds **Review household plan** for
each date explicitly selected on an open benefit record. The household queue
shows it when due and links to Benefits. Same-day reviews share one item.
The calendar and its export use a neutral title without program, recipient
or amount. Moving or clearing the date, or closing the record, updates the
reminder on the next save. No reminder triggers a payment or application.

## Calendar export

Choose a 30-, 90- or 366-day inclusive window. The calendar includes active
recurring bills and income, outstanding invoice receipts, renewals and cancel-by
deadlines. Expected amount overrides use Payment tracking definitions. Confirmed
matches skip their scheduled dates, including consecutive paid installments
before the window. Voiding a source releases its match. If the first unmatched
date precedes the window, review the schedule in the queue before expecting
later dates. The calendar excludes paid or cancelled invoices and paused or
cancelled schedules.
Calendar recurrence follows the existing month-end clamping contract. Card-funded
bills appear here even though they do not enter the bank cash forecast.

Export downloads an RFC 5545 `.ics` file with all-day events and stable,
dataset-scoped identifiers. It is a standalone calendar without a scheduling
method or organizer. One-day advance display reminders are optional and
depend on the receiving calendar. Tillpool does not send background notifications
or create automatic calendar subscriptions. Reimport and removal of stale events
depend on the receiving app. Files contain financial event names and should only
be imported into an intended calendar. Export is explicit and does not contact
an external service. Windows crossing the supported date boundary are rejected.

## Monthly comparisons

Monthly review compares income and expenses to the preceding calendar month.
Category differences support financial dates before 1900 independently of budget
definition limits. An unavailable preceding calendar month remains labelled
unavailable rather than zero activity. Category differences sort by absolute change and link to each month's source
activity. Totals use ledger income/expense effects; category rows use scoped,
refund-aware purchase categories and do not assign processor fees to categories.
Voids and shared allocations retain their existing reporting semantics. No
anomaly threshold or financial advice is inferred. Missing records and partial
current months can change the comparison. All categories remain available.

Synthetic selector and calendar tests cover exact cents, matches/voids, renewal
metadata, book isolation, boundary dates, UTF-8 folding, escaped event text,
opt-in alarms and route round trips. Browser verification is recorded in the
[testing matrix](testing-matrix.md).

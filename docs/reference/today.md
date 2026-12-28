# Today summary

Overview keeps its existing financial snapshot and report period. The Today
section above it uses the current local calendar date and selected book, including
All books. Changing its book also changes the Overview book filter; report dates
remain unchanged.

An open Overview updates at local midnight and when the window regains focus or
the tab becomes visible. Scheduling uses local calendar midnight, including
23/25-hour daylight-saving days. The selected report period and unfinished inbox
capture stay intact. This updates date-based summaries from the records already
loaded; use **Refresh records** to load changes saved in another tab or device.
Income and expense drafts retain their entered dates.

A [support forecast](support-forecast.md) review uses a neutral title in Today.
The review opens Benefits. Hypothetical forecast changes do not affect Today's
bank projections.

The upcoming window includes today and the following six calendar dates. The
summary shows the first five planned calendar events and first three attention
tasks, with links to the full review queue and calendar. The shared calendar omits
matched recurring occurrences and does not invent overdue catch-up payments.
Unmatched occurrences do not prove nonpayment. No summary action creates financial
records.

Bank balances use recorded postings through today, including opening balances
that have taken effect. These are not live bank balances. Account projections use
the base scenario and assigned events after today through the window's last day;
today's recorded postings are already in starting balances. Negative account lows
are shown independently, so another account or book cannot hide a shortfall.
These are daily net lows, rather than intraday cash guarantees.

Invoice and manual estimates without bank destinations are not assigned to an
account. Their counts, and counts of due-today or overdue assumptions excluded
from the projection, appear beside the affected book's bank accounts. Counts may
repeat across accounts in the same book; they are not additional events. Card
purchases can appear on the calendar without reducing bank cash. Forecasts do not
establish completeness or affordability.

Unresolved import counts use current import decisions, including duplicates and
rows needing review, for both bank and card accounts. Counts are not restricted
to the report period. Book balances retain their report end date, or show their
latest recorded date for an unbounded period, alongside current unresolved import
counts and a coverage link.

Today omits an account's import line when it has no unresolved rows. The summary
still reports when there are no unresolved imports across the whole scope and
keeps **Review coverage and pending work** available. Positive account counts
and whole-scope bank/card counts retain their distinct meanings.

Overview derives its Today summary once per financial state, local date and book.
Import counts use indexed saved decisions and active entries, without classifying
every duplicate again. Skips and active linked/posted entries are resolved;
reopened rows, invalid rows, duplicates, conflicts and voided links remain
unresolved. These same counts feed the attention queue and import file navigation;
the row reviewer retains its full duplicate and posting validation.

Future opening dates and missing bank accounts have explicit setup messages.
Loading summaries do not show empty success states. A seven-day window extending
past the supported calendar is reported as unavailable instead of silently
shortening it.

Focused synthetic coverage: `npm test -- today-summary attention forecast`.
`node scripts/today-clock-browser-check.mjs` checks local rollover, wake/focus,
clock corrections, retained report/input and 1280/320px layouts using disposable
records and simulated browser clocks in both supported engines and web editions.
It does not change the host clock. The everyday workflow also checks entry,
navigation and recovery.

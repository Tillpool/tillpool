# Ownership, shared expenses, receivables and cash planning

`src/web/portfolio.tsx` exports `OwnershipPage`, `SharedExpensesPage`,
`ReceivablesPage`, `ForecastPage`, and the `PortfolioPageProps` type. Each page takes
`{ state: State, busy: boolean, submit: (c: Submission) => Promise<boolean>, correct?: (id: string) => void }`.
Receivables additionally takes `route` and `navigate` for persistent book/status filters
and source transaction links. The main application mounts each page from navigation and owns authenticated
household access, revision-checked command persistence, global errors, and the
correction workflow. Importing the pages loads planning and portfolio CSS.
There are no external owner logins and no generated default financial records.

## Records and corrections

Owners map optionally to a household person; an outside co-owner is a name record
only. Dated ownership snapshots must total 100% and remain append-only. Tax
classification is a user-supplied label. Owner capital, loan, and reimbursement
balances use the actual ledger through today. Owner-paid expenses outside tracked
accounts create reimbursement debt; use shared expenses for tracked household
payments. A paired household bank is offered only for a household-person owner.

Shared expenses support bank/card payers and explicit dollar splits or percentage
splits calculated with the core largest-remainder allocator. Every cent must be
allocated. Saved percentage templates can be edited, archived, and restored.
Repayments select a bank in each of the two books and reduce the beneficiary's
outstanding share without recording another expense. Histories retain voided
records and use core outstanding calculations. Void dependent repayments first.

Invoice configuration can be edited or cancelled subject to core restrictions.
Payment links allocate existing income or settlement gross receipts; available
source choices subtract prior links. Each choice includes its destination account
and a short record ID; a selected receipt exposes its full ID and source link.
Payment history also links to the original transaction, including voided sources. Links never post new cash. Voiding a linked
receipt reopens the invoice balance. **Remove payment link** in Payment history
corrects a mistaken allocation without voiding the receipt. It records a reason
in correction history, reopens the invoice balance, and frees that amount for
another invoice. Reconciled bank entries remain intact. Removed links stay visible
in history and no longer reduce invoice balances or available receipts.
Settlement entry requires acknowledgement
that gross, refunds, fees, reserves held/released, and net match the processor
statement and bank deposit. The core verifies the equation and reserve balance.
Financial records use the command ID as their record ID, remain immutable, and
expose `correct` for void/replacement. Config writes use a separate operation UUID.
Forms retain drafts and command identities on failed submissions, catch errors,
and use a synchronous submission lock in addition to disabled controls.

## Invoice collection review

Invoices & settlements shows current amounts still to collect, past due, and due
from today through the next 30 calendar days, for all business books or one selected
business. Selecting a summary filters the invoice list. Search matches customer,
reference, or notes; status filters include unpaid, overdue, due soon, part paid,
paid, and cancelled. The part-paid filter also includes partially paid overdue
invoices. Unpaid invoices sort by due date before paid and cancelled records.
Summary amounts follow the business selector independently of invoice search/status
filters. Dates and counts are derived by `invoiceReview` in `src/shared/receivables.ts`;
amounts remain exact cents and use the core outstanding calculation. Overview uses
the same overdue count.

These are current configuration balances after all active linked receipts, including
receipts recorded for future dates, consistent with the forecast contract below.
The review date determines due status, not a historical replay of payments. Due
today is separate from overdue; paid and cancelled invoices do not contribute to
unpaid totals.

Linking a payment brings the form into view and moves keyboard focus to its invoice
context. Only active receipts in that invoice's business with an unallocated amount
are offered. Selecting one suggests the smaller of that amount and the invoice's
remaining balance; the user can change it before explicitly linking. With no eligible
receipts, the form explains the next step and disables submission. Cancelling returns
focus to the invoice action. Expand Payment history to see linked amounts and source
dates, payer names, references, and void status. Linking never posts another deposit.

## Forecast contract

[Support forecast](support-forecast.md) uses the same household baseline for
multi-year comparisons. Its additional costs, benefits and reserves remain
separate from this forecast, goals, transfers and purchase previews.

New manual forecast events default to the day after the forecast's `asOf` date,
inside the projected period. The date can be changed before saving.

`forecast(state, { asOf, days, scenario, exclude? })` is pure and uses bigint cents.
It returns per-book starting/end cash, low cash and date, reserved and available
cash, dated points, included events, an overdue list, and separate household and
business totals. `days` is bounded by the core horizon validator; the UI offers
30/90/365. Horizons extending beyond December 31, 9999 are rejected; recurring
expansion stops at the last supported date. The period starts strictly after `asOf` and includes its ending date.
The date and horizon controls retain the last valid preview and show a correction
message when a proposed range exceeds that boundary.
Opening and recorded bank postings through `asOf` form starting cash. Future-dated
recorded bank postings (including reversal postings) are scheduled actual bank
movements exactly once. Loans and owner movements enter through ledger postings;
there is no automatic forecast of loans, owner funding, distributions, or ownership
percentages. Credit cards, new card purchases, processor reserves, and owner
receivables are not bank cash. Bank-funded recurring/manual outflows may represent
card payments.

Expected sources are open invoice outstanding amounts, active bank-funded recurring
templates, and active manual events in the base or selected scenario. Optimistic
and conservative add their own events to base; there are no assumed growth rates.
Invoice payment links reduce outstanding even when their actual receipt is dated
in the future; that receipt's bank posting is included on its recorded date.

Overdue/due-as-of invoices and manual events appear separately and do not enter
future cash. Starting at the recurring next date, the forecast skips consecutive
confirmed payments. If the first unmatched date falls on or before `asOf`, the
forecast lists it once and stops expanding that schedule until it is reviewed.
Future occurrences step with existing `nextOccurrence`, including its month-end
clamping semantics (January 31 → February 28 → March 28), bounded by the horizon.
Paused/cancelled and card-funded recurring templates do not enter cash estimates.
Expected-amount overrides from Payment tracking apply to new recurring estimates.
An occurrence previously matched keeps its original expected amount if the
source is voided or unlinked and the date remains on the schedule.
An explicitly confirmed match omits that due occurrence; its recorded bank posting
still enters on its actual date. Voiding the matched source releases the occurrence.

Sources cannot be reliably deduplicated by names or amounts. The source-review
controls let the user omit `invoice:<id>`, `manual:<id>`, or `recurring:<id>`;
a recurring omission applies to the whole template. Recorded ledger sources are
always included. These choices are preview-local and must be reviewed when the
same receipt appears as an invoice, manual event, recurring income, or scheduled
actual receipt. No hidden matching or automatic catch-up is performed.

Goals are persistent configuration, not transfers. Only each active goal's current
`reserved` amount is subtracted once from bank cash for available cash. Target
amounts do not become saved cash. Earmarks persist past target dates until edited;
annual-bill and tax labels carry no default amounts, rates, or legal assumptions.
Archiving retains history and removes the earmark from available-cash calculations;
restoring reinstates it. All active goals are current configuration even when
viewing an earlier `asOf`; this is a forward planning tool, not a historical
configuration replay. Low points use day-end balances, not intra-day ordering.

### Account cash and purchase previews

`accountForecast(state, options)` supplements the unchanged `forecast()` return
contract. It projects each bank account from recorded postings through `asOf`,
then future recorded postings and recurring templates explicitly funded by that
account. Same-book transfers retain each posting in account movements while
netting to zero in book cash. Reversal postings are retained. Cards are excluded.
Invoice and manual estimates have no recorded destination and remain visibly
**unassigned**, even in a book with only one bank. They affect book cash but never
an inferred account balance. Account totals can therefore differ from book totals.
Source exclusions, scenarios, horizon boundaries and overdue rules match the book
forecast. Earmarks remain book-level; account cash does not subtract or allocate them.

**Can I afford this?** previews one proposed purchase by book, optional funding bank,
date and USD amount. Its book selection is independent of the forecast display
filter. `affordability(state, options, purchase)` is pure: no postings, commands,
configuration changes or saved estimates. It compares before/after lowest book
available cash (after active earmarks) and funding-account cash, each with its low
date across the entire horizon. A book-only preview explicitly leaves account
funding unknown and cannot confirm coverage. A selected bank must belong to that
book; positive amounts accept at most two decimal places, without floating-point
conversion or rounding. Dates must be valid and within `asOf` through the inclusive
forecast end. The default follows the forecast start until you choose a date or
preview a purchase. Changing the forecast then preserves the purchase date. If it
falls outside the window, the result clears until you change the window, enter
a valid date or choose the suggested boundary.
A purchase on `asOf` reduces starting cash immediately. Later purchases
net with other movements at day end. Ties retain the earliest low date.

Coverage requires both nonnegative book available cash and nonnegative selected
account cash throughout the period; it does not imply certainty. The preview
surfaces unassigned future sources and excluded overdue/due-as-of estimates for the
purchase book. It assumes estimates occur on their listed dates and does not move
funds automatically between accounts. Source review choices and scenario controls
also apply to purchase previews. Purchase inputs and results are local to the page.

Focused synthetic regressions in `test/forecast.test.ts` cover transfer legs and
reversals, unknown destinations, recurring assignments, preview purity, exact cents,
earmarks, insufficient account funds, same-day netting, start/end dates, invalid
inputs and excluded overdue estimates.

## Employment and paycheck history

Employment & benefits has Paychecks, Benefits and Jobs views with shared person/year context. Paychecks totals exclude voided records and other people/years; Show voided reveals retained records without changing totals. Benefit plans are filtered by tracking year. Jobs always includes the person's full employment history. Drafts survive section, person and year changes within Employment; their own dates and tracking years remain unchanged. Linked paycheck deposits can be opened directly in Transactions. See [workspace UI behavior](workspace-and-documents.md#employment-and-contribution-tracking) and [portable links](links-and-navigation.md).

Paycheck breakdowns allow final or delayed pay after the job's end date, including
recording, editing and voiding a July 10 payment for employment ending June 30.
Ending employment after a paycheck has been recorded preserves those actions.
Pay dates must still be on or after the employment start date. Moving that start
past any paycheck date in the job's retained history is rejected, including after
voids or date corrections.

Contribution plans retain their household member, year and employer association
after any manual or paycheck contribution history, including voided and earlier
corrected revisions.
Create a new plan to change those associations; notes, goals, limits, eligible pay
and match terms remain editable. Contributions still require the employee's plan
for the pay date's year and the matching employer when specified. Gross pay must
reconcile to the exact cent, with employer contributions separate from deductions.
Linked deposits must match person, date and net amount and cannot be linked twice.
Deposit choices include the account, reference and a short record ID to distinguish
otherwise identical payments. **Inspect deposit in new tab** opens the transaction
and its retained history without closing the paycheck draft. If a refresh makes
the linked deposit unavailable, saving is blocked until the user clears the link
or selects another matching deposit; entered amounts and notes are retained.
Jobs with associated benefit plans cannot move to another household member.
Create a separate job, or detach plans that have no contribution history first.
Employment, plan and paycheck configuration changes never post cash or rewrite
financial entries; voiding a paycheck retains its linked deposit.

## Open editors and refreshed records

Workspace and portfolio editors remember the audited version of the record they
opened. A later edit, archival, pause or other update to that same record blocks
saving the retained draft after refresh. Cancel and reopen to inspect the current
record. Unrelated record changes do not block saving. Paycheck editors also
protect against background edits or voids; finish or cancel a paycheck draft
before adding, editing, voiding or restoring another paycheck.

## Integration and validation

The main application mounts one page at a time and refreshes state after successful
submissions. Household-only authorization applies to every service command. Book selectors
support all configured books; native keyboard-searchable selects and horizontally
scrollable tables avoid page overflow at 320px. Forecasts use accessible low/end
balance tables and a dated movement table rather than a chart.

`test/forecast.test.ts` exercises four-business isolation, exact cents, recurring
calendar clamping, stale schedule exclusions, scenario and source selection,
non-ledger earmarks, paid/voided invoice links, and future recorded cash boundaries.

October 19 integration checks passed the complete 155-test suite and both builds. A collaborative Chromium fixture used one household, four businesses, two employed people and an outside co-owner name record. Screens showed 40/20/40 dated ownership, a $300 owner loan, a $100 five-way expense with $10 of one business's share still outstanding, an $800 part-paid invoice, and a settlement with gross $1,000, refunds $100, fees $50, reserves $200 and bank deposit $650. Forecast horizons and optimistic events kept household and business cash separate. Employee/employer retirement contributions ($400/$200) and HSA contributions ($100/$25) appeared only for the correct person. At 320 CSS pixels, ownership, shared costs, receivables, forecast and employment pages stayed within the viewport with contained scrolling tables. Household access remains shared; no outside co-owner login was created.

The collection-review pass passed all 159 tests and both builds. Four new selector tests cover exact remaining balances, four-book isolation, paid/cancelled exclusions, inclusive 30-day boundaries, voided receipts, leap day, and daylight saving boundaries. T3 browser checks used the isolated four-business fixture to create an invoice, search/filter records, review payment history, and link full and partial payments. Linking $800 left ledger entries byte-for-byte unchanged. An attempted $150 allocation from a $100 receipt was rejected with the draft retained; a corrected $75 link left $450.25 on its invoice. No-available-receipt guidance, suggested amounts, cancellation focus, and the shared goal form's cancel action were verified. Desktop (1280px), tablet (800px), and phone (320px) views stayed within the page width, with tables scrolling inside their panels.

### Account funding suggestions

Account cash review offers conservative same-book transfer suggestions for known
account shortfalls. Each donor retains a nonnegative minimum throughout the
forecast window, and its available minimum is allocated once across suggestions.
A book-wide shortfall after earmarks prevents an internal-transfer suggestion:
moving cash within that book cannot resolve the shortage. Cross-book/business
funding is never assumed. Unknown destinations and unsettled transfer timing
still need review. Suggestions do not post or schedule transactions.

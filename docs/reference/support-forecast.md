# Support forecast

Open **Planning → Support forecast** in either web edition. You can also start
from [Household planner](household-planner.md) or [Cash forecast & goals](portfolio.md).
Use it to see how much cash would be left after a new expense, who can cover
that cost, and when a savings balance or benefit might stop helping.

One saved forecast belongs to the workspace. It does not change the ledger,
goals, tax estimates, coverage, eligibility, benefit applications or the
ordinary forecast. Unsaved forecast inputs stay in memory when you visit
other Tillpool pages in the same tab and workspace. You can review a policy
in Household planner and go Back to continue. Save before reloading, closing
the tab or switching workspaces. A rejected save retains
the draft. After a lost response, **Refresh records** recognizes the same
saved forecast and keeps any later edits for review. Check the latest
version before replacing stale edits.

## Start with the base

1. In **Outlook**, open **Base cash and timing**. Choose the last date already
   reflected in your balances. The projection starts the following day, covers
   any remaining days of the month and continues for 1–60 full months. The
   saved balance date stays fixed until you change it. Review outside balances
   and advance any stale schedules when moving the date.
2. Check the base activity. It uses the current household bank balances,
   recorded future bank flows, bank-funded recurring events and the selected
   [forecast scenario](portfolio.md). Matched occurrences are skipped. Past-due
   schedules require review. Temporary omissions from Cash forecast & goals
   are local to that page. Business balances, card purchases, taxable income
   estimates and annual support totals never become available household cash.
3. Set a minimum available cash buffer in addition to existing goal reserves.
   Optionally check one funding bank. The individual bank view applies every
   new cash movement to that bank. Existing unassigned events and reserves
   affect the household only. A household surplus can coexist with a low
   balance in a particular account.
4. In **Cash changes**, add only missing costs and receipts. Enter amounts as
   positive dollars. The selected type determines the direction. For example,
   add a one-time equipment purchase, a weekly care bill or a temporary loss
   of take-home pay. A reduction assumes the corresponding income is already
   included. Specify an inclusive end date when known. Monthly, quarterly and
   annual repeats keep their original day, clamped to the last day of short
   months. Tillpool flags same-date, same-amount matches against base
   payments. It also flags a manual health premium that matches a linked
   premium for the same person or shared group on the same date and amount.
   Both payments stay included until you resolve an overlap. Check separately
   for duplicate amounts paid on different dates or through payroll.

Each cash change shows the total scheduled in the forecast and the first
and last dates counted. When a cost is reduced, the schedule breaks out
benefits, outside savings and the remaining household share. If there
are no occurrences, **Check cash changes** on the outlook leads to the
affected entries. Check dates and repeat intervals before relying on the
result. A payment on the balance date is already outside the forecast.

Use a saved person's alias from Household planner to link changes, benefits
and savings. A copied person retains the same key across years. The latest
annual label is shown, including an archive marker. Archiving does not erase a
forecast commitment. Review those lines separately. **Shared household** groups
costs with no individual assignment and can be used without a tax profile.

## Benefits and outside savings

Use **Benefits** to track a program, status, dates, amount and optional next
review. Check the official program links for applicable rules. Tillpool does
not infer eligibility from a person's age, claim status or income. Choose
exactly one treatment for each payment.

- **Track only** keeps the record out of cash. Use it for research, uncertain
  awards, assistance retained by a recipient, or assistance already in the base.
- **New household cash** adds approved deposits monthly from the first deposit
  date. Enter only the portion actually reaching the household bank.
- **Reduce a specific cost** applies a monthly allowance to one linked care,
  living, premium or support cost for that person on or after the effective
  date. It cannot reduce another person's bill or exceed eligible charges.
  Where several benefits target one bill, Tillpool applies them in the order
  shown. Check the split against your award terms. Unused amounts do not roll
  over or turn into cash.

Check the **Plan** amount on each approved benefit to see the projected
deposits or bill reductions and their dates. An award can pay nothing if
it starts after the last bill, falls outside the forecast or another award
already covers the cost. **Check benefit dates and costs** leads to these
warnings. For a pending approval, **What if** shows the trial amount and
any change to an existing award on the same bill. Keep the two scenarios
separate to avoid counting the same assistance twice.

Only approved amounts enter the plan. Applied amounts with a cash effect
require a date and amount for comparison. Researching and closed records have
no financial effect. An explicit review date appears as **Review household
plan** on the [calendar](attention-and-calendar.md) and enters the queue when
due. The reminder does not stop or renew an award. Set an end date to limit
payments. Clear the review date, reschedule or close the record when done.

In **Savings**, enter an outside balance as of the forecast date, a protected
amount and a monthly spending cap. Use one balance per person or shared group.
Exclude savings already included in household bank cash. After benefit reductions,
the model applies savings to remaining eligible charges in date order, up to
both the monthly cap and the amount above the protected minimum. The final
draw can be partial. **At start** means the opening balance is already at
the protected minimum. The remaining balance shows how much is still above
that minimum at the end. Household cash pays any remainder. Unused monthly limits
expire. Savings earn no modeled interest and receive no new deposits. The
protected minimum is a planning choice, independent of benefit resource tests.

## Premiums and taxes

- Under **Cash changes**, explicitly include eligible saved enrollment periods
  and choose the due day. Count actual household premiums once. Exclude payroll
  deductions already reflected in take-home pay or covered by a recurring
  payment. If **Paid per month** already accounts for assistance, use
  **Track only** for that assistance. Missing amounts and overlapping
  Marketplace periods need review.
  If a member and linked dependent have the same policy for overlapping
  months, resolve the duplicate in **Household planner → Coverage**.
  A changed or unavailable linked policy pauses the forecast. Open **Review
  linked premiums** and compare the original and current policy details.
  For a correction to the same person's enrollment, **Use updated premium**
  keeps the due day and cost links in the draft. Check the new payment dates,
  household share and benefit amounts, then save the forecast or discard the
  draft. A change of recipient requires a new link. Before unlinking, open
  **Linked benefits** and choose another cost or **Track only** for each
  affected benefit. Include the correct policy and review each benefit again.
  The preview assumes day 1. Once linked, the schedule uses your chosen due
  day, including the last day of short months. A period can have no payments
  left even when coverage is still active. The forecast stops at the end of
  each saved enrollment period. For a renewal, open the next year's coverage,
  save the new period and include it separately in the forecast.
- **Set aside for taxes** reduces available cash, leaving the bank balance
  unchanged. **Pay taxes** reduces bank cash and releases new forecast tax
  reserves up to the payment amount, including same-day set-asides. Existing
  goal reserves remain separate. Check for overlap with other goals, payments
  or withholding. A Marketplace comparison is a review prompt only. Check
  unresolved enrollment and any advances on declined coverage in Household
  planner, even when no Marketplace policy is marked enrolled. Enter
  independently reviewed amounts for any planned set-asides or payments.

## Compare and verify

**Outlook** plots the base and plan at month end. Use the chart with a pointer,
touch or arrow keys. The low and first shortfall include the opening date and
daily closing balances, so an early bill can reveal a cash gap even when a
later deposit restores the month-end balance. Intra-day ordering is outside
this forecast. Extra cash needed is the largest shortfall below the chosen
buffer, including any opening gap.

Open **What if** to try pending approvals, a delayed approval without back pay,
loss of benefits, no outside savings, an extra monthly cost or leaving out one
person's changes. Shared amounts and the base remain in place. Extra costs
begin on the first of the next full month. The trial is temporary and clears
on reload or leaving the forecast. **Monthly detail** shows all periods and
the selected comparison. Expand a month to inspect the plan's activity.
Reduced bills show the recipient or shared group, original charge, benefits
and outside savings alongside the resulting household payment.

**Download monthly CSV** includes all plan months, including unsaved edits.
It omits trial results, names, labels and IDs. It contains sensitive amounts
and dates. Saved input versions remain inspectable in the workspace and
backups. Use aliases and keep private identifiers, documents and medical details
out of the plan. Historical inputs do not freeze the ledger. Calculations use
the latest records and schedules.

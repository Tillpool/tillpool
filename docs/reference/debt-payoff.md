# Debt payoff scenarios

In Debts & net worth → Debts, the payoff comparison uses the selected wealth date
as its scenario start. Add an extra monthly USD amount to compare snowball
(smallest outstanding principal first) with avalanche (highest annual rate first).
The comparison shows final payment dates, months, total interest and total paid,
plus payoff dates and interest by debt. It does not save or post financial activity.

Only unarchived debt definitions opened by the scenario date are included. Each
requires an active recorded opening. The starting principal comes from recorded
openings, draws and principal payments through that date, respecting voids.
Paid-off debts need no rate or payment. Archived and later-opening definitions
are listed as exclusions. A future scenario date includes already-entered records
through that date; it does not accrue interest or forecast activity before it.
Dates before the household opening are rejected.

Each outstanding debt requires an explicit annual rate between 0 and 100 percent
(up to four decimals) and a positive planned monthly payment. A blank rate is
unknown, not zero. A blank payment cannot be inferred from the original term:
remaining maturity, escrow and payment terms may be unknown. Edit the debt details
to complete these fields. The original term is informational; this model does not
promise payoff by contractual maturity. Payments that do not exceed first-month
rounded interest are rejected, including interest-only and negative amortization,
even if the extra budget could eventually rescue them.

Each month interest is principal × annual percentage / 1,200, rounded half up to
one cent with bigint arithmetic. All planned payments are applied first, capped
at the amount owed. The remaining fixed budget (sum of initial planned payments
plus extra) goes to debts in strategy order. A paid-off debt's unused allocation
can reach the next debt in the same month. Freed payments remain in subsequent
months' budgets. Snowball reorders on opening balances each month; avalanche
orders by rate. Ties use the existing debt list order.

Payments start one month after the selected date. Each payment uses the original
day of month, clamped at month end; January 31 produces February 28 (29 in leap
years), then March 31. Calculations stop with an explicit error after 1,200 months
or if a required payment date exceeds year 9999. No partial payoff result is
presented as complete. Final payments are capped and totals reconcile to starting
principal plus estimated interest.

This estimate holds rates and payments fixed. It ignores daily accrual, fees,
escrow, insurance, taxes, prepayment penalties, lender minimum rules, new
borrowing, and actual payments dated after the scenario start. Confirm lender
terms and affordability separately. Household bank and credit-card liabilities
outside the wealth debt definitions are not included.

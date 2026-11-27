# Goal progress and reserved-cash history

The Cash forecast & goals page shows each goal's exact target, currently earmarked
amount, and remaining target (floored at zero). Earmarks allocate existing cash;
they are not bank savings transactions. Review account activity to inspect actual
transfers. Use **Edit earmark / rollover** to change the allocation and add notes
through the existing audited goal editor. No automatic contributions, ledger
postings, new schema, or separate save pathway are introduced.

Monthly contribution planning uses the forecast **As of** date and the goal's
optional due date. Both calendar months count, even when only part of a month
remains. January 31 through March 1 is three months. Divide remaining pennies by
the month count and round up to a penny; reduce the final contribution to avoid
excess. A due date before As of with a positive remainder is overdue and has no
future monthly schedule. A covered target, including a zero target, needs zero;
a missing due date has no monthly schedule. Archived goals have no active plan.
These figures describe an allocation plan, not a guarantee of sufficient cash.

All figures use current configuration, matching the forecast's existing reserve
semantics. Changing As of does not reconstruct past goal configuration. Future
due dates do not defer inclusion of an active earmark. Goal snapshots have no
effective date or stored event timestamp; history displays saved order and audit
event IDs rather than inventing transaction dates.

Expand **Reserved-cash history** to inspect every saved goal version, including
unchanged-amount edits. Each shows prior/current earmarks, increase/decrease,
notes, target, due date, book and the amounts included in forecast reserves.
Archival retains the earmark and history while excluding it from forecast
reserves; restoration includes the retained earmark again. Edits made while
archived remain inspectable. If the goal moves books, history retains the prior
book and the current allocation belongs solely to the new book.

Only the latest active snapshot contributes to its book's forecast reserve. Do
not sum saved earmark amounts or history changes as bank savings, or subtract
targets or planned contributions from cash again. Household and business books
remain separate. Money calculations use bigint pennies throughout.

Focused regressions: `npm test -- goal-progress`. Full verification and browser
coverage are performed by the integrating parent task.

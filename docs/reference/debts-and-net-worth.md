# Household debts and net worth

Schema 15 stores these workflows as append-only `financeEvents`. Existing datasets start with no modeled debts or asset estimates. Nothing connects to a lender, bank, investment provider or market feed.

## Define and record a debt

On **Debts & net worth → Debts**, choose **Add debt** to define a mortgage, vehicle, student or other debt with a name, lender, opening date and opening principal in USD. The optional annual rate, term in whole months and planned payment are planning metadata. No amortization, accrued interest, scheduled transaction or tax calculation is inferred.

Saving a definition does not change balances. Choose **Record opening balance** to recognize the principal on the definition's opening date. That operation credits the household debt liability and debits opening equity; it never changes bank cash. The page warns about defined debts whose openings have not been recorded by the selected date. A zero opening is supported for a new credit line and is still an auditable prerequisite for draws and payments.

Opening terms become immutable after an opening has ever been recorded. For a mistaken opening, void dependent activity, void the opening, archive the definition and create a replacement. Other definition details remain editable. Definitions use stable entity IDs, separate operation IDs, and an explicit previous-version baseline. Both live admission and recovery reject stale edits.

Record a **draw** when cash actually arrives in a household bank account. This debits the bank and credits the debt. Record a **split payment** using the actual principal, interest, fees and bank total. Check the principal before and after the payment and the live split total. If the bank amount is above or below the split, the form shows the exact difference. Correct it before saving.

Principal debits the debt. Interest and fees debit household expense. The total credits the chosen household bank once. Card and business accounts are ineligible. Reconcile imported statements to that existing record. Recording a second expense or transfer would duplicate the payment.

When entering a payment out of order, compare the principal on that date with **Use available principal**. This shortcut limits the amount to what remains after allowing for later recorded payments and draws. The form identifies the date that sets the limit. A later draw cannot cover a shortfall earlier in the history. The payment date must also be on or after the debt and selected bank openings.

For a scheduled loan, use **Other bill** in [Recurring payments](budgets-and-recurring-tracking.md#recurring-occurrences-and-renewal-metadata) with the same bank and the lender or debt name as payee. Choose **Match payment** and confirm the saved split for that due date. The forecast then counts the bank payment once and keeps later installments in view. Advance the schedule separately.

To check a past payment, use **View source transaction**, then **View debt**. The link selects the debt by its saved ID and sets the balance date to the transaction date. The selected loan stays visible even if archived. The history table includes all dates and identifies voided activity.

A payment cannot exceed available principal on its date. Every dated balance and operation prefix is checked, so a later draw cannot fund an earlier payment. Activity cannot precede the debt or selected bank opening. Financial records are immutable; use the history's **Void mistaken record** action with a reason, then enter the replacement. Voids reverse the original dates. A reconciled record requires reopening its statement first. Reverse dependent payments before their opening or required funding draw, including interest-only payments dependent on zero-principal openings. Recovery applies the same dependency rules, including the original order of reversals.

Archiving a debt prevents new openings, draws and payments. It retains definitions, source IDs, all activity and outstanding principal in net worth. Restore the definition through its editor to resume activity. Ledger debt account IDs are stable `household.debt.<definition-id>` identifiers and have no bank/card payment role.

## Assets, estimates and contributions

Define retirement, investment, property, vehicle or other household assets with a history start date. The start date is immutable after creation. Select whether its dated valuations should contribute to net worth. An asset already represented by a household bank account or another estimate should be excluded to avoid counting it twice.

**Update value** stores a dated, user-entered market estimate in USD. It produces no ledger, cash, income or expense entry. Each asset has at most one included snapshot on a date. Edit a snapshot to correct it or mark it excluded; all previous versions remain in the audit history. The latest nonexcluded snapshot on or before the selected date supplies the estimate. A zero valuation is an explicit estimate; a missing valuation is omitted and called out, rather than assumed to equal contributions or cost.

Retirement and investment assets also accept dated employee/personal and employer **contribution metadata**, entered with **Record contributions** under **Contributions & history**. These are manually entered cumulative history rows, not market values or transactions. Each row records that date's contributions, rather than a running balance. The page totals included rows through the selected date and displays them separately from valuation. Record underlying cash elsewhere if appropriate. This workflow does not automatically copy paycheck benefit contributions, link a provider or create a second cash posting. Edit or exclude mistaken metadata rows; their earlier versions remain available.

Archiving assets prevents new snapshots and edits to their metadata until restored. It does not remove a selected valuation from net worth. Use the explicit inclusion choice to omit an asset. An investment with contribution history must retain an investment or retirement classification.

## Dated net worth and exclusions

The calculation is:

`household bank ledger balances − household card liabilities + selected dated asset estimates − modeled debt principal`

Bank and card balances include all corresponding ledger activity through the selected date. Debt balances reflect openings, draws, principal repayments and their reversals. Interest and fees reduce bank cash once and do not reduce principal. Future transactions and future valuations do not enter an earlier date's result. Archived balances remain included. Current asset inclusion choices and corrections apply when viewing historical dates; this is a current reconstruction as of the selected financial date, not a historical saved report.

Business cash, business cards, ownership-weighted business values, owner-loan receivables, reimbursements due and other ledger asset balances are excluded from this estimate. The scope panel lists excluded asset/liability accounts and balances. Add a separately selected, dated asset estimate only when you intend to include such an economic interest, and avoid overlapping valuations. Missing valuations and unrecorded debt openings are shown explicitly beside the estimate. No completeness, market accuracy or tax claim is made.

## UI and verification boundary

The page opens with **Net worth**, with separate **Debts** and **Assets** views.
The household estimate leads, followed by bank, card, asset and debt components.
Card credits are explicitly positive, rather than displaying a negative liability
with a second minus sign. Missing included estimates and unrecorded openings
remain visible warnings. Assets deliberately excluded by the user are listed
under **How this estimate works**, separately from missing information. Household
activity links to complete transaction history through the selected date.

**As of** applies after **Apply date**; **Today** is a direct shortcut. The applied
date and selected view remain in the URL for sharing, reload and browser history.
New financial entries and estimates default to today or their debt/asset start
date, whichever is later. Changing the report date never rewrites an entry draft.
**Use remaining principal** fills only the principal through the payment date;
interest, fees and actual bank total remain explicit.

Debt planning terms, borrowing and complete activity expand under **Details &
activity**. Asset notes, contribution entry and history similarly expand on
demand. **Show archived** changes the management lists without changing net-worth
components; archive visibility remains local to the open page. Archived balances
remain included. All saved definition and snapshot versions remain inspectable.

Open editors and correction reasons survive section/date changes and Back/Forward
within this page. **Return to draft** opens the correct view and focuses the
unfinished form. A new editor cannot replace another unfinished entry or
correction. Reload and shared links contain no unsaved draft fields.
The wealth page takes `{ state, busy, submit, navigate, route }`. It keeps failed drafts, blocks stale definition/snapshot editors and changes in their related definition, prevents duplicate in-flight submissions, and retains operation IDs for retries. Monetary activity appears in global transactions, ledger and reconciliation through the finance module contract. The page includes complete debt split history, void reasons, snapshot history and the previous versions of definitions and metadata. Long activity memos expand on demand and wrap within the history table; their complete source text remains retained.

Focused synthetic tests cover exact pennies, single bank postings, reconciliation protection, draws, overpayment, year boundaries, valuation omission, contribution separation, archival, stale edits, recovery tampering and reversal dependencies. Route tests cover section/date round trips and parameter scoping in hosted and browser-only modes. Use [browser checks](browser-support.md) and the [contributor workflow](../../CONTRIBUTING.md) to verify changed controls; no real household data is used for testing.

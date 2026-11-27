# Household and bookkeeping workflows

The interface centers on an inbox of work requiring attention. Views can show Household, an individual business, or all books, with ownership visible and totals scoped accordingly. [Data contracts](../reference/data-contracts.md) define what each operation preserves.

## First setup

1. Choose browser-only storage or connect to the self-hosted service. Create a dataset or restore a backup; show where data is stored.
2. Name owners/books and map their accounts/channels from the [profile](../reference/household-profile.md).
3. Choose a migration date and enter opening balances. Declare whether spreadsheet totals are primary activity or evidence for detailed exports.
4. Reconcile one representative period before migrating the remainder of 2026.
5. Add wage/dependent/prior-year tax facts when ready. Bookkeeping can start with an incomplete tax profile.

Migration can use January opening balances plus full-year activity, or a midyear cutover with reviewed earlier-year tax totals. Preserve earlier totals and their coverage boundary; prevent both approaches from counting the same activity.

## Regular review

| Screen | Action | Result |
| --- | --- | --- |
| Inbox | Resolve unknown categories, mixed use, missing evidence, duplicate candidates, and unmatched payments | Suggestions become changes only after acceptance |
| Accounts and activity | Allocate main-account purchases, attach receipts, match transfers, reconcile statements | Every total opens its entries and sources |
| Sales and invoices | Inspect channel reports, held amounts, payouts, unpaid and partial invoices | Expected receipts stay separate from received money |
| Plan | Set commitments and low/base/high receipts; compare actuals; earmark reserves | Separate cash today, forecast cash, and tax estimate |
| Taxes | Resolve facts, inspect workpapers, record payments, review estimates | Completeness and rule version remain visible |
| Documents and settings | Manage evidence, imports, storage status, users where supported, and recovery | Clear source and backup history |

Main-account spending asks which book benefits, any personal fraction, and whether repayment is expected. Generate linked owner/reimbursement records instead of asking the user to duplicate an expense manually. Account ownership determines the counterpart; it is not inferred from the category.

A payout mismatch opens its components and remaining difference; do not guess a fee. Missing records remain flagged while unaffected accounts can be reviewed. On connection/storage failure, retain recoverable drafts and report whether a commit succeeded. Close a period only after reconciliation or named exceptions; closure is not tax approval.

## Year end

Reconcile balances, investigate year-boundary receipts, finish cost workpapers, compare information returns with booked income, resolve the [handoff checklist](tax-and-handoff.md#filing-handoff), and freeze the package. Record final filed totals separately for next year's comparisons.

Keyboard operation, clear dates/amounts, accessible tables, and responsive review screens belong in the initial flows. Charts supplement totals and unresolved work.

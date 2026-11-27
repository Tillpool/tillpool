# Manual income entry

Record actual income received into the selected business's checking account. Enter gross income, directly withheld fees, date received, payer, category/channel, optional payment reference, note, and one evidence file. Gross must be positive and greater than fees. Cash held before deposit and FX adjustments are unsupported by this form. Use the separate [household deposit/paycheck](household-records.md), [refund](refunds-and-monthly-review.md), and [invoice/reserve](portfolio.md) workflows for those records; do not treat them as another received business payment.

Example: $100 gross and $5 fees produce $95 checking, $5 operating expenses, and $100 income. Record the payment once; its net bank deposit is already included. Fees entered here must not also become a separate expense. Transfers, owner contributions, loans, and expense repayments are outside this form.

Partial invoice payments record only the portion received. A repeated reference shows a review prompt; multiple actual partial payments may legitimately share a reference. Operation IDs prevent duplicate command retries. [Domain rules](../../src/shared/domain.ts) and [income tests](../../test/income.test.ts) provide the implementation contract.

Steam partner revenue-share payments and consumer-sales analytics are different measures. Other marketplace payouts can contain more than income and fees. This manual form does not implement platform settlement reconciliation. [Primary-source notes](../research/2026-10-12-income-measures.md).

Income and fee entries appear with expenses in the ledger. Totals describe recorded entries, without inventory, asset, or tax adjustments; the displayed difference is not a completed tax profit.

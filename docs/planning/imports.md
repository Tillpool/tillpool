# Import and reconciliation behavior

The [generic bank/card CSV workflow](../reference/csv-imports.md) is implemented; channel contracts below remain planned. Files first become proposed events, not posted records. Show mappings and totals before commit. [Data contracts](../reference/data-contracts.md#imported-events) describe required fields; [worked examples](../reference/reconciliation-examples.json) contain synthetic amounts.

## Source contracts

| Source | Required meaning | Posting boundary | Local reference |
| --- | --- | --- | --- |
| Spreadsheet/bank/card | Source account, period, dates/amount conventions, balances when available | Primary activity or summary/evidence role; card payments link as transfers | [R08](../research/2026-10-12-research.md#r08--records-need-evidence-and-reproducibility) |
| Steam activity | Monthly report, partner entitlement/payment history; optional product/country details | Separate consumer-sales analytics from booked partner earnings; link bank settlement | [R23](../research/2026-10-12-research.md#r23--steam-partner-revenue-sales-detail-and-tax-documents) |
| Etsy | Order/payment data, monthly account activity, deposits | Join related sources; reconcile fees/refunds/holds/tax and balances | [R24/R25](../research/2026-10-12-research.md#r24--etsy-export-sources) |
| Invoices | Reference, dates, amount/currency, customer/project, payments/refunds | Status drives forecast receipts; reviewed policy determines recognized income | [Tax plan](tax-and-handoff.md) |
| Shopify/physical sales | Generic order/payment/tax mappings or daily manual batches, tender/location | Link settlements and cash deposits; responsibility is per event | [R26](../research/2026-10-12-research.md#r26--shopify-and-shop-have-distinct-data-and-responsibilities) |

Support both low-volume summaries and detailed channel activity. Keep underlying rows available without requiring transaction-by-transaction entry; do not infer order counts or impose channel limits from example datasets.

Actual export headers require sanitized samples. Contracts specify meaning, not invented vendor schemas. Summary imports are valid when they preserve reconciliation and workpapers; detailed exports may remain supporting evidence.

## Identity and correction

Keep file hash, adapter/version, source account, original row, identifiers, and coverage. Reimporting an identical file adds nothing. Match overlap by stable identity; weak matches need review. Equal amounts/dates alone do not establish duplication.

Orders, payments, statements, and bank lines may corroborate one economic event. Designate the primary source that creates postings and link others. Replacing spreadsheet aggregates with details requires a documented reversal/replacement for the affected period.

Preview new/linked/duplicate/rejected counts, signed totals, missing coverage, and proposed assignments. Commit reviewed postings atomically. Pre-commit cancellation discards drafts; committed corrections preserve original evidence and respect closed periods.

## Balance checks

Reconcile opening balance plus activity to closing balance. Channel breakdowns explain receipts, refunds, fees, seller-controlled tax, holds, and payouts. Facilitator tax evidence stays distinguishable from money the business controls. Do not force residuals into fees or income.

Preserve event, availability, payout, and reviewed recognition dates. Carry unresolved balances forward and review year-boundary differences. Missing dates, tax responsibility, and recognition policy remain flagged.

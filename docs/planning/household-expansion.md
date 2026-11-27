# Household financial workflows

Implemented scope: linked refunds; monthly review and close/reopen; household ownership and interbusiness loans; category budgets and irregular-income planning; recurring occurrence matching and renewal reminders; year-end accountant packages; household debts and dated asset valuations.

## Implementation contract

Current schema 15 includes `financeEvents`, an append-only collection. Every event has an operation ID, a registered kind and JSON value. Admission and recovery replay the same validation and generate balanced postings. All current records require this collection; older snapshots are rejected. Financial extensions participate in browsing, exports, reconciliation and closed-period protection. No financial assumptions or external services are introduced.

`src/shared/finance-types.ts` defines the module interface. The core dispatcher, schema validator, domain integration, routes and main page mounting connect the following modules:

- `planning-finance.ts`: budgets, irregular-income targets, recurring occurrence links and renewal metadata; `planning-finance.tsx` exports `BudgetPage` and `RecurringTrackingPage`.
- `business-finance.ts`: explicit interbusiness loan advances/repayments, owner statements and accountant package generation; `business-finance.tsx` exports `BusinessReportsPage` and `YearEndPage`.
- `wealth-finance.ts`: debts, principal/interest/fee payment breakdowns, dated asset valuations and net-worth calculation; `wealth-finance.tsx` exports `WealthPage`.
- Core integration: refunds, monthly review/close/reopen and global integrity safeguards.

Each web page receives `{ state, busy, submit, navigate }`, with `submit: (command: Submission) => Promise<boolean>` and `navigate: (route: Route) => void`. Use semantic existing fields, tables and panels; responsive layouts and pointer-friendly controls. Preserve drafts on errors; reject stale editable definitions with a captured baseline. Use exact cents. Financial event `value.id` must equal the operation ID; editable nonfinancial definitions use their own stable entity ID and append new events. The core handles generic IDs, operation identity, chronology, new accounts and posting verification; modules validate shape, relationships and totals, and may validate complete history (including voids). Generated entry IDs must start with the operation ID, use `kind: "portfolio"`, and `linkId: event.id`. Generated accounts need stable book-prefixed IDs and no paymentType. A module's records must contain only its financial events, and never recursively call `transactionRecords`.

## Acceptance

Refunds represent real later money movements, retain the original evidence, support partial returns, cap cumulative returns, and preserve shared allocations. Corrections remain separate.

Review tracks each book/month. Closing records an explicit checklist acknowledgement and blocks backdated postings or reversals until that month is reopened with a reason. Reopening retains history. Existing reconciliations still apply independently.

Business reporting clearly separates whole-business totals from ownership-weighted estimates; dated shares and owner cash activity remain inspectable. Loans reconcile both books and cannot be over-repaid. Year-end exports include CSV reports, source/evidence index, reconciliation coverage and outstanding review items; no tax-return calculations.

Budgets compare category spending against monthly targets, with explicit rollover behavior and annual/irregular funding targets. Recurring matching references real transactions without posting duplicate cash; links can be removed and voided transactions become unmatched. Expected-versus-actual amounts and renewal/cancellation dates are visible.

Net worth uses dated user-entered valuations and debt balances. Payments separate principal, interest and fees; cash is posted exactly once and valuation snapshots do not pretend to be transactions. No market feed, amortization or tax claims.

All validation uses synthetic zero-business and four-plus-business households. No tests write to the real service or invoke providers. Contributors run combined checks and relevant browser verification; configured installations follow their authorized refresh process.

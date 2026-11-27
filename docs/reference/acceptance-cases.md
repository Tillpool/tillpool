# Release acceptance cases

Observable outcomes for future implementation. [Numeric examples](reconciliation-examples.json) use synthetic USD amounts and explicit assumptions; they are not tax computations or vendor export schemas.

| Case | Required outcome |
| --- | --- |
| Separate owners | Correct books, owner workpapers, and permissions |
| Same/overlapping files | Strong events link once; legitimate identical purchases survive |
| Summary plus details | Explicit replacement/evidence relationship prevents duplicated activity |
| Etsy adjustments/payout | Platform/bank balances reconcile; held funds and facilitator tax remain distinguishable |
| Steam sales/royalties | Measures stay distinct; payment and information return add no duplicate income |
| Part-paid invoice | Paid/remaining/forecast amounts agree; reviewed policy controls income |
| Cash sale and deposit | Revenue once; cash-to-bank transfer reconciles |
| Card purchase/payment | Expense once; liability clears |
| Main-account purchase/reimbursement | Correct business fraction, linked counterpart, one expense; account ownership is explicit |
| Owner draw | Household receipt visible without duplicate combined income |
| Loan payment | Principal and interest distinct; proceeds do not become revenue |
| December/January activity | Reviewed recognition policy and uncertainty preserved |
| Wages/coverage/dependents | Correct person; net deposits not extra wage income; missing eligibility prevents complete estimate |
| Unsupported rule/item | Named gap or evidence-backed adjustment; never silently zero |
| Federal/Missouri payments | Correct date/period/jurisdiction; reserve is not payment |
| Inventory/assets/development | Separate records, policies, adjustments; missing history visible |
| Changed input/rule | New result; frozen export unchanged/superseded |
| Closed period/edit conflict | Explicit reopen/correction; concurrent overwrite detected |
| Mode parity | Same inputs produce same postings, reports, tax results, and portable package |
| Cross-mode restore | IDs, evidence, rules, balances, reconciliation, and snapshots survive both directions |
| Browser reload/offline reopen | Data persists and cached static app completes core workflows |
| Browser quota/persistence denial | Existing records remain intact; failed commit is explicit; independent backup available |
| Origin/profile change | Recovery uses exported bundle; data is not assumed to follow a new address/device |
| Future schema upgrade with multiple tabs | When migration is introduced: conflict/block visible; old/new schemas cannot silently mix |
| Service unavailable | No false commit success; drafts recover without duplicate retry |
| Service authorization | Books/API/attachments/exports enforce permissions consistently |

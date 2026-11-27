# Financial record contracts

Minimum proposed meanings, not a vendor schema or implemented database. Use stable identifiers, preserve source values, and record unknown facts explicitly.

## Core records

| Record | Required meaning |
| --- | --- |
| Person/household | Membership, relationships, residence periods, annual dependent facts; employment linked to a person |
| Business/owner | Legal form, tax treatment/elections, ownership periods, activities, accounting policies |
| Book/account | Entity/household, type/currency, opening balance/date, source account, access scope |
| Entry/postings | Book, dates, exact balanced amounts/accounts, purpose, status, source/correction/counterpart links, version |
| Invoice/channel | External ID/period, customer/project/product, currency, status/dates, distinct amount measures, delivery/destination |
| Settlement | Entitlement, fees/refunds/tax/holds, payout reference/date, bank match, remaining balance |
| Cost workpaper | Inventory/asset/development type, cost/use/location/year, prior balances, policy, annual adjustment, evidence |
| Tax fact/adjustment | Return/person/business/year, value/unit, eligibility/policy, evidence, reviewer/date, rule/version, completeness |
| Obligation/payment | Type/jurisdiction/period, responsible party, due date, amount, payer/date/confirmation; reserve separate |
| Document | Content hash/type/name, attachment bytes/reference, source/record links, retention metadata |
| Scenario/result/package | As-of/reconciled-through date, immutable inputs, assumptions, rule/policy/book versions, gaps/output |

## Imported events

| Group | Fields and behavior |
| --- | --- |
| Provenance | File hash, adapter/version, source/account/channel, period, original row/values, external ID |
| Identity | Canonical event plus related source IDs; strong IDs preferred; weak matches require review |
| Dates | Event, funds availability, payout, reviewed book/tax recognition; original timezone where supplied |
| Money | Exact decimal strings/currency; original/USD amounts; FX date/rate/source/fees |
| Measures | Seller revenue, partner royalty, consumer-sales analytics, fee, refund, hold, tax, payment, transfer; original labels |
| Classification | Book/owner, account/category, business-use fraction, product/service/delivery, customer location/type where available |
| Responsibility | Seller/platform/unknown; controlled tax distinct from platform evidence |
| Review | Primary/evidence role, proposed postings, duplicate/rejection reasons, reviewer/batch/state |

A row can contain several components. Preserve its original while normalizing. Account identity prevents equal events from unrelated accounts colliding. Multiple sources can corroborate one posting.

[Starter account templates](starter-accounts.csv) separate balances, owner movements, revenue, and expenses. Instantiate actual accounts per book; tax-workpaper labels are review destinations, not final form-line mappings.

## Invariants and storage boundary

Use exact money with currency precision and named rounding. Each entry balances in one book; cross-book relationships pair balanced entries. Forecasts cannot modify actuals, and tax adjustments cannot silently change books.

Import states: received → mapped → reviewed → committed; failed/canceled drafts produce no postings. Reconciled/closed are account/period states, separate from import/tax states. Corrections link to originals; sources and frozen packages remain intact.

Both adapters support command transactions, version-checked writes, indexed queries, evidence retrieval, consistent snapshots, and current-schema validation. IndexedDB and SQLite implement this contract with their own storage layout; business logic cannot issue engine-specific queries directly. Browser worker computation precedes the short database transaction.

A backup carries stable IDs, relationships, exact decimals, schema/version metadata, attachment hashes/bytes, rules, and package snapshots. Restore verifies identity/reference/balance/hash integrity in staging, retains existing data on failure, and detects ID collisions. Restoration replaces/migrates a dataset explicitly; it does not merge competing histories.

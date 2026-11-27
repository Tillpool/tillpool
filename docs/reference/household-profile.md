# Household setup and intake

Tillpool supports one household per dataset, with configurable people, business
books, owners and bank/card accounts. Bookkeeping supports household-only records
and multiple businesses, including dated joint ownership. Household membership,
business ownership and service access are separate concepts; service access uses
a shared household key rather than individual roles.

Tax preparation currently focuses on U.S. federal and Missouri records for sole
proprietors, individually owned single-member LLCs and long-term residential
rentals. This is product scope, not a description of a particular household.
Bookkeeping support does not establish tax eligibility. See
[tax preparation and projection limits](tax-preparation.md) and the
[browser support matrix](browser-support.md) for the implemented boundaries.

## Before entering or importing records

Workspace creation puts opening balances before optional members and businesses.
The creation action stays at the bottom of the visible form while its contents
scroll. Choose the date whose start-of-day balances you are entering:
**Start today** and **Start of year** set common dates, and the date remains
editable. The initial default is January 1 of the current year. Do not use
today's balance for an earlier opening date. Enter card debt as a positive amount.

Gather these facts privately in the app or existing records:

- People, business books, dated ownership, accounts and opening balances.
- Accounting methods, source coverage and the meaning of spreadsheet totals.
- Income channels, payment/settlement dates, fees, refunds and account matches.
- Employment and benefits, including coverage periods and payroll evidence.
- Inventory, assets, loans, development costs and prior-year workpapers where
  relevant; unsupported treatment remains an explicit review item.
- For annual tax work: filing status, dependents' eligibility, residence and work
  locations, prior-year tax/AGI, carryovers, withholding and dated payments.
- For rentals: property and ownership history, prior depreciation, suspended
  losses and separately reviewed allowed amounts.

Full SSNs are not needed for planning. Keep household facts, original exports,
documents, access keys and provider configuration outside the repository. Use
fictional names and synthetic amounts for examples, bug reports and fixtures.

Choose service or browser-only storage deliberately, and keep independent
encrypted backups. [Storage and deployment](local-hosting.md),
[recovery bundles](recovery-bundles.md) and [current formats](current-format.md)
describe the operational requirements.

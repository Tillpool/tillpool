# Project scope

Help a household keep dependable business records, plan available cash, and prepare taxes. The initial tax scope covers selected 2026 U.S. federal and Missouri workpapers and bounded projections. The [household intake guide](../reference/household-profile.md) describes configuration and the private facts needed for setup.

## First complete release

| Area | Required outcome | Detailed plan |
| --- | --- | --- |
| Books | Separate records, receipts, owner transactions, and statement reconciliation | [Data and deployment](data-and-deployment.md) |
| Income | Steam, Etsy, invoice/payment records, and generic secondary-channel imports without duplicated revenue | [Imports](imports.md) |
| Household | Actual spending, recurring commitments, expected receipts, business cash needs, and tax reserves | [Workflows](workflows.md) |
| Preparation | Expense, inventory, asset, and development-cost workpapers; TurboTax/FreeTaxUSA handoff | [Tax preparation](tax-and-handoff.md) |
| Estimates | Supported federal/Missouri calculations with dated payments, evidence, and visible gaps | [Tax preparation](tax-and-handoff.md) |
| Operation | Self-hosted service and static browser-only builds, portable export, backup, and recovery | [Data and deployment](data-and-deployment.md) |

One household per dataset is the initial boundary. Ownership, household membership, and access permissions remain separate. The books accommodate additional businesses; automatic tax calculations initially support the defined launch return path. Ship usable bookkeeping before estimates.

## Release boundaries

Both builds share financial logic and support core entry, imports, evidence, reports, installed tax rules, and exports. Static mode stores financial data in the browser; service mode stores it on the operator's server. Platform downloads and rule acquisition are external activities. Live integrations follow later.

Start with summary inventory/cost-of-goods-sold records and reviewed asset/development adjustments. Detailed stock management and complex elections remain outside the first release. Invoice tracking covers partial payments and expected receipts; invoice delivery and payment collection follow later.

Defer e-filing, automated payments, payroll, partnership/corporation returns, universal sales/VAT calculation, advanced investment optimization, automatic cross-device synchronization, and a public hosted service.

The [roadmap](roadmap.md) defines delivery gates. [Decisions](decisions.md) records proposals; [acceptance cases](../reference/acceptance-cases.md) define observable outcomes. Tax/platform explanations stay in the [research reference](../research/2026-10-12-research.md).

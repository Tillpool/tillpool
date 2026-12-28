# Tillpool documentation

Start with [household setup and intake](reference/household-profile.md) and
[implemented behavior and limits](reference/vertical-slice.md). Reference pages
describe shipped behavior. Planning pages contain design targets and follow-ups;
research pages preserve dated sources and product inferences. Historical test
results describe the named release, not every later revision.

## Records and monthly work

- [Today summary](reference/today.md),
  [attention and calendar](reference/attention-and-calendar.md) and
  [record search](reference/record-search.md).
- [Everyday entry and recovery](reference/everyday-entry.md),
  [income entry](reference/income-entry.md),
  [household deposits and spending](reference/household-records.md),
  [transactions](reference/transactions.md) and [corrections and reports](reference/corrections-and-reports.md).
- [Transfers and openings](reference/transfers-and-openings.md),
  [accounts and reconciliation](reference/accounts-and-reconciliation.md) and
  [bank/card CSV review](reference/csv-imports.md).
- [Refunds and monthly close](reference/refunds-and-monthly-review.md),
  [budgets and recurring tracking](reference/budgets-and-recurring-tracking.md),
  [debts and net worth](reference/debts-and-net-worth.md),
  [debt payoff scenarios](reference/debt-payoff.md) and
  [goal progress](reference/goal-progress.md).
- [Multi-business planning, ownership and invoices](reference/portfolio.md),
  [invoice documents and reminder drafts](reference/invoice-documents.md) and
  [business reports and year-end packages](reference/business-reports-and-year-end.md).
- [Household income, dependents and coverage](reference/household-planner.md) and
  [support forecasts, benefits and savings](reference/support-forecast.md).
- [Annual tax preparation, wages, handoffs and bounded projections](reference/tax-preparation.md)
  and [dependent credit review](reference/tax-preparation.md#dependent-credit-review).

## Documents and automation

- [Workspace, document intake, employment and benefits](reference/workspace-and-documents.md).
- [Source-backed document review](reference/document-review.md) and
  [multiple document transactions and corrections](reference/document-transactions.md).
- [Host-agent setup and model policies](reference/host-agent-setup.md) and
  [AI Secretary](reference/ai-secretary.md).
- [Storage, media optimization and original retention](reference/storage-and-media.md).

## Storage and operation

- [Self-hosting and release checks](reference/local-hosting.md).
- [Desktop app and manual releases](reference/desktop.md).
- [Release testing matrix and dated evidence](reference/testing-matrix.md).
- [Data ownership, edition transfers and open archives](reference/data-ownership.md).
- [Complete recovery bundles and retained workspaces](reference/recovery-bundles.md),
  [upgrade/restore drill](reference/upgrade-and-restore.md) and
  [current formats](reference/current-format.md).
- [Settings, storage protection and updates](reference/settings-and-storage.md),
  [share links and navigation](reference/links-and-navigation.md).
- [Contributing and validation](../CONTRIBUTING.md),
  [browser support](reference/browser-support.md),
  [dependency policy](reference/dependency-policy.md) and
  [installed dependency review](reference/dependencies.json).
- [Public repository preparation](reference/public-release.md).
- [Security boundaries and vulnerability reports](../SECURITY.md).

## Design and contracts

- [Scope](planning/scope.md), [roadmap](planning/roadmap.md) and [decisions](planning/decisions.md).
- [Technology stack](planning/technology-stack.md),
  [frontend strategy](planning/frontend-strategy.md) and
  [data/deployment architecture](planning/data-and-deployment.md).
- [Monthly workflows](planning/workflows.md), [import design](planning/imports.md),
  [household financial modules](planning/household-expansion.md),
  [daily finance improvements](planning/daily-finance-improvements.md),
  [planning for child and adult dependents](planning/dependents.md) and
  [tax/handoff plan](planning/tax-and-handoff.md).
- [Document intelligence](planning/document-intelligence.md),
  [storage/media targets](planning/storage-and-media-maintenance.md) and
  [visual design](reference/visual-design.md).
- [Acceptance cases](reference/acceptance-cases.md),
  [proposed record meanings](reference/data-contracts.md),
  [runtime contracts](reference/runtime-contracts.md),
  [synthetic reconciliation examples](reference/reconciliation-examples.json) and
  [starter-account CSV](reference/starter-accounts.csv).

## Research and historical evidence

- December 28 research on [dependent rules, care and household assistance](research/2026-12-28-dependents.md)
  and [health coverage and premium reconciliation](research/2026-12-28-health-coverage.md).
- [November 17 desktop exploration and usability feedback](research/2026-11-17-desktop-exploration.md).
- [Tax, bookkeeping and channel research](research/2026-10-12-research.md),
  [income measures](research/2026-10-12-income-measures.md),
  [tax support and rentals](research/2026-10-24-tax-support.md) and
  [projection rules and independent examples](research/2026-10-30-projection-rules.md).
- [Browser storage](research/2026-10-12-browser-storage.md),
  [TypeScript/Node stack research](research/2026-10-12-stack.md) and
  [superseded Go UI exploration](research/2026-10-12-go-ui.md).
- [Archived primary-source manifest](research/primary/manifest.json) and
  [retired build-glob mitigation](reference/glob-mitigation.md).
- [October 13 audit](reference/audit-2026-10-13.md), whose historical compatibility
  claims are superseded by the current-format reference.

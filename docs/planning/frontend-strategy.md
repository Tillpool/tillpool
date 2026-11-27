# TypeScript browser UI

Use one React/TypeScript interface for both modes, with semantic HTML and ordinary CSS. Financial logic lives in the shared TypeScript domain, independent of React and browser globals. The backend and language choices are settled in the [stack plan](technology-stack.md).

## Responsibilities

| Layer | Responsibility |
| --- | --- |
| Shared domain | Exact money, postings, import interpretation, reconciliation, forecasts, tax rules, reports, input validation |
| Application controller | Drafts, review queues, commands, result/version handling, runtime selection |
| UI components | Accessible forms, tables, labels, focus, errors, responsive layout, navigation |
| Browser adapter | IndexedDB transactions/blobs, files, storage status, backup, offline asset caching |
| Service client | Typed requests to authenticated Node endpoints; recoverable failures and idempotent retry |

The runtime mode is selected explicitly for a dataset. React calls the same application interface; browser mode uses local commands and storage, while service mode calls the backend. Preview calculations never replace server validation or authorization.

Start with native controls and a small set of application components. React handles rendering/state lifecycle; implement the few navigation views with browser URL APIs. Add a third-party widget only for a documented interaction that is costly to maintain with the existing components. Review its dependency tree under the [policy](../reference/dependency-policy.md).

## First screen

Build the purchase/reconciliation slice from the [roadmap](roadmap.md): money/date fields, mixed-use allocation, inline errors, keyboard navigation, receipt attachment, reload, and export/restore. The [acceptance cases](../reference/acceptance-cases.md) define observable results.

Keep drafts distinct from posted entries. Show pending/succeeded/failed commit state and conflicts; preserve recoverable input when storage or connectivity fails. UI state cannot silently select another dataset or mode.

Cache app assets and installed rule data separately from financial records. Large import/report work may use a Web Worker when responsiveness measurements justify it. Browser persistence and cross-mode restore are release requirements, not optional enhancements.

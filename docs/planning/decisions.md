# Design decisions

The implementation uses TypeScript throughout, a Node.js backend, oxlint/oxfmt, a small dependency graph and both deployment modes. The [household intake guide](../reference/household-profile.md) describes configuration and required private setup facts.

## Implementation baseline

| Decision | Choice and reason |
| --- | --- |
| Financial model | Separate books/owners, combined household views, explicit main-account allocations |
| Ledger | Small double-entry core behind ordinary forms; exact money and recorded corrections |
| Runtime | One pure TypeScript domain, Node service and browser adapters; [stack](technology-stack.md) |
| UI | React/ReactDOM with native controls and CSS; one UI for both modes |
| Storage | Release-candidate node:sqlite behind a tested adapter; native IndexedDB browser adapter |
| Upgrade scope | Initial schema/export versions now; runtime upgrades and schema migration work later as needed |
| Portability | Versioned encrypted full-data bundle; explicit cross-mode migration |
| Dependencies | Native platform APIs first, small justified runtime additions, reviewed build tooling; [policy](../reference/dependency-policy.md) |
| Acquisition | Manual/CSV first; channel adapters after generic reconciliation |
| Rules/handoff | Deterministic versioned calculations, visible support limits, workpapers and filing-tool guides |

## Remaining discovery

| Question | What resolves it |
| --- | --- |
| Main-account ownership and migration | Account balances, source coverage, representative spreadsheet meaning |
| Recognition/cost policies | Existing accounting method, inventory practice, assets/development history, prior tax workpapers |
| Service roles/privacy | Household sharing needs and active-data/key-recovery requirements |
| Exact tax support | Eligibility facts and independent 2026 expected calculation cases |
| Distribution/license | Intended contribution model and supported deployment documentation |

Verify adapter/runtime compatibility during the first vertical slice. Revisit a baseline only for a demonstrated incompatibility or a new user requirement. Financial correctness and successful recovery are the gates; additional architecture exploration is not a prerequisite to building.

## Portable document intelligence (2026-10-19)

Use pinned Tesseract.js, PDF.js, npm English data and npm canvas rather than system OCR/Python installations. Prioritize server jobs; share extraction/evidence contracts with browser workers. Host-installed Codex/OpenCode handle optional model suggestions using their own providers and authentication. Keep all financial saves explicit through existing forms. [Design, constraints and acceptance criteria](document-intelligence.md); [operator setup](../reference/host-agent-setup.md).

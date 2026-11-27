# Technology stack

Settled direction: TypeScript throughout, Node.js backend, oxlint, oxfmt, and a small dependency footprint. Both service and static browser-only deployments remain required. [Stack sources](../research/2026-10-12-stack.md) and [dependency policy](../reference/dependency-policy.md) provide implementation references.

## Working baseline

| Area | Choice | Dependency scope |
| --- | --- | --- |
| Financial core | Shared framework-independent TypeScript | Application code, reused directly in Node and browser |
| UI | React and ReactDOM, semantic HTML, ordinary CSS | Small third-party browser runtime baseline |
| Service | Supported Node LTS; built-in HTTP, filesystem, and cryptography | Standard runtime APIs; narrow JSON endpoints |
| Service data | Accepted node:sqlite API; prepared SQL and an initial versioned schema | Built-in module behind a storage adapter |
| Desktop | Sandboxed Electron renderer, private service and bounded utility processes; Electron Forge ZIP packages | Pinned Electron/Forge development tooling; bundled runtime |
| Browser data | IndexedDB records/blobs through a narrow application adapter | Native browser API |
| Contracts | Shared TypeScript definitions and explicit runtime validation | No separate cross-language code generator |
| Build/checks | TypeScript, Vite, oxlint, oxfmt, npm lockfile | Development dependencies |
| Tests | node:test for domain/adapters; Playwright for browser workflows | Built-in runner plus development browser tooling |

The generic bank/card import uses the shared CSV/TSV parser with quoting, size and row limits covered by tests. Review any new format library before adoption. Additional dependencies require a concrete workflow benefit and review of their resolved tree. Do not turn dependency reduction into a requirement to implement complex formats or cryptographic algorithms ourselves.

## Financial correctness

Use BigInt-backed scaled integers and exact ratios, explicit rounding, and decimal-string persistence/transport. Keep money out of floating-point arithmetic and SQL floating-point aggregates. The same domain code validates inputs and calculates postings/reports in both deployments; the service separately enforces authorization.

Built-in TypeScript execution is not type checking. Run strict checks explicitly and produce compiled JavaScript for release. Keep Node-specific imports outside browser/shared packages.

## Delivery constraints

The project uses the release-candidate node:sqlite API behind a tested storage adapter. Pin the initial Node/toolchain versions and verify transaction and backup/restore behavior as part of ordinary implementation. Keep initial schema and export versions explicit; add upgrade handling and schema migrations when needed rather than making a migration framework part of the first slice.

Release a static asset bundle and a Node service package that serves those assets. Installation should use prebuilt artifacts, with no build toolchain or package downloads during normal operation. Add heavier UI/data libraries only when demonstrated needs justify them.

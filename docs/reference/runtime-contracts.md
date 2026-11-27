# Runtime and recovery contracts

React calls an application interface. Browser mode runs the shared TypeScript domain locally; service mode sends typed commands to Node endpoints using the same domain. [Stack plan](../planning/technology-stack.md).

## Operations

| Operation | Contract |
| --- | --- |
| Command | Dataset, operation ID, expected record versions, typed action/payload; runtime validation and atomic commit |
| Query | Dataset, scope, filters/pagination, as-of revision; identical result meaning across adapters |
| Commit response | Operation ID, committed revision, changed IDs, or explicit validation/conflict/storage failure |
| Retry | Reuse operation ID; a committed operation returns its recorded result rather than posting again |
| Snapshot | Consistent revision, records/relationships, attachments/hashes, rule metadata, frozen outputs |

Keep mode/dataset visible. Loss of service access cannot silently create local records. Server authorization precedes access and authoritative commit validation; browser mode maintains consistency within the local profile.

## Package boundaries

| Package | Responsibility |
| --- | --- |
| Shared domain/contracts | Money, ledger, imports, reconciliation, scenarios, reports, runtime guards, command/result definitions |
| Tax rules | Deterministic TypeScript formulas, declarative parameters, support checks, traces |
| Browser adapter | IndexedDB, blobs/files, current-schema validation, snapshots, optional worker execution |
| Service adapter | Node HTTP/authorization, SQLite transactions, attachments, snapshots |
| Web/service apps | React views/controllers; compiled Node entry point and asset serving |

Shared/browser packages cannot import Node-only modules. TypeScript types do not validate untrusted JSON. Use explicit guards and domain constraints at request/import/restore boundaries. Data files cannot introduce executable code.

Store exact amounts as canonical decimal strings; internal BigInt values require explicit serialization. Financial aggregation belongs to the exact-arithmetic domain. A restored result remains readable when its calculation version is unavailable; recalculation then requires supported rules.

## Recovery

A versioned encrypted envelope contains canonical records, hash-addressed attachments, declarative rules, and frozen snapshots. Use standard cryptographic primitives and document recovery parameters.

Restore checks envelope integrity, schema compatibility, IDs/references, balanced entries, attachment hashes, and rule support. Stage a new dataset and retain the old one on failure; replacement is explicit. Independently edited dataset merging remains deferred.

Current records are validated without automatic upgrades. Future format changes must coordinate tabs and checkpoint the installed data before cutover. Database/attachment operations cannot report success with missing evidence. Unknown commit outcomes are reconciled by operation ID; retries cannot duplicate postings.

## Portable ownership adapters

[Data ownership and transfers](data-ownership.md) use the same current-format
recovery contract in each edition. Shared comparisons normalize document
locations before comparing operation fingerprints; they warn about missing or
different edits without merging snapshots. The open archive exporter accepts a
`RecoverySource` and incremental hash factory and returns bounded TAR output,
independent of browser/Node APIs. A future desktop host can provide native file
sources, isolated recovery sinks and guarded storage activation. No desktop
wrapper or separate desktop data format is shipped.

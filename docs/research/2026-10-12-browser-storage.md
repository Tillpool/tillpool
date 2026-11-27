# Browser storage and offline reference

Reviewed 2026-10-12 for the required static browser-only build. These references support architecture constraints, not a tested browser compatibility promise.

| Topic | Source | Finding and implication |
| --- | --- | --- |
| Structured data and attachments | [MDN IndexedDB](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API) | Transactional indexed storage includes structured objects/files/blobs; suitable candidate for records and attachments |
| Origin and persistence | [WHATWG Storage Standard](https://storage.spec.whatwg.org/), [MDN quotas/eviction](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria) | Storage is origin-scoped; default persistence and quotas differ. Profile changes, clearing, and private sessions affect durability |
| Persistence request | [MDN persist](https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/persist) | Request can succeed or fail; it is not an independent backup or protection against deliberate clearing |
| Offline reopening | [MDN service workers](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API/Using_Service_Workers) | App assets can be cached for offline loads; deployment uses a secure context, with localhost development treatment |

Use one canonical data schema and versioned portable export across modes. Initially prefer IndexedDB with blobs; evaluate OPFS/SQLite-WASM only if volume or core reuse warrants it. Keep runtime tests for persistent-storage denial, quota errors, reload, interrupted imports, upgrades, multiple tabs, offline reopening, and cross-mode restore. Record actual browser support after those checks.

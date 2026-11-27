# Data and deployment modes

Use TypeScript throughout, with one shared financial domain and separate Node/service and browser/local adapters. Both modes expose the same command/query contract and portable dataset format. [Stack](technology-stack.md), [record contracts](../reference/data-contracts.md), and [runtime contracts](../reference/runtime-contracts.md) define the boundaries.

```mermaid
flowchart TD
    UI[React and TypeScript interface] --> MODE[Application interface]
    MODE --> LOCAL[Browser controller]
    MODE --> API[Authenticated Node service]
    LOCAL --> CORE[Shared TypeScript financial domain]
    API --> CORE
    CORE --> IDB[Local adapter: IndexedDB and blobs]
    CORE --> SQL[Service adapter: SQLite and attachments]
    IDB --> EXPORT[Versioned portable backup]
    SQL --> EXPORT
```

The domain receives records and explicit inputs, with no filesystem, SQL, React, network, or browser dependencies. It computes validated results; controllers commit them atomically with version checks. Server authorization remains server-enforced. Shared types are supplemented by runtime validation of imported/request/restore data.

## Modes

| Mode | Data and operation |
| --- | --- |
| Static site | Compiled assets; browser records and receipt blobs; core workflows operate locally and reopen offline after initial installation/cache |
| Electron desktop | Packaged local app; private SQLite and attachments outside the application, bundled runtime, complete recovery transfers and manual native releases |
| Self-hosted service | Node runtime, compiled application, static assets, SQLite and attachments; local computer or home server; authenticated sharing and server reachability |

Initially one active household dataset per browser profile/origin. Different devices/browsers hold independent local copies; explicit portable backup enables migration. Service mode enables shared editing. Separate tabs use record versions to detect conflicts.

Request persistent browser storage when supported, show actual status/usage, and handle quota failures atomically. Changing origin/profile requires export/import. [Browser storage reference](../research/2026-10-12-browser-storage.md).

## Recovery and privacy

Complete encrypted recovery bundles preserve audited records and retained original/replacement files with validated checksums. Ledger-only backups omit external bytes; annual handoff archives are separate, unencrypted exports. See [recovery formats](../reference/recovery-bundles.md) for the implemented contents. Validate in staging and restore to a new dataset before replacement; verify both migration directions. Browser backup files are user-exported; server mode can also schedule backups.

Current formats are explicit and strict; reads do not migrate old records. Any future format change needs a reviewed conversion and private rollback checkpoint before deployment. [Current formats](../reference/current-format.md) and the [restore/rollback drill](../reference/upgrade-and-restore.md) define the shipped boundaries and verification.

Use local service accounts and scoped authorization for records, API responses, documents, and exports. Static data is controlled by the local browser profile. Redact logs, keep financial records outside Git, and bundle application resources. Runtime and build dependencies both follow the [dependency policy](../reference/dependency-policy.md).

<img src="public/icon.svg" width="64" height="64" alt="">

# Tillpool

Tillpool helps households with small businesses keep books, review cash flow and
prepare financial records. It runs as a self-hosted Node service or a static app
that keeps financial data in the browser, or a local Electron desktop app. All
editions share the same TypeScript financial core.

[Open Tillpool in your browser](https://tillpool.github.io/tillpool/). The public
build keeps your records in that browser profile and can reopen offline after
its first successful load.

## Available workflows

- **Books and accounts:** income, expenses, household deposits, shared costs,
  transfers, opening balances, bank/card CSV review, reconciliation and audited
  corrections across configurable business books.
- **Daily review:** a unified attention queue, bill/payday calendar export, setup
  coverage checks and source-linked monthly spending comparisons.
- **Planning and review:** account cash and affordability previews, debt payoff
  scenarios, goal progress/history, budgets, recurring payments, invoice documents
  and reminder drafts, processor
  settlements, owner/interbusiness loans, paychecks, benefits, debts, asset
  valuations and monthly close/reopen.
- **Documents and recovery:** an inbox for notes and originals, bundled PDF/OCR,
  source-linked entry review, encrypted backups and complete recovery bundles.
  Optional host agents for the self-hosted service and desktop app are disabled by default.
- **Annual preparation:** business/rental workpapers, W-2 facts, payment records,
  accountant/preparer archives and manual filing-tool guides. Bounded 2026 federal
  and Missouri annual projections have an explicit
  [support matrix](docs/reference/tax-preparation.md#bounded-2026-annual-projection).

Records use USD and exact-cent arithmetic. Service access is shared within a
household. Active storage is unencrypted; portable backups are encrypted. Named
platform adapters, detailed inventory, broad tax-return calculations, e-filing
and automatic cross-device synchronization remain outside the shipped scope.
See [implemented behavior and limits](docs/reference/vertical-slice.md).

## Run the service

Use the Node version pinned in [.node-version](.node-version):

```sh
npm ci
npm run verify
npm start
```

Open `http://127.0.0.1:3000`. The generated access key is in
`~/.local/share/tillpool/service-key.txt`; records and private configuration use
the same data directory by default. Read the key locally to unlock the app.
For other devices, use a dedicated origin behind a trusted TLS reverse proxy.
See [self-hosting and release checks](docs/reference/local-hosting.md) for private
storage, service installation and updates.

The service needs its locked npm runtime dependencies alongside `build/` and the
complete `dist/web/` bundle. PDF/OCR engines and English language data ship with
both builds; no system OCR installation is needed.

## Run browser-only mode

Use the pinned Node version to build the standalone app, then serve it on localhost:

```sh
npm ci
npm run build:static
python3 -m http.server 8080 --bind 127.0.0.1 --directory dist/static
```

Open `http://127.0.0.1:8080`. Financial data stays in that browser profile's
IndexedDB. The app caches assets for offline reopening after its first successful
load. Use a dedicated origin, keep its address/profile stable and export
independent backups. Browser-only and service datasets are separate; moving
records requires explicit export/restore. `npm run dev` starts browser mode for
development.

Use **Backup & restore** to move a complete encrypted workspace between editions,
compare incoming records, or download an open JSON/CSV/original-file archive for
independent access. See [data ownership and transfers](docs/reference/data-ownership.md).

For a public static release, the [GitHub Pages guide](docs/reference/public-release.md#github-pages) covers offline testing, hosting privacy, and publishing the tested build.

## Run the desktop app

See [desktop installation, development and manual releases](docs/reference/desktop.md).
We build and test portable ZIP apps for Windows x64 and Linux x64. macOS
Intel/Apple Silicon packaging and signing remain available for local builds and
forks that enable the optional CI targets; we do not provide macOS builds or run
macOS CI. Desktop packages are built only through a manually triggered GitHub
workflow or an explicit local command.

## Documentation and contributions

- [Documentation index](docs/README.md): workflows, operations, design and research.
- [Contributing and validation](CONTRIBUTING.md): checks and disposable test data.
- [Security boundaries and vulnerability reports](SECURITY.md).
- [Browser support and repeatable checks](docs/reference/browser-support.md).
- [Release testing matrix](docs/reference/testing-matrix.md): status, dates, evidence and remaining acceptance.
- [Current formats and upgrade boundaries](docs/reference/current-format.md).
- [Public-release review](docs/reference/public-release.md): history privacy and
  release verification.
- [Apache License 2.0](LICENSE).

Reference documents describe implemented behavior. Planning documents describe
intent and remaining work; research records dated sources and product inferences.

Created in [T3 Code](https://t3.codes).

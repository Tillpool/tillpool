# Working on Tillpool

Agents should also follow [AGENTS.md](AGENTS.md) and any ignored local operator
supplements for a configured site.

Use the Node version in `.node-version` and the locked npm dependencies:

```sh
npm ci
npm run verify
npm run audit:dependencies
npm run audit:signatures
```

`.npmrc` disables dependency installation scripts. Keep direct versions pinned;
follow [dependency review](docs/reference/dependency-policy.md) before changing
the graph. No extra formatter, test runner, Python OCR installation, or global
CLI is needed for these checks.

[GitHub Actions](.github/workflows/checks.yml) runs these commands on pushes to
`main` and maintainer dispatches using the pinned Node version. Checks and Pages verify
the dependencies installed on their runner before running project tooling.
Signature verification retries a malformed npm registry attestation download up
to four times with fresh caches and increasing delays. If the error persists,
Checks and Pages retry their job once on a fresh runner. A failed verification
on that runner blocks the build, and cryptographic failures stop CI immediately.
Run the relevant interactive browser scenarios from the support matrix when
changing those workflows.

`npm run verify` runs type checking, oxlint, oxfmt verification, a clean server/test
compilation, the complete Node test suite and both web builds. It reuses that fresh
server compilation instead of compiling it again. `npm run check` and `npm run build`
remain independent commands when only source checks or a fresh build are needed.
Use `npm run fmt` to format source. After a focused change, run the relevant tests
before full verification:

```sh
npm test -- secretary-statement-review imports
# Equivalent exact paths are accepted:
npm test -- test/secretary-statement-review.test.ts
```

`npm test` always compiles fresh sources and runs every test when no names are given.
Focused runs print their selected file count; unknown names fail instead of silently
running no tests. They do not replace `npm run verify` before integration. The runner
uses isolated processes and Node's available CPU count; set
`TILLPOOL_TEST_CONCURRENCY` to a positive integer to override the worker count.
When sources have not changed since compilation, `npm run test:compiled -- imports`
reruns just that compiled test without rebuilding. It does not check freshness.
For local timing, build once and compare `npm run test:compiled` with different
`TILLPOOL_TEST_CONCURRENCY` values using your shell's timer. Keep the revision,
selected files and competing workloads the same; timings depend on the machine.

The build
produces the service and self-contained browser bundles; both share the financial
core. `npm run dev` starts browser mode on loopback. The dev server can read only
`index.html`, `src/`, `assets/` and `node_modules/`; extend `server.fs.allow` in
[vite.config.ts](vite.config.ts) if the app needs another source directory. It has no
offline worker or OCR files, so check those with a built edition. To exercise server
workflows, build first and run a separate instance with private disposable data:

```sh
npm start -- --host 127.0.0.1 --port 3001 --data /tmp/tillpool-review-UNIQUE --session-cookie tillpool_review
```

For renderer-only changes, `npm run build:ui` refreshes both web editions and the
browser copy without compiling the server. Use it only when the existing server
build is current. After verification, run relevant browser scripts directly against
those fresh builds instead of rebuilding before each script. Keep builds, source
checks that clean `build/`, and running integration scenarios sequential.

Choose an unused data directory and cookie name. Populate it with synthetic
records. Never test writes, imports, cleanup, restore, agent execution, or schedule
changes against a real household. Keep fixture keys, documents, databases, provider
configuration, and generated bundles outside Git. Server and browser mode have
different storage capabilities; describe which mode was actually checked.
Fully consume or close fixture document download streams before deleting their
data directory.

## Optional Basaltwater integration

Use `basaltw node doctor --project .` to check the selected runtime. If the shell
uses a different Node version, prefix a command with `basaltw node exec --project . --`,
for example `basaltw node exec --project . -- npm ci`.

After `npm run verify`, [the project recipes](basaltwater-agent.json) select the
pinned Node runtime and reuse the fresh builds. With the project's Playwright
browsers installed, run the checks sequentially on disposable records.

```sh
basaltw agent visuals check loading --repository . --timeout 600
basaltw agent visuals check ocr --repository . --timeout 600
basaltw agent visuals check transfers --repository . --timeout 600
```

The [browser guide](docs/reference/browser-support.md) covers the same checks
without Basaltwater. Use `basaltw manifest survey` after changing a referenced
script or output path. The [hosting guide](docs/reference/local-hosting.md#update-an-existing-installation)
covers read-only checks for an existing forward.

## Project conventions

Financial changes belong in `src/shared`, with regressions for meaningful money,
audit, conflict, and recovery cases. Keep exact-cent arithmetic and revision
checks. A UI filter or recent-activity limit must leave totals and full exports
complete. Retained source IDs and history must remain inspectable after voids or
configuration archival. Record formats are current-only. Changes need explicit rejection and recovery
coverage plus documentation of their version boundary; do not add old-release
normalizers or compatibility aliases. Coordinate any installed-data conversion
with a private rollback checkpoint before publishing.

For interface work, inspect the rendered result and exercise real controls with
synthetic data, including a narrow viewport and relevant Back/Forward, reload,
empty, and failure states. The supported engines are Chromium and Firefox in
service and browser-only modes; see [the support matrix](docs/reference/browser-support.md)
for commands and recorded coverage. This does not establish Safari or native
desktop compatibility. [Desktop checks and manual release builds](docs/reference/desktop.md)
validate Electron separately; native packages are not built on every commit.

After collecting any desktop ZIPs you need, preview cleanup of Forge's
temporary maker output with
`basaltw agent storage clean-generated "$PWD" --rule desktop-maker-output`
from the checkout. Add `--apply` while packaging and verification are idle.
On systems without Basaltwater, remove only `out/make` and `out/make-results`
after the same checks. Keep the packages and checksums in `release/`.

Record meaningful test runs and release follow-ups in the
[testing matrix](docs/reference/testing-matrix.md), including the tested commit,
platform, date, evidence and limitations. Use its status key; agent/CI passes are
`labbed`, while `verified` records human QA or an explicit evidence-based acceptance.
Preserve older evidence when a changed candidate needs a rerun.

Update the affected [reference documents](docs/reference) when behavior changes.
Keep design targets in `docs/planning` distinct from shipped behavior. See
[self-hosting](docs/reference/local-hosting.md) for setup and release checks. When
maintaining an existing installation, preserve its records, access key, ports and
proxy settings. Keep machine-specific instructions and run logs in private local
notes, outside tracked documentation. Do not include actual household facts, raw
exports, original documents or credentials in changes or issue reports.

## Find the relevant code

- [The app shell](src/web/main.tsx) coordinates navigation, commands and the active
  workspace. [Workspace access](src/web/workspace-access.tsx) contains setup and
  unlock forms. [Routes](src/web/routes.ts) define the URL contract.
- [The shared ledger](src/shared/domain.ts) defines the records and validates
  commands. Browser and service persistence are wired through
  [the storage adapters](src/web/storage.ts) and [the HTTP service](src/server/http.ts).
- [Invoice payment linking](src/web/invoice-payment.tsx) is shared by Receivables
  and the Secretary. [Portfolio forms](src/web/portfolio-forms.tsx) handle stale
  drafts and retry identities for portfolio commands.
- [The offline worker](scripts/offline-worker.js) handles caching and updates.
  [The precache build script](scripts/precache.mjs) supplies its asset manifest
  and emits the worker used by the built app.

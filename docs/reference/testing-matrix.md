# Release testing matrix

Use disposable synthetic records for release verification. Keep raw exports,
credentials, screenshots and machine-specific logs outside Git. Record the date,
revision, platform, commands and scope for each candidate.

## Status key

| Status | Meaning |
| --- | --- |
| `planned` | A specific check is queued; no passing result is implied. |
| `in progress` | A check is running or actively being exercised; record its owner/run. |
| `untested` | No qualifying result is recorded for this scope/revision. |
| `labbed` | Agent-driven use or automated checks confirmed the stated scope working. |
| `verified` | Accepted through human QA, or explicitly judged reliable from labbed evidence. Record which basis, the acceptance date and reason for any inference. |
| `failed` | The check completed with an unresolved failure. Keep the failure evidence. |
| `blocked` | The check could not finish; record the obstacle, not a pass. |
| `out of scope` | Excluded from this release's promised/tested targets; state why. |

These are labels, not an automatic promotion ladder. CI/agent passes below start
as `labbed`; they do not assert human QA. A `verified` inference must stay within
the labbed platform, workflow and relevant code/runtime boundaries. A passing
test suite does not verify every UI path, native dialog or provider model.

## Repeatable checks

| Scope | How to check |
| --- | --- |
| Source and both web editions | Run `npm ci` and `npm run verify` with the pinned Node version. This covers types, lint, formatting, financial invariants, authenticated service contracts, data ownership, backup, restore and audit replay. |
| Locked dependencies | Run `npm run audit:dependencies` and `npm run audit:signatures`. Check the [dependency review](dependency-policy.md) when the locked graph changes. |
| Chromium and Firefox | Follow the [browser support matrix](browser-support.md) for service and browser-only coverage. Include synthetic workspace creation, record and document flows, reload, navigation and the relevant failure cases. |
| Backup and transfer between editions | Run `npm run check:transfers` and the [restore drill](upgrade-and-restore.md#repeatable-synthetic-drill). Verify exact ledger history and checksums for retained originals. |
| Offline GitHub Pages | Run `npm run build:pages` and `npm run test:pages`. Rehearse the [Pages workflow](public-release.md#github-pages) before enabling deployment. Check the uploaded artifact against the tested build. |
| Linux and Windows x64 Desktop | Build both native artifacts and follow the [desktop checks](desktop.md#runtime-boundary-and-validation). Exercise real file dialogs, restore, save, interruption and profile reopen with disposable data. |
| Release downloads | Verify checksums, metadata, dependency review, exact ZIP contents, package permissions and fuses for each downloaded candidate. Check signatures and OS trust prompts when distributing signed packages. |
| Public source | Review the complete [public repository tree and refs](public-release.md). Check commit metadata and exclude private build records and household data. |

Windows native file pickers and platform signing need separate acceptance. Safari
and macOS release builds are outside the default target set. The browser checks
do not cover every installed derivative, real phone, assistive technology, storage
quota or operating system dialog.

## Tillpool release evidence

| Date | Candidate | Status | Evidence and scope |
| --- | --- | --- | --- |
| 2026-11-29 | `517689a` hosted desktop rehearsal | `labbed` | The [artifact-only release workflow](https://github.com/Tillpool/tillpool/actions/runs/46324847625) passed on Windows x64 and Linux x64. The Linux job passed on rerun after a malformed npm registry response. Both ZIPs passed archive integrity, checksum, exact build and dependency metadata, and `gh attestation verify` checks for the exact source digest, desktop release workflow and GitHub-hosted runners. The run used unsigned artifacts and skipped draft creation. Windows signing and optional macOS signing and notarization still need credentials and native verification. |
| 2026-11-29 | `517689a` oversized upload handling | `labbed` | The [initial Windows rehearsal](https://github.com/Tillpool/tillpool/actions/runs/46324261379) hit a TCP reset during the oversized upload test. The revised candidate passed all 890 tests and both web builds locally. A stalled request also received HTTP 413 within the bounded response window. The packaged Linux app passed local integration, and hosted [source checks](https://github.com/Tillpool/tillpool/actions/runs/46324834275) and [Pages checks](https://github.com/Tillpool/tillpool/actions/runs/46324834269) passed. |
| 2026-11-29 | `ddc6927` loopback and private storage | `labbed` | Node 24.22.3 on Linux x64. All 890 tests and both web builds passed. A disposable CLI service bound `localhost` and `::1` to numeric loopback addresses, returned 401 for the locked workspace, and served the exact HTML and entry scripts for both editions. It rejected a linked ledger before creating a key. The packaged Linux desktop passed sandbox, private-origin, release-fuse, recovery and OCR checks. Hosted [source checks](https://github.com/Tillpool/tillpool/actions/runs/46324495337) and [Pages checks](https://github.com/Tillpool/tillpool/actions/runs/46324495316) passed. |
| 2026-11-29 | `fa59dca` dependency verification | `labbed` | The advisory audit found zero advisories. npm verified 180 registry signatures and 60 attestations. A synthetic npm audit recovered on the fourth attempt after malformed registry responses, while a cryptographic error exited on the first attempt. The previously failed [Pages workflow](https://github.com/Tillpool/tillpool/actions/runs/46319491731) also passed its rerun. |
| 2026-11-29 | `958b2d7` live Pages recheck | `labbed` | The [public Pages site](https://tillpool.github.io/tillpool/) redirected HTTP to HTTPS. The live build marker and worker reported `2a1fc0c97cc45023`. The served HTML, entry script and stylesheet matched the worker's digests. The reviewed candidate had a different build ID and awaits an authorized rollout. |
| 2026-11-29 | `f09dd65` request and release security | `labbed` | Linux x64, Node 24.22.3. All 887 tests and both web builds passed. The advisory audit found zero advisories, and npm verified 180 registry signatures and 60 attestations. Chromium and Firefox passed service and browser scenarios. A disposable HTTPS proxy confirmed that login and logout set and clear the Secure cookie and that the revoked session receives 401. The packaged Linux desktop passed its integration checks. Actionlint and synthetic release tests verified that draft creation stops if any requested ZIP attestation fails. Hosted attestation verification and platform signing remain release acceptance checks. |
| 2026-11-29 | `a49946c` edition security audit | `labbed` | Linux x64, Node 24.22.3. Clean install with installation scripts disabled. Full-tree audit found zero advisories. npm verified 180 registry signatures and 60 attestations. All 885 tests and both web builds passed. A disposable CLI service rejected overlapping private storage before key creation, returned 401 for the locked workspace, and served the exact HTML and entry assets for both editions. |
| 2026-11-29 | `a49946c` browser security | `labbed` | Chromium 159 and Firefox 159 passed the service and browser scenarios. Both engines showed only the top-level-tab notice in a framed Pages build and passed offline OCR, encrypted recovery and the incremental update checks. The live Pages deployment at `958b2d7` served build `2a1fc0c97cc45023`. Its HTML, entry script and stylesheet matched the digests in its served worker. |
| 2026-11-29 | `a49946c` desktop and release security | `labbed` | A locally packaged Linux x64 candidate passed sandbox, private-origin, release-fuse, package-content, file-permission, OCR and recovery checks. The unsigned ZIP passed its archive integrity check and contained the tested ASAR bytes. The release workflow passed actionlint. No public desktop tags or releases were available for historical binary comparison. Native Windows/macOS, signing, notarization and hosted attestation execution were outside this run. |
| 2026-11-26 | 0.1.0-test.3 | `labbed` | Node 24.22.3 and Vite 8.4.0 on Linux x64. Clean locked install, 882 tests, typecheck, lint, formatting, and both web builds passed. The full-tree advisory audit found zero advisories. Verified 180 registry signatures and 58 attestations. |
| 2026-11-26 | 0.1.0-test.3 | `labbed` | Chromium 159 and Firefox 159 passed the Pages project-path install, cache inventory, offline cold reopen, mixed PDF OCR, and update with a saved workspace. |
| 2026-11-26 | 0.1.0-test.3 offline optimization | `labbed` | Linux x64, Chromium 159 and Firefox 159. The full Pages precache went from 24.56 MB to 21.70 MB after removing a duplicate WASM file. A synthetic HTML-only release fetched 1.1 KB of app assets plus about 26 KB for the worker, down from 24.56 MB of app assets. Measured raw response bodies with `npm run test:pages`. Both browsers rejected inconsistent release bytes, deferred manual activation while a second tab was open, and reopened the updated app offline with the saved workspace intact. |
| 2026-11-26 | 0.1.0-test.3 source refactor | `labbed` | Linux x64 and Node 24.22.3. `npm run verify` passed all 882 tests and both web builds. Chromium 159 and Firefox 159 passed forecast boundaries, transaction repayment cancel/save, and Secretary payment linking and retries in the service and browser-only editions. Both engines passed the Pages project-path install, offline OCR, inconsistent release rejection, and single-tab incremental updates with the extracted worker. |
| 2026-11-26 | 0.1.0-test.3 source refactor | `labbed` | Chromium 159 and Firefox 159 passed workspace setup, service unlock, search and income/expense entry in the applicable editions. Both browsers updated a synthetic workspace from the previous Pages artifact, fetched only 30 changed app assets plus the worker, and reopened the workspace offline. All 268 files in the GitHub Actions Pages artifact matched the tested local build. |
| 2026-11-27 | 0.1.0-test.3 public source rehearsal | `labbed` | A clean checkout of the single-commit public bundle passed a locked install, dependency audits and all 882 tests on Linux x64 with Node 24.22.3. The service started with production dependencies alone and served exact entry assets for both editions. Chromium 159 and Firefox 159 exported and restored an encrypted recovery bundle across separate offline Pages profiles and verified the ledger and original attachment. The static fixture received no cookies or referrers and saw no requests outside its origin. |
| 2026-11-28 | `85b9a17` public Pages rehearsal | `labbed` | The [artifact-only run](https://github.com/Tillpool/tillpool/actions/runs/46176211918) passed dependency checks, all 882 tests and Pages checks in Chromium 159 and Firefox 159 on its second attempt. The first attempt received a malformed npm registry attestation response. All 268 artifact files matched the local build. Both browsers also passed the offline OCR, recovery and update scenario at the root of a disposable loopback origin. |
| 2026-11-28 | `67e22d9` public Pages deployment | `labbed` | The [deployment workflow](https://github.com/Tillpool/tillpool/actions/runs/46177815995) passed dependency checks, all 882 tests and offline update tests in Chromium 159 and Firefox 159. At `https://tillpool.github.io/tillpool/`, HTTP redirected to HTTPS and all 268 served files matched the workflow artifact and local build. Both browsers installed the app from Pages and reopened a synthetic workspace offline, ran mixed PDF OCR and restored an encrypted recovery bundle containing the ledger and original attachment in a separate profile. |
| 2026-11-28 | `958b2d7` browser-only Secretary removal | `labbed` | All 883 tests passed with Node 24.22.3 on Linux x64. Chromium 159 and Firefox 159 passed hosted and browser-only Inbox and Settings checks. Both browsers upgraded between the exact old and new Pages artifacts on loopback, reopened the same records offline and followed legacy links to the regular Inbox and Settings. All 268 live HTTPS files matched the tested build. Fresh Pages profiles passed offline OCR and encrypted recovery. See the [deployment workflow](https://github.com/Tillpool/tillpool/actions/runs/46180124478). |

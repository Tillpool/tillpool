# Tillpool Desktop

Electron runs the existing local storage service and financial core on your
computer. No hosted account or separately installed Node runtime is required.
The desktop, hosted service and offline browser editions exchange the same
complete encrypted **.tillrec** files. Copies are independent; they do not sync.
The record schema and recovery format have not changed.

Use the [release testing matrix](testing-matrix.md) for dated platform coverage,
native acceptance status and remaining release checks.

**Navigate → Back / Forward** follows the app's page history. Shortcuts are
**Alt+Left / Alt+Right** on Linux and Windows, and **Cmd+[ / Cmd+]** on macOS.
The actions are disabled when there is no corresponding history entry.
**File → Backup & restore** changes tools within the open app, preserving unsent
Inbox forms. Save temporary captures and source edits before closing or reloading;
their [retention limits](document-review.md) differ from saved records.

## Install, update and keep your records

Our manual release workflow builds and tests portable ZIP apps for Windows x64
and Linux x64 (glibc). We do not provide macOS builds or run macOS CI. macOS Intel
and Apple Silicon packaging, signing and integration checks remain available for
local builders and forks; enable the optional CI targets as described below.
macOS-specific regressions may go undetected without community testing.

Extract the entire ZIP before launching `Tillpool.exe`, `Tillpool`, or a
community-built `Tillpool.app`. On macOS move the app into Applications.
Linux needs a working desktop and Electron's normal
Chromium system libraries/sandbox support; never run as root or disable its sandbox.
These are ZIP applications, without installers, auto-start services or an updater.

Each artifact has a SHA-256 checksum, build metadata (commit, runtime, architecture
and signing status) and dependency review. Verify the checksum against the
release attachment. Optional GitHub build provenance requires an eligible
repository/account: enable **attest_provenance** for that run, then verify with
`gh attestation verify FILE.zip --repo Tillpool/tillpool`. Attestation is off
by default because GitHub does not support it for user-owned private repositories.
After the build uploads its tested artifacts, a separate job attests the ZIPs.
When provenance is requested, draft creation verifies each attachment ZIP
against a GitHub-hosted attestation for the desktop release workflow at
the selected source commit. A failed verification blocks the draft.
Unsigned test builds can trigger OS trust warnings; use signed, notarized macOS
and signed Windows artifacts for distribution. The workflow requires actual
credentials when signing is requested and never silently downgrades to unsigned.
It checks the packaged Windows executable's Authenticode signature or the macOS
app's code signature and stapled notarization before creating the ZIP.
Linux ZIPs are checksummed and can be attested, without an OS signing step.

Data is outside the application, in Electron's per-user application-data folder:

| OS | Default data folder |
| --- | --- |
| Windows | `%APPDATA%\Tillpool` |
| macOS | `~/Library/Application Support/Tillpool` |
| Linux | `$XDG_CONFIG_HOME/Tillpool` or `~/.config/Tillpool` |

**File → Show data folder** reveals the actual folder. The `workspace/` directory
contains the ledger, documents and private backend configuration. Chromium's
profile holds interface preferences and temporary recovery staging separately.
Only one app instance can use a profile at a time. The desktop workspace is
separate from a browser profile and any existing hosted service installation.

Desktop originals use SHA-256 physical filenames so IDs differing only in case,
or resembling Windows reserved names, remain distinct on every target OS. Their
original IDs and metadata remain unchanged in transfers. `document-storage.json`
records this layout; reopening and moving the document directory preserve it.
A populated, unmarked directory or a different declared layout is rejected without
converting its files. For a pre-release desktop profile created before this layout,
save a complete backup with that build and restore it into an empty new profile.
Existing hosted stores keep their configured filename layout.

For a manual update, first save a complete encrypted backup, quit Tillpool,
replace the extracted application with the new version, and reopen it. Keep the
data folder. Removing the application does not erase that folder. To move to
another computer or edition, use **Backup & restore** and verify the incoming
copy before activation. Do not copy a live SQLite database. With the app fully
closed, a private copy of the entire data folder is also useful as a rollback
checkpoint. Only current formats are accepted; read version-boundary notes
before replacing an older application.

The active database, originals and private settings are **unencrypted at rest**.
OS disk/account protection and independent encrypted backups remain necessary.
Native Save dialogs stream `.tillrec` and open `.tar` archives to disk without the
browser fallback's 32 MiB limit. A failed or cancelled stream cannot publish a
partial destination; temporary `.part` files can remain after a forced process
termination and may contain private bytes. Ordinary downloads also use native
save dialogs. An interrupted ordinary download shows a failure message so the user
can retry before relying on that copy; cancelling a download does not show an error.
Restore previews use Chromium private staging, bounded uploads and
final document checksum verification before ledger activation.

Scheduled backups are off by default and run only while the app is open.
Select an independent backup location and keep an off-device copy. Optional
host agents and video tools use executables installed and authorized by the
user; a desktop launched from a GUI can have a different PATH from a terminal.
No agents, provider credentials or ffmpeg are bundled or enabled automatically.
Local PDF/OCR and image optimization use bundled assets and native N-API canvas.

## Development and packaging

Use the pinned Node version and locked dependencies:

```sh
npm ci
npm run desktop:install
npm run desktop:dev
```

Dependency lifecycle scripts stay disabled. `desktop:install` is the explicit,
reviewed exception that downloads only the pinned Electron binary and verifies
its bundled checksums. Development uses **Tillpool Development** with a separate
profile. For isolated testing or a deliberately chosen data location, pass an
absolute `--tillpool-data=/path/to/private-folder` argument to the executable.
Never aim a development session or test at a real household's folder.

```sh
npm run check
npm run desktop:package
npm run check:desktop -- --packaged
npm exec electron-forge make -- --from-package
node scripts/desktop-artifacts.mjs
```

`desktop:package` builds the service, desktop TypeScript/preload, desktop Vite
bundle, OCR assets and icons, then packages with Electron Forge. Native packages
are in `out/`; makers create ZIPs under `out/make/`. `desktop:make` performs both
steps directly. Before collecting another local build, move the previous
`release/` output aside and clear stale ZIPs from `out/make/`. Collection requires
one ZIP matching the current version and native target and never overwrites an
existing set of release artifacts. Build on the target OS and architecture so
optional native canvas dependencies match. `npm run build` continues to build only
the hosted and static browser editions. Desktop builds perform one clean TypeScript
compilation covering the service, desktop/preload and synthetic test support; they
do not run a separate server compilation first. Server/test builds clean `build/`; rebuild desktop
before launching after those commands. Never run a cleaning build concurrently
with desktop integration tests. The Windows source tests compile disposable
synthetic runner executables using the .NET Framework C# compiler included on
the native CI image; these fixtures and the compiler are not part of the app.

`npm run check:desktop` tests the development app. On headless Linux, use:

```sh
env -u DISPLAY -u WAYLAND_DISPLAY XDG_SESSION_TYPE=x11 \
  xvfb-run -a --server-args='-screen 0 1280x900x24 -nolisten tcp' \
  npm run check:desktop
```

Ubuntu installations that restrict unprivileged user namespaces need an AppArmor
profile for the exact Electron executable. The manual CI workflow temporarily
loads profiles for its two owned binaries and removes them afterward. For a
local installation, an administrator can review the output of
`node scripts/desktop-apparmor.mjs /absolute/path/to/Tillpool` and install that
profile using the distribution's AppArmor tools. Keep it aligned with the app's
installed path; do not disable system-wide user namespace restrictions or
Chromium's sandbox.

Use the same wrapper with `-- --packaged`. Tests own disposable profiles and
synthetic documents with case-distinct IDs, assert renderer isolation, transfer checksums, real OCR,
image optimization, graceful shutdown and persistence after reopening. A mixed
selectable/scanned PDF must retain both pages and exact source amounts in Inbox
analysis and Media reading, including from the packaged app. Development
tests additionally exercise the native save bridge, cancellation and a 34 MiB
stream with a stubbed dialog selection. Real Chromium downloads verify original
bytes, an interrupted filesystem save's error message and quiet cancellation.
Packaged tests retain all release fuses; they use a loopback Chromium debugging
endpoint only in their owned launch,
because the packaged Node inspector is disabled. No production testing bypass
or sandbox-disabling flag is provided. Screenshots/runtime evidence stay in a
printed temporary directory. Native picker interaction and OS trust prompts
still need manual acceptance on each target system.
Both runs use an owned synthetic ffmpeg executable to verify that cancelling a
video job or closing the app stops its external tool and retains the original.

## Manual GitHub builds and releases

[Desktop release](../../.github/workflows/desktop-release.yml) has only
`workflow_dispatch`. Pushes to `main` and maintainer dispatches of the Checks
workflow run the existing source checks. Desktop packaging and releases run
through the Desktop release workflow.

1. In GitHub Actions choose **Desktop release → Run workflow**, selecting the
   source branch or tag. Keep **target: all** for a stable release; this selects Linux
   x64 and Windows x64 by default. Choose one enabled native target for a focused
   build/test run or test prerelease. Leave **publish_draft** off when only CI
   artifacts are needed.
   Enable **attest_provenance** only when the repository supports it.
2. Enable **signed** when the `desktop-release` environment's signing secrets
   are configured. For a draft, first set the package version and create its
   matching `vVERSION` tag at the exact source commit. Enter that existing tag
   and enable **publish_draft**. Mismatched or missing tags fail before building.
3. The selected native jobs install frozen dependencies, run source/advisory/signature
   checks, test development and packaged apps, make ZIPs from those tested
   packages, checksum them and upload the artifacts for optional attestation. Download them for
   manual OS acceptance. Build artifacts expire after 14 days.
4. Stable draft publication requires **target: all**. A package prerelease version
   such as `0.1.0-test.3` may select one target, such as **linux-x64**, and creates
   a draft marked **prerelease**. Both routes wait for every selected target to pass.
   Before attaching files, the workflow verifies exactly the selected targets' ZIPs and their
   checksums, dependency reviews and build metadata against this source commit,
   CI run, version, Electron runtime and signing/provenance selections. Missing,
   unexpected or mixed artifacts fail publication. Lightweight and annotated tags
   are checked using the tag ref itself. Review the draft, signing status,
   checksums and native behavior; publish it manually in GitHub. This workflow
   never publishes a release by itself. For a test prerelease, keep the prerelease
   flag and do not select it as the latest stable release when publishing manually.

For Linux manual QA, extract the complete ZIP, verify its checksum, and start
with an empty disposable profile rather than an existing household:

```sh
sha256sum -c tillpool-0.1.0-test.3-linux-x64.sha256
unzip tillpool-0.1.0-test.3-linux-x64.zip -d tillpool-test
test_profile=$(mktemp -d "${TMPDIR:-/tmp}/tillpool-qa.XXXXXXXX")
"./tillpool-test/Tillpool-linux-x64/Tillpool" --tillpool-data="$test_profile"
```

Substitute the downloaded version in filenames. Keep the selected profile path
for quit/reopen checks, and follow the native acceptance checklist below.
Use only synthetic records in a temporary profile; choose a durable private
folder for records that must survive temporary-file cleanup.

To enable macOS CI in a fork, enable GitHub Actions, then add the **repository
Actions variable** `DESKTOP_MACOS_BUILDS` with the exact value `true` under
**Settings → Secrets and variables → Actions → Variables**. This is a
[configuration variable](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-variables),
not a secret or an environment-scoped variable. The preparation job reads it
before scheduling native runners. With it enabled, **target: all** includes both
macOS Intel and Apple Silicon, and the `darwin-x64` / `darwin-arm64` choices allow
focused tests. Without it, macOS selections fail before any macOS runner starts.
Remove the variable or set it to `false` to return to Linux and Windows only.
Local native macOS build commands do not require this CI variable.

Each run saves its enabled and selected targets during preparation and uses that same
selection for draft verification and release notes. The default all-target draft requires
two ZIPs and their supporting files; a macOS-enabled fork draft requires four.
Focused test prereleases require one ZIP and its three supporting files. Their
release notes name only the selected platform, and missing or extra attachments
fail verification.
Extra macOS attachments are rejected when macOS was disabled, and missing macOS
attachments are rejected when it was enabled. Existing macOS test artifacts and
the shared backup format are unaffected.

The `desktop-release` environment can use repository protection/required reviewers.
Only the optional draft job receives repository contents-write permission.
Native build jobs have read-only repository permissions. Only the optional
attestation job receives identity and attestation write permissions.
Actions are pinned to reviewed full commit IDs. No live household or deployment
configuration is used by release jobs.

Signing environment secrets:

| Platform | Secrets |
| --- | --- |
| macOS (opt-in forks/local builders) | `MAC_CERTIFICATE_BASE64` (Developer ID Application PKCS#12), `MAC_CERTIFICATE_PASSWORD`, `MAC_SIGN_IDENTITY`, `MAC_NOTARY_KEY` (App Store Connect `.p8` contents), `MAC_NOTARY_KEY_ID`, `MAC_NOTARY_ISSUER` |
| Windows | `WINDOWS_CERTIFICATE_BASE64` (code-signing PFX), `WINDOWS_CERT_PASSWORD` |

Signing preparation and packaging receive only the credentials for that target
when signing is enabled. The ZIP step archives the existing tested package
without signing credentials.

macOS credentials use a temporary keychain. Windows certificates use a temporary
runner file. Cleanup runs immediately after the packaging step, even on failure.
Notarization uses Apple's API key. Secrets stay out of the bundle and tracked
configuration. Local signing can supply the
paths and environment variables consumed by `forge.config.mjs`; CI is the
documented release route. Hardware/cloud-only Windows signing needs a separately
reviewed signing provider configuration instead of the file-certificate path.

## Runtime boundary and validation

The main process owns the window, restrictive permissions/navigation and a
narrow sender-validated streaming-save bridge. The sandboxed, context-isolated
renderer has no Node integration or generic filesystem/IPC interface. A secure
`tillpool://app/` protocol forwards requests to an ephemeral loopback service;
its random session credential stays in trusted processes and is not stored in
renderer cookies or URLs. Direct unauthenticated loopback API calls are rejected.
The renderer cannot fetch external network resources. HTTPS links require user
confirmation before opening in the default browser.

A utility process owns SQLite and service jobs. Parsing/OCR/media processing runs
in additional bounded utility processes; it does not depend on RunAsNode.
Completed jobs wait for acknowledgement of their final result before exiting.
Video cancellation stops and reaps the owned ffmpeg process. App shutdown waits
for worker cleanup and terminates unresponsive workers after a deadline.
Linux packaging removes shared write permissions and special permission bits from
regular files and directories while preserving executable bits. Packaged checks
assert these permissions before the ZIP is made.
Forge packages only compiled app/runtime dependencies and desktop assets in ASAR,
unpacks native libraries, and enables integrity/ASAR fuses while disabling
RunAsNode, NODE_OPTIONS, Node CLI inspection and file-protocol privileges.
Dependency licenses remain in the package; Electron includes its own notices.
Electron enforces embedded ASAR integrity on macOS and Windows; Linux relies on
filesystem and OS protection for installed application integrity.

Repeat native acceptance for each release using disposable synthetic records:

1. Extract the ZIP and launch with a fresh absolute `--tillpool-data` folder.
   Restore a complete copy through the real picker, inspect its preview, then
   activate it. Include retained documents and a file larger than an upload chunk.
2. Cancel a native save, then save a complete encrypted copy. Restore it into a
   separate browser profile, add an identifiable transaction, export it, and move
   it through a disposable service back to Desktop. Compare complete ledger
   history and document bytes, allowing only edition-specific storage locations
   and their corresponding operation fingerprints to change.
3. Verify that previewing does not activate the copy, and that confirming retains
   the previous workspace. Quit, replace the extracted app, and reopen the same
   test profile. Recheck balances, history and original checksums.
4. Save an open archive through the native dialog, including an existing-file
   destination, and inspect it with an independent TAR reader. Compare its JSON,
   CSV views, originals and manifest checksums. Keep native Windows dialogs and
   distribution trust/signing checks separate from Linux acceptance.

See Electron's [security checklist](https://www.electronjs.org/docs/latest/tutorial/security),
[utility processes](https://www.electronjs.org/docs/latest/api/utility-process),
[Forge fuses](https://www.electronforge.io/config/plugins/fuses),
[GitHub runner architectures](https://docs.github.com/en/actions/reference/runners/github-hosted-runners) and
[attestation availability](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations)
for the upstream basis of these choices.

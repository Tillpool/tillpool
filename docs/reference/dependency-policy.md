# Dependency policy

Keep the dependency graph small and understandable while delivering dependable workflows. This applies to server code, browser bundles, build tools, and their transitive packages.

## Admission and updates

- Prefer suitable Node/browser APIs. Add a package for a specific benefit that exceeds implementation and maintenance cost.
- Record purpose, runtime/build scope, license, source, maintenance signals, resolved dependency tree, and install-script behavior.
- Pin direct versions and toolchains; commit one lockfile and use frozen installs in CI. Review update diffs and affected tests before merging.
- Disable dependency lifecycle scripts by default. Document and constrain any necessary reviewed exceptions for the selected package/tool version.
- Keep build environments separate from financial data and production secrets. Publish prebuilt artifacts and dependency/license metadata.
- Check advisories and available provenance/signatures alongside review. These checks supplement judgment; lockfile integrity alone does not establish trustworthy package contents.

## Baseline scope

Runtime packages provide React/ReactDOM, incremental browser hashing, PDF/OCR,
English language data and server canvas support. The shared CSV/TSV parser is
application code with explicit limits and regression coverage. TypeScript, Vite,
oxlint, oxfmt and Playwright are development tooling and receive the same review.
See the dependency report for the exact installed graph and package purposes.

HTTP, filesystem, cryptographic primitives and basic testing use Node APIs;
IndexedDB uses a narrow browser adapter. SQLite uses built-in `node:sqlite` from
the pinned Node runtime. Add a maintained specialized library when protocol/format
correctness or security would otherwise require substantial custom implementation.

Normal operation uses bundled assets and installed runtime artifacts, with no CDN scripts, remote package resolution, or required hosted services. Review transitive changes even when direct package names remain unchanged.

## Refreshing the dependency report

After `npm ci`, run `node scripts/dependencies.mjs` to refresh package metadata in
[`dependencies.json`](dependencies.json). The script preserves manual admission and
maintenance notes, review dates, install history, signature evidence, and reviewed
optional artifacts for other platforms. It includes all npm installation hooks,
including preparation hooks, without executing them.

Missing required packages, unreadable manifests, mismatched installed versions,
unreviewed artifacts, or a changed production tree stop the script before it
overwrites the report. After a dependency change, review the exact locked versions
and integrities and update their records and production tree before refreshing.
Run `npm audit` and `npm audit signatures` separately and record their actual results
and dates; generating metadata does not perform or renew that verification.

The desktop build uses a project-local adapter so Forge's `node-gyp` can read
headers with patched `tar` 8. It preserves the downloader's checksum verification
and supports both downloaded streams and local archives. The report records the
adapter's source hashes and installed links separately from signed registry
artifacts. Recheck clean header acquisition and desktop packaging on toolchain
updates, then remove the adapter when upstream supports a patched archive reader.

The [CI workflow](../../.github/workflows/checks.yml) also pins GitHub Actions to
full commit IDs. Review the official action release and resolved commit before
updating a pin. Its advisory and signature steps verify the installed locked
graph; they do not establish that every dependency is the latest release or that
all platform-specific optional artifacts have been installed and checked.

The full-tree audit includes development, peer and optional packages and fails on any advisory. See the [archived glob review](glob-mitigation.md).

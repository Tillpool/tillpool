# Security and vulnerability reports

## Report a concern

Use this repository's **Security → Report a vulnerability** option when private
reporting is available. If that option is absent, open an issue requesting a
private reporting channel without including exploit details or financial data.
Include the affected commit, service, desktop or browser-only mode, and reproduction steps
using synthetic records when a private channel is established.

Never attach household backups, original documents, access keys, session cookies
or provider configuration to a public report. A small synthetic reproduction is
more useful than a real financial dataset.

## Security boundaries

- The Node service binds to loopback. Access from other devices uses an
  operator-configured trusted TLS reverse proxy and one shared household key.
  Anyone with that key has household access; individual roles and multiple
  independent tenant accounts are not implemented.
- Use a dedicated origin for service and browser-only modes. Other applications
  on the same origin share the browser's storage boundary, regardless of URL path.
  The app opens workspace storage only in a top-level window. The service also
  sends a framing prohibition in its HTTP content security policy.
- Active databases, original files and private configuration are unencrypted on
  disk. Protect the service account, host and browser profile. Portable `.tillrec`
  and `.tillpool` backups are encrypted; CSV, tax handoff and projection exports
  contain readable financial information.
- The [desktop app](docs/reference/desktop.md) uses a sandboxed renderer and an
  authenticated private local service. Its main process, local OS account and
  bundled native code remain trusted. It has no automatic updater.
- Host-installed agents are optional and disabled by default. Their providers
  may run remotely. The app restricts tools and validates proposed data, but the
  host account, CLI installation and administrator configuration remain trusted.
- Imported records and recovery bundles are validated before activation. Keep
  independent backups and read the [current format boundary](docs/reference/current-format.md)
  before upgrading; old formats are intentionally rejected.

See [self-hosting](docs/reference/local-hosting.md),
[host-agent restrictions](docs/reference/host-agent-setup.md) and
[recovery contracts](docs/reference/recovery-bundles.md) for details. Automated
checks and dependency scans provide evidence for the paths they exercise, not a
security certification or coverage of every deployment configuration.

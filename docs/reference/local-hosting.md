# Self-hosting and release checks

Tillpool builds a loopback Node service and a self-contained browser-only site.
Use a dedicated origin for either mode: URL directories do not isolate browser
storage from other applications on the same origin. Keep installation addresses,
machine paths, access keys and operational logs in private operator notes.

## Build and run

Use the Node version in [`.node-version`](../../.node-version) and the locked
dependencies. From the checkout that will serve the app:

```sh
npm ci
npm run verify
npm start
```

The service binds to `127.0.0.1:3000`; the CLI and shared runtime reject
non-loopback binding before opening storage or starting background services.
Use `--host ::1` for IPv6. If you specify `--host localhost`, the service checks
the resolved address and binds directly to that numeric loopback address.
Put a TLS reverse proxy in front for access from other devices. It must preserve the host
and origin used by the browser and pass request bodies and cookies. Allow up to
8 MiB plus 64 KiB per request to support large workspace restores. Documents up to
1 GB are uploaded in chunks of at most 4 MiB. Keep access restricted to the
intended household.

Unlock requests are limited to 4 KiB. Failed keys share a per-connection-address
budget of 12 failures per minute, so a proxy may share that budget across clients.
A correct key can still unlock after that failure budget is exhausted; successful
logins do not reset it. The service still checks each supplied key after returning
429 for repeated failures. Keep the generated high-entropy key and enforce any
per-client request limits at the trusted reverse proxy. Configure the proxy to
overwrite `X-Forwarded-Proto` with its own scheme so HTTPS sessions receive
the Secure cookie attribute. Larger authenticated workspace requests retain their
separate record-size limit.

The service returns HTTP 413 and closes the connection for an oversized
JSON body or binary upload chunk. The same limits apply to requests with
and without a declared size. For a declared size just over the limit, the
server briefly discards the incoming bytes so the client can receive the 413.
Signing in again replaces the session cookie
presented by that browser. The service checks session validity again after
receiving a write body, so signing out while an upload is still arriving
prevents that request from starting a write. Operations already started
retain their existing completion or cancellation behavior.

`build/` contains the compiled server. `dist/web/` contains the service UI and
`dist/web/local/` the browser-only UI, copied from `dist/static/`. Deploy the full
directories, including workers, service-worker manifests and OCR resources.
The startup HTML preloads shared modules, including a separately cached React
runtime. Secondary screens load their scripts and styles when opened. Keep every
emitted asset when publishing a build. A failed screen load offers a retry.
Browser-only caching includes all screens so an unopened screen remains
available offline once caching completes.
The service needs the locked runtime npm dependencies alongside its build:
`npm ci --omit=dev --ignore-scripts` is suitable in a separate deployment directory
after building. Do not remove development dependencies from a checkout still used
for builds or checks.

The CLI also accepts `--host`, `--port`, `--data`, `--web-root`, `--documents` and
`--session-cookie`. Paths are resolved from the service's working directory.
Choose a distinct data directory and cookie for each installation or test service.
Keep the web root separate from service data, document storage and backup
directories. The service checks for overlapping paths at startup and when
storage locations change, including paths through symbolic links. Keep the key,
database files, and service configuration as regular files inside the private
data directory. Startup rejects symbolic and hard links for these files. Public files
under the web root are accessible before unlock. A standalone browser build
includes its content security and referrer policies in the generated HTML.

## Private storage

By default, service state lives in `~/.local/share/tillpool/`:

- `ledger.sqlite`: household records, workspace history and sessions.
- `service-key.txt`: generated private access key; read it locally to unlock the
  service and keep it out of logs, screenshots and version control.
- `documents/` and `document-storage.json`: original files and storage location.
- `analysis-settings.json`, `analysis.sqlite` and `secretary.sqlite`: optional
  host-agent configuration, analysis history and Secretary runtime state.
- Recovery and media configuration: private paths, passphrases and activation
  state, separate from portable financial records.

The service creates a private data directory and access-key file. Protect the
service account and its disk: active storage is not encrypted by the app.
Complete encrypted `.tillrec` recovery bundles include retained document bytes;
ledger-only `.tillpool` backups do not. Neither replaces a private backup plan for
host configuration. Keep independent copies and test recovery using disposable
synthetic records. See [complete recovery](recovery-bundles.md),
[storage configuration](workspace-and-documents.md#file-locations-and-recovery)
and [format boundaries](current-format.md).

Give each service its own data directory on its host. During startup the service
clears temporary reading, media and recovery copies whose recorded process is
gone. Folders from releases that did not record their process ID require a
manual check with the service stopped.

PDF/OCR engines and English data are bundled; no Python/system OCR installation
is needed. Optional video optimization requires a compatible host `ffmpeg`.
Optional host agents need their own installation/provider setup and are disabled
by default; see [host agents](host-agent-setup.md). A local CLI may use a remote
provider. Test provider access with synthetic text, never household records.

## Optional systemd user service

[`deploy/tillpool.service`](../../deploy/tillpool.service) is a template.
Copy it to the user's systemd configuration, then edit `WorkingDirectory` to the
absolute checkout path and `ExecStart` to the absolute pinned Node executable
reported by `command -v node`. The example `%h/tillpool` and `/usr/bin/node` paths
must match the installation before starting it. Keep the working directory stable;
do not point an established service at a temporary worktree.

```sh
install -Dm644 deploy/tillpool.service ~/.config/systemd/user/tillpool.service
# Edit the installed unit's paths before continuing.
systemctl --user daemon-reload
systemctl --user enable --now tillpool.service
```

Run the install command only for initial setup or an intentional unit update;
overwriting an existing configured unit can replace private paths and arguments.
User-service startup after logout/reboot depends on the host's login and lingering
configuration. The reverse proxy and TLS certificate trust are operator setup,
independent of the repository.

On graceful shutdown, the service stops accepting new backup requests and waits
for already accepted backups and recovery-setting changes before closing the
ledger. Failed backups finish their partial-file cleanup before shutdown completes.
The same lifecycle applies to the desktop app's owned local service.
Document analysis rejects new reading jobs, runner checks and settings changes
once shutdown starts. Requests already authorizing a source are checked again
before entering the analysis queue.

## Update an existing installation

Read the format boundary before updating; no old-format converter is shipped.
Preserve a private rollback checkpoint of records, originals, configuration and
the previous app when a release changes supported formats.

Run the contributor checks and build both modes in the configured checkout.
Then restart the service, for example:

```sh
systemctl --user restart tillpool.service
systemctl --user is-active tillpool.service
curl --fail --silent --show-error http://127.0.0.1:3000/health
```

From the checkout with both freshly built editions, run the read-only release
check against the loopback service and its trusted HTTPS origin. Replace the
example addresses with your own.

```sh
npm run check:hosting -- http://127.0.0.1:3000 https://books.example.org
```

Supply only origins, without paths, query strings or credentials. For a
loopback-only installation, supply just its address. The command checks the
local `dist/web/local/` copy against the entire `dist/static/` tree. At each
origin it then checks the health response and schema, requires HTTP 401 from
`/api/workspace` without a session, and compares the served bytes for both editions
against their builds. This covers `/` and `/local/`, entry scripts, preloaded
modules, stylesheets, build markers and offline workers. Redirects, TLS trust
failures, missing files and mismatches fail the check. Keep your household key
out of the command.

For a release or proxy change, add `--offline-assets` to check every file listed
in each local offline worker, including deferred screens, styles, PDF workers and
OCR data. This makes hundreds of requests per origin. It checks the worker's
version against the local build marker, each file against its recorded SHA-256
digest and the served bytes against the local file. The default check skips
these extra downloads.

```sh
npm run check:hosting -- --offline-assets http://127.0.0.1:3000 https://books.example.org
```

On a Basaltwater host, `basaltwater-web routes --project . --json` lists linked
forwards. Confirm the target port and the backing user unit's working directory
against the private operator notes before restarting it. Use the trusted HTTPS
origin from the matching route. If Node needs the system trust store, set
`NODE_OPTIONS=--use-system-ca` for the check.

Preserve the established URL, ports, proxy upload limit and
private state. Leave the configured service running.

Documentation-only changes need no restart when these checks show that the served
app already matches the current build. Browser mode offers **Update app** when a
new service worker is waiting. Close other Tillpool tabs before applying it.
Rerun the [browser checks](browser-support.md) and
[contributor validation](../../CONTRIBUTING.md) against the current build.

## Standalone browser mode

Build `dist/static` with the pinned Node version. Serve it on localhost or a
dedicated trusted HTTPS origin:

```sh
npm ci
npm run build:static
python3 -m http.server 8080 --bind 127.0.0.1 --directory dist/static
```

Open `http://127.0.0.1:8080`. Financial records remain in that browser profile's
IndexedDB. The first successful load needs a connection to cache the app, workers
and OCR data; subsequent offline use depends on those assets and browser storage
being retained. Keep the origin/profile stable and export independent backups
before changing either. Service and browser-only datasets are separate; use
explicit export/restore to move records between them.

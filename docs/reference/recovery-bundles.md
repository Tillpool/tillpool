# Complete recovery and retained workspaces

For guided movement between editions and the independent JSON/CSV/original-file
export, see [data ownership and transfers](data-ownership.md).

`src/shared/recovery.ts` provides complete, portable FINREC03 `.tillrec` bundles alongside the current encrypted ledger-only `.tillpool` format in `backup.ts`. Complete recovery accepts only FINREC03, including workspaces without media history or external files. FINREC01 and FINREC02 are unsupported. Ledger-only export/import remains available with its document limitation and accepts only the current 600,000-iteration envelope; older 310,000-iteration files are unsupported. Both features validate records through the current shared state validator. Browser preferences, service keys, document directory choices, media-policy activation, and backup settings/secrets are not included in either ledger state or complete bundles.

A complete bundle includes validated ledger state, embedded receipts, imported CSV
text and every retained external file from **all historical intake and media
changes**, including archived inbox entries and optimized replacements. Repeated
references must agree on every field except storage location. Unexpected missing
files, size mismatches and SHA-256 mismatches prevent successful export. Original
IDs, storage keys, names, MIME types, sizes, checksums and intentional deletion
records survive restore. Cross-mode restore changes document `location` and the
canonical operation fingerprints of intake/media changes; all historical versions
are remapped together and `validateState` runs again. Financial entries, amounts,
revisions, timestamps and financial operation fingerprints remain unchanged.

FINREC03 includes retained replacements, durable OCR/corrections, protection,
retirement and deletion history; only originals with validated deliberate-deletion
records are omitted. An approved purge interrupted before unlink is still
intentional deletion for bundle purposes; the Media page can finish removing its
remaining bytes. An unexpected missing retained original still fails export.
Restored age-based media retention remains paused until the user confirms it on
the new active workspace; the saved preference alone cannot start a purge.

## Format and limits

All integer fields are unsigned big endian. The 32-byte public header is ASCII `FINREC03`, a random 16-byte PBKDF2 salt, and a random eight-byte nonce prefix. The magic identifies this fixed suite: PBKDF2-SHA256 with **600,000 iterations**, AES-256-GCM, 128-bit authentication tags. Passphrases must have 12–1024 JavaScript characters. Cryptography uses Web Crypto in both runtimes; SHA-256 streams use Node's native implementation on the server and the existing `@noble/hashes` dependency in the browser. The server adds no runtime dependency.

Each frame has a nine-byte prefix: ciphertext length (four bytes, including tag), frame type (one byte), frame index (four bytes), followed by ciphertext and tag. Plaintext is at most 1 MiB. The nonce is the header's eight-byte prefix followed by the frame index. Authenticated additional data is the complete header concatenated with this frame's prefix. Indices start at zero, increase exactly once per frame, and cannot reach `0xffffffff`. A fresh header/key is generated per export.

Frames appear in this exact order:

1. Type 1: one or more nonempty UTF-8 ledger JSON chunks, totaling at most `MAX_STATE_BYTES` (currently 8 MiB).
2. Type 4: an empty ledger terminator.
3. Retained files: a type 5 frame containing exactly the nonempty UTF-8 document ID, followed by type 2 file-byte frames. Exports order IDs using JavaScript code-unit comparison, including mixed-case IDs. Readers use each authenticated ID to select its remapped retained reference independently of wire order; duplicate IDs, IDs outside that catalog, malformed/missing ID frames, and missing/invalid bytes fail verification. Each file consumes exactly its authenticated ledger metadata's byte length. Type 2 chunks are nonempty and cannot cross a file boundary. A workspace with no retained files has no type 5 or type 2 frames.
4. Type 3: UTF-8 JSON exactly `{"documents":N,"bytes":B,"frames":I}`, where `I` is this footer's index and the counts describe retained external files only.
5. EOF, required immediately after the authenticated footer.

The reader rejects wrong passphrases, invalid frame lengths before allocating ciphertext, modified headers/types/indices/data, duplicated or reordered frames, missing/truncated chunks and footer, and trailing bytes. The footer prevents a valid prefix from being mistaken for a complete bundle. Original SHA-256 and lengths are independently verified even after frame authentication. Embedded receipts and CSVs pass `verifyReceipts` on both export and import. Total bundle size may exceed 16 MiB; individual originals retain the model's existing 1 GiB limit. Encryption and document staging buffer bounded chunks, while ledger state remains subject to its existing memory limit. Input producers should also yield bounded chunks.

## Shared API

```ts
import { exportRecovery, prepareRecovery } from "../shared/recovery.js";
import { nativeRecoveryHash } from "../server/recovery.js";

// source(ref) returns Promise<AsyncIterable<Uint8Array>>. Consume to EOF;
// never mark a partial export successful if iteration throws.
for await (const bytes of exportRecovery(state, passphrase, source, {
  hash: nativeRecoveryHash,
  progress: (message) => console.log(message),
})) {
  await output.write(bytes);
}

// sink.begin(ref) returns write(bytes), finish(); writes remain isolated.
// sink.commit() publishes verified originals; sink.abort() removes staging only.
const prepared = await prepareRecovery(input, passphrase, sink, "browser", {
  hash: browserRecoveryHash,
});
// Preview prepared.state and prepared.documents. Capture slot/revision BEFORE
// reading the bundle. Only after explicit user confirmation:
await prepared.commitDocuments();
try {
  const activated = await storage.restore(prepared.state, capturedSlot, capturedRevision, {
    verifyDocuments: true,
  });
} finally {
  await prepared.discard();
}
```

`prepareRecovery` never activates a ledger or publishes documents. On reader failure it calls `sink.abort`. On success the caller owns the returned staging handle and must call `discard` on cancellation, expiration, error or navigation. The handle allows one successful `commitDocuments` call. Publish hooks must preserve immutable IDs and check metadata and bytes on ID reuse, reject conflicts, and never overwrite unrelated originals. A failed publication can leave newly copied immutable originals; active financial state is unchanged. A failed final `Storage.restore` concurrency check can similarly leave unreferenced originals. Re-verify to obtain a new preview instead of retrying a committed handle.

Native service publication can resume a matching partial original at any byte offset,
including offsets within a staged read chunk. It compares the entire retained prefix
before appending missing bytes. A mismatched prefix fails without replacing that original.

`RecoveryHash` needs only `update(bytes)` and `digest()`. `RecoverySink.begin(ref)`
receives an authenticated, validated document reference before any file bytes.
Both built-in adapters stage one private file per identified document, using
bounded writes. No unidentified spool, range replay or hash snapshots are needed.
`abort` must close open writers and remove this restore's temporary files,
including after failed authentication, failed publication or cancellation.

## Service API and integration

```ts
const recovery = new RecoveryService(storage, documentStore, serviceDataDirectory);
const status = await recovery.status();
await recovery.configure({
  directory: "/mnt/backups/tillpool",
  enabled: true,
  intervalHours: 24,
  retention: 7,
  passphrase: userSuppliedSecret,
});
const path = await recovery.backupNow();

// On-demand streamed export, with a supplied passphrase, without saving that secret:
for await (const bytes of recovery.export(requestPassphrase)) await responseWrite(bytes);

// On-demand restore, staged in private temporary filesystem files:
const pending = await recovery.prepare(requestBody, requestPassphrase);
// Keep pending behind an authenticated, expiring, single-use preview token.
// Return only a sanitized preview to the client, then on explicit confirmation:
await pending.commitDocuments();
await documents.withVerifiedDocuments(pending.documents, () =>
  storage.restore(pending.state, capturedSlot, capturedRevision),
);
await pending.discard();

// Shutdown cancels future timers; let any in-flight backup finish safely.
recovery.close();
```

`main.ts` creates one `RecoveryService` per service data directory, awaits configuration readiness at startup and closes it on shutdown. Authenticated, same-origin HTTP routes provide `GET /api/recovery/status`, `POST /api/recovery/settings`, and `POST /api/recovery/backup-now`. Secrets are supplied in JSON bodies and are never returned. The existing request bounds, session cookies, and request-header protection apply.

On-demand complete export/restore runs in the browser. Export streams authenticated document downloads through encryption. Restore verifies into isolated OPFS staging, captures the active workspace slot/revision, and requires explicit confirmation. `CompleteRecoveryPanel` supplies a captured document destination and immutable `DocumentStorage.publishRecovery` adapter. Service publication uses existing bounded, checksum-verified document upload routes; local publication uses coordinated IndexedDB or folder storage. Existing IDs must agree on metadata and bytes. A conflict leaves originals and the active workspace untouched; a final workspace revision conflict may leave newly copied unreferenced originals. Internal `RecoveryService.export/prepare` are available to trusted callers; there are no network export/preview token routes.

Complete activation through `ServiceStorage.restore` sends `verifyDocuments: true`.
The authenticated restore route rechecks retained metadata, regular-file status,
length and SHA-256 while holding the document-store lock through final ledger
activation. Cleanup and document-directory changes cannot interleave with that
check, including a retry of an already-approved physical deletion. Failure keeps
the current workspace active. Trusted server callers must use
`DocumentStore.withVerifiedDocuments` around activation as shown above.
Ledger-only restore deliberately omits this check so records can be recovered
when external originals are unavailable.

`recovery-config.json` is written atomically with mode **0600** in the service data directory. It contains the configured directory, enabled flag, interval, retention, service-specific random retention owner ID, last successful time, and the user-supplied passphrase. It is intentionally a plaintext secret accessible to the service account; it is never returned by `status` or `configure`. Responses expose `hasPassphrase` only. An omitted passphrase preserves the secret; an empty string clears it when scheduling is disabled. Disabling a schedule succeeds even when its destination is unavailable; enabling and backup execution validate the directory. No secret is generated and no default backup job is enabled. Defaults: disabled, 24-hour interval, retain seven, no directory/secret. Supported intervals are integer 1–168 hours; retention is integer 1–365.

Scheduled jobs use unreferenced timers, serialize with configuration changes, and resume the persisted last-success schedule at restart. A missed interval runs once after startup; it does not replay every missed job. Failures retry after an interval rather than spinning. The service must stay running for recurrence; this is not an OS scheduler. A missing last-success starts one interval from configuration/startup. `lastError` is process-local and does not survive restart.

The browser schedule panel can refresh saved settings and backup status, including
retrying a failed initial load. With unsaved edits, this action is explicitly
**Discard changes & reload** and clears the entered replacement passphrase.
**Back up now** uses the saved directory and passphrase; it is unavailable until
configuration edits are saved or discarded. Saving applies the service's returned
settings to the form. Refreshing or reloading settings does not start a backup.

Every automatic/manual configured backup uses an absolute directory, unique name, exclusive-create `.part` file and mode 0600. The service writes with backpressure, flushes the file, verifies the full bundle by reading it back, and only then renames it to `.tillrec` and applies retention. Failure removes only the part created by that attempt. Previous completed bundles survive export, validation or configuration-persistence failure. Interrupted process writes can leave `.part` files; those are never considered completed backups or swept broadly. Retention unlinks only regular files matching this configuration's exact generated owner/name pattern in that one directory. It ignores unrelated files, other configurations' backups, symlinks and subdirectories. It never recursively backs up a directory: only retained ledger-referenced originals and variants are read. A destination inside the document root or equal to the service data root is rejected after resolving symlinks. Put independent copies on another device or volume for device-loss recovery. Atomic rename and file flush do not promise directory-entry durability against every filesystem/power-loss scenario.

## Retained workspaces

**Backup & restore → Retained workspaces** lists the inactive workspace copies
kept by earlier restores, in server and browser-only modes. This is a snapshot
from before a workspace switch, not an undo history for every saved transaction.
Show retained copies loads only names, revisions, ledger-entry counts, business
counts and copy IDs. The list sorts by name and descending revision, shows ten
copies at a time, and excludes the active workspace. Revisions belong to each
workspace; they are not restoration dates or a global chronology.

Preview copy reads and validates the selected financial history and embedded
receipt/import checksums without changing any records. The comparison shows the
active and retained revisions, book names and retained external-file reference
count. A separate confirmation is required before **Restore these records**.
Restoration uses the existing slot/revision concurrency checks and creates a
fresh active slot; both the former active workspace and the selected copy remain
stored. It does not merge newer changes. If active records change after preview,
refresh and preview again before confirming. Old tabs and jobs still address the
previous slot and cannot write into the new active workspace.

On the server, **Verify stored files before restoring** is selected by default.
Activation checks every retained external original's metadata, size and checksum
under the existing document-store lock. Missing or damaged files leave the active
workspace unchanged. The user may explicitly turn this check off to recover
records and file links when originals are unavailable. Browser-only restoration
from this panel restores records and links without verifying external bytes;
use a complete recovery bundle to verify and recover original files. No file is
copied, moved or deleted by the retained-workspace panel.

These copies share the current database/browser origin and are not independent
backups. Keep encrypted bundles on another device. Copies with unreadable
metadata stay visible but cannot be selected; invalid full histories or receipt
checksums fail preview. This interface does not delete retained workspaces.
Service access keys, document-directory choices, host-agent settings and
workspace-specific Secretary runtime schedules, templates and reports are outside
these snapshots. A fresh active slot does not resume its predecessor's Secretary
schedule or age-based media purge activation.

`Storage.workspaceHistory` and `Storage.readWorkspaceCopy` are optional read-only
adapter methods. SQLite and IndexedDB implement both; custom adapters without
them keep the existing backup interface. Authenticated, non-cached service GETs
at `/api/workspace-history` and `/api/workspace-history/:slotId` expose metadata
and one selected validated copy, respectively. Activation reuses `/api/restore`;
listing and preview never change the active pointer or rewrite saved states.

## Browser panel and staging hooks

`src/web/backup.tsx` owns the Backup & restore page, with storage adapters supplied
by the main app. Its ledger-only preview captures the active workspace and
revision when unlocking starts. Refreshed records or a different active workspace
disable restoration until the user unlocks the backup again. The final restore
retains the adapter's atomic revision check. **Discard preview** closes the
preview without restoring records; ledger-only files still omit external bytes.

`RecoveryPanel` uses the existing `workspace`, `busy`, `run`, `restored`, `Storage` and `DocumentStorage` conventions. Pass a fresh-sink factory `createSink(location)`; optionally pass `source` and a `RecoveryScheduleClient` adapter. It provides loading/progress/error states, a verification preview identifying the source workspace, explicit activation confirmation, a pre-publication active-workspace check, and final guarded `Storage.restore`. A refreshed active workspace disables an outdated preview's activation and requires verification again; the final storage check also protects against changes the interface has not yet received. The component uses existing panel, field, grid, status and responsive styles. Scheduled settings are rendered only when a service client is supplied.

`documentRecoverySource(documents)` reads local originals through `DocumentStorage.read` and streams existing service download responses. `blobRecoverySource(file)` reads a selected recovery file incrementally. `saveRecoveryFile` opens a native save picker during the user gesture where available, writes bounded chunks, aborts the writable on failure, and closes it only after a successful complete export. Other browsers use a bounded 32 MiB in-memory download fallback and refuse larger bundles before export when the size estimate exceeds that bound. There is no copy/paste representation for large binary bundles.

`createBrowserRecoverySink(publish)` stages document chunks in a uniquely named Origin Private File System directory, allocated only when the first original needs staging. Document-free FINREC03 bundles can be verified and restored without OPFS; rejected old-format headers allocate no staging directory. Files are disk-backed and remain separate from active document storage until confirmation. It calls `publish(file, ref)` only from `commit`; the callback must use the chosen destination and return the exact remapped `DocumentRef`. `CompleteRecoveryPanel` supplies `DocumentStorage.publishRecovery`, which preserves immutable metadata and checks bytes on ID reuse. It verifies the captured destination before and after publication and refuses a concurrent folder/storage switch, including for document-free bundles. Browsers without OPFS report the missing staging capability when an original requires it, instead of buffering unbounded originals. Browser permissions, quota and storage durability still apply. Crashes can leave orphan OPFS staging directories; no broad deletion of browser files is performed.

## Verification

Retained-workspace regressions exercise the actual SQLite and browser adapters,
authenticated HTTP routes and React component handlers. They cover read-only
listing/preview, metadata-only responses, record validation, fresh-slot
activation, retained source copies, stale confirmations, old-slot write rejection,
unreadable metadata/history, damaged receipt checksums, empty lists, pagination,
read failures and explicit records-only recovery after file verification fails.
The browser adapter uses an asynchronous request/cursor fixture with isolated
transactions; it does not establish compatibility with a particular browser
engine. The existing media/HTTP regressions verify the shared activation route's
file checks and deletion locking against missing and damaged originals. Actual
React static renders at 1100 and 320 CSS pixels cover populated, empty, stale and
failure views, with no page overflow. No live household writes or provider calls
were used for these checks.

`test/recovery.test.ts` covers a 17 MiB+ original, bounded output and staged writes, historical-reference deduplication, server-to-browser/browser-to-server/directory-to-server remapping and round-trip history, missing/short/oversized/corrupt originals, bad passphrases, changed header/ciphertext, oversized lengths, wrong indices, reordered/duplicated/extra frames, truncated chunks/footer, independent checksum verification of authenticated malicious plaintext, ledger-only coexistence, service staging and collision protection, opt-in settings and 0600 secret configuration, scoped retention and failure preservation, timer recurrence, schedule restart, and shutdown. The focused current-format checks run using Node 24.22.1. `test/recovery-integration.test.ts` also checks protected HTTP settings and scheduled backup routes, immutable service publication retries and captured destination guards.

A historical collaborative Chromium smoke check rendered the standalone panel at 1280 px and 390 px without horizontal overflow, and exported/restored a 17 MiB+ original through browser Web Crypto, noble SHA-256 and OPFS staging. Its publication callback ran only after confirmation/commit and its temporary directory was removed. This exercised the browser staging boundary with a checking callback, not the parent-owned final DocumentStorage publication routes.

The historical integrated October 19 check used a household, four businesses, dated joint ownership, payroll, a reviewed receipt, and an archived 17 MiB+ original. The actual Backup & restore screen exported a 17,859,205-byte bundle with the bounded download fallback, verified it in a separate browser-only origin, and published both originals through `DocumentStorage` before activating revision 28. Both SHA-256 checksums matched after staging deletion and a full page reload. Financial state and normalized workspace history matched the service fixture. Temporary OPFS staging and IndexedDB copy keys were empty afterward. Publication copies filesystem-backed snapshots into independent 4 MiB browser-storage blobs before deleting their sources. Native OS save/folder pickers and other browser engines were not exercised by this check.

The recovery regressions reject FINREC01/02 headers before reading payloads or
staging documents, and reject an authenticated 310,000-iteration ledger-only
backup as unsupported. FINREC03 checks deterministic export order with and without
media history, document-free workspaces, authenticated ID/byte corruption,
duplicate/outside/missing/malformed IDs and missing file bytes, retained
replacements and intentional deletion history. Actual server staging and the
browser OPFS adapter (with an OPFS test double) verify bounded per-document writes,
immutable ID reuse and cleanup after success, failure or discard. These are
automated adapter tests; the earlier browser smoke checks above predate FINREC03.

The current-format follow-up covers document-free restoration without OPFS,
deferred staging capability errors for originals, captured destination changes,
and retained metadata for the full 140-character workspace-name limit. Actual
React control regressions verify stale-preview disabling, successful verification
again, and the final active-record check before any publication when the page has
not refreshed. Static renders at 1100 and 320 CSS pixels check verified and stale
previews with a 140-character unbroken name, without horizontal overflow. This
follow-up did not exercise an interactive browser or change live household data.

A historical integrated follow-up restored both a FINREC02 bundle made by the previous
release and a new FINREC03 bundle through the actual browser panel and service
publication routes. The synthetic household had four businesses, six retained
files, mixed-case document IDs and a Permanent record. Both activations preserved
revision 6; all six stored lengths and SHA-256 hashes matched afterward. OPFS
staging was empty after activation. The preview and confirmation controls fit at
1280 and 320 CSS pixels. No actual household records or media were used.

That follow-up predates the current-only boundary; FINREC02 restoration is no longer supported.

## Freshness and independent recovery

Scheduled service backup status describes hours since the last successful copy
and flags an elapsed saved interval. This is a time check, not proof that the
latest edits were captured. Future/invalid timestamps require a clock check.
A disabled schedule does not promise another run. Same-device backups and retained
workspaces do not establish an independent copy. Keep encrypted independent copies
and exercise the [separate-installation restore and upgrade procedure](upgrade-and-restore.md).

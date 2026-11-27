# Upgrade and restore procedure

Normal readers accept only the [current formats](current-format.md). An older
backup must be opened by its matching release on an isolated installation, then
converted by an explicitly reviewed migration. Never edit a backup header or
silently normalize its contents. Keep the original encrypted export unchanged.
No general old-format converter is delivered by this release.

Before a format-changing release:

1. Record the old/new Git commits, Node versions, schema and envelope versions.
   Finish the conversion and its synthetic regressions before touching installed
   records. Conversion must preserve IDs, revisions, operation order, exact cents,
   relationships, original checksums and private configuration without executing
   Secretary work. Reject unknown versions and interrupted/partial conversion.
2. Stop writes and the service. Keep a private rollback checkpoint of the whole
   data directory, configured external document directories, old release and its
   lockfile. `npm run checkpoint` validates a SQLite copy but does **not** copy
   external originals, access credentials or Secretary configuration/history.
   Preserve permissions. Keep the checkpoint outside the checkout; never commit it.
3. Restore the checkpoint on a separate installation with a different loopback
   port, data directory and cookie. Disable agents and schedules in that copy
   before starting it. Test the conversion there, including an intentionally
   interrupted run. Verify invariants and export a fresh current-format `.tillrec`.
4. Restore that bundle into a second empty installation. Compare exact records,
   originals and hashes. Verify wrong-password, corrupt-file and stale-preview
   failures leave the active workspace intact. Exercise rollback using the old
   release **and the old checkpoint together**; never open converted storage with
   the old executable. Retained copies are not an off-device rollback checkpoint.
5. Only after that evidence passes, apply the reviewed conversion while stopped,
   build both modes, restart and perform the checks in local hosting. On failure,
   stop and restore the checkpoint and old release together. Avoid overwriting
   post-cutover edits: retain a separate copy for explicit reconciliation first.
6. Retain the old encrypted backups, migration evidence and rollback checkpoint
   until a current backup has passed an independent restore drill. Browser-only
   users must export before updating across a format boundary. Keep old app code
   on a separate origin; don't mix offline caches from different releases.

## Repeatable synthetic drill

After `npm ci`, run:

```sh
npm run build:server
node --test --test-name-pattern='separate-installation' build/test/recovery-integration.test.js
```

This creates two disposable SQLite installations under the system temp directory,
exports FINREC03 with an original synthetic text document, rejects a wrong secret
and corrupted ciphertext without changing the target, restores and compares the
records and original bytes, then activates the target's retained checkpoint.
It verifies the source stayed unchanged and removes both installations. It uses
no live household, schedules or provider jobs. This is a current-format restore
and rollback drill, not evidence for an unimplemented future schema converter.

For a household drill, explicitly use a separate installation and independent
copy of the encrypted bundle; never exercise the restore against the live home.
Record app commit/schema, backup timestamp, checksum, storage location, verification
time, record/document comparisons and rollback result in private household notes.
A successful local scheduled backup confirms neither an independent copy nor a
recent restore test. Keep an encrypted offline or independently stored copy and
recoverable passphrase separately. See the [CISA ransomware guide](https://www.cisa.gov/sites/default/files/2023-10/StopRansomware-Guide-508C-v3_1.pdf).

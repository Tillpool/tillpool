# Data ownership and transfers

**Backup & restore** provides complete encrypted transfers, retained workspace
copies, open data archives and ledger-only recovery. **Import & export → Backups
& data transfer** opens the same page. A new installation can choose **Restore a
backup** at setup without first creating a household.

## Move between browser, service and desktop editions

1. In the edition containing the records you want, refresh records if other
   people or tabs have been editing. Open Backup & restore and save a complete
   encrypted **.tillrec** file. Keep its passphrase separately.
2. Open the destination desktop app, browser profile or service address. Unlock a
   service with that destination's own access key. Open Backup & restore and
   select the complete recovery file and its passphrase.
3. Verify and preview. Compare workspace names, revisions, books, ledger entries
   and retained files. For the same workspace, a warning identifies saved
   operations absent or changed in the incoming copy. Equal revisions can still
   contain independent edits. Storage-location changes do not count as edits.
4. Save a separate complete bundle from the destination first if you need an
   independent copy of its current records. Confirm activation after review.
   The previous active workspace remains in Retained workspaces. Files are
   copied and checksums verified; originals remain at the source.
5. Check balances and open an original document in the destination. Continue
   editing in the chosen edition. To return, export a fresh complete file from
   that edition and repeat the process in the other direction.

Transfers include all books, years, financial/audit history, notes, source-backed
facts, embedded receipts, original CSV text and all retained external originals
and replacements. Intentional media deletions remain recorded; purged bytes
cannot be recovered. Missing or damaged retained originals fail export rather
than silently producing an incomplete copy. Invalid files, wrong passphrases,
changed active revisions and document publication failures cannot activate the
incoming ledger. Failed publication staging is discarded; newly published
immutable files can remain unreferenced after a later failure.

The editions hold independent datasets. There is no automatic synchronization,
merging or source deletion. The comparison warns about snapshot differences;
it is not a conflict resolver or a claim of ancestry. Service settings/access
keys, browser preferences/folder permissions, inactive workspace copies,
host-agent configuration and Secretary runtime schedules/templates/reports stay
with their installation. Review those separately at the destination. A newly
activated slot does not resume its predecessor's jobs or age-based purge activation.

Downloads use the native streaming save picker when exposed by the browser.
Other browsers use a bounded **32 MiB** memory download and refuse larger files.
External-file restoration uses isolated browser private file storage (OPFS),
even when publishing to a service; permissions, quota and support still apply.
Document-free recovery needs no OPFS. Service publication uses bounded uploads
and final server-side file verification. Native OS pickers remain outside
automated browser coverage. [Complete recovery contract](recovery-bundles.md).

## Open archives for independent access

**Use your data outside Tillpool → Download open data archive** creates an
unencrypted POSIX ustar **.tar** file. Explicitly acknowledge that it contains
private financial data and document bytes. Extract it with a standard archive
tool; no Tillpool service, account or provider is needed to read it.

| Archive member | Contents |
| --- | --- |
| `README.txt` | Format, scope, privacy and interpretation guidance |
| `workspace.json` | Complete current-schema active workspace, all books/years and full recorded history |
| `csv/*.csv` | Every standard CSV export, no book/date filters; spreadsheet formula protection for text |
| `documents/*` | Retained external originals and replacements, including historical references |
| `receipts/*` | Extracted embedded receipt bytes, also present in JSON |
| `imports/*` | Original bank import text, also present in JSON |
| `manifest.json` | Archive version/time, workspace identity/revision/schema/currency and each other member's path, byte length, SHA-256 and source metadata |

The manifest format is `tillpool-open-archive`, version **1**. Source members
include `kind`, `id`, `originalName` and `mediaType`; all members include `path`,
`size` and `sha256`. Safe, numbered paths prevent filename collisions and path
traversal; original Unicode names remain in the manifest. Hashes cover actual
exported bytes. The manifest is written last and does not hash itself. It
detects changes, not authenticity.

Money remains exact decimal strings, with integer cents in fields ending in
`Cents`. JSON retains original text; CSV text is protected against spreadsheet
formulas. CSV views overlap and are not additive. JSON retains facts without a
separate CSV view, including tax, budget and historical fields.

The exporter freezes one validated snapshot, verifies embedded receipt/import
checksums and streams retained external files while checking their declared
lengths and SHA-256. Missing, short, oversized or changed originals fail export.
Output is bounded to 1 MiB chunks; browser download limits above still apply.
Failed streaming saves are aborted. The archive reads no service configuration
or inactive workspace slots and changes no records or documents.

Use this archive for independent inspection and other tools, and **.tillrec** for
restoring into Tillpool. Ledger-only **.tillpool** files omit external document
bytes. The record schema and FINREC03 format are unchanged; no new migration or
old-release converter is introduced.

## Desktop transfers

[Tillpool Desktop](desktop.md) uses the same complete recovery format and guarded
restore contracts as the hosted service. Its data stays in a separate local
folder; native file save streams complete copies and open archives without the
browser's memory-download limit. Import a browser/service `.tillrec` file, review
it, and activate it; export a fresh file to move back. This does not link accounts
or enable automatic synchronization. Desktop recovery staging uses Chromium's
private file storage before publishing and verifying the local service originals.

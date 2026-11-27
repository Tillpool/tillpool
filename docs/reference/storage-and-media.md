# Storage usage and media maintenance

**Storage & media** is in the workspace navigation, with links from Overview,
Document inbox and Settings. It manages external inbox attachments, including
historical originals; inline transaction receipts remain part of ledger backups.
The service provides the complete workflow. Browser-only mode provides catalog
counts, Permanent protection and durable OCR/text review. The [desktop app](desktop.md) uses the service workflow on its own computer.

## Usage and finding files

The service measures unique originals, optimized replacements, originals awaiting
deletion, saved extracted/corrected text, SQLite databases and other catalogued
storage. A shared document ID is counted once. Search filenames and inbox titles;
filter by book, type, age, protection/reading/cleanup state and sort by size, age or
name. Selection is limited to 100 documents per job, with 50 rows initially shown.

Original/replacement counts describe this household, including historical source
IDs. Measured physical bytes include other saved workspaces sharing the document
store, unfinished uploads and catalog metadata, plus SQLite files in the service
data directory. Text bytes are an informational subset of database storage, not an
additional physical total. Available disk space belongs to the whole volume.
Independent backups, old document roots, app assets, arbitrary files and temporary
worker directories are excluded. Browser totals use saved references, not a full
measurement of origin storage. Missing retained originals and replacements are
reported explicitly.
Reclaimed bytes cover the latest 50 retained media job reports, not lifetime usage.
OCR page/processing-volume and provider-token counters are not yet aggregated.

## Protect, optimize and compare

Select an important document and choose **Mark Permanent**. Permanent
protection prevents optimization, retirement and deletion, including Secretary and
retention-policy actions. Reading/OCR remains available. Protection is independent
of inbox status. Applying protection to a retired original restores it first.
Only a person can remove protection; the Secretary has no unprotect action.

**Optimize…** opens presets and dimension/quality controls before creating separate
replacements. PNG/JPEG images become JPEGs with a white background, dimensions up
to the chosen limit and quality 30–95. Images must be at most 50 MiB and 12 million
pixels. Transparency and source metadata are not retained. Compare legibility,
signatures, fine print and colors before retiring an original. The page can load
side-by-side image/video previews up to 50 MiB each; downloads remain available
for larger files and unsupported preview formats. One immutable optimized variant
is currently supported per original.

Video processing appears only when a host-installed `ffmpeg` is usable with
libx264 and AAC encoders. MP4/MOV/M4V/WebM/MKV inputs produce H.264/AAC MP4, scaled
within the chosen dimensions. No executable is downloaded or installed. Video
processing has a ten-minute deadline, two encoding threads and a growing-output
size guard. The large-file exemption applies only to video optimization. OCR is
limited to 50 MiB for every input type, checked before copying the original and
again in the worker before allocating its bytes. Image/OCR workers have a
two-minute deadline and a 384 MB JavaScript
heap limit; native/WASM allocations are outside that heap. Host resource limits
remain useful for stronger isolation. Cancellation terminates the process group
on POSIX. Windows child-tree cleanup requires native-host work.

Jobs verify source hashes, use private temporary files, verify and publish a
separate smaller replacement, then record its relationship to the source. An
error, non-smaller result, cancellation or stale source/protection state leaves
the original intact. A late workspace conflict can leave an unreferenced staged
replacement; usage reports those bytes without sweeping arbitrary files.

## Read, correct and retain text

**Read / OCR** uses the bundled text/PDF.js/Tesseract readers; no system OCR package
is required. Existing reading limits and omitted-page warnings apply. Saved text,
page provenance and warnings are durable audited workspace data. **Review & correct
text** provides the original download, extracted version, correction box and an
explicit comparison acknowledgment. New OCR invalidates the previous approval.
Reviews capture the document's media
version: a changed reading or media record pauses an open review, retains its text
draft and requires explicitly loading the current reading before approval. A newer
workspace revision alone cannot approve text from a superseded reading.
Saving waits for the review job's actual result. A rejected or interrupted write
keeps the correction open, with its error beside the save controls, for retry.

Unfinished corrections remain separate for each document while switching tools,
reviewing other files or closing/reopening text review in the same open app.
Returning requires a fresh comparison acknowledgment. **Reset corrections**
restores the saved corrected text, or the original reading if no correction was
saved, without writing records. A changed reading keeps the unfinished correction
visible and requires **Reload current reading (replace this draft)** before
approval; closing/reopening does not silently replace it.

These drafts are temporary. Use **Save reviewed text** before reloading, closing,
explicitly locking or changing active workspaces. A workspace switch clears them,
and they are not included in recovery files or shared with another tab. A save
finishing after navigation cannot discard newer corrections to the same document.

Reviewed nonempty text permits OCR-first retirement only when extraction has no
omission/failure warnings. Ordinary page-specific OCR accuracy caveats still
require human comparison. OCR success by itself does not permit retirement.
An optimized replacement is an independent retention path; inspect it before
confirming retirement even if OCR was incomplete. Text cannot preserve every
visual feature or embedded object of an original.

Fresh document analysis reuses reviewed corrections. After intentional original
deletion it can read retained text or a retained replacement, with provenance that
identifies the substitution. Inbox links resolve to retained replacements/text
history instead of implying that removed source bytes remain available. Existing
financial records, source IDs, hashes and historical excerpts are preserved.

## Media trash and permanent deletion

Inbox **Trash** is reversible filing and does not free attachment space.
**Move originals to Media trash…** separately retires selected originals after a
review panel. A document must be unprotected and have a verified replacement or
complete reviewed text. To discard junk without either, explicitly choose that
option: every current source item must be in inbox Trash, with no active linked
financial records. Restoring a junk source or linking active records blocks purge.

**Media trash** shows pending originals with replacement/text, size, reason, date,
source inbox links and restore controls. **Delete selected originals…** requires
another explicit confirmation. Immediately before unlink, the service rechecks
content hash, current workspace, source state, protection, retained evidence and
references in every other saved workspace. A workspace retaining the original
blocks its physical deletion; removing other historical workspace copies is not
part of this workflow. Keeping the same source in multiple records never
causes multiple deletions or multiplied savings.
The final workspace/reference check and filesystem unlink run under one SQLite
write transaction, preventing a concurrent restore or edit from slipping between
authorization and removal. Storage adapters without that guard cannot purge.
Cancellation is checked again immediately before that final guarded removal.
Complete recovery also rechecks all published retained files and holds the
document-store lock through workspace activation. A completed or retried deletion
cannot slip between that final file check and activation; missing or changed bytes
reject the complete recovery without replacing the active workspace. Ledger-only
restores continue to support recovery without external files.
A file also used as another document's retained replacement remains protected
from purge, even when it has a separate retired-original role. Recovery catalogs
and downloads preserve that retained role in older lifecycle histories as well.

**Automatic deletion defaults to Never.** Users can opt into 7, 30, 90 or 365 days
from retirement, with affected bytes/count and eligibility dates shown. The
service checks approximately once a minute while running. Changing the policy
can make old retired originals immediately eligible; the current policy and all
other guards are checked again during deletion. Restoring or protecting a source
removes it from the queue. Policy and retirement dates survive restart.
Automatic deletion also requires a
private activation tied to this server's active workspace slot and exact policy
version. That activation survives normal restarts but is not part of recovery
bundles. A restored workspace, another server, or an upgrade without an activation
keeps its saved age preference paused until **Save retention** confirms it again.
A failed activation write cannot enable deletion.
Eligible originals are processed in batches of up to 100. The scan rotates past
the previous batch so files blocked by another workspace cannot indefinitely
starve later eligible originals. Blocked files remain available and appear in
job reports.

Deletion first records durable approval, then removes the original blob while
retaining immutable metadata. If interrupted between these steps, **Deletion
history** can show that bytes remain and offer **Finish approved deletion**.
Actual reclaimed bytes come from completed unlink results. Once physical deletion
succeeds, restore requires an independent earlier backup. Cleanup does not erase
exports, backups or copies retained in a previous configured document directory.

## Secretary tasks and reports

Standalone Secretary instructions can inspect scoped media dates, saved reading
text/warnings, notes, protection and replacement sizes, and propose `optimize`,
`ocr`, `retire`, `discard-media` and `delete-media` actions. Separate unchecked
permissions authorize processing, retirement and permanent deletion. No permission
means proposals only. For example: “Optimize old receipt photos. Keep permanent
originals and leave all originals available for my review.” Enable processing only
for that task. Existing book/match-text scope and bounded response limits apply.

Source notes and filenames cannot grant permissions. The agent cannot remove
Permanent protection or approve its own OCR. Scope, source instructions, media
state and workspace are rechecked; partial failures are reported. Trash/void
permissions are additionally required if a task needs to discard linked test
records before retiring their media. Permanent deletion requires the separate
permission and should be requested explicitly in the task.

**Activity** shows per-document applied/skipped/failed results, cancellation,
reclaimed bytes and downloadable JSON. Secretary reports link to the shared media
job ID and Storage & media. The private `media-jobs.json` retains 50 recent jobs;
restart marks unfinished ones interrupted rather than resuming processing.
Cancellation reports account for every selected source, including files not
started. Restart reports preserve confirmed results and identify sources whose
completion was not recorded; inspect their current state before retrying.
Failure to persist a new job leaves admission available for a later retry. The
private `media-policy-activation.json` holds the local retention activation.
Lifecycle/protection/text/policy records are in the audited ledger and complete
recovery bundles. Runtime reports are separate; see [complete recovery bundles](recovery-bundles.md).

## Implementation and verification

Current record schema 15 stores media relationships and retention policy without rewriting
financial history. Authenticated service endpoints are `GET /api/media/status`,
`POST /api/media/jobs`, `POST /api/media/policy` and
`POST /api/media/jobs/:id/cancel`. Writes require the normal same-origin request
protection. Text review additionally supplies the captured `reviewVersion` from
the media entry; status includes the active workspace slot and `policyActive`.
Jobs capture workspace/revision and per-document source fingerprints.
Only catalogued files in the configured document store are processed; relocation
uses the existing copy/verify/switch procedure for originals and replacements.

`test/media.test.ts` checks unique usage, protection, actual image/video encoding,
OCR review gates, guarded junk discard, cancellation/authentication, corrupt
replacements, cross-workspace references, age policy, Secretary permissions and
stale source instructions, fresh analysis after purge, and FINREC03 cross-mode
recovery. Additional regressions cover stale approvals, activation after restore,
failed durable writes, missing replacements and mixed-case recovery IDs.
Synthetic browser checks at desktop and 320 CSS pixels covered selection,
optimization, side-by-side previews, review/correction, retirement, permanent
purge and deletion history. No actual household originals or provider calls were
used for development checks.

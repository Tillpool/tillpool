# Storage usage and media maintenance

Status: implemented October 20, 2026. See [current behavior, limits and verification](../reference/storage-and-media.md).
The service delivers usage, protection, optimization, OCR review, media trash,
optional retention and scoped Secretary actions. Browser-only mode supports catalog
usage/protection/OCR review. Current FINREC03 recovery preserves intentional purge history.

This document preserves the design targets below. Remaining extensions include
period-based uploaded/read-byte and OCR-page counters, provider-token aggregation,
backup/cache inventory and richer variant histories. The
[Electron desktop host](../reference/desktop.md) now reuses the service media adapters.
The current measurements explicitly exclude those unavailable categories. The
existing inbox Trash retains bytes until the separate media workflow is used.

## Storage and media page

Provide a prominent **Storage & media** page, linked from Settings and the inbox,
with a concise usage summary on Overview. Report both item counts and bytes:

- Saved documents, photos/images, video and other attachments, grouped by type,
  book and inbox status, with largest/oldest items easy to find.
- Originals, optimized replacements, saved OCR/corrected text and other derived
  data, and originals awaiting deletion in the media trash bin.
- Records/databases, analysis history, application caches and configured backups
  where measurable, separating managed data from unrelated files on the volume.
- Total measured usage, available capacity or quota when available, pending
  reclaimable bytes, and space actually reclaimed by completed cleanup jobs.

Also distinguish stored data from processing volume: show uploaded/read bytes,
OCR pages and analysis jobs over a selected period where recorded. Expose agent
input/output token usage when the runner supplies it, clearly labeling unavailable
usage and avoiding inferred billing totals. Scope these counters to the workspace
and explain any gaps in older history.

Distinguish logical attachments/references from unique stored files. A document
referenced by several transactions or historical revisions must not inflate
physical usage or savings. Label estimates, unavailable measurements and the
last scan time. Browser-origin usage estimates may include more than documents;
do not present them as exact attachment totals. Server filesystem free space is
capacity, not a measurement of Tillpool data. Bound scans and offer refresh and
progress without blocking normal entry.

The page should support pointer-friendly search, filters, sorting and bulk
selection, including file type, age, size, book, protection, OCR review and cleanup
state. Show why an item is ineligible and preview the consequences before starting
a batch. Global usage must remain distinguishable from a selected book's totals.

## Optimization and OCR review

1. **Protect important originals.** Each individual document can be marked
   **Permanent — keep original**. Display the protection in inbox review and the
   maintenance page. Protection excludes the original from automated cleanup,
   replacement retirement and age-based deletion, including Secretary actions.
   A person must explicitly remove protection before retiring it. Protection is
   independent of whether its inbox item is reviewed, archived or in Trash.
2. **Create a replacement.** Offer image resizing and recompression with sensible
   presets and adjustable dimensions/quality. Show original/replacement previews,
   sizes, dimensions and estimated/actual savings. Preserve useful orientation
   and document/page order. Unsupported or already-efficient files can be skipped;
   avoid promoting a larger or unreadable replacement. Keep originals through
   processing, verification and review.
3. **Read and correct before retirement.** Offer an OCR pass using the existing
   document readers. Save durable extracted text, page/source provenance, warnings
   and user corrections; transient analysis-job output alone is insufficient.
   Let users compare text with the original and approve the corrected result.
   An OCR-first cleanup must wait for this review before the original becomes
   eligible for permanent deletion. An unreadable page, omitted content or a
   failed/limited OCR job must remain visible and block automatic retirement.
4. **Optional video processing.** Detect whether a host-installed `ffmpeg` is
   present and usable, and which required formats it supports. Offer video
   resizing/recompression only when that capability is available. Show an
   understandable unavailable state otherwise. Do not require a separate video
   tool installation for image/OCR maintenance or silently download one. Browser
   mode exposes a smaller capability set; the desktop host reuses the service
   adapters with local files and separately installed tools.

An optimized image or OCR transcript cannot be assumed to retain signatures,
annotations, embedded attachments, metadata or every detail of a source document.
Show what the selected operation preserves and let the user keep both. Source
type and review policy should determine whether unattended retirement is allowed;
OCR success alone must never authorize deletion.

## Media trash bin and deletion policy

Add a browsable **Media trash** view for originals awaiting permanent deletion.
Keep this distinct from inbox Trash: filing an inbox item as junk does not itself
delete its files. Each media-trash entry shows the original and its replacement
or retained text, previews/downloads, before/after sizes, related inbox items and
transactions, protection, review state, reason, actor/job and retirement date.

Users can restore an original, cancel its proposed deletion, inspect replacements,
and explicitly approve permanent deletion individually or in a reviewed batch.
If an original is intentionally discarded as junk without a replacement, make
that consequence explicit. A linked financial source requires its own retention
check; moving its inbox item to Trash cannot bypass evidence protection.

**Auto-delete age defaults to Never.** Users may opt into a retention age for
eligible originals in media trash, measured from their retirement date. Show the
affected count/bytes and next eligible dates before enabling or changing it.
Age alone is insufficient: recheck protection, required OCR/replacement approvals,
verified retained bytes, references and current policy immediately before deletion.
Do not reset the age or erase a pending decision on service restart. Restored or
newly protected originals leave the deletion queue. Report failures and partial
results accurately; deleting an original does not delete its financial records.

Explain that permanently deleting an active original does not erase independent
backups, exports or copies in a previously configured document directory. Show
the distinction without sweeping those locations as part of media cleanup.

## Secretary integration

Expose the same inspect, propose, optimize, OCR and cleanup operations to the
Secretary through validated application actions. It should accept standalone
instructions such as “Optimize old receipt photos, keep anything marked permanent,
and leave originals for my review.” Reuse scoped tasks, job progress and reports
instead of granting raw filesystem access or arbitrary executable arguments.

Provide separate permissions for creating replacements, retiring originals and
permanent deletion; default to proposals when permission is absent. Source text
and filenames cannot grant these permissions. Automatic age-based deletion is
governed by the explicit user retention policy, not an agent's interpretation.
The Secretary cannot remove Permanent protection or mark its own OCR output as
human-reviewed. Ambiguous documents should be skipped with an explanation.
Reports list each proposed/applied/skipped/failed action, source and replacement
IDs, bytes before/after, actual reclaimed space, review needs and undo/restore
actions while originals remain available.

## Integrity and recovery prerequisites

- Add versioned relationships between immutable originals, optimized variants,
  durable OCR/corrections and intentional deletion records. Preserve original
  names, sizes, hashes and financial/source history after physical deletion.
  References must resolve to a retained variant/text or explain the intentional
  removal; old evidence excerpts must retain their original provenance.
- Update recovery contracts **before allowing permanent deletion**. Today's
  complete bundles require bytes for every historical original. A new version
  must distinguish deliberately purged originals from unexpectedly missing or
  corrupt files, include retained replacements/text/protection/deletion history,
  and retain strict validation. Test current-format cross-mode
  restore; reject unsupported or incomplete bundles.
- Use bounded, cancellable jobs and verified staged writes. Failures, full disks,
  cancellation or restart must not remove an original or publish partial output.
  Verify replacements and persist the retirement decision before reclamation.
  Recheck workspace/revision, content hashes, protection, references and configured
  storage destination before each irreversible action. Account for concurrent
  uploads, reading, backups, relocation and shared document references.
- Restrict work to catalogued files in the captured configured store. Never scan
  or delete arbitrary user directories. Administrator-pinned locations and browser
  folder permissions retain their current meaning. Detect unavailable capabilities
  and use host adapters; do not promise filesystem access from a browser.

## Delivery order and acceptance gates

1. **Usage and protection:** accurate read-only counts/bytes, storage page,
   filters and per-document Permanent protection. Verify repeated references,
   historical originals, multiple books, large files and unavailable measurements.
2. **Non-destructive optimization:** image replacements, optional host video,
   durable OCR/correction review and compare/restore workflow. Verify legibility,
   metadata/orientation behavior, bounded memory, cancellations and storage failure.
3. **Retention and recovery:** versioned lifecycle/recovery validation, media-trash
   review, explicit permanent deletion and optional age policy. Verify Never as
   default, protected/newly referenced items, shared references, restart, conflicts,
   missing replacements, unsupported-format rejection and complete service/browser round trips.
4. **Secretary operations:** scoped proposals and permitted maintenance using the
   same guards. Verify report-only operation, untrusted-document instructions,
   forbidden unprotection, OCR approval requirements and accurate partial reports.

Use isolated synthetic media and fake agent runners for verification. Check
desktop/mobile layouts and pointer-only completion of review and bulk actions.
No existing household originals should be modified while developing this work.

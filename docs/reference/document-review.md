# Source-backed document review

The document review modules prepare editable drafts from notes, text attachments,
receipts, pay statements and insurance documents. Built-in PDF.js/Tesseract.js
read documents on the server or in the browser. Deterministic label suggestions
work without a model; optional host-agent findings use the installation's Codex
or OpenCode runner. Neither path posts transactions. The user explicitly selects
and reviews fields, then opens the normal entry form and saves a new entry.
An explicit **Apply reviewed revision** action instead reverses the original and
saves its replacement directly from review. The panel identifies this action and
shows before/after fields. Schema 9 retains
review rules and source-backed proposals in audited workspace history.

## Shared API

`src/shared/document-review.ts` exports:

- `reviewDocuments(item, extractedDocuments, state?)`: notes plus extracted text
  become `DocumentReview` with candidates, source text, context, warnings and
  possible duplicate hints. `context` preserves the original notes. Each candidate
  has an ID, field, value, exact line snippet, source ID/name, one-based page/line
  and a plain-language uncertainty explanation. Page boundaries are form feeds.
  Pointers refer to the extracted text, not coordinates on the original PDF/image.
- `readTextDocument(ref, blob)`: browser/server text reader. Plain text, CSV, TSV
  and Markdown are supported. A missing MIME type may use their file extensions;
  an explicitly unsupported MIME type is never overridden by `.txt`. HTML, office
  documents and archives require manual text input. Originals remain untouched.
- `findDocumentDuplicates(state, item, review)`: same document hash in receipts
  or other inbox items, an existing transaction link, and matching amount/date
  among non-voided records in the selected book produce hints. Equal amount/date
  is explicitly not proof, even if the counterparty also matches. No match is
  merged, suppressed or posted automatically.
- `DocumentProposal`: `kind: expense | income`, `bookId`, `personId`, `payee`,
  `date`, decimal-string `amount`, `category`, `memo`, `sourceItemId`,
  `documentIds`, `originalNotes`, and selected, still-matching `reviewedCandidates`.
  `payee` is the common counterparty field; income forms call it `payer`.
  New business payout proposals may additionally retain `fees` and `net` decimal
  strings together, with `amount` meaning gross receipts. Partial drafts may leave
  those values empty; preparation/saving a completed payout requires positive net
  and exact gross minus nonnegative fees equals net. Household entries, expenses
  and revisions cannot carry this breakdown.

Recognized labels include merchant/vendor/payee/payer/employer/insurer (with a
colon), total/amount paid/due, gross pay/receipts/sales, net pay/deposit/payout,
processing/platform/transaction/payment fees, withholding, deductions, premium and renewal. Subtotal and tax lines do not become transaction totals. Amounts must
have two decimal places and be positive (fees may explicitly be zero); no sums are invented. A dollar sign is
optional on a labeled decimal amount. Negative, parenthesized, credit and refund
context is flagged. Explicit non-USD lines do not supply amounts. Verify currency
against the original; an unspecified currency is not established by extraction.

Only valid ISO dates and unambiguous numeric dates with four-digit years are
normalized. `03/04/2026` is ambiguous and omitted; `04/13/2026` and `13/04/2026`
normalize to `2026-04-13`. Dates with identical day/month are unambiguous. A
transaction date, statement period, due date and renewal are not interchangeable.
Conflicting totals/dates remain candidates for explicit selection. Current/YTD
amounts remain separate alternatives with a column warning; there is no automatic
current-period choice. Paycheck gross/withholding/deductions/net are reference
findings, not a reconstructed payroll entry. Insurance premium is not evidence
that a payment occurred. Renewal dates remain findings rather than transaction
date defaults.

## Browser integration

```tsx
import { DocumentReviewPanel } from "./document-review.js";
import type { DocumentProposal } from "../shared/document-review.js";

<DocumentReviewPanel
  key={item.id}
  state={state}
  item={item}
  documents={documents}
  busy={busy}
  onClose={() => setReviewItem(null)}
  onPrepare={(proposal: DocumentProposal) => {
    // Parent opens its normal entry form with this reviewed draft.
    // Keep the original IntakeItem as entryContext.intake.
    prepareEntry(proposal);
  }}
/>
```

`documents` needs only `read(ref): Promise<Blob>` and `local: boolean`.
The panel initially reviews pasted notes. **Read documents** starts a background
server job, or sequential local reading in browser mode. Server originals are
verified and read on the server without downloading them to the reviewing browser.
The browser lazily loads its local OCR/PDF adapter. Unsupported, oversized and
unreadable inputs receive visible warnings. The panel shows page progress,
cancellation, full bounded source text and source-backed findings.
In browser-only mode, stopping a read produces one status notice; starting a
retry clears that notice while the reader prepares.
Secretary purchase-specific questions appear for the selected pending draft.
Browser-only review offers manual resolution and explains that another Secretary
run requires the desktop or hosted edition.
In desktop and hosted editions, use **To do → Reply to the Secretary** on the
opened inbox item to save a scoped answer and queue it again, or clarify its
separate Secretary instructions. In any edition, resolve the questions while
manually reviewing the fields. Saving a draft for later
retains its questions; preparing an acknowledged reviewed entry resolves them
through the manual saving workflow.
Retained household replies appear as separate numbered source texts after the
original notes. Explicitly confirmed facts can supply their own quotes and source
IDs; originals are retained. Reply text shares the reading budget, including in
browser-only manual review. Replies and earlier questions remain inspectable even
when the hosted Secretary is disabled or unavailable.
Server reading checks each original's length and SHA-256 before extraction. A
missing, damaged or unreadable attachment produces an unavailable-source warning;
other readable attachments retain their findings. Cancellation and stale-source
checks still invalidate the whole job. Unavailable-source warnings keep Secretary
drafts from being treated as complete automatically.

In server mode, **Ask host agent** is optional and starts a separate job after
document reading (notes-only items can go directly to the agent). The UI identifies
the runner/model override or host default, and explains that its provider can be
local or remote. Results include a summary, questions and validated candidates.
The latest completed server findings reopen automatically after navigation or
reload, together with a reusable completed reading result. This makes **Ask host
agent** available without rereading an unchanged original. Reopening saved results
starts no OCR or model request. A running job reconnects to progress instead, and
newer failures remain visible alongside the last completed findings. Older results
remain available in **Recent analysis**. Results from a changed source or different
workspace are rejected. Unfinished jobs from an earlier source snapshot reconnect
with a source-changed notice and a working **Cancel analysis** control after
reopening or reloading. Their progress metadata contains no findings; cancel the
old job before starting a replacement. Editing an open item's source resets its
review draft and analysis state; background status/preparation changes preserve a
draft already open.

Unambiguous fields from inbox notes and saved Secretary drafts prefill the draft; conflicting fields stay blank. Choose other findings, edit the draft,
select a book/person/category, and acknowledge the sources and duplicate hints
before **Prepare reviewed entry** calls `onPrepare`. Edits and new results reset
acknowledgement. Duplicate hints are recomputed against the current inbox and
ledger on refresh while findings and draft inputs stay intact. A changed hint set,
including removal of a voided match, requires acknowledgement again. Changing
inbox items opens that item's separate temporary review. The parent should close
the panel or navigate after accepting the proposal. Opening a review focuses it;
**Next item** advances through items still marked **Needs review** in the current
book/search scope, including linked items that need follow-up. Closing returns
focus to saved information. Already-linked
items can prepare additional transaction drafts; each saved draft retains its
own record link and cannot be posted again.

Chosen findings show **Selected** with a distinct button treatment. Choosing
another finding for the same field replaces that choice; editing the field clears
its selection. The findings heading reports the complete count. On wide screens
the findings region can be focused and scrolled with the keyboard; on narrow
screens the full list follows the page's normal scrolling.

Unsent Inbox captures (including selected files and optional context) and edits
in an item's **Source** section survive switching tools and Back/Forward within
the same open app. Overview quick capture and full Inbox capture keep separate
drafts. This does not save an inbox item or change its source until the normal
save action succeeds. Source edits retain their baseline, so a refreshed item
changed elsewhere still requires cancelling and reopening before saving.
Automatic session expiry preserves these drafts through reauthentication.

Unfinished manual reviews also retain fields, the selected transaction draft,
chosen evidence and completed findings while switching tools, moving between
items or closing/reopening review in the same open app. Returning requires a fresh
source/duplicate acknowledgement. **Reset reviewed fields** restores the selected
saved proposal or the source defaults without saving anything. An explicit draft
selection opens that draft. Source, reply, media or draft-control changes reset
the temporary review; background updates to a selected proposal still require
**Load latest draft** where its source snapshot remains unchanged.

These temporary forms are held only by the open app. Use **Save draft for later**
to preserve a review through reload/close; it saves a proposal without posting a
transaction. Save temporary work before reloading, closing, explicitly locking or
changing active workspaces; these forms are not included
in recovery files and do not resume in another tab. A workspace switch clears
them. Failed capture saves retain their command identity and completed uploads
when switching tools, so retrying a response lost after commit saves one item.

Saved transaction drafts show read-only fields from the saved record (or its saved
proposal if the record is unavailable). If a background save completes while local
review fields differ, those retained values appear separately under **Retained
local fields (not saved)**. They are not presented as the saved amount or other
saved details. The draft selector stays available to continue with another
transaction. Reviewed payees/payers can also be selected from remembered
counterparties without retyping them.

Mapping to current source/preset entry forms:

- Keep the original inbox item as `source`, so `executeEntry` can link the saved
  transaction through the existing inbox workflow. Do not create a modified
  IntakeItem to smuggle edited text into the source.
- Pass `proposal.bookId` as `initialBook`; map `date` to the form date, `payee` to
  expense payee/income payer, `amount` to expense total/income gross, `fees` to
  business fees withheld (otherwise zero), `personId` to income recipient, and `category` and
  `memo` directly. The current forms accept the reviewed draft prop. An
  in-memory `RecurringPayment`-shaped preset is also possible (`nextDate: proposal.date`,
  `amount: proposal.amount`, `payee`, `personId`, `category`, `notes: proposal.memo`,
  empty `accountId`). Such a preset must never be persisted as a recurring item.
- Keep `originalNotes` in the source inbox record; `memo` is the separate editable
  entry memo. Keep document links after posting, including original filenames and
  hashes. The parent must validate accounting choices and ask the user to select
  a funding/destination account in the normal form.
- Retained draft findings appear alongside new extraction findings. Business payout
  review keeps gross, fees and net distinct, checks reconciliation before handoff,
  and preserves edits on save-for-later. Saved links reflect actual posted gross,
  fees and net; source findings that no longer match edited amounts are dropped.
- Payroll gross pay, withholding, deductions and insurance renewal candidates can be
  copied from the findings into parent-owned employment/benefits or recurring
  screens. Do not turn these findings into deductions or recurring changes
  automatically. A take-home deposit does not record gross payroll accounting.

## Reading engines and limits

`src/shared/extraction.ts` shares format detection, PNG/JPEG dimension checks,
PDF page iteration, text-first decisions, page separators, limits and progress.
`src/server/document-analysis.ts` supplies Node PDF.js, npm canvas and local
Tesseract workers; `src/web/extraction.ts` supplies browser canvas/workers. No
system Tesseract, Poppler, Python or CDN is required. Initial language is English.
Plain text, CSV, TSV, Markdown, text/scanned/mixed PDFs, PNG and JPEG are readable.
Office files, archives, TIFF, WebP and other originals can still be stored and
opened manually; paste their text into notes for review.

Limits are separate from original storage (up to 1 GB per file): 50 MiB per input,
100 MiB combined attachment input, 20 pages per PDF, 12 million pixels per image
or rendered PDF page, and 50,000 extracted characters across notes and documents.
Embedded PDF text is preferred; pages with fewer than eight non-whitespace text
characters use OCR. This heuristic cannot detect every defective text layer;
review originals and upload a clearer image copy if necessary. PDF pages are
rendered up to 2× scale, reduced to fit the pixel budget; embedded PDF images use the same pixel limit. Password-protected,
damaged or unreadable documents produce a warning instead of invented fields.
Truncation and skipped pages/files are visible; originals are untouched.

Plain text reads at most 200,004 bytes. Source lines over 2,000 characters are
retained as text but not parsed; deterministic candidates are capped at 200.
Each finding refers to the extracted text's one-based page/line and exact excerpt,
not original image coordinates. OCR caveats identify affected pages.

[Storage & media](storage-and-media.md) can save durable OCR and human corrections.
Fresh analysis prefers reviewed corrected text, with explicit provenance. After
intentional source deletion it reads retained text or an optimized replacement,
rather than inventing a missing original. Changes to media state invalidate old
analysis/Secretary fingerprints; existing evidence excerpts keep their history.

## Server jobs and agent validation

`AnalysisService` runs one job at a time, with at most four running/queued jobs.
PDF/OCR runs in a separate Node process with a 384 MB JS heap limit, 12 MP render
budget and two-minute per-file deadline. A job has a five-minute deadline; the
agent process has a three-minute deadline and bounded output. Native/WASM memory
is not the JavaScript heap; use service/VM resource limits for stronger isolation.
Cancellation stops the process group on POSIX; interrupted work never restarts a
provider request automatically. Windows child-tree cleanup needs native desktop
packaging work before claiming equivalent support.

Private `analysis.sqlite` stores up to 30 recent jobs for seven days. Results are
derived data excluded from financial recovery bundles. Selected source snippets,
runner/job provenance and the reviewed proposal remain in the ledger audit trail
when an entry is explicitly saved. On service restart, queued/running jobs become
interrupted and can be retried. History is filtered by workspace and exact inbox
snapshot, with metadata-only access to unfinished jobs for earlier snapshots of
the same item. Completed stale results remain inaccessible, and cancellation
returns metadata without results. The app does not control a provider's retention
or the runner's own logs and history; OpenCode can keep a local session history.

All routes below require the normal unlocked session, same-origin writes and
non-cacheable API responses:

| Route | Purpose |
| --- | --- |
| `GET /api/document-analysis/capabilities` | Included engines, language and reading limits |
| `GET/POST /api/analysis/settings` | Runner, optional model/profile override; no executable writes |
| `POST /api/analysis/check-runner` | Version/availability check; no model call |
| `GET /api/analysis/jobs?itemId=…` | Current snapshot metadata plus unfinished stale jobs for this item |
| `POST /api/analysis/jobs` | `{itemId, mode: "extract" \| "agent", extractionId?}` |
| `GET /api/analysis/jobs/:id` | Status, progress and current-source results; metadata only for unfinished stale jobs (`staleSource: true`) |
| `POST /api/analysis/jobs/:id/cancel` | Stop queued/running work in the active workspace, including stale jobs; metadata response only |

Requests select trusted inbox IDs, never arbitrary paths, source text or command
arguments. Agent jobs with attachments reference a completed extraction job for
the same snapshot. They receive only bounded extracted sources and original notes.
Financial state is not sent. `src/shared/analysis.ts` requires bounded structured
findings, supported field names, valid ISO dates and positive decimal amounts;
each source/page/line excerpt must match the exact supplied source. Invalid output
fails the job. A matching excerpt proves provenance, not the interpretation of an
amount or currency. Compare with the original and resolve questions before saving.

[Host agent setup and restrictions](host-agent-setup.md) describes runner/provider
configuration and the trusted-host boundary. The old synchronous
`POST /api/document-analysis` is retired in the production service; use jobs.

## Reusable payee/category rules

The audited `review-rule` workspace collection stores rules. The inbox rules panel
adds, edits and enables/disables them. The exported
`validateDocumentReviewRule(unknown)` returns a bounded, sanitized contract:
`{ id, enabled, match, kind: expense | income | any, payee, category }`.
`match` is a literal case-insensitive substring of the extracted/edited payee,
never regex or code. `matchingReviewRules(rules, payee, kind)` returns all matches
in order, including conflicts; it does not apply any rule. Show the rule and
require user selection before changing a reviewed draft. Validate categories
against the selected book/type, bound the rule collection, and retain the source
candidate separately when a rule renames a counterparty. Rules are user guidance,
not extracted evidence, confidence, or permission to post. Rule persistence uses normal revision-checked workspace commands.

## Checks

The document-review tests cover deterministic labels, competing totals, dates,
refunds/currency, payroll, insurance, duplicates, bounded text and reusable rules.
OCR tests use actual bundled engines on a synthetic image and mixed PDF, including
page provenance, bad inputs, dimension limits and cancellation. Agent tests use
stub CLIs for policy enforcement, both event formats, invalid evidence/JSON,
failures, deadlines and output limits. Job HTTP tests cover authentication,
same-origin requests, trusted sources, stale snapshots, restart interruption,
private persistence, queue limits and unchanged financial state.

Browser verification used isolated synthetic records: server image/PDF reading,
reopening results, a live Codex request, explicit selection of agent findings and
saving one normal expense with linked source evidence. The browser edition read
both image and mixed PDF using its own bundled worker/model assets. Cancellation/retry and cached browser OCR after stopping the staging service were
verified. Mobile review
was checked at 390 CSS pixels without horizontal page overflow.

The [AI Secretary](ai-secretary.md) adds opt-in scheduled inbox organization and source-backed prepared drafts, with inspectable templates, reports and reversible trash. It uses the same reading and restricted host-runner adapters; new financial transactions still require saving the normal entry form.

## Multiple transactions and corrections

The review panel selects one transaction draft at a time. **Save draft for later**
preserves partial work without posting. A reviewed new draft opens its normal
entry form; a reviewed correction shows before/after fields and applies through
one atomic audited command. [Document transaction workflow and permissions](document-transactions.md).

Background draft updates preserve fields in an open review. The selector labels
an unsaved manual review separately from newly arrived drafts. A changed selected
draft requires **Load latest draft** (or selection of another draft) before
saving or preparing, so the displayed fields and revision target stay together.


Source-backed calculated amounts retain their operation, explanation and every
quoted input. The application verifies sums, differences and proportional tax
allocation with exact-cent arithmetic; computed results need not occur literally
in the original text. Draft and Secretary report views show the calculation beside
its source evidence. See [grouped purchase filing](ai-secretary.md) for required
tax inputs, independent approval, uncertainty handling and retry behavior.

The hosted Secretary can also capture transaction lists through **Give a task →
Enter transactions**. It saves the exact user text as a notes-only inbox source,
then uses these same proposal and document-entry checks. Persistent Secretary
messages link back to the saved list for review and entry-specific replies;
see [task capture and feedback](ai-secretary.md#enter-transactions-from-a-task).

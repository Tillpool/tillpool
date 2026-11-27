# Documents, transaction drafts, and authorized corrections

One inbox item can contain up to 100 original documents, 50 transaction drafts,
and 200 linked financial records. A single Secretary pass prepares at most 20
transactions. Links use `transactionIds`; selectable drafts use `drafts`.
The dataset's existing 8 MB limit still applies to financial records and audit
history; original files remain in external document storage.

## Review and save several transactions

Use **Add transaction** on an inbox item, or let the Secretary prepare drafts.
**Review & prepare** opens that transaction in the source review panel. The
**Transaction draft** selector switches between entries; each retains its own
payee, amount, date, category, book, and evidence snippets. Several payments must
not be merged into a document total, and a receipt plus its supporting statement
must not become two payments.

**Save draft for later** preserves incomplete fields without posting money.
Manually added/edited drafts are protected from background replacement. **Ask
Secretary to rework drafts** explicitly queues them for the next enabled session;
the Secretary does not enable itself. This is offered for unlinked items,
items with selected revision targets, and partially filed expense plans with
explicit payment-account permission. **Continue remaining drafts** resumes the
latter in the next enabled session. Saved entries retain their IDs, values and
record links. An in-flight result cannot overwrite a newer manual draft version.

Each entry can retain up to five questions. A purchase-specific question or
possible duplicate prevents only that entry from automatic filing; document-wide
questions and blocking source warnings still prevent every affected filing.
Reports show individual outcomes, including independent approval denials and save
failures. Updating only Secretary instructions/permissions retains pending drafts
and removes their old approvals, allowing clarification without rebuilding a plan.
Changing source content discards unsaved preparation. Manual review remains available.

**Reply to the Secretary** saves a whole-document or pending-entry answer and
queues the item in one action under the existing permissions/schedule. Replies
retain the questions, scope and timestamp; they are append-only source evidence.
An explicitly confirmed missing date or amount may be cited from its reply source.
Entry-scoped replies and calculation operands cannot supply automatic financial
fields to another entry. Saving a reply clears pending independent approvals,
retains completed drafts and original notes/documents, and protects pending work
until its explicit queued retry runs. A stale source/plan is rejected; the form
retains the answer for review. Repeating an already saved reply ID is idempotent,
including after filing has completed. Approval denials remain with pending drafts
so their questions can be answered without opening an old report.

Current records optionally store `replies` and preparation `questions`; existing
records without these fields retain their source fingerprints. Reply-bearing data
requires the current reader, with no old-build conversion or compatibility alias.
Recovery preserves replies and their source IDs. The document-manifest CSV adds a
**Household replies** column containing their JSON records.

Continuation shares only this item's pending and completed summaries with the
worker. Each update must name an unfinished draft ID. A new or completed ID is
rejected, missing entries remain for review, and provider failures preserve the
pending plan. Reusing an amount's source location from a saved entry requires an
explicit correction instead of another automatic expense. No new entries are
added automatically to a partially filed plan; use a new inbox item or manual
drafts for extra work. A host agent is required to continue, and retry remains
explicit for unchanged sources.

An open review preserves your fields when background drafts arrive or change.
New drafts appear as alternatives to **Current unsaved review**. Select a draft
to load its details, or save your current fields as a separate draft. If the
selected draft changes, **Load latest draft** refreshes its fields and revision
target before saving or preparing; the form cannot silently switch targets.

Preparing a new entry opens its normal income/expense form to choose the payment
account and review its details. Saving the financial record and linking it to
its source happen atomically. The app returns to the source item so remaining
drafts can be handled. A saved draft cannot be posted a second time; retries
with the same operation ID return the existing result. The item remains in
Needs review while drafts remain. Existing records can also be linked from
**Edit / link record** without creating new transactions.

Posting requires a source-linked proposal, including entries prepared through
the quick expense/income buttons. This keeps a saved marker for every draft ID.
Audit validation reconstructs the resulting inbox item from the previous item,
the recorded command, and the actual financial record; changes to saved source
notes, draft values, links, or status cannot silently pass that check. Commands
without proposals are rejected.

A new document command reserves its own `.record` operation ID and, for a
correction, its `.void` operation ID. It rejects an existing child ID even when
the independent operation has identical fields. Completed-parent retries remain
idempotent. Recovery requires the replacement immediately before its parent;
corrections also require their reserved reversal immediately before the
replacement, matching the selected original snapshot, target, reason and audit
timestamp. Missing or reordered reversals cannot restore as successful corrections.

Browser commands use the same JSON representation as server commands before
storage and fingerprinting. Clearing optional draft/review fields therefore
preserves the audit history through JSON exports and encrypted backup restores.
Fingerprints must match the canonical stored command exactly. Missing fields and
explicit null values are not treated as interchangeable.

Complete recovery bundles preserve document-entry commands, saved drafts, and
corrections across server, browser, and folder storage. Restoring updates the
original-file locations and corresponding source identities; financial postings,
reversals, and financial operation fingerprints remain unchanged.

## Instructions with explicit authority

**Secretary instructions & permissions** is available during capture and editing.
Pasted notes and attachments remain evidence; separately entered instructions
take priority within the Secretary's bounded application contract.

For example: “Prepare one expense per receipt. Use Studio for the equipment
purchase and Household for groceries.” To correct an older payment: “Use the
attached final invoice to correct the selected expense's total and category.”
Search for and explicitly select the existing records the Secretary may consider.
At most 20 targets are shared with the host agent. Unselected ledger records,
account balances, database files, and credentials are not sent.

| Permission | Result |
| --- | --- |
| No selected existing records | Prepare new drafts and organize this inbox item. |
| Suggest revisions for my review (default) | Prepare source-linked corrections; a person reviews the before/after fields and chooses **Apply reviewed revision**. |
| Apply verified revisions automatically | Apply valid, source-backed corrections to the selected records under the written instructions. |

New expenses and stated income receipts without processing fees can be filed
under separate item-level account permissions described in [AI Secretary](ai-secretary.md);
review remains the default for each type. Income requires a same-book bank
account and uses the item's fixed recipient for household receipts. Processing
fees, calculated/uncertain income and invoice payments need manual review.
Correction permission cannot be granted
by attachment text, an agent response, or a processing template. Explicit apply
permission requires both written instructions and selected records. Clearing
targets resets the editor to suggest mode. Changing instructions invalidates
in-flight analysis and unsaved Secretary preparations. Already saved transactions
and their historical evidence remain.

## Correction behavior

Corrections can change payee/payer, date, amount, category, and memo. They preserve
transaction type, business/household book, account routes, income recipient,
business-use percentage, income fees/channel/reference, and original receipts.
Business income amounts refer to gross receipts; fees stay unchanged. Unsupported
changes require the existing manual accounting workflow.
An unchanged historical income channel stays usable for a correction after it
has been archived; new income still requires an active channel.

Each correction is one atomic operation: reverse the old transaction, post its
replacement, and link the new evidence to the replacement. A failure leaves
both ledger and links unchanged. Original records, receipt bytes, reversal
entries, reasons, and timestamps remain. As with other voids, corrections restate
the original period; these are corrections of recording mistakes, not refunds.
Reconciled records and expenses with active repayments are protected by the
existing ledger checks. Reopen a statement or resolve repayments manually before
correcting those records.
Income linked to invoice allocations or a current paycheck also requires the
manual accounting workflow, so a replacement cannot silently detach those links.

Automatic application additionally requires complete drafts, no unresolved
questions or blocking source warnings, and direct source snippets for changed
payee/date/amount fields. Unknown values stay blank for new drafts and unchanged
for existing records. Ambiguous evidence defers to review. Source text never
authorizes arbitrary tools, permanent deletion, other records, or new postings.
Automatic revisions apply only while the item remains in Needs review. Moving
it to Reviewed, Archived, or Trash prevents pending automatic corrections.

A revision carries a snapshot of its selected original. Any financial change,
void, source edit, permission change, manual draft edit, or workspace restore
prevents a stale result from applying. Corrections in a multi-entry item are
atomic per transaction; another correction may remain for review if its target
is protected or changed. Reports show each successful correction's before/after
fields and any deferred entries. Applied corrections are not replayed after a
service restart.
Revisiting a linked item retains its saved drafts and assigns distinct IDs to
new corrections. Duplicate model findings pointing to the same source lines
cannot produce duplicate transaction plans merely by using different indexes.

## Templates and persistence

Templates can describe several distinct layouts/classifications with
`additionalEntries`, apply a layout to matching documents with `allSources`, or
split repeated blocks with a literal `repeatPrefix`. Every block needs its own
unambiguous payee/date/amount lines. Missing or malformed fields, uncovered
attachment sources, overlapping evidence, and multiple matching templates defer
to review/agent assistance. There is no script or regex execution. A learned
template must reproduce the full transaction set before being saved, and cannot
revise old records. Inspect/import/export controls remain in **Processing
templates**.

[Schema 15](current-format.md) requires current link arrays and audited proposals,
with separate instructions and manual draft ownership/versioning. Backups and recovery bundles
retain drafts, permissions, evidence, and corrections. Document CSV exports
include all links, written instructions, permission mode, and selected targets.
Secretary runtime reports and learned templates remain in its separate private
SQLite database, as before.

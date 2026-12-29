# Current formats

Tillpool accepts **record schema 15** only. Every record collection is required,
including empty collections. Saved bank/card accounts need explicit metadata;
repayments and transfers need their saved account routes. Validation does not
upgrade records, infer missing collections, or rewrite storage on read.

Inbox links use `transactionIds`. Selectable transaction proposals live in
`drafts`; preparation metadata stores the Secretary report ID, summary and time.
Every saved document-entry command requires its audited proposal. Fingerprints
must match the canonical command exactly, including optional-field representation.

Complete `.tillrec` recovery uses **FINREC03**, even for workspaces with no external
files. FINREC01 and FINREC02 are rejected. The separate ledger-only `.tillpool`
backup requires the Tillpool encrypted envelope with **600,000 iterations**.
Earlier ledger-only envelopes are rejected. Both formats validate the current
record schema and evidence checksums before activation.

For transfers from a prerelease, export a complete FINREC03 bundle from that
installation. Give a copy the `.tillrec` extension and restore it into an empty
Tillpool profile. The extension changes the filename only.

Agent settings explicitly include all five model policies and reasoning settings.
Secretary settings explicitly include the global enabled flag and current
schedule. A manual session has its own optional deadline; it is not a schedule
mode. Agent decisions return transaction arrays and reports retain draft arrays.
New configurations receive current defaults; incomplete saved configurations are
not upgraded automatically. Runtime histories remain separate from financial
backups.

The [household planner](household-planner.md) adds an optional, non-posting
`household-plan` finance event within the existing record and recovery formats.
It stores a complete annual snapshot and the preceding version ID. Replay
validates the exact fields, year, member and transaction references, allocations,
coverage periods and version order. Existing histories without these events
need no conversion and retain their prior projection context. Older readers
reject the unknown event after the first save. Upgrade both editions together
and retain a pre-save checkpoint for rollback.

The [support forecast](support-forecast.md) uses its own optional
`support-forecast` event. Each non-posting snapshot retains the previous
operation ID, forecast settings, cash changes, awards, outside balances and
selected annual premium references. Recovery checks those references at the
corresponding point in history. Later changes can put the forecast itself
back into review without preventing recovery. No fields were added to prior
household plan snapshots. Readers that lack the new event reject it after
the first forecast save. Temporary comparisons are never serialized.

This is an intentional format boundary. No conversion tool or old-format reader
is shipped. Do not point this release at unsupported installed data. Before an
upgrade, preserve a private rollback checkpoint and use the matching older app to
inspect historical exports. Any separately reviewed conversion must preserve
financial records, original bytes, identifiers, revisions, settings and access
credentials without replaying work. Make a fresh current-format backup after a
successful conversion, and update service and browser assets together.

Future format changes require an explicit decision and a checked conversion for
any installed data. They must not silently add old-release aliases to normal
validation. See [format tests](../../test/current-format.test.ts),
[document commands](document-transactions.md), [recovery](recovery-bundles.md),
and [local deployment](local-hosting.md).

Month close requires reopening before adding a new account or debt opening dated
in that month, including openings with no postings. Existing zero-balance
openings retain their recorded history and remain readable. The schema is unchanged.

The annual wage increment extends the existing append-only `financeEvents`
collection with `tax-wage` and adds explicit Schedule C workpaper category IDs.
It adds no collections, changes no saved existing fields, and requires no installed
record conversion. The strict new event validator checks its full field set,
captured record/profile/evidence versions, member associations, duplicate active
statement identities and exact cents during both writes and replay. Older app
releases reject unknown wage events or categories rather than silently dropping
them. Use this release or later to restore backups containing these extensions;
keep both service/browser assets at the same app revision. Record schema 15,
FINREC03 and encrypted ledger envelope versions remain unchanged.

The unencrypted annual tax handoff tar uses manifest format **FINTAXPK01** and
embeds a **FINTAX01** preparation snapshot plus the accountant package. It is a
human review/export artifact, not an accepted restoration format, vendor import
payload or change to schema 15. See [annual handoff scope](tax-preparation.md#unified-annual-handoff-archive).

Projection review adds `tax-projection-review` in the existing `financeEvents`
collection with strict full-field validation, record/year/context/rule versions,
explicit scope confirmations and documented per-activity treatment. Replay checks
the captured source fingerprint; no cash postings or schema conversion are added.
Older releases reject this unknown kind. Restore backups containing it with this
release or later; keep service and browser assets together. Schema 15/FINREC03
remain unchanged. `FINTAXPROJ01` is an unencrypted review export, never an accepted
restore format or a filing-software import.

Projection edition `US-MO-2026.3` adds conditional dependent, care and home
confirmations to the existing review checks. A child under 17 can have one
credit ID choice keyed by position among active people in the captured annual
plan. A missing choice prevents an estimate. Conflicting or out-of-scope
choices fail command validation and replay. Changing the plan invalidates
the prior review before any position is reused. No ID numbers are stored.
The checkpoint adds aggregate credit effects only on supported estimates.

Edition `US-MO-2026.4` adds scoped confirmation codes for Marketplace periods,
EIC filers and children, passive rental treatment and Schedule 3-A. Positions
follow the captured order of enrolled Marketplace periods, active people
and annual rentals respectively. Each group accepts at most one decision.
Optional `moPremiumsCents` contains one nonnegative reviewed amount per filer
in annual profile order. These are financial facts retained in review history.
No names or policy numbers from the planner are copied. The unencrypted
checkpoint adds `marketplace` and `refundable` details and separates credits
from tax payments. Blocked results omit monetary output from these sections.
Earlier `.1`, `.2` and `.3` reviews replay with their original vocabulary and
need a fresh review for totals. Unknown editions fail validation. Older builds
reject the new edition. Schema 15 and FINREC03 remain unchanged.

Edition `US-MO-2026.5` adds trust reporting and the Form 7206 worksheet.
Only a rental classified as `trust-property` accepts and requires `trust`.
Its exact fields are `method`, `statement`, `from`, `through`, `share` and
`secondId`. Grantor shares use decimal percentages with two-place precision.
A split requires the other joint filer. Switching between beneficiary and
property reporting requires exclusion of existing active lines. A beneficiary
accepts one active manual `trust-k1-rent` line. Excluded history is retained.

Household coverage adds `individual` for private plans. Projection checks
add conditional `trust-reporting` and `health-scope`. Optional `health`
contains one or more assignments with `period`, `activityId` and `offer`.
The one-based positions index enrolled Marketplace, individual and Medicare
periods in plan order. Each assignment references one business in this year.
Unknown, additional eligibility and no further eligibility use `unknown`,
`eligible` and `none`. Duplicate or invalid assignments fail validation.
Changed plan versions invalidate the review. The checkpoint includes
`trustAllocations` and `healthInsurance` only as monetary results of an
unblocked estimate. Coverage names, policy keys and planner aliases stay out.
Editions .1 through .4 remain replayable and require fresh confirmations for
an estimate. Older builds reject new records. Schema 15, FINREC03 and
FINTAXPROJ01 identifiers remain unchanged. No existing records are rewritten.

Edition `US-MO-2026.6` corrects per-business rounding and checks linked
coverage and retained Marketplace amounts. It adds no record fields. Reviews
through .5 replay with their original checks and need fresh confirmation
before an estimate. Previously linked premiums remain recoverable if the
same policy appears under both a member and a linked dependent. Live forecasts
and new links require those conflicts to be resolved.

Desktop document storage records `fileNames: "sha256"` in its private
`document-storage.json` configuration. Physical filenames are hashes of the
original case-sensitive IDs; public IDs, record schema 15 and FINREC03 remain
unchanged. This avoids case collisions and reserved filenames on native systems.
A desktop profile with populated unmarked storage or a different declared layout
is rejected without rewriting originals. Export with the matching pre-release
build and restore the complete bundle into an empty desktop profile. Existing
hosted stores retain their layout. See [desktop storage](desktop.md).

Inbox income filing adds optional `instructions.incomeAccountId` and
`instructions.incomeApproval`, independently of existing expense permissions.
Omitted/empty account grants no income posting. A nonempty value needs written
instructions and a same-book bank account; `auto` approval needs that account.
Validation applies during writes and recovery. Existing income, household-income
and document-entry commands retain their formats, exact-cent postings and audit
links. No required field, schema/envelope version, alias or conversion is added.

Payout drafts add optional `fees` and `net` decimal strings together, restricted
to new business income, with `amount` as gross. Partial drafts can retain empty
values; completed records require exact gross minus fees equals positive net.
`ReviewCandidate.field: fees` allows a stated zero. Optional
`instructions.incomeFeesAllowed` defaults to false; true requires a business book
and income bank account. Existing grants do not acquire fee permission. Both
fields and permissions are checked on write/recovery and included in source and
approval fingerprints. Pending/completed report summaries may retain the same
breakdown. Missing/invalid values remain for review or are rejected, without
normalization, required-collection changes, conversion or a version bump.

Secretary messages add `secretary-message` to the existing append-only
`workspaceChanges` collection. Content, origin and creation time are immutable;
only unread/read/done status can change. Validation applies on write and audit
replay, including same-household reply references and bounded typed links.
Messages are included in ledger and complete recovery exports, unlike expiring
runtime reports. Older apps reject this unknown history kind; restore a ledger
containing messages with this release or later and update service/browser assets
together. No required collection, schema 15/envelope version, alias or conversion
is added. The private runtime SQLite journal retains task request receipts for
retry deduplication, scoped to the workspace slot; it is not a financial export.

Secretary messages may additionally retain up to twelve typed `preparations`:
complete transfer/card-payment/owner-movement, refund, new recurring expense/income,
existing recurring-edit, reimbursement, invoice-payment, or monthly budget form inputs.
Budget proposals retain a target ID and audit version for edits (both empty only
for a new plan), exact amount, start month, rollover policy and archive state.
Start months must be January 1900 through December 9999, matching saved budgets.
Current validation rejects retained proposals outside that range on write and recovery;
no legacy normalizer or automatic conversion is provided.
Older clients reject new preparation kinds on recovery; use current clients.
Reimbursements retain their route type, original/target IDs, paying/receiving
accounts and an audited balance version. Invoice allocations retain invoice and
recorded-receipt IDs plus separate expected versions for both. These inputs build
normal repayment/interbook/refund-share or invoice-link commands after human review.
Refunds retain the original target ID and
an expected return-history version. Recurring edits retain the existing target ID,
audited expected version and complete proposed definition, including status.
They are immutable source proposals, not executable commands or permission grants.
Validation checks bounded exact-decimal amounts, dates, types and normalized
fields on save/replay. Generation separately checks admitted book/account/category
scope; review checks current availability. Invalid optional forms are isolated
from valid financial work and plain feedback. Manual form saves use a deterministic
ID from the message ID and proposal position, preserving retry deduplication even
after reload or subsequent void/edit. This is an optional message field in the
existing history kind; no required collection or format conversion is introduced.
Update both editions together before retaining the new form kinds or more than
three items. Earlier clients reject those messages on recovery; there is no old-format
normalizer or required collection change. Existing smaller proposals retain their
save identities. Current stale/saved/voided results derive from audited history.

Conversation context and current prepared-form results are derived from the
existing immutable reply ancestry, operations, transfers and recurring history.
They add no persisted field or format boundary. After restore, follow-ups rebuild
that context from the restored workspace and retain normal task scope checks.

Device-local Secretary task/reply drafts use a separate browser IndexedDB store,
scoped by edition and workspace slot. They are not workspace changes or financial
exports, and a financial restore does not inherit another slot's saved input.
Restored drafts are validated before display and retain submission retry IDs.
Current question/attention states are derived from existing message status, reply
ancestry and inbox audit history; no financial format conversion is introduced.

Secretary messages may retain optional `questions`: at most six distinct IDs with
bounded labels/hints, text/date/amount/choice types and bounded distinct choices.
They are immutable message content, validated on write and replay, and included
in recovery and derived follow-up context. Invalid optional question fields do
not discard valid plain feedback or prepared forms, and invalid forms do not
discard valid questions. Update both editions to use the answer controls; no
required collection or format conversion is added. Answer drafts use the separate
device store, becoming retained user instructions only when a task is submitted.
Conversation grouping and batch status review derive from the existing history.

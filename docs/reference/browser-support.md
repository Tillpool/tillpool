# Supported browsers and release checks

Tillpool targets **Chromium and Firefox** for service and browser-only modes.
Desktop and 320 CSS pixel layouts are in scope. Safari and browser extensions
are outside the current release boundary. The [Electron desktop app](desktop.md)
has separate native integration and packaging checks. Playwright's patched
Firefox is distinct from native Firefox ESR; an automated result does not assert
that every browser derivative or version has been checked.

The [release testing matrix](testing-matrix.md) tracks concise statuses, dated
evidence and outstanding acceptance. The scenario tables below provide detail;
their historical passes do not automatically apply to a newer candidate.

## Repeatable changed-flow checks

The Secretary is available in the service and desktop editions. Browser-only
builds route legacy Secretary links to the regular screens. Older Secretary
scenarios below that expect message or proposal controls in browser-only mode
predate that change. Their browser-only steps need updating before reuse.
Use the usability, Pages and settlement checks for current edition behavior.

`npm run build && node scripts/usability-browser-check.mjs` checks workspace
creation and explicit opening-date choices, compact saved-entry feedback after
navigation, AI Secretary visibility by edition, basic/advanced runner settings with
failed-save retry and hidden-field validation, and readable transaction amounts
at 1280/1024/760/320px. In hosted mode, explicit saved-message links and reload
focus the answer despite remembered list positions. Chromium/Firefox exercise service and
browser-only editions using disposable synthetic records; runner endpoints are
stubbed and no inference is performed. Retained-message inspection preserves the
entire financial state. Screenshots and failure evidence stay private.
It also checks separate Overview/Inbox captures across tool changes, retained
attachment bytes, expired-session recovery, one-item retries after a lost commit
response, source-edit restoration and stale-source rejection, replacement-workspace
isolation, and Enter following the visible saved-record/tool order.

`npm run build && node scripts/document-review-browser-check.mjs` checks temporary
manual-review fields, notes-backed evidence and selected drafts across tools,
Close review, item changes and Back/Forward. Chromium/Firefox exercise service and
browser-only editions at 1280/320px, including reset, explicit save/reload,
reauthentication in service mode and source/workspace invalidation. Navigation
does not save records; saved proposals and source edits leave finances unchanged.
It performs no model requests. The reader scenarios below separately exercise
attachment extraction and its failure states.

The review scenario also checks visibly selected competing findings, clearing a
selection on manual edits, keyboard scrolling of a long findings list and access
to its last choice through normal page scrolling at 320px.

`npm run build && node scripts/media-review-browser-check.mjs` checks temporary
corrections across documents, Close review and tool/history navigation in
Chromium/Firefox, service and browser-only modes. It covers fresh acknowledgement,
reset, explicit save/reload, stale-reading review and workspace replacement at
1280/320px. Service cases add a failed save, reauthentication and a delayed save
completion after history navigation and newer edits. Records and original-text
fixtures are disposable and synthetic; financial records remain unchanged. No
cleanup or provider requests run. OCR extraction is covered separately.

`npm run build && node scripts/secretary-references-browser-check.mjs` checks named
transaction, inbox and tool references in retained Secretary messages, full amounts
for mixed-book purchases and refunds, current void/archive status, literal source
titles, unavailable records and messages without links. Chromium/Firefox exercise
exact source navigation, keyboard activation, Back/Forward and reload in service
and browser-only modes at 1280/320px. Inspection leaves the entire synthetic
workspace unchanged; no inference runs or real household records are used.

`npm run build && node scripts/secretary-advice-browser-check.mjs` checks question
and advice examples, clearing earlier change grants, exact scoped ledger/category
context and processing-fee remainder,
failed submission/retry, retained answers and transaction links in Chromium/Firefox
service mode. Synthetic stub inference also checks missing decision facts, answer
drafts/reload and a follow-up that retains the original question and clarifications
without financial changes. Both engines inspect saved advice and conversation
history/Back/Forward/reload in browser-only mode, with 1280/320px layouts. A
maximum-length cleanup proposal also checks visible recorded outcomes, omitted-form
warnings and the shortened-note marker in both modes without applying changes.
Logs and screenshots stay private. This tests the workflow; real-model quality uses the
separate opt-in evaluation, and browser-only job execution is unavailable.

`npm run build && node scripts/secretary-execution-browser-check.mjs` checks selected
financial batches, full proposal review/cancel, uncertain response/reload recovery,
exact paycheck/receipt/statement-match saves, reviewed duplicate/conflict/rejected row skips,
row reopening, exact statement-file links/reload, explicit human reconciliation completion,
protected and successful source-backed corrections, current results, Back/Forward and
1280/320px layouts in Chromium/Firefox service and browser-only modes. All records are
disposable and synthetic; no provider inference or bank payment is performed. Screenshots
and logs stay in a private temporary directory.

`npm run build && node scripts/ocr-ui-browser-check.mjs` checks browser-only inbox
attachment upload and document review through real controls in Chromium/Firefox.
It covers a mixed text/scanned PDF alongside an unreadable attachment,
cancellation/retry, visible source-page breaks, read-only financial behavior,
Back/Forward, close/reload and 1280/320px layouts. Screenshots stay in a private temporary
directory. The separate reader API check below adds cold offline coverage.

`npm run build && node scripts/ocr-browser-check.mjs` exercises the shipped local
reader API in Chromium and Firefox, online and in a fresh offline profile after
caching. A synthetic PDF combines selectable text and a scanned receipt. Checks
cover exact expected text/amounts, page provenance, cancellation followed by a
successful retry, and same-origin assets without external requests. This checks
the browser worker/canvas integration directly; it does not exercise review-panel
controls or certify every PDF feature. No household records or provider calls are
used.

`npm run build && node scripts/transactions-browser-check.mjs` checks transaction
search, exact signed amounts, voided repayments, current account names, sorting,
pagination and complete formula-safe CSV exports in Chromium/Firefox service and
browser-only modes. It exercises book/account scopes, empty results, Back/Forward,
reload and 1280/320px layouts. It confirms browsing leaves records intact, then
cancels and saves a repayment from a transaction's details and verifies its
balance after reloading. All records are disposable and synthetic. Screenshots and
logs stay private.

`npm run build && node scripts/loading-browser-check.mjs` checks deferred screens
in Chromium/Firefox service and browser-only modes with disposable records.
It runs the [hosting checks](local-hosting.md#update-an-existing-installation)
on the disposable loopback service before opening either browser. It covers
cold startup without Transactions, Accounts, Income, Expense, Reconciliation,
Tax or Media screen scripts or page-specific styles, the independently styled
Overview storage summary, Transactions/Media/Tax failed-chunk retry and Media
tabs/search/styles. The five money screens also exercise empty-state/form controls,
page-specific styles, Back/Forward, reload and 1280/320px layouts. Separate fresh
profiles verify that unopened screens and their styles work offline after
caching completes, including money-screen and Media reload. Financial records
remain unchanged; logs and screenshots stay private.

`npm run build && node scripts/forecast-browser-check.mjs` checks cash forecast
date/horizon limits in Chromium and Firefox, service and browser-only modes.
Synthetic recurring records cover the last supported month, invalid horizon
feedback, retaining a usable preview, reload and unchanged financial records at
1280/320px. Screenshots and logs remain private.

`npm run build && node scripts/secretary-queue-browser-check.mjs` checks durable
general reviews in Chromium/Firefox with disposable records and stub inference.
Service checks cover queueing during an active task, lost-response/reload retry,
pause failure/retry/resume, monthly draft restoration, clamped month-end runs,
one occurrence per local day, cancellation, one-time incomplete/future dates and
exact result navigation. Both engines check retained review feedback and
done/reload in browser-only mode without financial changes. Desktop/320px
screenshots/logs stay private; actual provider quality, browser-only job execution
and native packages are outside this check.

`npm run build && node scripts/secretary-scope-browser-check.mjs` checks inclusive
date and exact-record task limits with disposable synthetic transactions, inbox
sources and original text files. Chromium/Firefox service checks cover empty and
selected previews, exact record inspection, concurrent-edit rejection, draft
restoration, a lost-response retry retaining one task/message and follow-up scope
with fresh permissions. Both engines also inspect saved original limits and
done/reload in browser-only mode. Desktop/320px screenshots and logs stay private;
stub inference does not establish real-provider quality or browser-only execution.

`npm run build && node scripts/secretary-work-browser-check.mjs` checks grouped
conversation work in Chromium/Firefox service and browser-only modes. Synthetic
records cover current question/form filters, historical search, older pending
forms, individual-message layout, exact navigation/Back/Forward and status batches
without financial changes. Hosted stub inference also covers a partial batch
failure/retry, separate date/amount/choice/text answers, draft restoration and a
fresh-permission follow-up that prepares a form without executing it. Both modes
exercise done/reopen and desktop/320px layouts. Screenshots/logs remain private;
real-provider quality and native packaging are outside the scenario.

`npm run build && node scripts/secretary-drafts-browser-check.mjs` checks durable
Secretary inputs in Chromium/Firefox service mode. Disposable records and stub
inference cover task scope/grant and per-message reply restoration after reload
and navigation, two-tab conflicts with explicit resolution, injected IndexedDB
quota/transaction-abort failures and retry, lost-response submission retry across
reload, draft discard and workspace replacement isolation. Current message/report
attention is checked after done/reopen and follow-up. Both engines also check
derived message state, done/reload and unchanged finances in browser-only mode.
Desktop/320px screenshots/logs remain private. No live-household/provider jobs.

`npm run build && node scripts/secretary-conversations-browser-check.mjs` checks
multi-turn clarification and feedback in Chromium/Firefox at 1280/320px. A
disposable service with stub inference verifies original-request retention across
date/account replies, fresh permissions, edited prepared saves, failed/lost-response
retry without duplicate messages, and updated results after a void/schedule edit.
Both service and browser-only checks exercise collapsed conversation history,
exact latest-reply navigation, Back/Forward, reload and current form results;
browser-only checks also retain a done message. All records are synthetic;
screenshots/logs remain private. Real-provider conversation quality is not tested.

`npm run build && node scripts/secretary-settlements-browser-check.mjs` checks
invoice allocation in Chromium and Firefox at 1280/320px. In service mode,
synthetic Secretary proposals cover purchase, shared and returned-share repayments,
edited saves, rejection and lost responses, durable save IDs, stale forms,
voided results, invoice links, Back and missing targets. Browser-only mode ignores
legacy Secretary drafts and exercises manual payment linking, receipt navigation,
Back, reload and the history of a removed link. Both check exact remaining balances
without a second deposit. No real provider runs.

`node scripts/secretary-budgets-browser-check.mjs` exercises synthetic Secretary
budget proposals in Chromium/Firefox service and browser-only modes: new and
existing plans, edited targets, hosted failed/lost-response saves, reload, stale
alternatives, exact message/tool navigation and 1280/320px layouts. Service checks
also exercise budget, payroll and reconciliation example instructions. Inference
is stubbed; no real household records or provider jobs are used.

`npm run build && node scripts/secretary-expanded-preparations-browser-check.mjs`
checks prepared expense/income returns, owner funding/withdrawals, existing
recurring edits and twelve-item compact messages in Chromium/Firefox and both
editions at 1280/320px. Synthetic records and stub inference cover edited saves,
stale proposals, concurrent plan edits, failed/lost-response saves, stable outer
and financial-record IDs, reload/reopen, current results and no automatic writes.
Real-provider interpretation is outside these checks.

`npm run build && node scripts/secretary-preparations-browser-check.mjs` checks
structured transfer and recurring forms in Chromium/Firefox, service and
browser-only modes, at 1280/320px. Disposable synthetic tasks and stub inference
prepare forms without financial writes. The checks cover exact message links,
done-message selection, Back/Forward, editing, explicit saves, service failures
and lost-response retry, reload, duplicate prevention and unavailable targets.
Screenshots/logs remain private; no real-provider or native-package claim.

`npm run build && node scripts/secretary-tasks-browser-check.mjs` checks standalone
expense/income task capture and Messages in Chromium/Firefox at 1280/320px.
Disposable service records and stub inference exercise filing/recipient grants,
failed submissions, a lost-response retry, persistent messages, fresh-permission
follow-ups, manual-tool links, Back/Forward, status-save failure/retry, done/reopen
and reload. Both engines also exercise retained messages and status changes in
browser-only mode, with financial records unchanged. No live target, credentials,
external messages or real-provider inference are used; screenshots/logs stay private.

`npm run build && node scripts/inbox-browser-check.mjs` checks inbox navigation
in Chromium and Firefox, service and browser-only modes. It accepts no live target
or credentials, creates a disposable synthetic service, and uses stub inference.
It covers compact rows, question search, focused sections, keyboard opening,
reload/Back/Forward, retained editor/reply input, failed saves, manual review and
return, saved history, Previous/Next, Archive/Undo, Trash restore, empty states and
1280/320px layouts. Hosted checks also cover reply queueing and focused report
inspection. Browser-only mode has no Secretary execution. Screenshots and logs
stay in private temporary storage; no native desktop/provider-quality claim.

`npm run build && node scripts/everyday-browser-check.mjs` checks Today, quick
income/expense entry, explicit merchant defaults, recoverable drafts, repeat and
correction actions, record search and review progress. Finder checks cover tied
dates across pages of records, keyboard selection, changing groups, an empty
result, Back/Forward and reload. They include 320×568 and 640×320 viewports
and compare the complete workspace before and after browsing. Chromium and Firefox run
service and browser-only scenarios at 1280/320px, including reload, Back, two-tab
draft conflicts, cleared attachments, unavailable draft storage, workspace
isolation and preserved inbox/import filters. Service checks simulate a lost
save response after commit and establish that reloading cannot duplicate it.
Document-prepared entry checks retain the original inbox scope and link to the
actual saved record. All records and storage are disposable loopback fixtures;
native desktop compatibility and cross-device draft recovery are not claimed.

`npm run build && node scripts/today-clock-browser-check.mjs` checks an open
Overview across local midnight in UTC and America/Chicago, including 23/25-hour
daylight-saving days. Chromium and Firefox run service and browser-only cases with
simulated browser clocks. Cash/date/evidence links update on midnight, focus and
visibility changes; correcting the clock backward updates the summary too.
Applied report dates and unfinished inbox capture remain intact, layouts fit
1280/320px, and financial records stay unchanged. All fixtures are disposable and
loopback-only; this does not change the host clock or verify native desktop wake.

`npm run build && node scripts/income-browser-check.mjs` checks the income
capture flow in Chromium and Firefox with a disposable synthetic service and
stub inference. It covers separate income permission/approval, scope changes
clearing account grants, fixed recipient, failed-save retention/retry, partial
filing, scoped clarification, continuation without repeating a saved receipt,
history/reload and 1280/320px layouts. Both engines also check income draft
review/save-for-later/reload in browser-only mode without new financial postings.
It accepts no live target or credentials; screenshots/logs remain private.
Real-provider classification quality and native packages are outside this check.

`npm run build && node scripts/payout-browser-check.mjs` checks business payouts
in Chromium and Firefox, service and browser-only modes, at 1280/320px. A disposable
synthetic service and stub inference cover the initially off fee grant, account/book
resets, failed-save retention/retry, independent approval, exact gross/fees/net
postings, scoped clarification, partial continuation without replay, history and
reload. Browser-only checks edit and save an inconsistent draft, reload, reject
preparation until it reconciles, inspect retained source findings, and post through
the normal income form with gross/fees preserved and a linked inbox record.
It accepts no live target or credentials and keeps screenshots/logs private.


The focused `npm run check:transfers` command also builds both modes and runs a
disposable service → browser → service round trip in Chromium and Firefox. It
accepts no live address, data path or credentials. It covers complete originals,
open archive JSON/CSV/manifest checksums, equal-revision independent-edit
warnings, preview discard and activation, source preservation, reload,
Back/Forward, keyboard transfer shortcuts and 1100/320 CSS pixel layouts.

November 1, 2026: these transfer checks passed in Chromium 156.0.8078.4 and
Playwright Firefox 157.0. All 578 automated tests, type checking, lint, format
checking and both builds passed. The tests use bounded browser downloads; native
OS save/folder pickers and a desktop wrapper are not covered. See
[data ownership and transfers](data-ownership.md) for scope and download limits.
The existing monthly import, reconciliation, close/reopen and complete-recovery
scenarios also passed in both engines and both modes for this change.

```sh
npm ci
npx playwright install chromium firefox
npm run check:browsers
```

The Playwright version pinned in `package.json` is development tooling. The
installation step fetches its matching browser payloads. If the host needs additional browser system
libraries, install them through its administrator or environment tooling before
running the checks. No npm lifecycle scripts are enabled.
The scripts build both production bundles, open random loopback ports with a
private disposable SQLite household and distinct cookie, and seeds a separate
IndexedDB context for browser-only use. It accepts no live URL/data-directory
argument. It closes browsers/server and removes synthetic records on success or
failure. Screenshots stay in the printed temporary evidence directory. A failed
engine launch or assertion fails the command; no engine is silently skipped.

October 30, 2026 evidence from `npm run check:browsers`:

| Check | Chromium 156.0.8078.4 service | Chromium browser-only | Playwright Firefox 157.0 service | Firefox browser-only |
| --- | --- | --- | --- | --- |
| Annual profile and preparer text download | Pass | Pass | Pass | Pass |
| Download contains synthetic annual notes | Pass | Pass | Pass | Pass |
| Annual archive bytes, member hashes and wage facts | Pass | Pass | Pass | Pass |
| Archive blocked during wage editing; saved edits flag prior download | Pass | Pass | Pass | Pass |
| 320px tax page containment | Pass | Pass | Pass | Pass |
| Backup page navigation, Back, reload | Pass | Pass | Pass | Pass |
| Unhandled page errors during checks | None | None | None | None |

Four synthetic businesses are present in each context. The tax checks run
alongside the monthly scenario below. No live household or provider jobs are
used. Earlier workflow references contain dated Chromium evidence; do not
relabel those checks as Firefox evidence or coverage of later revisions.

## Synthetic monthly workflow

`npm run check:browsers` also runs `scripts/monthly-browser-check.mjs`.
`npm run check:monthly-browsers` builds both modes and runs only that scenario.
Both commands refuse live target configuration and use disposable SQLite stores,
new browser contexts, synthetic access keys and four business books.
Rerun the relevant browser checks after changes to these workflows.

| Monthly case | Chromium service | Chromium browser-only | Firefox service | Firefox browser-only |
| --- | --- | --- | --- | --- |
| File preview creates no financial postings; identical file reimport adds nothing | Pass | Pass | Pass | Pass |
| Equal-date/equal-value distinct purchases; explicit duplicate/conflict/non-USD review | Pass | Pass | Pass | Pass |
| Existing income/expense matches; bank and card link one payment | Pass | Pass | Pass | Pass |
| Bank/card residuals block completion; corrected exact balances reconcile | Pass | Pass | Pass | Pass |
| Keyboard checklist, close/reopen, reload and closed-period command rejection | Pass | Pass | Pass | Pass |
| Accountant archive retains transactions and import source IDs | Pass | Pass | Pass | Pass |
| Encrypted ledger facts agree; complete restore recreates an uploaded original | Pass | Pass | Pass | Pass |
| Wrong passphrase, corrupt bundle, discard and changed-record preview | Pass | Pass | Pass | Pass |
| Unavailable OPFS rejects file restore; document-free preview still works | Pass | Pass | Pass | Pass |
| Desktop/320px containment, labeled controls and keyboard focus | Pass | Pass | Pass | Pass |
| Interrupt before/after server commit; retry without duplicates; expired-session draft recovery | Pass | N/A | Pass | N/A |
| Cached offline reload/write/reopen; reconnect/export; zero financial API requests | N/A | Pass | N/A | Pass |
| Injected IndexedDB quota and transaction abort retain records/checklist drafts | N/A | Pass | N/A | Pass |

The synthetic business starts with $1,000 checking and $50 card debt. A $1,050
gross receipt with $50 fees produces a $1,000 net deposit. Existing $100 spending,
two distinct $30 purchases and a $50 card payment leave $1,790 checking and no
card debt. Importing twice and matching the payment on both statements preserve
one income, three purchases and one transfer. Overlap/invalid rows are inspected
and explicitly skipped, retaining their original source evidence. A deliberately
wrong $5 bank/$1 card ending balance cannot complete reconciliation. Both
statements then clear exactly. Closing/reopening uses real controls; the shared
core rejects a new in-period purchase against that UI-closed snapshot.

The scenario uploads a synthetic text original through the inbox. After exporting
a complete encrypted recovery bundle it deletes only that disposable original,
rejects wrong credentials and damaged ciphertext, previews/discards, then checks
a second-tab revision disables activation until verification is repeated. Final
activation creates a fresh workspace slot with identical canonical records and
reconstructed original bytes. A document-free bundle is separately previewed
with OPFS unavailable. Complete exports use the bounded download fallback;
Chromium's native OS save picker is deliberately disabled for automation.
The independent [separate-installation restore drill](upgrade-and-restore.md)
adds a two-SQLite-installation restore and retained-checkpoint rollback.

The browser-only scenario waits for the full service-worker cache, disconnects,
saves/closes, reloads and reopens/recloses, then reconnects and exports. Its quota
case injects the real `QuotaExceededError` at the IndexedDB write boundary; its
abort case aborts a real transaction. These are deterministic failure checks,
not physical disk exhaustion. They confirm unchanged active records, retained
notes/checks and a successful retry. Service cases drop requests before dispatch
and after a confirmed commit; retries retain operation IDs and post once. An
expired session reopens the unlock dialog while retaining the checklist draft.

The checks use accessible roles/names, keyboard Space and Tab, explicit focus,
visible validation and live status controls, with actual desktop/320px screenshots.
Monthly totals stack on narrow phones, and text-range checks ensure dollar/cents
amounts stay on one line in the checked desktop and phone layouts.
They do not certify screen-reader behavior, every keyboard route, physical disk
pressure, native save dialogs, large-file limits or every possible monthly record
kind. Broader manual accessibility and large-file/device-pressure checks remain
release work when those capabilities change. No live household or provider jobs
are exercised. A failed engine/step fails the command and preserves a screenshot;
no browser is silently skipped.

The annual wage checks additionally enter an incomplete Reviewed statement and
verify rejection with draft retention, confirm supported boxes, save, correct
annual totals as W-2c, reload, and verify separate wage/withholding amounts in the
handoff. A 320px screenshot includes the actual wage editor in each engine/mode.
The archive checks parse the downloaded tar, independently verify every root
manifest member's bytes and SHA-256, inspect annual wage facts and the nested
ledger manifest, then edit/save a wage statement and confirm the earlier package
is marked stale. Export remains blocked while that entry is open.

## Annual projection checks

`npm run check:projection-browsers` builds both modes and runs the isolated
`scripts/projection-browser-check.mjs`; it is also included in `check:browsers`.
The scenario uses a synthetic $100,000 Schedule C and a rental whose $12,000
before-limit entered rent is separately reviewed to $0 allowed income/$0 QBI.
It checks initially unchecked scope confirmations, blank rental rejection,
blocked partial scope without monetary outputs, reviewed material participation,
exact independently checked $22,364.55 federal/$2,433 Missouri result, real JSON
and annual archive downloads/member hashes, reload persistence, desktop/320px
layouts, editor guards, independently changed source context and retained stale
drafts. A changed source must suppress all liability/balance outputs. This adds no
claims about final filing-software calculations, native dialogs or other engines.

October 30 projection evidence, Chromium 156.0.8078.4 and Playwright Firefox 157.0:

| Projection case | Chromium service | Chromium browser-only | Firefox service | Firefox browser-only |
| --- | --- | --- | --- | --- |
| Unchecked scope and blank rental amounts withhold results | Pass | Pass | Pass | Pass |
| Independent Schedule C result, JSON and annual archive member hashes | Pass | Pass | Pass | Pass |
| Saved review/reload; source change blocks totals and retains open draft | Pass | Pass | Pass | Pass |
| Desktop/320px containment, labeled controls, editor guards; no page errors | Pass | Pass | Pass | Pass |

The review regression also exercises Cancel focus restoration in projection
and wage entry flows, plus Back/Forward while each editor is open. History
navigation remounts the tax workspace; returning leaves its controls enabled.
NIIT single/joint threshold boundaries and historical rule-edition recovery are
covered by the shared financial tests.

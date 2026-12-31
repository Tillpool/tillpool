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

Each script uses a free loopback port and its own synthetic data. By default,
screenshots go to a new directory under the system temporary directory. Set
`TMPDIR` to put them elsewhere. The [Basaltwater loading and transfer recipes](../../CONTRIBUTING.md#optional-basaltwater-integration)
save screenshots under `BASALTWATER_VISUAL_EVIDENCE` alongside the private
check report. Disposable service data stays in temporary storage.
Run one script at a time on a machine with limited memory. Several
browsers competing for it can slow a page enough to exceed a step's timeout.

`npm run build && node scripts/household-plan-browser-check.mjs` checks income
methods, dependent support splits and corrections, invalid inputs, coverage periods,
linked-member duplicates, retained Marketplace amounts, annual employer
rates, comparisons, summary privacy, archive and carry-forward. It covers
monthly support, shortfalls before later contributions, steady reserves,
dependent income replacement, claim warnings, MO HealthNet periods and
household sizes, remaining Marketplace advances, declined coverage in the
forecast, passive losses, temporary 2027 credit checks and clearing trials
on reset, policy changes and draft discard. It runs
in Chromium and Firefox in both editions at desktop and 320px widths, including
history navigation to source transactions, in-memory draft recovery, save
and reload, with a failed-save retry in service mode.
The same script exercises [Support forecast](support-forecast.md) through the
planner link. It checks linked premium dates, renewal navigation, manual
duplicates, coverage corrections and recipient changes, invalid cost links,
out-of-period deposits and bills, competing benefits, protected savings,
delayed approval, monthly payment splits, keyboard chart controls, downloaded
CSV contents, neutral review navigation and lost save responses across pages.
Service checks cover refresh, retry without a duplicate revision and changes
made before the refresh.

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
with `--offline-assets` on the disposable loopback service before opening either browser. It covers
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

`npm run build && node scripts/planning-improvements-browser-check.mjs` checks
planning in Chromium and Firefox with disposable service and browser-only data.
It covers purchase dates across forecast changes, live debt splits, scheduled
payment matching, reload, unlinking, relinking and transfer previews at 320 CSS
pixels. It checks for duplicate cash movements and follows a match through the
source transaction to its dated loan. Both the matching controls and the loan
history must fit their containers. The walkthrough checks backdated principal
limits, moves the browser clock to the next installment, prepares an expense
with an override and reviews a void after advancing the schedule. The service
scenario also exercises a failed debt payment save and retry.

### Secretary checks

Run `npm run check:secretary-browsers` to build once and run all the scenarios
below in sequence. To build and check selected scenarios, use
`npm run check:secretary-browsers -- queue tasks scope`. With fresh builds, use
`node scripts/secretary-browser-checks.mjs queue tasks scope` to skip rebuilding.
Use the exact scenario names in the table. The runner rejects unknown names
before launching a browser, runs each selection once in the requested order
and runs the full suite when no names are given.

The Secretary is available in service and desktop editions. These checks exercise
the **service** in Chromium and Firefox at 1280 and 320 CSS pixels with disposable
records and stub inference where needed. They do not exercise native packages,
bank payments or real providers. Keep screenshots and logs private.

| Scenario | Service coverage |
| --- | --- |
| `advice` | Question examples, clearing grants, exact ledger and fee context, retry, valid answer links beside rejected references, clarification drafts, long messages and omitted-form warnings |
| `budgets` | New and existing plans, edited targets, failed and lost saves, reload, stale alternatives, navigation and example instructions |
| `conversations` | Original request across replies, fresh permissions, edited saves, retry without duplicates, history, latest reply and results after a void or schedule edit |
| `drafts` | Task and reply restoration, multi-tab conflicts, quota and transaction failures, submission identity after reload, discard, attention and workspace isolation |
| `execution` | Batch review and cancellation, uncertain responses, paychecks, receipts, statement matches, skipped rows, reopening, reconciliation and source-backed corrections |
| `expanded-preparations` | Returns, owner funding and withdrawals, recurring edits, twelve-item messages, concurrent changes, failed and lost saves, stable IDs and current results |
| `preparations` | Transfer and recurring forms, exact links, done messages, history, explicit saves, retry, duplicate prevention and unavailable targets |
| `queue` | Busy queue, retry, pause and resume, monthly restoration, month-end clamping, one run per local day, cancellation, one-time dates across UTC midnight, skipped local times, running controls and results |
| `references` | Keyboard and history navigation to transactions, inbox items and tools, full mixed-book amounts, voided, archived and unavailable sources, literal titles and messages without links |
| `scope` | Inclusive dates, exact record selection and inspection, empty previews, concurrent edits, restoration, lost responses and follow-up permissions with permanent deletion left unchecked |
| `settlements` | Repayment proposals, edited saves, lost responses, stale forms, voided results, invoice allocation, navigation and missing targets |
| `tasks` | Standalone expense and income tasks, grants, report focus after reload and lost-response retry, persistent messages, structured answers in follow-ups, manual tools, status failures and reopening |
| `work` | Grouped conversations, history search, pending forms, status batches, partial retry, separate answers, restored drafts and follow-up without execution |

In **browser-only** mode the same scenarios exercise legacy links using portable
workspaces containing saved messages. They check that the ordinary inbox or tool
opens without Secretary controls, service requests or changes to the workspace,
including after reload. Prepared links also cover Back and Forward. The
`settlements` scenario separately exercises manual payment linking, receipt
navigation and removal, checking exact balances without a second deposit.

### Inbox and other workflows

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
visibility changes. Correcting the clock backward updates the summary too.
UTC checks also cover invoice aging, refreshed print previews, retained reminder
edits and renewed approval, recurring due filters, ownership and pinned review dates.
Applied report dates and unfinished inbox capture remain intact, layouts fit
1280/320px, and the complete workspace stays unchanged. All fixtures are disposable and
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
| Monthly import links preserve book and dates, exclude the following month's row, and carry the month end into reconciliation | Pass | Pass | Pass | Pass |
| Equal-date/equal-value distinct purchases; explicit duplicate/conflict/non-USD review | Pass | Pass | Pass | Pass |
| Existing income/expense matches; bank and card link one payment | Pass | Pass | Pass | Pass |
| An unavailable account link offers a choice and opens the chosen account for reconciliation | Pass | Pass | Pass | Pass |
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
layouts, investment income distances, independently changed source context and
retained stale drafts. Opening a wage or projection draft must block the
other editor and the annual archive. A changed source must suppress all
liability/balance outputs. This adds no
claims about final filing-software calculations, native dialogs or other engines.

The dependent review scenario adds an older relative and child in Household
planner. It changes claims temporarily, checks refundable caps and reset,
then verifies a missing ID choice blocks the annual estimate. It checks the
$2,681 combined reduction after confirmation, narrow and wide layouts, reload,
and omission of planner aliases and support amounts from the annual archive.

The trust and health scenario changes a direct property to a grantor rental,
rejects an invalid share and switches the reporting member. It checks the
37.5% and 62.5% owner allocations in the annual archive. Correcting rent
clears the affected income and QBI fields while retaining worksheet notes.
A declined subsidized offer excludes three months from
Form 7206. Nine months at $410 with no allowed premium credit give a $3,690
deduction. The test checks the annual archive, repayment, privacy and reload,
then adds a negative beneficiary K-1 item and checks that the projection
needs fresh review.

The same scenario changes annual profit and tries a new adult claim while
keeping the saved projection open. It checks missing profits, confirmations,
the Marketplace income boundary, an eligibility change, hidden and expanded
rows, reset, close and reload. It compares the full workspace before and
after and inspects an annual archive downloaded during the trial.

See the [testing matrix](testing-matrix.md) for current engine evidence.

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

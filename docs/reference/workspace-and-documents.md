# Workspace, documents, employment, and recurring payments

Current record schema 15 supports households with or without independent business
books. Setup accepts household members independently of business ownership.
Workspace adds or archives people, adds books, and adds, archives or restores
expense, income and channel categories. Archiving preserves historical records.
Income and expense forms suggest previously recorded payees, payers and
recurring-template payees. Audited, revision-checked commands apply these changes
in both storage modes and reject incomplete or older snapshots before rewriting
storage.

Workspace category management shows one **Category group** at a time, with active
counts, **Search categories**, **Clear category search** and **Show archived**.
The initial group is Business expenses when businesses exist, otherwise Personal
expenses. New categories use the selected group, so their editor only asks for a
name; the group stays locked until saving or cancelling. Archived categories are
hidden by default and can be restored when shown. The last active category in a
group remains protected. Category filters are local to this open Workspace view.

Navigation groups pages into Money, Planning, Businesses, and Workspace. **Find a page** searches page names and task descriptions, including terms such as subscriptions, HSA, and categories. Open it with the button or Ctrl/⌘ K; Enter opens the first result and Escape closes it. A grouped page selector is available on smaller screens. Overview links to document review, recurring payments, and customer payments. Due/overdue counts use the selected books as of today, independently of the report's date range; inbox counts always cover all books.

Overview uses a labeled book selector that includes the household and every business, so additional books and long names remain reachable on narrow screens. On phones, the household name and service controls occupy separate rows. Employment's empty state links directly to household setup in Workspace.

Overview starts with a compact **Document inbox** composer and **Needs attention**.
Write a note, attach files, or combine them into one new inbox item with **Save to
inbox**. The page stays open for the next item and offers **Open item** for the
saved source. **Optional title & context** contains book, person, information type,
and (when enabled) Secretary instructions. Quick captures start unassigned;
changing the report book never changes where a draft is filed. A successful quick
capture clears its optional context for the next item. The full inbox composer
keeps its chosen book/person/type for repeated entry.

Both composers share the same upload and save flow, including progress, attachment
removal, file limits and retained input after failure. Completed uploads and item
identity survive an unchanged retry in the open composer. Empty/oversized files
and selections over 100 files block saving before any upload starts. Drafts stay
in memory while Overview report filters or browser history change on that page;
navigating to another page or reloading discards unsaved input. Capture creates no
financial entries and starts no analysis job by itself.

The Secretary's current status and backlog controls remain below capture when
enabled, with the existing one-hour default. Daily shortcuts open a transfer,
the first bank account's reconciliation, and the current month's budget for the
selected book (Household when All books is selected). **Financial snapshot**
groups report filters, complete totals, book balances and recent activity below
these daily actions. Summary exports and transaction links retain the report
scope; the six-row recent list does not limit totals or complete exports.

## Collect information before recording money

Import & export offers distinct actions for **Documents & notes**, **Bank & card statements**, and **CSV export**. Statement import reads CSV/TSV delimited text, previews columns, and requires explicit review before posting. Other document formats go into Document inbox: PDF, images, spreadsheets, Word documents, and arbitrary original file types are preserved, without pretending to parse them.

Each inbox item accepts pasted/freeform text, one file, or up to 100 files together. No amount, date, account, book, or person is required. Each file can be up to 1 GB; available disk space or browser quota can impose a lower limit. Optional context identifies an expense, income, employment, insurance, book, or person. Items can be searched, marked reviewed, archived, or returned to review. An item can hold multiple transaction drafts and links. Preparing an entry opens a draft for explicit review; saving links that record atomically to its source item. Original documents remain attached. Additional source material belongs in a new item.

[Source-backed document review](document-review.md) extracts labeled fields from notes and text attachments, with bundled PDF/OCR engines. Suggestions retain source snippets and remain editable. Explicitly prepare and save the normal entry form to link a reviewed proposal; inbox saves leave balances unchanged. Optional host-agent analysis uses the server-installed Codex or OpenCode runner; its provider may be local or remote. [Host setup](host-agent-setup.md).

## File locations and recovery

Document bytes live separately from the bounded ledger snapshot. Filenames, media types, sizes, SHA-256 hashes, and stable storage references are recorded in the inbox. Browser hashing and server upload process 4 MB chunks, without loading a 1 GB file into one application buffer. Retrying an upload retains its ID, resumes at the stored offset, checks repeated bytes, and verifies the finished checksum before referencing it in a saved service inbox item.

- **Service:** defaults to `documents/` under the service data directory (`~/.local/share/tillpool` by default). Settings → Document storage accepts an absolute server path. It copies files, verifies the copies, then atomically updates `document-storage.json`, retaining the previous directory. Relocation requires an empty writable destination reserved for Tillpool originals. Uploads and relocation are serialized. Configure reverse-proxy request limits to allow 4 MB chunks plus request overhead.
- An upload can resume while its staging file is present. When the service has only retained metadata for the ID, select the file again to start a new upload. Permanently deleted originals keep their IDs reserved.
- **Administrator:** `node build/src/server/main.js --documents /absolute/path` pins the directory and disables user reconfiguration. To change this override, stop the service, copy the complete directory to the new location, update the service argument, and restart. Keep the original until downloads are verified. The service account needs read/write access.
- **Local browser:** originals default to a separate IndexedDB document store. On desktop browsers with directory access and Web Locks, Settings can choose a local folder. New uploads use that folder; earlier browser-stored files remain accessible in browser storage. Changing an existing folder copies and verifies its known originals before switching. Browser permission may need to be granted again after restarting. Shared Web Locks coordinate folder switches and uploads across same-origin tabs, with atomic catalog updates. Other browsers continue using IndexedDB. [Tillpool Desktop](desktop.md) stores its local service database and documents in a separate application data folder.

Document review shows visible page breaks in extracted source text. If a later
PDF page cannot be read, completed pages remain available with an explicit
warning to inspect the failed page and all remaining pages. Cancellation still
stops the read without publishing partial results. Reading findings alone does
not post financial records.

Service downloads preserve original bytes and recorded filenames. The download header
percent-encodes filename punctuation and substitutes malformed Unicode with the
replacement character so retained originals remain downloadable; stored names
are unchanged.

**Complete recovery bundles (`.tillrec`) include ledger history and all retained original/replacement bytes.** The current FINREC03 format also preserves deliberate media deletion records and durable OCR/corrections; intentionally purged originals are omitted. [Storage & media](storage-and-media.md) adds usage, Permanent protection and a separately reviewed cleanup workflow. Legacy ledger-only `.tillpool` backups include notes and references; preserve original files separately when using that format. Browser-stored originals depend on the current origin/profile and browser storage; download independent copies before clearing it. Complete restore verifies every original before confirmation, remaps its storage location and activates a fresh workspace. It does not reconnect local folder permissions. Ledger-only restore needs the corresponding original storage alongside it. Inline transaction receipts still allow one file up to 2 MB and remain embedded in encrypted backups.

## Employment and contribution tracking

Employment & benefits opens on **Paychecks**, with separate **Benefits** and **Jobs** views. Choose a household person and tracking year once; paychecks, benefit plans and their totals follow that context. Jobs lists the person's complete employment history, including ended jobs. Section, person and year selections participate in shared links, reload and browser history. Unavailable people have an explicit empty state.

Unfinished job, plan, manual contribution and paycheck forms stay mounted while switching sections, people or years within this page, including Back/Forward. Changing the tracking year does not rewrite an open draft's dates, amounts or plan year. Leaving Employment or reloading opens fresh forms. Finish or cancel a form before replacing it with another record of the same kind. Newly opened planning forms focus their first field.

Paycheck totals show gross pay, tax withholding and take-home pay for active records in the selected person/year. **Show voided** reveals retained records and their restore controls without changing totals. **View deposit** opens the linked cash transaction, including its retained void history. A new paycheck chooses an employment covering its initial pay date/year where possible; users still enter the actual pay date. Benefit cards include recorded savings and employer amounts; match estimates, combined-limit details and manually entered contribution history expand on demand. Plan goals and limits remain user-supplied.

Employment & benefits separates each household member's employers, job dates, annual gross pay, and pay schedule. Retirement/IRA/HSA plans track an explicit year, user-entered employee goal, optional combined limit, eligible pay, and employer match terms. Record employee and employer contributions separately, directly or through paycheck breakdowns; edit or void mistakes while retaining history. Paychecks reconcile gross, withholding, other deductions, employee savings and take-home pay, and can link an existing deposit without creating a second one. Employer contributions are separate from paycheck deductions.

A plan's household member, year and employer association cannot change once it has manual or paycheck contribution history. This includes voided entries and earlier revisions whose contributions were later removed or assigned to another plan. Create a new plan for another member, year or employer; adding or clearing an employer association also requires a new plan after history. Jobs with benefit plans cannot move to another member; create a separate job or detach plans without contribution history first. Notes, goals, eligible pay, limits and match terms remain editable. These configuration edits leave financial entries unchanged.

Paycheck deposit choices show the destination account, payer, reference and a short record ID. **Inspect deposit in new tab** preserves the unfinished paycheck while opening its linked transaction, including void history. A linked deposit that becomes unavailable after refresh blocks saving until cleared or replaced; clearing the link preserves all other draft fields.

Final or delayed pay may be dated after employment ends: a June 30 end date allows a July 10 paycheck. Such paychecks can still be edited or voided, and an employment end date can be added or corrected after recording pay. Pay dates must be on or after employment starts; a start-date edit cannot move past any date in that job's paycheck history, including voided or earlier paycheck revisions. The contribution plan must still belong to the employee and, when associated with an employer, that job; its tracking year must match the pay date's year. Exact-cent reconciliation and matching-deposit safeguards still apply. Paycheck edits and voids do not change a linked cash deposit.

Progress shows employee contributions, employer contributions, remaining goal/limit, and the estimated match implied by entered terms. Goals and limits are supplied by the user; no statutory limits or tax eligibility are assumed. These are planning records and do not post cash, securities, wages, withholding, or employer payments to the ledger. Match estimates are not employer payment guarantees.

## Recurring payments and CSV exports

Recurring payments stores subscriptions, health insurance, utilities, other bills, and expected income with payee, amount, category, account, person, frequency, and next date. Prepare an entry to review the actual payment before saving; advance the next date separately after handling the occurrence. Pause, cancel, or edit templates. Nothing posts automatically. Weekly, every-two-weeks, twice-monthly (1st/15th), monthly, quarterly, and yearly schedules are supported. Month/year additions clamp invalid month-end dates.

Search recurring items by name, payee, category, or household person, and filter by book or status. **Due now** includes active items whose first unmatched date is today or earlier. **Matched schedules to review** lists schedules whose saved date has arrived and is matched, with no other installment due. Active items appear first in next-date order. **Schedule & status** contains advance, pause/resume, and cancel actions. Advancing only changes the schedule and does not record a payment.

Recurring items use responsive rows with labeled amounts, frequencies, dates and accounts. Prepare and Edit actions remain visible without horizontal scrolling. Opening an editor focuses its book selector and brings it into view. Past scheduled dates are distinguished from today's date; paused and cancelled items cannot prepare entries.

CSV exports include period summaries, income/expenses/transfers/reimbursements, detailed ledger postings, accounts/balances, recurring templates, employment, contributions, paychecks, ownership, invoices, reserves/goals, and a document manifest with notes and checksums. Book/date filters apply where relevant; employment includes all jobs. Financial amounts use exact cents, voided records are labeled, detailed postings retain reversals, and text cells neutralize spreadsheet formulas. CSVs are readable exports, not replacements for encrypted recovery backups.

## Verification on October 19, 2026

The initial workspace implementation was checked with 94 tests, including dynamic business books, people independent of businesses, custom-category history, contribution totals and year protection, statement/ledger compatibility, upload authentication, interrupted-start recovery, chunk retries, checksums, 17 MB originals, storage relocation/restart, and CSV amounts/formula safety. Both service and static builds compile.

T3 browser checks use synthetic data in an isolated origin, separate from real household records. They cover a household with two businesses, multiple-file intake including a 17 MB original, preparing/saving/linking a household expense, remembered payees, recurring templates and prepared drafts, employment/contribution screens, and desktop/phone layouts. A browser filesystem concurrency check paused a 17 MB write, requested relocation, verified that it waited for the shared lock, then read the verified original from the new folder. It used browser-managed directories with a test permission/picker shim; it does not establish native OS picker or multi-browser compatibility. A separate household-only service browser check uploaded a 17 MB file in five chunks, relocated it through Settings, and downloaded the original; all three file copies and the download had the same SHA-256. CSV download preserved the recorded $125.40 expense. The recurring and employment pages were verified at 375 CSS pixels with tables contained in scrolling panels. Server tests independently cover relocation and protected access.

The navigation and review pass passed all 155 tests, type checking, lint, format checking, and both builds. T3 browser checks used an isolated household with four businesses to verify page search, Ctrl K/Enter/Escape and focus return, recurring search/status filters, paused-item exclusion from due counts, entry preparation, schedule advancement, and book-specific document/overdue-invoice counts. Overview and recurring forms were checked at 320 pixels, owner forms at 800 pixels, and desktop navigation at 1280 pixels; page widths stayed within their viewports.

The later interface review passed 175 tests and both builds. T3 Chromium checks used a separate service with four businesses and a browser-only household. Checked the recurring layout at phone and desktop widths, due/paused filters, prepared draft values without a ledger save, edit focus, resume and schedule advancement, the overview book selector, contribution column alignment, import/export view history and the household setup link. At 320 CSS pixels the household toolbar and recurring rows fit without horizontal overflow. Financial comparison tables retain their scrolling panels.

## Secretary, preparation and trash

The [AI Secretary](ai-secretary.md) can read and organize the hosted inbox on a schedule, learn data-only templates, and save source-backed drafts. Pasted income/expense lists need no existing records. Separate per-item account permissions can file verified expenses or stated income receipts without processing fees; independent approval is optional for each type. Its reports explain prepared, filed, skipped and trashed items. Inbox shortcuts now prefill saved drafts or unambiguous note fields in the normal entry form. Trash is a separate, reversible view; original files and linked financial records remain retained.

## Inbox browsing and quick review

Saved information stays near the top of the inbox. **Add notes or documents**
expands the capture form and focuses its notes field; it starts open for an empty
inbox. Collapsing the form, opening a review, or changing inbox filters retains
its unsaved input while this page remains mounted. Navigating away or reloading
still discards unsaved input. A successful save offers **Review saved item** and
returns filters to Needs review / All books so the new item is visible.

The status buttons show counts within the chosen book. **All saved** includes
reviewed and archived items, excluding Trash. Search covers titles, notes,
filenames, questions, replies and prepared payees/categories; **Clear filters** removes the search
and book restriction. **Unassigned** shows items without a book. Status/book selections use portable URLs and browser
history. Search text is not added to URLs.

The list uses compact rows with a title, short preview, book/date and current
work state. **Needs your answer** surfaces the first unresolved question. Open a
row to work on one item; the list and capture form are hidden while it is open.
**Back to inbox** restores the current search and filters, while **Previous** and
**Next** follow the matching list without wrapping. **Review next** starts with an
unfinished item in the current book/search scope. The list starts with 25 matches;
**Show 25 more** expands it without limiting counts or navigation.

The opened item's name is the page title. Its sections are:

- **To do**: pending transactions, questions, a collapsed **Reply to the Secretary**
  form and explicit continuation controls. Saved transactions appear in History.
- **Source**: original notes and files; **Edit / link record** opens the existing
  editor for notes, permissions and record links.
- **Instructions**: the item's written Secretary instructions and permissions,
  with a shortcut to edit them.
- **History**: saved record links, retained household replies and review evidence.

Sections use portable URLs and survive reload and Back/Forward. Changing sections
keeps local edits and typed replies while the item remains open. Unsaved source
edits disable filing, organize, **Previous**, **Next** and **Back to inbox**
controls until saved or cancelled; the Instructions shortcut returns to that same
editor. Leaving the page through other navigation or reloading discards unsaved
source text. **Review & prepare** opens the manual financial review on its own;
**Close review** returns
to To do. **Organize item** holds Mark reviewed, Archive and reversible Trash
controls. A Trash item can still be opened to inspect sources or restore it.

When enabled, **Inbox** and **Secretary** are separate views above the list. The
Secretary view has its own shareable URL and browser history. Switching between
these views retains unsaved capture and review input. Session controls, schedules,
standalone tasks, processing reports and templates are together in Secretary.
**Inspect report** focuses the selected report instead of appending it below the
whole console; **Close report** returns to the report list.
Payee rules and a Storage & media link remain below the inbox list.

Status changes show a persistent **Undo** action for the most recent change on
this page. Undo restores only the previous status, preserving newer notes and
preparation. A changed status or new financial record link prevents undo from
overwriting that later action. Trash remains reversible through its own view.
Linking a new item to an existing financial record moves it to Reviewed / filed.
Already-linked items can prepare additional transactions. Each draft has its own source evidence and saved-record link. See [multiple transactions and authorized corrections](document-transactions.md).

The inbox editor captures the item when **Edit / link record** opens. If a refresh
loads changes to that item, saving is blocked while local input remains visible.
Cancel editing and reopen to load the current notes, transaction links, correction
permissions and source details before editing again. This prevents an older
editor from restoring revoked automatic-correction permission. Changes to other
inbox items or workspace records do not block the edit.

Verified on October 19, 2026 using isolated synthetic service records: capture
retention across collapse/filter changes, save-and-review, scoped review navigation,
status counts, archive/trash undo, filter history, linked income preparation,
source-edit invalidation, and saved reading/agent results after reload without
another stub model call. Desktop and 320px/390px layouts passed capture, review,
and undo checks without horizontal overflow. Live household data was untouched.

## Recurring editor consistency

While a recurring item is being edited, its row’s schedule and status actions are
disabled. Adding or editing another item, preparing a payment and opening payment
matching are also disabled until the current edit is saved or cancelled. Book and
status filters retain the open draft. An unavailable book link keeps its selector
and blocks adding items until the user chooses a valid scope, even in an empty
workspace. If a refresh loads a newer version of that item, the editor retains the
unsaved draft and explains that it must be cancelled and reopened. Saving a stale
draft is blocked, so it cannot reset a later advance, pause, or cancellation.
Changes to other workspace records do not invalidate the draft.

**Match payments & renewal dates** carries the selected book into payment
tracking, including unavailable book links that still need explicit resolution.

The inbox offers **Next item needing review** with progress for the current book
and search scope. Items remain unresolved until explicitly marked reviewed,
archived or moved to Trash; saving a transaction alone does not silently acknowledge
its source item. Source row links retain the status and book filters when opened
in another tab. Next-review navigation stays disabled while editing source notes.

When the host supplies the active workspace key, inbox search, expanded list size
and scroll positions survive route returns in the same browser tab. This optional
session storage is isolated by workspace and filter/section/item context, limited
to 24 contexts and eight hours; it contains no draft documents or posting commands.
Blocked storage falls back to component-local browsing. Without a workspace key,
no browser state is read or written. Search text is capped at 500 characters and
list expansion at 10,000 items. Status, book and item sections continue to come from
the route. Scroll restoration is best effort if content or viewport size changes.

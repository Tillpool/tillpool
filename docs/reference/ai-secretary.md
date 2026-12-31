# AI Secretary

The hosted service and desktop editions offer **Document inbox → Secretary**,
scoped to the active household. The hosted service can process inbox items while
the browser is closed; desktop processing requires the app to remain open.
In hosted and desktop editions it is disabled by default. Inbox links to
**Settings → AI & Secretary** for setup; enable **AI Secretary** there to reveal
its controls. Browser-only Inbox explains the edition limit and links to settings
for information; it cannot enable a runner. Manual reading and preparation remain available.

The **Secretary** workspace offers three views: **Process inbox**, **Give a task**
and **Task reports**. Processing opens first, with session controls beside the
expandable schedule and processing explanation. Opening either sidebar section
keeps the desktop columns in place; narrow panels stack.

**Give a task** provides room for instructions and book/text scope alongside
explicit permission choices, with optional **Task examples**. Switching between
Secretary views preserves the task draft, selected permissions and unsaved
schedule. You can draft a task while current work finishes. Immediate runs and
permission suggestions wait until the Secretary is available; review-only tasks
can be queued while it is busy. Failed
submissions retain the draft and show their error beside the start action.
Changing views clears old action notices while connection errors remain visible.

Expand **Dates, selected records & scope preview** to restrict a review by an
inclusive date range or exact transactions, inbox items and media files. Transaction
dates and UTC inbox/media received dates are used. Book, matching text, dates and
selected IDs intersect; linked records outside the bounds do not become task
targets. An empty explicit selection allows guidance and new prepared forms without
admitting existing records. Account, person and recurring-plan metadata remains
available within the selected book scope.

**Preview task scope** shows counts and an inspectable list at the current revision.
If records change before a new submission, preview again. An unchanged retry of an
already accepted request can recover its existing result after a lost response.
Changing instructions or scope clears that retry identity and preview; changing
permissions also clears the retry identity. Each record picker
shows up to 200 choices; narrow dates or matching text to locate other records.
The executable preview includes all eligible selected IDs and rejects an oversized
context explicitly. It never silently truncates the model's view.

Date and ID limits save with device drafts, original messages and conversation
follow-ups. Permission follow-ups retain their earlier admitted record set. Starting
a new review from earlier instructions clears its old preview and permissions.
Dependent refunds, repayments or evidence outside the chosen bounds can still block
financial cleanup; inspect the reported dependency before starting a separate task.

Unsubmitted task instructions, scope, permission choices and per-message replies
also save on this device and survive reload or leaving the inbox. Service and
browser-only editions, and each workspace slot, have separate drafts. Restoring a
workspace does not load another slot's drafts. Saved task submission IDs survive
reload so retrying after a lost response cannot create a second task or posting.
Restoring a draft never starts work; review the current scope and grants before
running. **Discard task draft** and **Discard reply draft** remove their saved input.

Draft status distinguishes loading, saving and saved input. A failed device save
leaves text in the tab and offers retry. If another tab changed the same draft,
neither tab silently overwrites it: choose **Keep my draft** or **Use other saved
draft**. These are device-local copies, separate from financial records and ledger
backups; clearing this site's browser storage removes them.

Submitted tasks open their report with keyboard focus on its disclosure. **Task
reports** shows instruction previews and an empty state before the first task.
Its **Needs attention** filter includes unsaved prepared forms, proposals, failures, interruptions,
uncertain earlier work, requested permissions and tax findings needing review;
running reports remain in **All reports**. A newly submitted task clears that
filter so its report is visible. **Use instructions again** returns to the editor
with all permissions cleared. **Open previous task report** also clears the filter
when necessary to reveal the earlier report.
Prepared-form reports show **Forms to review** until their forms are saved; their
attention status follows current records without rewriting the retained report.
Marking the associated message done dismisses its question/form attention;
reopening restores outstanding work. Failures, blocked actions and other report
findings remain visible independently of that message status.

Processing reports remain below the session controls, initially showing five
attempts; **Show more reports** reveals more and the download retains the full
recent list. Closing an inspected processing report restores focus to its
**Inspect report** button.

## Enter transactions from a task

Choose **Secretary → Give a task → Task type → Enter transactions** to paste
expenses, income, or a mixed list without first creating an inbox item. Include
names, dates and amounts (up to 20 entries), choose one book and the income
recipient, then select separate expense/income accounts if filing is wanted.
The default prepares drafts for review. Optional independent approval and business
processing-fee permission use the same controls as inbox items. Changing the book
clears all filing grants; changing the recipient clears the income grant.

The application saves your exact instructions as a notes-only inbox source before
reading it. It uses the existing evidence, duplicate, partial filing, approval and
continuation checks. **Open transaction list** shows every saved or unfinished
entry and its questions. A failed preparation retains that source. Use its inbox
reply/continuation controls to finish entries. The final message also keeps
structured questions for a separate follow-up task. Answering those questions
does not change the saved list or its filing permissions. Starting another
independent entry task creates another source. Retrying the same submitted
request retains its identity and cannot capture or post it twice, even after its
report ages out.

Transaction tasks have their own filing grants and cannot combine cleanup/media
permissions or an all-books scope. They run immediately when the hosted Secretary
and agent are enabled, including when the inbox schedule is off. Each agent call
retains the normal timeout; these tasks use the inbox pipeline rather than the
multi-round cleanup instruction lease.

## Messages and common-task help

For questions and feedback, use **Give a task → Task examples**. The spending
question, decision feedback and priorities advice examples select **Review only**
and clear change permissions while retaining your book/date/record scope. Edit the
instructions to include your actual question, goals and decision timing. Answers
save in **Messages**, where you can inspect linked evidence and answer follow-up
questions. Advice alone does not authorize financial changes or prepared forms.

General reviews receive an application-calculated, exact-cent summary of admitted
active ledger effects: recorded income, net expenses, income less expenses and
bank movement, grouped by recorded month and expense account. This keeps gross
receipts, processing fees, split expenses, refunds, transfers and repayments
distinct. Only the selected books' postings contribute, including for cross-book
records. Expense accounts describe ledger classification and may differ from
custom transaction categories. Tax reviews keep their separate tax context.

Category questions also receive exact net spending by each book's saved expense
category, with recorded monthly amounts and each admitted transaction's exact
contribution and reference. Mixed and shared expenses use each book's allocation;
refunds reduce that category
on the refund date. Expenses outside those categories, including receipt processing
fees, retain their book, ledger account and source contributions in a separate
remainder so the category totals reconcile to total expenses. These selected-record
amounts do not establish a complete month's budget
usage or include budget rollover.

The answer is instructed to explain its evidence and material scope limits, label
assumptions and suggest practical next steps. The summary describes selected saved
records, not complete household finances: partial periods and missing months do
not establish complete coverage, and an empty selection supplies no financial
evidence. Bank movement is not a current balance; income less expenses is not
spendable cash or taxable profit. Plans and budgets are separate from recorded
payments. For affordability feedback, supply the price, timing, funding balance,
upcoming obligations and goals. The Secretary should ask for missing facts rather
than promise that a purchase is affordable. Inspect its reasoning and linked
records; model interpretation can still be wrong.

**Inbox → Messages** keeps results, questions and next steps with the workspace.
The inbox navigation and Overview show unread counts. Filter open, unread, done
or all messages, search their text/original instructions, mark them read/done and
reopen them. These controls retain the original message and source in audited
history. Messages travel with ledger/recovery exports and remain available in
browser-only mode or after disabling the Secretary. They are in-app messages;
no email or external notification is sent.

Opening a selected saved message focuses its detail and scrolls the answer into
view. Explicit message links take priority over the list's remembered scroll
position, including after reload. Opening the list without an explicit message
retains its normal review context.

Finished standalone tasks attempt to save a final message. Inbox passes save explicit agent
messages and attention notices for failures, skipped items or entries needing
review. Reports disclose a feedback-storage failure separately from the actual
work outcome; interrupted tasks remain visible in Task reports after restart. Saved messages outlive the runtime report retention limits.

Task messages lead with recorded action counts when actions were considered,
including work applied before a later task failure. Application results and
validation warnings appear before the Secretary's note so a long answer cannot
hide them. Notes shortened to fit the 4,000-character message limit are explicitly
marked; structured questions, links and valid prepared forms remain separate.

The Secretary can review selected activity, identify missing information, explain
manual next steps and ask specific questions even when no records match. The
monthly-review and recurring-bill examples fill instructions without granting
access. Messages can link to admitted inbox/transaction records or a fixed list
of application tools. External URLs and arbitrary actions are not accepted.
The **References** below an answer name each linked transaction or inbox item.
Transactions show their date, full transaction amount, affected books and current
void status. The full amount can differ from the selected book's expense
contribution used in an answer. Inbox references show the current title,
disposition, book and received date in UTC. These details reflect the current
workspace while preserving the original answer. Unavailable records are labeled
with their retained IDs instead of opening an unrelated list. Named links still
open exact voided transactions and archived or trashed inbox sources.
An invalid, repeated or out-of-scope link is omitted without discarding the
answer, valid references, questions or prepared forms. A malformed link list or
one with more than three entries is omitted in full. The report and saved message
include a notice. If the message itself is invalid, the recorded result still
appears. Optional feedback cannot block an otherwise validated, permitted plan.
Transfers, returns, reimbursements, invoice allocations, recurring items, category
budgets, paychecks, receipt links, transaction corrections and statement matching
can include structured forms for human review, as described below. Statement-close
proposals open Reconcile with a proposed selection for human verification. Statement-row
skips can also be prepared with a specific reason for human review. Account
changes and category setup receive missing-detail questions and guidance to their normal tools. Pay-stub breakdowns do not create a
deposit, opening balances are not income, and reconciliation requires the user to
verify statement lines and finish the normal workflow. The Secretary must distinguish
these remaining steps from work it actually saved.

Messages open as **Conversations**: explicit replies, alternate branches and
processing passes over the same inbox source share one row, ordered by the latest
saved message. The summary and Messages badge count current conversation work.
**Needs attention**, **Needs your input** and **Forms to review** filters collect
outstanding questions and unsaved forms, including proposals from earlier messages.
Earlier questions and forms remain directly accessible from the latest update,
including unanswered alternate branches. Search
includes the full grouped history; **Individual messages** exposes every retained
message separately. Exact message links and Back/Forward still select that message.
Presentation grouping does not broaden the agent's selected reply ancestry.

Use the checkboxes and **Select visible** to mark up to 50 messages read or done
at a time. Selecting a conversation includes all its messages. Each status change
uses normal revision/audit checks; a failure stops the batch, reports the saved
count and keeps the selection for retry. Already saved statuses are skipped.
Marking messages done dismisses their outstanding forms; it does not save them or
change financial records. Reopen a message to restore its outstanding work.

The Secretary can ask up to six separate date, amount, text or choice questions.
**Details the Secretary needs** offers an answer field for each, with no guessed
or preselected values. Partial answers are allowed. Answers save on this device
with the message and survive reload, using the same conflict/retry controls as
other drafts. **Prepare follow-up task** combines each answer with its original
question label and any freeform instructions. Review scope and permissions before
running; preparing answers alone does not record anything. Entry-specific inbox
questions still use the source item's scoped reply controls.

**Prepare follow-up task** carries the selected conversation's original request,
successive user clarifications and Secretary replies into an editable new task,
oldest first. Current saved results accompany earlier prepared forms, including
edited amounts, voided transfers and active/paused schedules. Earlier proposals
and claims of success remain historical context; they do not prove execution or
authorize changes. Review scope and choose fresh permissions before running.
Current result details stay within the admitted book scope, and historical IDs
cannot admit new financial actions or record links.

Collapsed **Conversation history** links to earlier messages; **Open latest reply**
helps continue from newer replies. Only the selected message's ancestors are sent
to the agent, not later messages or alternate branches. Follow-ups accept up to
20 saved messages and 80,000 serialized context characters within the overall
task limit. Larger conversations are rejected explicitly rather than silently
losing the original request. **Start a separate task** retains the current text
and scope while clearing conversation context and all permissions. Starting a new
follow-up confirms replacement of unsaved edits; submitted tasks need no prompt.

**Enter transactions** always saves only the current exact instructions as its new
financial source; historical AI statements are not copied into that source.
For a question about a particular pending financial
entry, use **Open inbox item** and its scoped reply controls instead. Preparing a
follow-up does not mark the original message done automatically. Once a reply is
retained, its earlier question shows **Followed up** instead of requesting the same
answer again. Inbox replies and newer processing feedback similarly supersede
earlier questions; source archive/Trash dispositions show done. Current attention
uses audit order, so an earlier answer cannot resolve a later question merely
because their timestamps match. Replying alone leaves unsaved forms for review.

## Prepared financial forms

A task or inbox instruction can ask the Secretary to prepare a bank transfer,
credit-card payment, owner funding/withdrawal, return of an expense or income,
purchase/shared-expense reimbursement, returned-share repayment, invoice allocation,
new recurring bill/expected income, an edit to an existing recurring plan, or a
monthly category budget. Pay-stub bookkeeping, receipt attachment, source-backed
transaction correction, statement matching/skips and statement-close preparation are also
supported. Include the
amount, date, book and named accounts; recurring items also need a frequency,
next date and payee/payer. The Secretary receives scoped account/category metadata
and complete existing recurring definitions with audited version IDs. Missing facts should become a message
question rather than a guessed financial detail.

A saved message can retain up to twelve prepared forms. The first four show
immediately; expand the remaining items when needed. **Review prepared form**
opens a populated transfer, return, reimbursement, invoice-linking, recurring or budget form.
Check and edit the fields, then explicitly save. Preparing forms does not move
money, create schedules or authorize automatic filing, including in auto approval
mode. Recurring items plan future entries; saving one does not record a payment.
Owner movements require **All books** so both household and business bank
accounts are admitted. They do not settle a purchase reimbursement. Returns need
an existing expense or income in the admitted transaction scope (for inbox
instructions, select its existing transaction). All affected books must be in
scope for shared/mixed expenses. Amounts cannot exceed the unreturned balance;
shared returns follow the original allocation. These forms record actual returned
money, rather than correcting a recording mistake.

Reimbursements clear an existing household-funded purchase, shared-expense share,
or returned expense share. Admit the original transaction and every affected book;
for returned shares, admit both the return and its original expense. Use **All books**
for payments between books. The form checks its current balance and account route,
then records a payment already made without adding another expense. A purchase
reimbursement retains its original expense notes; shared/returned-share repayments
can have a payment note.

Invoice allocations use an admitted existing business receipt and an open invoice
in that same book. The context includes scoped invoice definitions and unallocated
receipt balances. Matching text also narrows invoices by ID, payer, reference or
notes, so large invoice collections can be narrowed explicitly. Include the invoice
reference in the recorded receipt when useful. Linking does not create income or a
second deposit; record a missing receipt first. Saving uses the normal invoice link
checks and opens the exact invoice through **View saved invoice payment**. **Show all
invoices** clears that exact-record view; an unavailable invoice stays explicit.

Expense/return reimbursements and invoice/receipt allocations retain their audited
versions. A related repayment, return, allocation, invoice edit or void requires a
fresh preparation, including after a change is reversed. Saved results continue to
show later repayment/link voids and cannot be resubmitted by reopening the form.

Existing recurring edits copy the selected plan's audited version. Review its
current schedule alongside the proposed fields; the book stays fixed. Pause,
cancel, amounts, account, dates and other schedule fields use the normal editor.
Another edit or return makes an older proposal **Needs refreshed details**, even
if later changes restore the same values. Ask for a fresh form instead of
overwriting it. Revision checks also reject changes made while a form is open.

Monthly category budgets can be created or edited, including zero targets and
archive/restore. Specify the book, category, amount, start month and rollover policy.
Start months use the normal budget editor's range, January 1900 through December 9999;
invalid proposals leave readable feedback without an unusable form.
Existing plans and their audit versions prevent duplicates and stale overwrites.
The normal editor shows the current budget alongside proposed fields and keeps
its book fixed. Saved feedback reflects later edits or archival. A budget is a
plan; saving it does not record spending or move cash.

Task submission locks its draft before saving the retry ID and dispatching work.
Rapid repeated submissions retain one request identity, including after an uncertain response.

Forms retain their source message and original instructions. Each form has one
save identity, so retries after a lost response and reopening after reload cannot
record it twice. **View saved result** replaces the review action after saving;
a voided transfer/return or subsequently edited recurring item still counts as saved.
Messages and reopened forms show the current saved amount/status separately from
the original proposed details. Recurring schedules are plans, not posted payments.
An unavailable account, person or category requires a new preparation using
current details. Invalid form content is omitted with a warning while the readable
message and valid permitted financial work remain intact.

Report links and prepared-form returns open the exact saved message, including
done messages. Selection survives reload and Back/Forward; an unavailable target
is identified explicitly instead of opening a different conversation.

### Approve a batch and continue unfinished work

Select individual ready items, or **Select ready items**, then **Review selected items**.
The review shows every selected proposal's full fields, named accounts and sources;
corrections show changed values against the original. **Approve & save selected items**
records those exact proposals using the ordinary accounting commands. A blocked item
waits while independent valid items can finish. A failed or uncertain save stops the
batch; refresh records before retrying. Already completed operation IDs are skipped,
including after reload. Multiple statement matches reserve their actual entries and
receipt links preserve all earlier evidence links. Nothing initiates a bank payment.

Questions, proposals and audited results remain in the conversation across service
restarts and workspace recovery. Answer the saved questions and use **Prepare follow-up
task** to continue the same conversation with its original request and current results.
Review its refreshed scope and permissions before running. Previously completed work
is supplied as saved history rather than a new instruction to repeat it. New or revised
financial proposals require their own review; a question answer does not grant posting
permission. Independently valid proposals survive malformed sibling forms with an
explicit omission warning.

### Additional bookkeeping proposals

A **paycheck** records gross pay, withholding, other deductions, employee/employer
plan contributions and net pay. Exact arithmetic must balance. Existing employment and
benefit plans are required; an optional admitted salary receipt must match person, date
and net pay. Saving does not add a deposit. Duplicate breakdowns, including unlinked
proposals in the same batch, require inspection instead of another save. No tax rates,
legal limits or eligibility are inferred.

A **receipt link** attaches an admitted inbox document source to an existing admitted
transaction in the same book. It preserves the recorded amount/date and earlier source
links. A **correction** requires an admitted inbox source or instruction and an exact
original snapshot. It atomically voids and replaces the mistaken entry, retaining account
routes, fees, ownership splits, embedded receipts and source history. The original remains
inspectable. Completed statements and linked repayments, invoice payments or paychecks
can block a correction; use their normal workflows before retrying. Duplicate removal
continues to use the existing explicitly authorized void workflow.

**Statement matches** allocate already imported statement rows to admitted exact-amount
account entries. Import source-ID deduplication, date and duplicate-claim checks remain
in force. Match candidates exclude movements dated after the statement line. Independent
row reviews do not invalidate remaining proposals after a partial batch; the row's own
review/reopen history, duplicate-source status and account changes remain versioned,
and claimed candidates remain unavailable. Match/date filters bound imported-row context; exact transaction selections omit
statement rows rather than exposing a separate unselected statement. Unmatched, ambiguous,
rejected or duplicate rows need clarification or the normal source-backed entry workflow;
the Secretary does not invent balancing entries or silently post them. Import CSV files
with the normal Imports tool before asking the Secretary to review their rows.

When instructions or admitted evidence establish why a row should be excluded, a
**statement-skip** proposal records that reason after human approval. It supports pending,
duplicate, conflicting and rejected rows, leaves the original CSV and financial records
intact, and uses the same stale/version checks as matching. Linked, posted or already
skipped rows cannot be overwritten. An unexplained movement needs a question rather
than a skip. Rejected-row amounts remain unavailable instead of being displayed as zero;
their proposal amount is empty, and a date that could not be read stays empty. Rows
with unreadable dates are omitted from tasks with either date boundary; use an
unbounded period or review the original import to inspect them. CSV row
numbers in proposal details include the header, matching Imports. Reopen a skipped row
in Imports to reconsider it; retained message results show its current status without
replaying the completed skip.
Saved statement-result links open the exact imported file, retain that selection
through reload and Back/Forward, and report unavailable files instead of substituting
another statement.

A **statement-close** proposal contains the named account, closing date/balance and
admitted uncleared entry IDs. It is excluded from batch execution. **Review prepared form**
opens the ordinary Reconcile tool with those proposed values. Inspect each line and the
calculated difference, then explicitly **Complete reconciliation**. Account movements or
statement changes invalidate unsaved proposals. Current results reflect completion,
reopening and the latest replacement statement; reopening makes the task actionable again.

These optional preparation variants extend current schema-15 Secretary messages without
adding required collections or converting existing data. Each discriminator has one strict
current shape; unsupported variants, unknown fields, malformed money/versions and invalid
recovery records are rejected. Older releases cannot read the newly introduced variants;
use this release for recovery of workspaces that contain them. Source/location changes
may require refreshed unsaved source-backed proposals. Statement-row proposals from
before the row-version refinement also require refreshed details. No old-format
normalizer is added.

## Enablement, sessions and schedules

### Queue and schedule general reviews

Expand **Give a task → Queue or schedule a review** to run once when available,
once at a set date/time, or daily, weekly or monthly. Saving a queued delivery
selects **Review only**. Queued reviews can inspect fresh records, ask questions
and prepare forms for explicit human saves. Expense/income filing, cleanup,
media changes, tax reviews, automatic permission grants and permission follow-ups
keep their immediate-run workflows. Conversation follow-ups can run once;
start a separate task before making one repeat.

Book, text, date and selected-ID limits remain attached to the review. The preview
checks current records when saving; execution refreshes records within those bounds.
An oversized or unavailable context fails explicitly and attempts to save an
attention message. Scheduled reviews receive the actual start time, local date and
review time zone. For example, a review that starts at 10 pm in Chicago uses the
Chicago date for “today” even when UTC has already advanced to tomorrow. Specify
exact dates when the intended period could be ambiguous.

Manage **Queue & scheduled reviews** in **Task reports**. It shows every active or
paused review, followed by the 20 most recently finished or cancelled reviews.
Each result links to its message when available. You can pause, resume or cancel
a one-time review until it starts. Once it starts, it runs to completion. For
a repeating review, pausing or cancelling during a run stops future occurrences
and lets the current review finish. The service checks for changes from other tabs
before applying these controls. Global **Pause processing** and disabling the
Secretary also stop new queued admissions. Queued reviews run independently
of the inbox schedule and its session time allowance. Keep at most 50 active
or paused reviews.

One-time reviews, including **When the Secretary is available**, use the browser's
time zone at submission. If a clock change skips the chosen time, select another
time. A repeated time uses its first occurrence. The saved submission keeps its
zone, exact scheduled instant and identity across reloads and retries, even if
the browser changes zones. Older submissions without a saved zone retain their
original instant and use UTC for relative dates. Editing instructions, scope,
permissions or delivery creates a new submission.

Repeating schedules use their explicit IANA time zone. Monthly days beyond the
end of a month fall on its last day. A repeated daylight-saving hour runs once.
A skipped time runs after the clock advances. Missed repeating days are skipped,
while overdue one-time work runs when available. If today's repeating time has
already passed, an eligible review may start as soon as saved.

After a restart, the queue recovers a saved report and message link for the
matching run. If the run was interrupted without a result, inspect its status
before starting another review. The service never replays the occurrence.
Repeating schedules can continue on their next eligible day. Queue settings,
retry receipts and runtime history remain on that service and outside ledger
and recovery exports. Saved result messages, including their queued-review
origin, travel with the workspace. A restored replacement workspace does not
admit a previous slot's queued work.

### Process the inbox

Use **Settings → AI & Secretary → Enable AI Secretary** to turn the feature on for
this household. The toggle is shared by all browsers using that household. When
disabled, Secretary panels, item instructions/permissions, rework actions and its
model policy are hidden throughout the site. Manual inbox capture, OCR, document
review and existing drafts remain available. Disabling stops new admissions;
a current item finishes. Saved schedules, templates and reports are retained.
The browser-only edition shows only this setting with a hosted-feature explanation.

The **Overview → Inbox & AI Secretary** section shows current inbox and draft
counts, processing status, and **Work on backlog**, with a default allowance of
**60 minutes (1 hour)**. On Overview, expand **1 hour limit · Change** for the
common allowance buttons or a custom number; the main backlog action stays visible. These counts cover the whole household, independently
of ledger book/date filters. The dedicated Secretary view provides **Start Secretary** with an optional 1–1,440 minute limit. Use the **15 min**, **30 min**, **1 hour**, or **2 hours** buttons for common
allowances, or enter a custom number. Choose **Until done** to drain eligible
items once without a time limit. A timed session stays available until
its deadline, including for newly arriving eligible items; an untimed session
ends when the eligible queue is empty. Starting a session does not change the
saved schedule. Saving processing options does not reset an active deadline.

**Schedule & processing options** uses direct radio choices:

- **Only when I start it:** no automatic work; run sessions as needed.
- **Between set hours:** run between start/end times on selected days in the
  chosen IANA time zone. End times are exclusive. Overnight windows belong to
  their starting day; Monday 22:00–02:00 includes early Tuesday.
- **Start at a set time:** begin on selected days, process until no eligible
  items remain, then wait for the next selected day. A started queue can drain
  past midnight; completion state survives restart.
- **As items arrive:** keep checking for new work.

**Pause processing** stops new admissions and leaves the current item to finish.
The saved schedule remains visible but paused; start a session or save the
schedule to resume. Session deadlines and pauses survive service restarts.
Persisted settings require an explicit `enabled` boolean and one schedule mode:
`off`, `continuous`, `window` or `daily`. Manual sessions use separate `session`
state, with an optional `until` deadline; `duration` mode and `enabledUntil` are
not accepted or converted at runtime.

The authenticated same-origin `POST /api/secretary/session` accepts
`{action: "start", revision, minutes?}` or `{action: "stop", revision}`.
Starting requires feature enablement and a matching settings revision. Settings
continue through `/api/secretary/settings`; `enabled` is independent of `mode`.

The schedule offers a time-zone selector populated by the browser, retaining
the currently configured zone and UTC, plus **Every day**, **Weekdays**, and
**Weekends** shortcuts. Individual days remain selectable.

Scheduling uses local wall-clock time in the selected zone, including daylight
saving changes. Sessions missed while the server was offline are not replayed
as separate catch-up runs. A daily start can begin later that same selected day.
The server checks the queue every five seconds and processes one item at a time,
sharing the existing bounded analysis queue with interactive document reading.

Before starting in a timed session/window, admission forecasts the expected work
rather than reserving every reader/agent hard timeout. A short notes-only agent
job initially reserves 35 seconds; text attachments, PDFs, images, larger files,
and long notes receive larger estimates. Quick notes-only directives and complete
template matches reserve one second.

The estimate adapts to up to 20 matching jobs from the last seven days, taking
the 90th percentile with a 50% plus five-second margin and a 15-second minimum.
Small histories retain their slowest observation. Workload type/count, file-size
bucket, notes length and runner/model settings keep unlike jobs separate. Quick
configuration failures do not teach a fast inference estimate; long failures do
affect admission. The history survives service restart. Estimates appear in
report details; waiting explains the needed time and remaining allowance.

Items that do not fit wait for a later session; shorter items can proceed.
Reaching an end time or turning the Secretary off does not cancel an item already
admitted. Forecasts are not guarantees. Independent reader/agent runtime and
resource limits still apply to stuck work.

## Standalone instruction tasks

**Document inbox → AI Secretary → Give the Secretary a task** accepts instructions
without creating an inbox note or requiring an attachment. Tasks start immediately,
independently of the inbox schedule. A host agent must be configured, and the
Secretary feature must be enabled. Only one task or document-analysis job can start
this work at a time; a running task finishes if the Secretary is subsequently paused
or disabled. Generation, task work, independent approval and automatic follow-ups
share a ten-minute instruction lease. No new action or follow-up starts after
that deadline or service shutdown; an already-running media operation finishes
under its own limits. Each host-agent process retains its existing three-minute
invocation deadline. Queued document analysis waits until the instruction session ends.

Choose all books or one book, with an optional literal match-text filter. The task
can inspect inbox titles, notes, separately entered Secretary instructions, document
names, linked transaction IDs and active financial record summaries. It does not
automatically OCR every historical attachment. Scoped media actions can request
OCR explicitly; ordinary inbox document reading remains available. Match-text
scope includes source inbox instructions for directly matching payments, transactions
linked to matching inbox items, selected revision targets and their dependent refunds
and repayments, including returned-share payments. Related records must still fall
within the selected book and admitted target IDs. Including related evidence does
not establish that it is disposable or approve its reversal.
Contexts are limited to 600 records and 200,000 characters; oversized scopes are
rejected with an instruction to narrow the filters, rather than silently omitting
records. A response can propose at most 100 actions and should explain remaining work.

Choose one of three direct options:

- **Review only** (default): report findings and proposed actions without changing financial or source records; save a feedback message.
- **Choose permissions**: use Inbox cleanup, Media care or Financial cleanup as a
  starting point, then adjust the five capability checkboxes. These are explicit
  user grants; there is no additional agent review in manual mode.
- **Auto-approve**: generate minimum starting permissions from the instructions,
  let the Secretary propose work, then ask a separate agent call to review every
  exact action and target before applying it. Selecting a capability alone never
  approves an action in this mode.

**Suggest permissions from instructions** fills the manual choices for review;
it does not run the task or change records. For example: “Find items marked as test
data in their Secretary instructions. Void their linked test transactions and move
those inbox items to Trash. Keep real purchases and medical tests.” Example buttons
fill text without granting permissions.

Permission generation sees the instructions, book, text filter, date limits
and counts for any explicit selection. It receives no list of selected IDs or
record contents. The independent reviewer also receives the admitted context
and the proposed actions. The service enforces the actual record limits.

Auto-approve has a separate, initially unchecked **Include permanent file deletion
when explicitly requested** ceiling. Neither permission generation nor an approval
agent can enable permanent deletion without this user choice. Generic cleanup is
not a request for permanent deletion. Other normal media eligibility checks remain.

The Secretary can return a reasoned request for additional capabilities. In auto
mode, the approval agent can grant only current or requested capabilities, and
must approve each proposed action independently. Newly granted access can start a
follow-up automatically, with at most three Secretary runs and 100 distinct actions
across the entire task. Follow-ups retain the original instructions, filters and
initially admitted target IDs; newly arriving records cannot enter them or consume
the follow-up context allowance. Refreshing the admitted targets retains their
latest status and evidence, including notes the task itself moved to Trash. The
context limit also includes continuation history; if it is exceeded after partial
work, the report retains completed actions and explains that continuation stopped.
An unchanged action/target is not retried automatically. Denied access or a request with no new
permission stops continuation. Each grant expires with the task. An approved
follow-up alone does not mark a completed task as needing your reply. Unresolved
requests, declined actions and outstanding questions still need review.
A partial approval lets work continue with just the granted permissions. The
report lists the missing permissions. A follow-up never preselects permanent
deletion if it was disabled in the original task.

In manual mode, requests remain in the report. **Review follow-up permissions**
fills a linked task for user review and a separate start action. The server checks
that the parent is a review in the same household and that the conversation,
instructions, book, text filter, dates and selected records are unchanged.
New reports retain their admitted target IDs. A user-started follow-up takes a
fresh snapshot of those same targets, including retained Trash evidence, without
admitting later matches. Older reports without saved target IDs
keep their original filter-based behavior. Start a new task to admit new records.
Linked follow-ups also retain a compact history of prior results, including
earlier links in the chain. Completed actions are never repeated, even if the
worker proposes them again. Actions interrupted while applying are also kept out
of execution because they may have completed; inspect their records before
starting an independent task to retry them. This preserves corrected OCR and
human review between reading and filing. Proposed, blocked or declined actions
may be reconsidered in a user-started follow-up with fresh evidence and its
current permissions; earlier grants do not carry authority. The usual context
limit includes this history and is checked before starting the follow-up.

Reports show **Earlier work** separately from actions attempted in the current
task and link to the previous report while it is retained. An uncertain earlier
action keeps the heading at **Needs review**. Each child saves the history it
needs, so older reports aging out of the 20-report list do not lose completed-work
protection. **Use instructions again** starts an independent task with the same
instructions and filters and all permissions cleared when work should
intentionally be repeated.

Permission generation and action approval have independent model policies, both
initially **GPT-6.1 Sol**, preferring **high**, then medium, then very high effort.
Change either under **Settings → AI & Secretary → Document analysis → Models by
task**. Local/provider models are supported through the installed CLI. A missing
recommended model stops before inference; there is no silent fallback.

Task instructions are trusted household direction. Historical item instructions,
notes and record content are data for that task and cannot grant broader permissions
or authorize tools. The restricted Codex/OpenCode adapter returns a bounded plan;
the server validates all IDs against the exact scope before applying anything.
Secretary model/effort settings are reused, including its high-effort preference.

Repayments are reversed before parent expenses. Existing domain checks still block
reconciled or dependent records. Inbox evidence with active linked transactions
cannot be trashed by a task. Changed evidence/instructions, workspace replacement,
conflicts and already-voided records are reported for manual attention. Evidence
or revision instructions newly linked while a task is running also block its
stale transaction cleanup, including when the original source note is unchanged.
Refunds and returned-share repayments recheck the original purchase's evidence
through every retained source link, even when that purchase is not a selected
action. A late edit or newly linked note blocks each affected reversal. Before
voiding or moving an inbox item to Trash, the task also rechecks attached
documents' saved readings and media state. Correcting OCR while a task is
running leaves the affected records for review; unrelated evidence changes do
not block them. Media changes completed by that task update its own expected
snapshot, so its processing and filing steps can still work together.
New transactions remain outside the task's action vocabulary. Media tasks add separately
scoped optimization, OCR, retirement, junk discard and permanent deletion; see below.

Media context includes source IDs/names, dates, bytes, saved OCR/corrected text
and warnings, protection, replacement and review state. Three additional unchecked permissions allow **processing**, **retirement**
and **permanent deletion** separately. With no relevant permission the action
remains a proposal. The Secretary uses the same guarded jobs as
[Storage & media](storage-and-media.md), cannot unprotect originals or approve its
own OCR, and rechecks changed source instructions. `discard-media` additionally
requires all current source items in inbox Trash and no active linked financial
records. `delete-media` requires prior eligible retirement and explicit permission;
retention policy defaults to Never. Reports identify the shared media job and link
to the review page. Example: “Optimize old receipt photos, keep Permanent documents,
and leave originals for review,” with processing permission only.

The latest 20 task reports are stored privately in `secretary.sqlite`, scoped to the
household and retained across restart. Reports show original instructions, scope,
permissions, model settings, each proposed/applied/blocked/declined action, reasons
and audit command IDs. Selected financial reversals run in reverse audited save
order so refunds, share repayments, loan repayments and later debt draws can be
reversed before their sources. This order does not bypass unselected dependencies,
reconciliation or source-evidence checks; blocked actions remain in the report.
New financial action labels retain their record type, description, date and exact
amount so a refund can be distinguished from its original purchase in the audit.
Starting an immediate task opens its report for progress and results. An unchanged
retry after a lost response opens that same report if it is still retained, even
after a reload. Failed starts retain the draft. Tasks with blocked actions are headed
**Needs review**, even when the agent finished normally; the individual reasons
explain what was left unchanged. Automatic reports also retain generation
and per-run approval models, requested access, actual grants, reviewer decisions
and follow-up outcomes. A restart marks unfinished tasks interrupted; an action
interrupted while applying may already have completed, so its record/history must be checked.
Running actions are labeled **Applying…** and counted as in progress. Once a task
has stopped, an unfinished applying action instead says **Check history** and is
counted among items needing review. Media actions use their full user-facing names.
Each report can be downloaded, reused as a new task with permissions cleared, or
followed to the relevant inbox item/transaction. Like other runtime Secretary data,
task reports are separate from financial recovery bundles. Applied voids and inbox
changes are part of the audited ledger and its recovery data.

Authenticated same-origin `POST /api/secretary/instructions` accepts
`{instructions, bookId, matchText, allowTrash, allowVoid, allowMedia?, allowMediaRetire?, allowMediaDelete?, permissionMode?: "manual" | "auto", followUpOf?}` and returns status promptly.
Omitted permission mode preserves manual behavior.
`POST /api/secretary/permissions` accepts the same ordinary-task request and returns
a permission suggestion with runner/model provenance, without changing records.
Tax reviews remain read-only and reject auto mode or permission requests.
`GET /api/secretary/status` includes `activeTaskId` and `instructionReports`.
Media permissions default to false when omitted. Current schema 15 includes audited media state.

## What it does

1. Select a new inbox item that has not already been attempted for its
   current source fingerprint. Linked items require selected revision targets;
   manual drafts require an explicit retry. A whole, explicit notes-only request such as
   “This is a test document that should be put in the trash.” goes directly to
   reversible Trash, with an **Inbox note** report and no OCR/model call. Negated
   or quoted requests, mixed financial text, attachments, and linked items cannot
   trigger this narrow shortcut. Otherwise read notes, verify originals, and use
   bundled text/PDF/OCR readers for supported attachments. Original storage still supports
   files up to 1 GB; automatic reading has its existing smaller limits.
2. Extract labeled fields and apply relevant payee/category review rules to
   build a preliminary draft. Check document hashes and recorded-field duplicate
   hints before involving the agent.
3. Try enabled processing templates against the readable source. A single complete,
   unambiguous match can prepare its current values and mark the inbox item
   **Reviewed / filed**, without calling a model. Notes with explicit organization
   or review requests defer template filing to the agent or human review, so a
   matching receipt cannot bypass “Please keep this for review.”
4. If needed and enabled, select the Secretary or long-document model policy and
   ask the configured host runner to interpret the notes,
   source text and partial draft. It also receives book names/IDs, current
   categories and household member names/IDs for classification. It receives no
   unselected ledger transactions, balances, database files or credentials.
   Explicit revision targets share their selected transaction summaries only. The existing
   tool restrictions and source-evidence validation remain in effect.
   The prompt explicitly permits household notes to guide bounded inbox decisions;
   attachment/quoted text cannot authorize actions. It distinguishes useful but
   unclear information from test notes/junk and includes examples of trash, keep
   for review, and untrusted attachment instructions. Missing transaction fields
   do not make a useless test note worth keeping.
5. Save one or more prepared transaction drafts, leave uncertain material in **Needs review**, or move
   clearly useless material to reversible **Trash**, with a reason in the report.

An inbox item can contain a pasted list of up to 20 expenses, income receipts,
or a mixture, with separately entered **Secretary instructions & permissions**.
No attachment or existing transaction is required. Include each payer/payee,
ISO date (`YYYY-MM-DD`) and positive USD amount in the note. Select the item's
book (an unselected book means Household), then choose permission for each type:

| Control | Filing permission |
| --- | --- |
| **New expenses → File verified expenses · account** | Saves verified expenses using that payment account. Business expenses use 100% business allocation. |
| **New income → File receipts without fees · account** | Saves stated receipts into a bank account in the item's book. Household receipts use the item's selected person, or Household when no person is selected. |
| **Allow source-backed processing fees** (business income only, off by default) | Extends the selected income account grant to payouts with stated gross receipts, withheld processing fees and net deposit. All three amounts must reconcile exactly. |
| **Prepare for my review** (default for each type) | Prepares drafts without posting that type. Expense permission never grants income permission, or vice versa. |

For example, paste this fictional income list as the notes:

```text
2026-11-01 | Client Alpha | 150.25
2026-11-02 | Client Beta | 25.75
```

Write instructions such as “Record each received payment without processing
fees in the selected book and bank account.” Choose **New income** and, for
household receipts, select the person in optional context when adding the item.
Start a Secretary session or use the configured schedule. The agent prepares
one source-linked entry per payment/receipt; the application saves complete,
evidenced entries under their respective grants. Changing the book while
adding an item clears its selected filing accounts and approval modes.

Business income filing uses channel **Other** and retains source descriptions/references
in the memo. Without fee permission, gross equals the stated receipt and fees are zero.
For a platform payout, select a business book and income bank account, then enable
**Allow source-backed processing fees**. For example, a fictional source might say:

```text
Payer: Platform Alpha
Date: 2026-11-01
Gross receipts: $100.00
Processing fees: $3.00
Net deposit: $97.00
```

Instruct the Secretary to record each payout with its stated processing fees. The
application records $100.00 income, $3.00 fee expense and a $97.00 bank deposit as
one linked income record. Do not also enter the withheld fee as a separate expense
or the deposit as another receipt. Each amount needs its own literal source evidence,
including explicit zero fees where applicable. Missing or inconsistent amounts stay
in a draft with a question; the Secretary does not guess gross from net. Fee permission
resets when the book or income account is cleared. Existing grants remain without fees.
The independent reviewer, when selected, checks the full breakdown and permission.

Draft review displays the original source findings plus editable **Gross receipts**,
**Processing fees** and **Net deposit**. **Review gross, fees and net separately** also
allows manually reviewing a new business payout. Save-for-later retains incomplete
fields; preparation requires exact gross minus fees equals net. The normal income
form receives gross and fees, and saved history reflects the actual posted values.
A continuation cannot silently discard an earlier payout's fee breakdown.
Uncertain gross/net, calculated income, payroll withholding, reserves or other
non-processing deductions and linked invoice payments need the appropriate manual workflow.
A confirmed take-home deposit can be household income for the selected person;
it does not create a detailed paycheck or invent wages/withholdings. Missing
recipient information prevents automatic take-home filing. Transfers, loans,
owner contributions, refunds and reimbursements are not income merely because
cash arrived; the agent must leave ambiguous receipts for clarification.
Mixed accounts or recipients, split allocations, ambiguous sources, duplicate
hints and unanswered questions require review. If a save fails after earlier
entries completed, their links remain; continue the remaining drafts without
posting the completed entries again.

For an additional review step, choose **Expense approval** or **Income approval
→ Auto-approve with an independent agent** after selecting the corresponding
account. A separate restricted call uses the **Action approvals** model policy
to compare the eligible entries with your written instructions and full sources,
including related unresolved/completed entries. Each type has its own approval
mode. A denied or unavailable income approval does not hold a separately granted
expense that needs no independent approval. The report shows each approval or
denial and its reason. The reviewer cannot change a draft, choose a different
account/book/recipient, authorize corrections or bypass missing evidence,
duplicate detection or accounting checks. Denied entries and entries requiring
unavailable approval remain drafts. A saved approval binds the exact source,
permissions and fields; changing them requires another review. Review-only is
the initial choice; selecting an account without agent approval is a direct
household grant for that type under the constraints above.

Grouped notes can use explicit source-backed **sum**, **difference**, or
**proportional tax allocation** calculations. For allocation, supply the selected
items' pre-tax subtotal, the whole order's pre-tax subtotal and its actual tax.
The application adds the selected items' share of tax, rounded half up to cents.
For example, $40.00 of a $100.00 order with $8.25 actual tax produces a $43.30
expense. Keep an already tax-inclusive purchase total as its stated amount.
The calculation explanation, each operand and its source quote remain visible
in the draft and processing report and survive recovery. Arithmetic validation
does not establish that an allocation is justified: the independent reviewer
also checks the grouping and tax assumptions. “I believe these are pre-tax”
without confirming evidence is uncertainty, not permission to invent a rate or
tax amount. Questions attached to one purchase hold only that entry; document-wide
questions and blocking source warnings hold the whole document. The independent
reviewer sees unresolved drafts and completed purchases alongside eligible entries
so shared grouping or tax uncertainty still prevents affected filings.

Sources now include their actual IDs and numbered lines in the worker prompt.
A unique original quote can be relocated when the model miscounts lines or
normalizes whitespace, including short wrapped quotes. Quotes that are invented,
paraphrased or ambiguous cannot establish evidence. In inbox processing, a failed
finding becomes a question on each affected transaction while other verified
fields remain in the draft. Unassigned invalid findings remain a document-wide
blocker. General document analysis keeps its strict all-findings contract.
After an earlier failed attempt, use **Queue again** on the item to apply this
behavior; unchanged failures are not silently replayed.

Each draft has
its own evidence and saved-record link; **Add transaction** supports additional
manual entries. Saving the financial record and document link is atomic and
returns to the source item for remaining drafts. Original notes/documents stay.

Reports show each entry as **Saved**, **Prepared**, or **Needs review**, with its
reason. Purchase-specific questions also appear beside the draft and in source
review. Independent approval denials are retained as questions on the affected
draft, and document-wide questions remain visible on skipped items.

Open the inbox item and expand **Reply to the Secretary** in **To do** to answer directly.
Choose **Reply applies to → Whole document** or an unfinished transaction,
then **Save reply & queue**. The reply and the questions it answered are retained
with timestamps in **History**. The item is queued for the next enabled session; this does not
start a new session or change its permissions. For example, a scoped reply
“Store B purchase date: 2026-10-20. The $12.00 total includes tax” can supply the
missing date as explicit household evidence without editing the original note.
The worker and independent reviewer see the scope, original sources and reply
history. Reply evidence, including calculation operands, can support only the
named entry or the whole document when no entry is selected. Unresolved
contradictions still require review; a reply cannot select a new payment account
or authorize changes to completed purchases.

Replies are append-only, at most 20 per item and 2,000 characters each. Notes and
replies share the existing 50,000-character reading budget with attachments.
Previous answers remain inspectable; add a new reply to clarify them. Replies
appear in inbox search, scoped standalone task context and the document-manifest
CSV. Browser-only mode retains reply history and source review but cannot queue
Secretary work.

Failed saves retain the typed answer. Retries reuse the same reply ID so a lost
response cannot append the answer twice or repeat saved purchases. If the item or
its questions changed, **Use current questions** retains the answer and lets you
review its scope before submitting. Replies wait for an active pass to finish.

Alternatively, open **Source → Edit / link record** to update the separately entered
Secretary instructions. Instruction/permission edits retain unfinished drafts
and clear their previous independent approvals. Editing the actual source text,
title or document selection instead discards unsaved preparation.

After part of a document has been saved, use **Continue remaining drafts** on the
item, or **Queue again** on its report. This requires a host agent and the explicit
income/expense account permissions, and runs in the next enabled session. The worker gets
identified pending drafts plus summaries of saved entries. It may update only
the remaining identified entries; saved transactions remain fixed, and a source
amount already used for a saved transaction cannot fund a new posting. Omitted drafts
are retained with a review question. Provider failures retain the pending plan.
Unchanged attempts are not retried automatically. To correct a saved transaction,
select it explicitly under the separate revision permission; additional new work
can use a new inbox item or manual drafts.

Separately entered **Secretary instructions & permissions** can authorize
corrections to explicitly selected existing transactions. Suggest mode is the
default; the two direct choices are **Prepare for my review** and **Apply verified
corrections**. Apply mode requires written instructions and selected targets.
Standalone task auto-approval covers the cleanup/media actions above; it does not
expand inbox correction or new-transaction permissions. Applied
corrections reverse and replace the original atomically, preserving history,
account routes, fees, allocation, and recipients. Reconciled/repaid, changed,
or invoice/paycheck-linked records defer to manual review. No template or
attachment can grant this permission.
See [multiple transactions and authorized corrections](document-transactions.md)
for the workflow, source checks, and accounting boundaries.

Duplicate hints, conflicting amounts/dates, refunds, unclear currencies, truncated
sources and unresolved agent questions prevent automatic template filing. These
items stay available for human review. An unchanged skipped/failed/interrupted
source is not repeatedly sent to a provider. **Queue again** explicitly retries an
eligible item in Needs review during the next enabled session. Editing its source
also makes it eligible for another attempt. Restoring from Trash retains all
originals; it does not automatically repeat an earlier agent call.

Configure task-specific models and reasoning in **Settings → AI & Secretary → Document analysis**.
Secretary work and sources of at least 16,000 characters initially favor a listed
GPT-6 Luna. Secretary classification now prefers high effort, then medium, then
very high (`xhigh`) when the client advertises those levels. The long-document
policy still prefers medium and takes precedence for sources of at least 16,000
characters. Explicit reasoning/model choices are preserved. You can assign local
models or other providers to either use case. An unavailable economy
model stops before inference; provider failures never trigger a more expensive
fallback. See [host model policies](host-agent-setup.md#models-and-reasoning-by-task).
Useful preprocessing and partial fields survive an agent failure and remain
available in the item and report. After fixing settings, use **Queue again**.
Previously skipped items are not silently replayed after a prompt update; use
**Queue again** to apply the new behavior to an unchanged source.

Changes made by a user during a job are checked before the result is applied.
A changed source, trashed/linked item or restored workspace cannot be overwritten
by the old job. Workspace metadata conflicts are retried without overwriting
unrelated edits; changed financial targets defer to review. Interrupted provider calls are
reported, never silently replayed after restart.

## Reusable templates

The agent can propose a data-only template while processing a recognizable layout.
A template contains a name, book/person/category classification, two to eight
specific literal anchors (including counterparty text), and literal line prefixes
for payee, date and amount.
There are no scripts, regex evaluation, executable paths or fixed transaction
amounts. New values are read from the new document's matching lines. A proposed
template is learned only when it reproduces all current source-backed draft fields.

Templates support a single layout, additional distinct transaction layouts,
multiple independently matching sources, and literal repeated-block boundaries.
Each block needs one unambiguous line per field, ISO dates and positive USD decimal amounts.
Other layouts can still use the agent or manual review. Multiple matching templates,
ambiguous lines and unavailable categories fall back to review/agent assistance.
A missing first block marker also falls back when financial evidence before the
first recognized marker is not consumed by another layout; harmless batch headers
are allowed. Layouts that reuse the same field/source/page/line evidence are
rejected even when their selectors are ordered differently. Separate receipt
sources remain separate drafts, including receipts with equal amounts.
A repeated field line is ambiguous even if only one value parses. Decimal amounts
accept correctly grouped thousands separators; malformed grouping is rejected.

**Processing templates** lists templates with enable/disable, remove, inspect JSON,
download and import controls. Imports validate the whole batch before saving,
reject unavailable books/categories, and deduplicate definitions. Imported IDs are
regenerated so templates can be restored into a new household slot safely.
At most 200 templates are kept per workspace. Changes affect subsequent items;
an item already being processed may finish with its initial template/settings.

## Reports and persistence

**Tax preparation** also offers a read-only Secretary review for one year or
activity. It uses saved tax inputs, source records, notes, saved media OCR and
current cached inbox readings; findings include next steps and validated source
and official-reference links. The report appears both on the tax page and in
standalone task reports. Tax reviews cannot post, mark reviewed, trash or modify
records. See [scope, reading freshness and limits](tax-preparation.md#secretary-preparation-reviews).

**Processing report** lists the latest 100 attempts, with outcomes, method,
explanation, elapsed time and the requested runner/model. **Inspect report** shows
reasoning, routing policy, source size, warnings, extracted source methods/text
and prepared fields. Reports can be downloaded as JSON. Up to 500
detailed reports are retained per workspace; minimal source-attempt fingerprints
remain to prevent old skipped documents from looping after report pruning.

`secretary.sqlite` in the private service data directory contains settings,
session state, templates, attempt fingerprints and reports. It is private server
state, separate from the financial ledger. Reports can contain extracted financial
text; they are available only through the unlocked same-origin service API.
A restored workspace starts with the Secretary feature disabled and no inherited runtime
history. Download/import templates to carry them across; keep a separate copy of
this private service database if its reports/settings are needed for recovery.

Prepared drafts, original notes/document references, permissions and trash status
are audited workspace changes included in ledger/recovery backups. Runtime
Secretary decisions require a `transactions` array (empty for skip/trash), and
reports use `drafts` when preparation reached that stage. Singular response and
report drafts are not reconstructed. Complete recovery bundles include retained
attachments and media lifecycle history.
Deliberately purged originals are omitted while unexpected missing files fail validation. Runtime reports, templates and
agent credentials are not included in those bundles.

## Verification

Automated checks cover schedules/time zones, admission and graceful overruns,
restart interruption, source/workspace isolation, duplicate avoidance, template
learning and import, literal selector validation, source-backed CLI responses,
authenticated endpoints, reading original attachments, and financial/backup
preservation. Browser checks use an isolated household with four businesses,
synthetic notes/images and a stub runner; no real provider inference is needed.
The rendered checks covered learning a template, filing a subsequent receipt
without an agent call, OCR of a receipt image, skipping unclear material, trash
and restore, template inspection/disable/import, and saving a prefilled expense
with its inbox link. Layouts were checked at 1,280, 390 and 320 CSS pixels.

The admission/note regression checks use a synthetic clock to verify two-minute
sessions, last-seconds deferral, learned timings after restart, graceful overruns,
and selecting a quick item after a slower one. Additional checks cover negated or
quoted trash requests, template review instructions, bounded prompt contracts,
and high-effort model selection through both stub CLI adapters. No real provider
quality claim is made by these stub tests. A later T3 Chromium check processed
four synthetic notes in a two-minute session: the explicit test note used no
agent, two receipts requested Luna/high from the stub runner, a negated trash
request stayed for review, and the second receipt displayed a 15-second forecast
learned from the first.

The revised settings/report wording was also checked at 320px without horizontal
overflow. These checks used separate service data and left live household
records and configured schedules unchanged.

The Secretary workspace review checked all three views in Chromium from 320 to
1,440 CSS pixels, including manual/automatic permissions, expanded schedules and
report details without horizontal overflow. Synthetic service checks covered
draft and unsaved-schedule preservation between views, failed submissions,
drafting while a task runs, submitted-report focus, proposals, the attention
filter, instruction reuse with cleared permissions, filtered parent-report links,
JSON downloads and focus restoration after inspecting a processing report.
An interrupted status connection stayed visible across views and cleared on
recovery. Component regressions also cover uncertain earlier actions, tax findings
and permission follow-ups. Stub agents handled these checks without provider
calls or live household records.

Multi-transaction verification used two attached text receipts per item. The
first pair produced two separately evidenced drafts; a learned template handled
the next pair without another agent call. Saving each draft returned to the same
item with the correct remaining count. A partial draft survived repeated saves
and reload without duplication. A selected-record correction stayed a draft in
suggest mode, then applied once after changing to explicit apply permission;
the report showed before/after fields and retained the original transaction.
Automated checks also cover stale manual edits/record links, reconciled/repaid
targets, receipt checksums and preserved original bytes. All inference used a
stub runner and all writes used a separate synthetic household.

The enablement/session checks cover disabled starts, stale revisions, invalid
allowances, schedules after a manual deadline, deadline preservation on options
saves and restart, one-time untimed backlog draining, pause/resume, and graceful
disabling during an admitted job. Synthetic browser checks cover the global
switch, hidden disabled UI, direct schedule choices, default one-hour Overview
start, live backlog counts and reports, clipboard sharing, and 320/1280px layout.
These checks use separate service data and do not invoke a real provider.

New-expense permission is the optional current-format `instructions.expenseAccountId`.
Absent or empty means preparation only; a nonempty value requires written directions
and an available payment account in the household or selected book. Invalid grants
are rejected without a ledger write. Existing current-format items need no conversion;
older release formats remain unsupported. Source changes revoke in-flight work.

Current-format drafts may carry optional `ReviewCandidate.calculation` evidence
and `draft.approval` metadata; `instructions.expenseApproval` is optional `manual`
or `auto`. Omitted approval mode preserves the direct-grant behavior. Invalid
calculations, malformed approval metadata and auto mode without a payment account
are rejected. No old-format converter or runtime normalization is added.

Income filing adds optional current-format `instructions.incomeAccountId` and
`instructions.incomeApproval` (`manual` or `auto`). Omitted/empty account means
income preparation only, including items with an existing expense grant. A
nonempty account requires written instructions and a bank account in the item's
book; auto approval requires that income account. Household receipts retain the
item's fixed recipient. Invalid grants are rejected on write and recovery. These
optional fields add no required collections or conversion of existing records;
schema 15 and FINREC03 are unchanged. Financial commands still use the existing
audited income/household-income records and document-entry links.


Business payout support adds optional current-format `instructions.incomeFeesAllowed`
(boolean, omitted means false). True requires an explicitly selected business book
and income bank account. Payout proposals use `amount` as gross and retain optional
`fees` and `net` together; partial drafts may have empty values, while completed
records must reconcile exactly. The `fees` finding permits a literal zero. Source keys,
independent approvals, completed/pending summaries and saved document links retain
these amounts. Existing optional-field rules, schema 15 and FINREC03 are unchanged;
there is no converter or implicit expansion of existing income permissions.

## Repeatable model evaluations

After building, `node scripts/secretary-model-eval.mjs` constructs the synthetic
prompts and reports their character counts and the maximum number of provider
calls. This default check runs offline. Add `--run` to use the existing restricted
host adapter. Choose one or more cases with `--case` and use `--repeat 2` to
repeat each selected case (maximum three). Empty, duplicate and unknown case
names fail before the runner starts.

```sh
node scripts/secretary-model-eval.mjs --case refund-references --case missing-tax-profile
```

Optional `--runner codex` or `--runner opencode`, `--model`, `--profile` and `--reasoning` use explicit runner
settings. Omitted model settings use the host defaults; the report does not claim
a resolved model identity in that case. No household store or private app settings
are opened or changed. Calls require the host runner's existing authentication
and may consume its provider allowance.

Cases check proportional actual order tax versus tax-inclusive totals, missing
tax facts, separate income receipts, a complete monthly budget, payroll questions,
guidance with an empty record selection, exact scoped spending/category totals and
missing affordability facts. Use `--case scoped-spending-answer`,
`--case category-spending-answer` or `--case spending-decision-missing-facts` for
the advice cases. The two cases above check links to a selected expense and
refund, and a read-only review with no saved tax profile. The checks reject
unexpected actions, permission requests, form counts and omitted feedback.
They check amounts, references and required details without requiring exact wording.
Results, failures, runner version and durations are retained in a private temporary
directory. The command exits unsuccessfully if any case fails; a single run is a
regression sample, not a broad accuracy estimate or independent approval audit.
The [official Codex non-interactive documentation](https://learn.chatgpt.com/docs/non-interactive-mode)
describes the schema-constrained output used by the existing adapter. Browser
scenarios continue to use stub inference so UI regressions remain deterministic.

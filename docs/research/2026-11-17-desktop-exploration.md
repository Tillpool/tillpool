# Desktop exploratory feedback — November 17, 2026

This records an agent-led usability session using the interface for ordinary
household bookkeeping and the AI Secretary. The original session produced
observations and proposed follow-ups. Later implementation is summarized at the
end; neither session establishes human acceptance.

## Scope and evidence

The session used the existing local Linux x64 desktop package, version
**0.1.0-test.2**, Electron **45.3.3**, on XFCE. A new disposable workspace held
only synthetic household records. No existing household data was opened or
changed. The desktop was 1600 × 900; the initial working app window was resized
to 1280 × 800. Interaction used visible controls and inspected screenshots.
A later 760 × 800 window check covered Secretary reports, Messages and Transactions.
The app did not expose an accessibility tree to the automation tool in this
launch; this alone does not establish an accessibility defect.

The observations below apply to the tested package and the actions performed.
Raw screenshots, task output and the disposable profile remain outside Git.

## Workflows exercised

- Created a household with one member, $2,500 opening checking cash and no
  opening card debt.
- Recorded $1,800 income and a $62.35 grocery expense using the normal forms.
  Overview progressed from **$2,500 → $4,300 → $4,237.65**, as expected.
- Captured a notes-only inbox item. It remained **Needs review** without
  creating another financial entry.
- Looked for the Secretary in Inbox and the tool finder, then opened its
  Settings controls, enabled it and checked the installed runner.
- Submitted one live **Review only** task with no change grants, inspected its
  finished report and followed **Read saved message**. Switched between
  **Process inbox** and **Give a task** before submission to check draft retention.
- Marked the message read, followed its grocery-transaction reference, returned
  to the full transaction list and searched for the grocery payee. Search reduced
  two active records to one with the correct $62.35 expense total.

## What worked well

Setup explained that members and business books were optional, and that opening
card debt should be entered as a positive amount. Overview immediately confirmed
the saved workspace and balance. The ordinary income/expense previews and saved
amounts matched; income required an explicit recipient rather than guessing one.

Device-draft notices distinguished unfinished input from recorded transactions.
Optional evidence stayed collapsed during basic entry. Inbox made it clear that
notes could be captured without first knowing all the financial details.
Recorded-versus-live bank-balance language on Overview was helpful.

## AI Secretary result

The installed Codex runner **0.169.0** passed its executable check and model
discovery. The UI resolved the Secretary's economy policy to **gpt-6-luna / high**.
The submitted task asked for today's recorded income and expenses, the payees,
income less expenses, and a distinction between bank movement and cash, without
changing records or preparing forms.

The task finished and saved an in-app message. Its answer correctly reported
**$1,800 income − $62.35 expense = $1,737.65**, named the two saved payees and
included transaction references. It explicitly described the matching **$1,737.65
bank movement** as movement rather than a current cash balance. It excluded the
separate **$18.40 pharmacy note** because that item was still in Inbox and had
not been recorded. The report indicated no financial records changed and no
forms were prepared; its feedback was retained as a message.

Switching task views retained the instructions and showed a device-saved draft
status. The report and saved message wrapped cleanly in the 760 × 800 window;
no horizontal clipping was visible in those inspected views. This is one
successful live-model example, not a general model-quality or permissions test.
Its grocery reference opened **Viewing one linked transaction**, with the correct
amount and a **Browse all transactions** return path. Marking the message read
worked. Saving feedback and marking it read changed workspace history; unchanged
financial values should not be confused with an unchanged workspace revision.

## Observations and suggested follow-ups

Priority is relative to this session: **Medium** means meaningful workflow
friction with a workaround; **Low** means clarity or visual polish. The observed
behavior is separated from its proposed improvement. These findings do not
establish wrong postings or data loss.

### U1 · Medium · A disabled Secretary is hard to discover from Inbox

**Observed:** In a fresh workspace, Inbox showed neither Secretary nor Messages
navigation. Scrolling through the page did not reveal an enable action. Searching
the tool finder for “Secretary” led to Settings. The controls are intentionally
hidden until **Settings → AI & Secretary → Enable AI Secretary** is enabled.

**Impact:** Someone coming to Inbox specifically to try the assistant can mistake
the default-disabled state for a missing desktop feature. The setting is a
workaround, but the starting page does not explain it.

**Suggestion:** Show a compact optional-Secretary introduction in the Inbox empty
state, with an explicit link to its settings. Preserve the deliberate opt-in.

### U2 · Low · The setup action is far down the first-use form

**Observed:** At the tested 1280 × 800 window size, **Create workspace** was below
the opening-balance fields and required scrolling through the form. This was
observed with only one member and no business books.

**Suggestion:** Shorten optional sections or keep a clearly identified creation
action visible while completing setup. This is a viewport-specific suggestion,
not evidence that the button is missing or unreachable.

### U3 · Low · The opening-balance date deserves a more explicit choice

**Observed:** During November 17 setup, the opening date defaulted to January 1,
2026. The field was editable and the form said to use balances at the start of
that date. Source inspection confirms the year-start default is deliberate.

**Impact:** A user entering today's bank balance could overlook the earlier date
in a long form. This session did not demonstrate a date calculation error.

**Suggestion:** Explain the year-start choice next to the field, or offer clear
“Start today” and “Start of year” choices before entering balances.

### U4 · Low · Saved-entry actions retain their old context across screens

**Observed:** After saving income, its success banner remained above the new
expense editor. The expense save banner was still visible on Inbox.
**Correct entry** therefore referred to a previous record while another workflow
was open. The banner did identify the saved payee, amount and account.

**Suggestion:** Keep the useful quick-correction path, but collapse the banner
after navigation or make the action explicitly name the earlier entry. No
wrong-record correction was observed or attempted.

### U5 · Low · Overview spends substantial space on zero import work

**Observed:** A workspace with one checking account and no imports showed both **0 unresolved
import rows · Review imports** and a second zero-row sentence about bank/card
coverage. These have different scopes; they are not duplicate financial data.
The large cash block placed **Next 7 days** and **Next to review** near the bottom
of the tested 1280 × 800 window.

**Suggestion:** Combine or visually distinguish the zero-work notices, and
reduce their vertical footprint while retaining coverage information. For this
new workspace, the actionable setup/review items were more useful than repeated
zero-import prompts. Retest with multiple accounts and real unresolved work
before consolidating their different scopes.

### U6 · Medium · Basic agent setup is buried beneath advanced model controls

**Observed:** After selecting the runner, five expanded model-policy cards
appeared before **Save analysis settings** and **Save & check runner**. Saving
ordinary defaults required several screens of scrolling. Automatic model
discovery and the explicit resolved-model labels were useful; choosing separate
models for every task was unnecessary for this first review.

**Suggestion:** Put the primary save/check action beside the basic runner choice,
and disclose per-task model policies as advanced options. Keep the explanation
that an executable check does not prove provider access.

### U7 · Low · A narrow transaction row hides its amount to the right

**Observed:** At 760 × 800, the transaction table showed date, description,
book/account and category, while the row's amount required scrolling its inner
horizontal scrollbar. Searching for the grocery payee worked, and the filtered
summary still showed the correct $62.35 expense. The scrollbar was visible;
the amount was not lost.

**Suggestion:** Prioritize date, payee and amount in a narrow row or compact-card
presentation, with secondary details expandable. This would make checking
individual amounts easier without horizontal scrolling.

### U8 · Low · Message controls push the answer below the fold

**Observed:** In the 760 × 800 Messages view, the header, layout/filter controls,
search and thread selection occupied most of the initial screen. Reading the
single saved answer required scrolling. Once reached, the answer and references
wrapped cleanly and remained usable.

**Suggestion:** Collapse secondary filters on a narrow window or move focus and
scroll position directly to the selected answer after **Read saved message**.

## Where the features felt useful

For one known expense, direct entry was the clearer path: amount, payee,
account/date/category and save. Enabling and configuring the Secretary added
substantially more interaction before the first review. That is an onboarding
comparison, not a claim that every later AI task has the same cost.

The successful review added value by explaining recorded activity in words,
linking the saved transactions and distinguishing an unposted inbox note from
actual spending. Batch capture and ambiguous-document handling may offer more
value than re-entering a single known expense, but those uses were not tested
in this session. Repeated zero-import prompts on a new workspace felt less
useful than guidance toward the next setup action.

## Suggested order and limits

Start with **U1** and **U6**: make the assistant discoverable and make its default
setup shorter. Then address **U3** and **U4** for context clarity, followed by
**U7** and **U8** for narrow-window review, then **U2** and **U5** for general
layout polish. This was the priority order proposed during the exploration;
later implementation is summarized below.

This was a small, agent-operated Linux desktop session. It did not cover
Windows/macOS, screen readers, physical device sleep, multi-business bookkeeping,
file imports/OCR, native backup dialogs, automatic filing, approval grants,
scheduled/background runs or repeated/adversarial model responses. The narrower
window check does not establish phone-browser support. No configured hosted site
was present to refresh; no application code was changed during that exploration session.

## Follow-up implementation

Later UX changes address all eight observations.

| Observation | Changed behavior |
| --- | --- |
| U1 · Secretary discovery | Disabled-Secretary Inbox introduces the optional assistant and links to settings. Browser-only copy explains its edition limit. [AI Secretary](../reference/ai-secretary.md) |
| U2 · Workspace creation | The create action stays visible at the bottom of the window while the setup form scrolls. Opening balances come before optional members and businesses. [Household setup](../reference/household-profile.md) |
| U3 · Opening date | Setup retains the year-start default, explains start-of-day balances and offers editable **Start today** / **Start of year** choices. [Household setup](../reference/household-profile.md) |
| U4 · Save feedback | A new notice stays open through the automatic return. Later navigation collapses it to a named **Last saved** summary; expanding it retains that label and the view/repeat/correction actions. [Everyday entry](../reference/everyday-entry.md) |
| U5 · Zero import notices | Zero account-import lines are omitted. The whole-scope empty state and coverage link remain, along with positive account counts. [Today](../reference/today.md) |
| U6 · Agent setup | Runner/save controls precede collapsed model-policy details. Defaults remain available; validation reveals advanced fields needing attention for either save action. An executable check still does not verify provider access. [Host-agent setup](../reference/host-agent-setup.md) |
| U7 · Transaction amounts | Results stack when their container is at most 760 CSS pixels wide, exposing labeled amounts without horizontal scrolling. [Transactions](../reference/transactions.md) |
| U8 · Saved message | Explicit message selections outrank remembered list scroll, focus the selected answer and bring it into view. An unselected list retains its review position. [AI Secretary](../reference/ai-secretary.md) |

The [testing matrix](../reference/testing-matrix.md) lists current release checks.
Automated runner endpoints are
stubbed; this follow-up does not add a live-model quality claim to the single
historical review above. All writes use disposable synthetic profiles.
The current-source Linux desktop smoke covered U1–U7 at 1280×800/760×800;
selected-message focus (U8) has Chromium/Firefox service and browser-only coverage.

## Further navigation review

A second session on the development app found three more
issues using the same disposable synthetic household. Saved originals and
financial records remained intact. A separate copy review identified one
edition-specific instruction mismatch.

| Observation | Experience and follow-up |
| --- | --- |
| U9 · Medium · Unsent Inbox work disappears | A new capture disappeared after opening Accounts and returning. An edited Source also disappeared through the sidebar, despite its save/cancel notice. Captures, selected attachments and Source edits now survive tool changes in the same open app, with separate Overview/Inbox drafts, retained retry identities and stale-source guards. Visible copy states the reload/close/lock/workspace limits. [Draft scope](../reference/document-review.md) |
| U10 · Low · Enter opens a different search result | Searching **income** showed a saved note first, but Enter opened Transactions farther down the list. Enter now follows the displayed order, with an accessible label describing both tools and records. [Record search](../reference/record-search.md) |
| U11 · Low · Desktop has no Back action | After Accounts → Transactions, Alt+Left did nothing and no Back/Forward menu existed. The sidebar still provided a route to Accounts. A **Navigate** menu now supplies Back/Forward and platform shortcuts; File → Backup also changes tools without reloading unsent forms. [Desktop navigation](../reference/desktop.md) |
| U12 · Low · Offline review suggests unavailable queueing | A saved draft's questions told browser-only users to queue another Secretary pass. This edition now offers manual resolution and explains where another run is supported. The reference also clarifies that **Next item** can include linked items still marked Needs review. [Document review](../reference/document-review.md) |

Synthetic regressions and a native follow-up at 1280×800/760×800 covered U9–U12.
Native checks confirmed capture
and Source retention, cancellation, the mixed search result, menu and keyboard
history, and File → Backup navigation without losing unsent text. Temporary form
retention does not create saved records or promise recovery after closing the app.

## Manual document review follow-up

A third session used disposable synthetic sources and no
model calls or financial postings. Native attachment selection and **Save draft
for later** worked. Browser exploration and source/copy review identified three
additional issues.

| Observation | Experience and follow-up |
| --- | --- |
| U13 · Medium · Unfinished review fields disappear | After changing an amount and memo, visiting Accounts and reopening review restored the old fields. Manual review now retains fields, selected drafts/evidence and findings within the open app. Returning requires fresh acknowledgement, and source/workspace changes reset the review. **Reset reviewed fields** restores defaults; **Save draft for later** remains the durable save. |
| U14 · Medium · Revision guidance contradicts its action | Generic text said preparing a reviewed entry does not post a transaction, even beside **Apply reviewed revision**, which saves the replacement directly. Revision-specific text now explains that the original is reversed and its replacement saved here. Ordinary new-entry guidance still describes opening the normal entry form. |
| U15 · Low · Cancelled reading has stale/duplicate feedback | Browser-only cancellation displayed the same stopped message as both status and error. A retry could retain the old stopped status. Cancellation now has one status notice, cleared when retry starts. |
| U16 · High · Native PDF reading fails | A valid selectable-text receipt still appeared unreadable in a fresh desktop build. PDF.js misidentified Electron's utility process as a browser and required a missing DOM. Native PDF reading now uses a Node thread within the existing isolated parser process, for both Inbox review and Media reading. A mixed selectable/scanned PDF is included in the native regression. |

An apparent native attachment failure was a picker confirmation issue: clicking
its actual **Open** button selected and retained the file. A later PDF-reading
failure came from concurrent test compilation removing the running development
app's worker. Repeating the check after building exposed the distinct U16 defect;
independent byte checks and ordinary Node extraction had passed. Compilation and
interactive testing are kept sequential. Manual-review fields, reset, fresh
acknowledgement and durable draft recovery after relaunch passed native checks
at 1280×800/760×800 without financial postings. In a later build, the
same native PDF read succeeded on its first attempt with page/line evidence, and
the edited review survived tool changes and reopening. Development and packaged
checks also read a mixed selectable/scanned PDF through review and Media. See the [testing matrix](../reference/testing-matrix.md) for current coverage.

## Reading results and correction follow-up

Another pass used synthetic receipts, native desktop
controls and a separate disposable browser workspace. Native Media reading now
worked, and the correction form fitted at 760px. Three usability issues remained:

| Observation | Experience and follow-up |
| --- | --- |
| U17 · Medium · Chosen evidence looks unselected | **Use date** populated the field, but moving the pointer away left the button looking unchanged. This was especially unclear with competing amounts. Chosen findings now show **Selected** and a distinct color; another choice replaces it and manual field edits clear it. |
| U18 · Medium · Narrow findings hide behind a second scroll area | A seven-finding browser fixture kept most results inside a fixed-height inner pane at 320px, immediately followed by Source text. Findings now use ordinary page scrolling when the layout stacks. Wide layouts retain a named, keyboard-focusable region, and the heading reports the complete count. |
| U19 · Medium · Media discards unfinished corrections | After appending a test correction, **Close review** and reopening silently restored the original text. Corrections now remain separate per document within the open app, with fresh acknowledgement and **Reset corrections**. Changed readings keep the correction visible until explicitly replaced; **Save reviewed text** remains the durable save. |

The native baseline saved only a synthetic Media reading; it did not approve a
correction, retire originals, invoke a model or post transactions. Financial totals
stayed unchanged. The separate browser fixture confirmed the long-list and
selection behavior.

A native follow-up confirmed the visible selection survives navigation
and clears on manual edits. Media corrections survived Close review and tool
changes, with fresh acknowledgement on return. At 760px, Reset restored the saved
reading and cleared acknowledgement; the form fitted without horizontal clipping.
The synthetic cash balance stayed unchanged. See the
[testing matrix](../reference/testing-matrix.md) for current release checks.

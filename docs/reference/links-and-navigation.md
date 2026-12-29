# Links, service access and browser history

Every page has a URL. Use **Share page** in the top bar to copy the current page
and its supported filters. Sidebar links also support the browser's normal
copy-link, new-tab and bookmark actions. Back and Forward restore page changes,
overview book/date selections, transaction filters/sorting, recurring and invoice filters, import/export views and open document reviews. Reloading a link opens
the same view after service unlock or local workspace loading. Browser titles
identify the page and selected book.

Transactions, Accounts, Record income and Reconcile load their screen code when
opened, alongside the existing deferred specialist screens. While a screen loads,
the navigation stays available. A failed screen load offers **Try opening page
again**. Browser-only mode caches these screens and their styles for unopened-page
navigation and reloads offline after its offline cache has finished installing.

**Overview**, **Inbox**, **Transactions** and **Accounts** stay visible in desktop
navigation and in a row of direct links on smaller screens. Specialist pages
are in collapsed Money tools, Planning, Business tools and Workspace groups;
Settings has a separate desktop link. Expanding one group closes the previous
group. Following a specialist link, reloading or traversing history opens that
page's group; everyday pages start with the groups collapsed.

**All tools** opens a dialog with every destination on either layout. Categories
work without typing; optional search and Ctrl/Command K provide faster access.
The mobile selector has been replaced by the four direct links and this menu.
Opening the dialog places keyboard focus in its search field, including when
using the shortcut or reopening it.

Settings sections also have portable links and distinct browser titles. They
retain unfinished settings fields when switching sections within the page.
Employment links retain the selected person, tracking year and Paychecks, Benefits
or Jobs view, with browser titles identifying that context.
Business reports similarly link to Performance, Owners or Loans, with a selected
business and reporting period. Debts & net worth links retain Net worth, Debts
or Assets and their applied as-of date.

**All tools** supports clickable Money, Planning, Businesses and Workspace
groups; search is optional. Clear search and Show all pages recover from an
empty result without deleting text manually. The overview offers **This month**,
**Last month**, **Year to date**, **This year**, **Last year** and **All dates** in the Period selector.
Year to date ends today; other calendar presets include the complete period.
Presets apply immediately and participate in Back/Forward history.
Choose **Custom dates** to reveal From/Through and **Apply dates**.

## URL format

The Pages edition generates fragment links such as `/project/#?page=transactions`. Browsers keep the fragment out of HTTP requests. Copied links can still disclose the selected filters to their recipient.

Other editions use query parameters so the same links work on the service, under `/local/`,
and on a standalone static host without server rewrite rules:

```text
/?page=settings
/?page=settings&settingsSection=storage
/?page=settings&settingsSection=automation
/?page=overview&book=business-4&from=2026-01-01&through=2026-12-31
/?page=transactions&account=household.bank&type=expense&sort=amount-desc
/?page=transactions&record=TRANSACTION-ID&activity=all
/?page=expense&book=household
/?page=inbox&item=INBOX-ITEM-ID
/?page=inbox&status=trashed&book=business-4
/?page=imports&view=export
/?page=imports&view=bank&account=business-4.bank
/?page=reconcile&account=business-4.bank
/?page=recurring&book=household&filter=due
/?page=receivables&book=business-4&filter=overdue
/?page=employment&person=person-1&year=2026&employmentSection=benefits
/?page=business-reports&businessSection=owners&book=business-4&from=2026-01-01&through=2026-12-31
/?page=business-reports&businessSection=loans&book=business-4
/?page=wealth&wealthSection=assets&through=2026-10-25
/local/?page=recurring
```

- `page` selects a page from the navigation registry.
- `settingsSection` selects Storage & backups (`storage`) or AI & Secretary (`automation`); omitted means General. It is ignored outside Settings.
- `person` and `employmentSection=benefits|jobs` apply only to Employment & benefits. Omitting the section opens Paychecks; omitting the person selects the first active household member. `year` selects its tracking year (current year by default), and also remains supported on Tax preparation. Other pages ignore these parameters.
- `book` selects an overview/transaction/inbox/recurring/invoice/business-report filter or the income/expense form's book.
- `wealthSection=debts|assets` applies only to Debts & net worth; omitted means Net worth. `through` selects its as-of date, applied with **Apply date** or **Today**. Unsaved dates stay outside links.
- `businessSection=owners|loans` applies only to Business reports. Omitting it opens Performance. Loans include either side of the selected business's agreements and always show all-date balances/history, regardless of report dates.
- `from` and `through` are applied overview, transaction or business-report dates. Empty values mean no boundary.
  Dates being edited take effect in the URL only after **Apply dates**.
- On Transactions, `account`, `type`, `category`, `activity=active|voided|all`,
  and `sort` preserve browsing filters and order. `record` opens one financial
  operation with its details expanded. Search text stays out of links.
- `item` opens a saved document inbox item's review panel. Closing it also changes
  the URL; Back reopens it. Missing items display an unavailable-item message.
- `status=new|reviewed|archived|trashed|all` selects the inbox view. Omitting it
  opens Needs review. Status and book filters survive reload, sharing and Back/Forward.
  Inbox search text stays in the current page and is not added to links.
- `filter` on Recurring payments accepts `all`, `due`, `advance`, `active`, `paused`, or `cancelled`.
  Use `due` for unmatched dates through today and `advance` for matched schedules
  awaiting a date update. The `record` parameter points to the saved template
  in Recurring payments and Payment tracking.
  On Invoices it accepts `all`, `unpaid`, `overdue`, `due-soon`, `part-paid`, `paid`, or `cancelled`.
  These filters and the selected book survive reload, sharing, and Back/Forward.
  Overview provides separate shortcuts for due items, matched schedules and overdue invoices.
  Search text stays private to the open page.
- `account` also selects the reconciliation account or scopes bank imports
  (`page=imports&view=bank`). These views preserve account context on reload and
  Back/Forward. Export and action-chooser URLs ignore account filters.
- `view=bank` or `view=export` opens statement import or CSV export. Omitting
  `view` opens the action chooser. The export record type, dates and book remain
  local form selections and are not included in shared links.

Invalid pages fall back to Overview. Malformed IDs and invalid/reversed calendar
ranges are ignored. Unknown overview books fall back to a valid workspace selection.
Unavailable income/expense books and incompatible transfer books/accounts require
an explicit choice before entry. Recurring-item creation and accountant-package
downloads retain an unavailable book selection and stay blocked until it is
resolved. Unavailable transaction book/account and business-report filters show
an explanation and offer reset.
Automatic income/expense URL defaults apply only when no book was supplied; an
explicit unavailable book remains available for the chooser to resolve.
Opening an overview with implicit preference defaults replaces the current
history entry with explicit book/date parameters, keeping copied links stable
when another person's preferences differ. Repeated visits to the same URL do not
add duplicate history entries. Changing a form's book replaces that entry and
keeps the other draft fields mounted.

Links contain view context, not financial form contents, attachments, selected
analysis findings, or unsaved drafts. Returning to a form through history opens
a fresh draft for its selected book. Employment, Business reports and Debts & net worth keep open
drafts during context and section changes within their page; links and reloads never contain those drafts. A link never saves a financial entry or
starts document/agent analysis. Browser-only links refer to records on the
recipient's own browser; they do not transfer the sender's records.

If Refresh records loads a different active workspace after a restore in another
tab, page forms, prepared source context and correction dialogs reset. A notice
explains the change. Ordinary refreshes within the same workspace retain drafts.
Callbacks retained from an earlier workspace cannot update the current prepared
entry or correction context.

## Access-key links

On the service, open **Share page → Include service access**, enter the existing
service access key and choose **Copy access link**. The app does not retrieve
the server's key or save the entered key in preferences. Closing the dialog
discards its input. The ordinary page link and optional service-access controls
are separate sections. Each copy action shows its result beside the relevant
controls. If clipboard access fails, that section offers a selected link for
manual copying; an access link remains inside the service-access section.

The dialog displays the page URL in a compact read-only text area. Its heading
stays visible while the contents scroll on small or short screens. The access key is
an ordinary text control with visual masking and a **Show access key** action;
it is not a password/login field. This avoids the URL-plus-password combination
that prompted Chromium/Brave to offer saving the URL as a username. Autocomplete
and spelling/capitalization are disabled for the key. Password-manager ignore
hints are also supplied. Browser/extension heuristics ultimately control their
own prompts; the app does not submit this dialog as a login form.

```text
https://your-tillpool-host/?page=inbox#key=YOUR-SERVICE-ACCESS-KEY
```

The value is the actual service key, URL-encoded, in the URL **fragment** after
`#`. It is not a digest of the key. The browser does not send the fragment in the
page request or referrer. The app removes it with `history.replaceState` before
requesting records, exchanges it through the existing same-origin login POST,
then uses the normal expiring HttpOnly session cookie. The key is not stored in
localStorage, sessionStorage or history state. Invalid keys are removed as well
and lead to manual unlock; there is no automatic retry loop. Keys supplied in
query parameters are not accepted and are excluded from generated links.

Anyone with an access link has the same household-wide read/write access as
someone entering that service key manually. A selected business in the URL is a
view filter, not an access restriction. Links have no independent expiry or
revocation; changing the installation's service key invalidates them and the
associated sessions. The browser-only version removes an incoming fragment key
without sending it to the financial API and offers only ordinary page links.

## Verification

`npm run check` covers URL round-trips for all pages and deployment paths,
calendar/identifier validation, key encoding, removal of duplicate key
fragments, history replacement and ordinary anchor preservation. The existing
offline worker test covers cached navigation with query parameters.

T3 collaborative Chromium checks on October 19, 2026 used an isolated service,
a synthetic key and a household with four business books. Verified fragment
unlock and invalid-key handling, absence of keys from request URLs and browser
storage/history state, copy actions, overview Back/Forward with dates/books,
document-review reload and Back reopening, and a book change retaining an
unsaved amount without posting it. The sharing dialog fits at 390 CSS pixels
without horizontal overflow. Browser-only Settings consumed a fragment key
without any financial API request.

The interface review also verified import/export view changes with Back,
Forward, reload and Share page on the isolated service, plus direct export
links under `/local/`. Automated checks reject unknown and irrelevant `view`
values and cover both deployment paths.

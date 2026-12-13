# Record search in All tools

The All tools finder keeps its page search and Ctrl/Cmd K shortcut. With record
search enabled, a nonempty query also searches saved transactions (recorded
description/payee, category, memo and reference), current invoice reference/payer,
and current inbox title/text. Terms separated by whitespace are literal,
case-insensitive substrings, and every term must match one of those fields.
There is no provider call, regular expression syntax, fuzzy matching or search of
arbitrary JSON, credentials, document storage paths, file bytes, instructions,
Secretary conversations, draft proposals or historical versions.

Record results include type, date, book and status. Transactions also show the
recorded amount and invoices show the original total, even after partial payment.
Amounts are display details and do not add searchable fields. Voided transactions,
cancelled invoices, archived inbox items and items in Trash remain searchable
and are labeled. Invoice status reflects cancellation and linked payments.
Open does not assess the due date. Records sort newest date first, then type and
ID for stable ties. Use Previous records and Next records to browse 20 at a time.
The counter shows the visible range and total. Editing the query returns to
the first page. Tool groups only filter pages. Empty queries show tools without
enumerating household records.

From the search field, Down moves to the first result and Up to the last.
Continue with the arrow keys through the visible records and tools. Moving past
either end returns to the search field. Enter opens the focused result.
Tab also reaches the filters and paging controls. On narrow or short screens,
a drop-down replaces the group buttons.

## Integration

Pass `state={state}` and `browse={navigateRoute}` to `Navigation`, alongside the
existing `page`, `busy` and `navigate(Page)` props. Record search activates only when
both optional props are supplied. `browse` accepts a complete
`Route` and must replace the previous route filters rather than merge them.
State updates should retain the application's immutable state convention.

Record targets are:

- Transaction: `{ page: "transactions", record: id, activity: "all" }`.
- Invoice: `{ page: "receivables", record: id, filter: "all" }`.
- Inbox: `{ page: "inbox", item: id, status: item.status, inboxDetail: "source" }`.

Normal clicks and Enter on record links call `browse` and close the dialog.
Modified clicks retain native anchor behavior with the same exact URL. Form
submission opens the first saved record on the current page of results, or
the first matching tool when no saved records match. This matches the order shown in the dialog.
Escape/backdrop and shortcut behavior remain native to the existing dialog.
The accessible search label is **Search tools and records** when record search
is enabled, and **Search tools** otherwise.

The shared `searchRecords(state, query, page)` selector returns
`{ total, page, results }`. Page numbers start at zero and default to the first
page. The finder uses `createRecordSearch(state)` to reuse the same sorted fields
across successive queries. It discards the index on close, empty search or a
workspace change. No search index or query is written to storage or the URL.

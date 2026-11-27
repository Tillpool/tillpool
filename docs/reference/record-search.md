# Record search in All tools

The All tools finder keeps its page search and Ctrl/Cmd K shortcut. With record
search enabled, a nonempty query also searches saved transactions (recorded
description/payee, category, memo and reference), current invoice reference/payer,
and current inbox title/text. Terms separated by whitespace are literal,
case-insensitive substrings, and every term must match one of those fields.
There is no provider call, regular expression syntax, fuzzy matching or search of
arbitrary JSON, credentials, document storage paths, file bytes, instructions,
Secretary conversations, draft proposals or historical versions.

Record results include type, date, book and status. Voided transactions,
cancelled invoices, archived inbox items and items in Trash remain searchable
and are labeled. Invoice status reflects cancellation and linked payments;
Open does not assess the due date. Records sort newest date first, then type and
ID for stable ties. At most 20 records are shown, alongside the full matching
count and a prompt to narrow the query. Tool groups only filter pages. Empty
queries show tools without enumerating household records.

## Integration

Pass `state={state}` and `browse={navigateRoute}` to `Navigation`, alongside the
existing `page`, `busy` and `navigate(Page)` props. Both new props are optional;
record search activates only when both are supplied. `browse` accepts a complete
`Route` and must replace the previous route filters rather than merge them.
State updates should retain the application's immutable state convention.

Record targets are:

- Transaction: `{ page: "transactions", record: id, activity: "all" }`.
- Invoice: `{ page: "receivables", record: id, filter: "all" }`.
- Inbox: `{ page: "inbox", item: id, status: item.status, inboxDetail: "source" }`.

Normal clicks and Enter on record links call `browse` and close the dialog.
Modified clicks retain native anchor behavior with the same exact URL. Form
submission opens the first displayed result: a saved record when records match,
otherwise the first matching tool. This matches the order shown in the dialog.
Escape/backdrop and shortcut behavior remain native to the existing dialog.
The accessible search label is **Search tools and records** when record search
is enabled, and **Search tools** otherwise.

The shared `searchRecords(state, query)` selector returns `{ total, results }`.
It has no routing or browser dependencies; its explicit target union is
structurally compatible with `Route`.

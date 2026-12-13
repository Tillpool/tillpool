# Invoice documents and collection drafts

In **Invoices & settlements**, choose **Print / reminder** beside an invoice.
The document preview uses the current saved invoice and business book identity,
not an unsaved editor draft. Check the business name/owner, customer, reference,
notes and payment history before sharing. Invoice records do not contain postal
addresses, contact details, tax IDs, or payment instructions; these are not
invented or read from private account configuration.

Choose **Print / Save PDF** to open the browser print dialog for the document
frame. Select a printer or the browser's PDF destination. Print styles hide the
application by printing only the frame and repeat payment table headers. No PDF
service, external resources, or email integration is used. Browser print support
and destination options vary; the preview remains available if printing fails.

The statement shows original amount, current outstanding USD cents, issue/due
dates, preparation date, and every retained payment link. Removed links and voided
receipts are labelled and do not reduce the balance. Payment history includes
receipt dates, references and IDs; these are identifiers, not public customer
links. No household account balances, credentials or account routing details are
included. A cancelled or paid invoice prints a statement with no payment request.
Invoices and business books have no archive flag in the current schema.
Archived supporting categories or people do not hide retained invoice history.
These actions do not change archival configuration.

These are **current-record statements**, not historical as-of reports or bank
clearance confirmations. The preparation date is a label and due-status date;
it does not filter linked receipts. A later configuration edit or removed link
changes the next statement. Already exported files remain unchanged.

For an unpaid invoice, **Prepare reminder draft** creates editable plain text
using the current business, customer, reference, due date and outstanding balance.
Review the text and check the explicit review checkbox to enable copying or
text-file download. Editing the text clears review. The preview updates when the
local date or records change. Your draft stays visible, with your edits intact.
Replace it with a current reminder and review it again to re-enable export.

Paid and cancelled invoices cannot produce collection reminders. Clipboard and
export failures preserve the draft for manual selection or retry. Download success
means a download was requested. The browser controls whether it is saved. No
recipient is looked up and nothing is automatically sent. Sharing is a separate
manual action.

## Optional line items

The normal invoice editor offers **Compose line items**. Enter 1–50 single-line
item descriptions (up to 200 characters), whole quantities from 1 to 999999, and
nonnegative USD unit prices with at most two decimal places. All calculations
use integer cents. The total must be positive and fit the invoice amount limit;
generated notes must fit the existing 2000-character limit.

**Apply items to amount and notes** explicitly replaces those two editor fields.
Validation runs before either field changes; invalid items leave the original
invoice draft intact. Review the multiline notes and total, then use the normal
**Save invoice** action. Closing the editor discards transient composer state.
Items are not stored separately: the existing amount and notes are the only
persisted fields. Taxes, discounts, fractional quantities, stock, recurring
billing and automatic receipt posting/linking are outside this composer.

## Validation boundary

`npm test -- invoice-documents` uses disposable synthetic records to exercise
exact cents, quantity/amount/note limits, HTML escaping, current edited records,
removed links, voided receipts, paid/cancelled behavior and read-only
reminder/document generation. UI clipboard, print dialogs, downloads, responsive
layout and browser support require integration checks on fresh service and
browser-only builds. The implementation-focused tests do not establish those
browser behaviors.

import { useEffect, useMemo, useRef, useState } from "react";
import type { State } from "../shared/domain.js";
import {
  composeInvoiceItems,
  invoiceDocument,
  invoiceReminder,
  printableInvoice,
  type InvoiceLineItem,
} from "../shared/invoice-documents.js";
import { Field, today } from "./ui.js";
import printStylesheet from "./invoice-document.css?url&no-inline";

function download(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

/** Read-only document tools. No submit callback or write commands are available here. */
export function InvoiceDocumentTools({
  state,
  invoiceId,
  asOf,
  close,
}: {
  state: State;
  invoiceId: string;
  asOf: string;
  close: () => void;
}) {
  const [draft, setDraft] = useState(""),
    [source, setSource] = useState<{ revision: number; preparedDate: string } | null>(null),
    [reviewedDocument, setReviewedDocument] = useState<ReturnType<typeof invoiceDocument> | null>(
      null,
    ),
    [message, setMessage] = useState("");
  const frame = useRef<HTMLIFrameElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const [loadedHtml, setLoadedHtml] = useState("");
  const preview = useMemo(() => {
    try {
      const doc = invoiceDocument(state, invoiceId, asOf);
      return { doc, html: printableInvoice(doc, printStylesheet) };
    } catch {
      return null;
    }
  }, [state, invoiceId, asOf]);
  if (!preview) {
    return (
      <section className="panel panel-body">
        <p role="alert">This invoice is unavailable. Your reminder draft is retained below.</p>
        <textarea
          aria-label="Retained reminder draft"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button type="button" className="secondary" onClick={close}>
          Close documents
        </button>
      </section>
    );
  }
  const { doc, html } = preview;
  const canRemind = doc.outstanding > 0n && doc.status !== "cancelled",
    stale = source?.revision !== doc.revision || source.preparedDate !== doc.preparedDate,
    reviewed = reviewedDocument === doc && !stale,
    canExport = reviewed && canRemind && !!draft.trim();
  async function exportDraft(copy: boolean) {
    if (!canExport || today() !== asOf) return;
    try {
      if (copy) await navigator.clipboard.writeText(draft);
      else download(draft, "invoice-reminder.txt");
      setMessage(
        copy
          ? "Reminder copied. Send it yourself after checking the recipient."
          : "Reminder download requested. Review the file before sharing.",
      );
    } catch {
      setMessage(
        "Could not export the reminder. Your draft is preserved; select and copy the text or retry.",
      );
    }
  }
  return (
    <section
      className="panel panel-body invoice-documents"
      aria-label={`Documents for ${doc.invoice.reference}`}
    >
      <div className="planning-heading">
        <h2 ref={heading} tabIndex={-1}>
          Invoice documents · {doc.invoice.reference}
        </h2>
        <button type="button" className="secondary" onClick={close}>
          Close documents
        </button>
      </div>
      <p>
        Issued by <strong>{doc.business.name}</strong> · Customer: {doc.invoice.payer}. Check
        business identity, notes and payment history before sharing. Contact details and payment
        instructions are not stored in invoice records.
      </p>
      <iframe
        ref={frame}
        title={`Printable invoice ${doc.invoice.reference}`}
        srcDoc={html}
        sandbox="allow-same-origin allow-modals"
        onLoad={() => setLoadedHtml(html)}
        width="100%"
        height={448}
      />
      <button
        className="secondary"
        type="button"
        disabled={loadedHtml !== html}
        onClick={() => {
          try {
            if (!frame.current?.contentWindow) throw new Error("Preview unavailable");
            frame.current.contentWindow.focus();
            frame.current.contentWindow.print();
            setMessage("Print dialog requested. Choose Print or Save as PDF in your browser.");
          } catch {
            setMessage("Could not open the print dialog. Retry after the document preview loads.");
          }
        }}
      >
        Print / Save PDF
      </button>
      <h3>Payment reminder draft</h3>
      <p>
        No message is sent. Review the customer, current balance and wording before copying or
        downloading.
      </p>
      {!canRemind && (
        <p role="status">
          {doc.status === "cancelled" ? "Cancelled" : "Paid"} invoices do not need a payment
          reminder. You can print their statement.
        </p>
      )}
      {source && stale && (
        <p className="alert error" role="alert">
          {source.revision !== doc.revision ? "Records changed" : "The date changed"} after this
          draft was prepared. Your text is retained.
          {canRemind && " Replace the draft and review it again before exporting."}
        </p>
      )}
      <button
        className="secondary"
        type="button"
        disabled={!canRemind}
        onClick={() => {
          try {
            const next = invoiceReminder(doc);
            setDraft(next);
            setSource({ revision: doc.revision, preparedDate: doc.preparedDate });
            setReviewedDocument(null);
            setMessage("Draft prepared from current records. Review before exporting.");
          } catch {
            setMessage("Could not prepare a reminder. Your existing draft is preserved.");
          }
        }}
      >
        {source ? "Replace draft with current reminder" : "Prepare reminder draft"}
      </button>
      {source && (
        <>
          <Field label="Reminder text">
            <textarea
              rows={14}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                setReviewedDocument(null);
                setMessage("");
              }}
            />
          </Field>
          <label className="portfolio-check">
            <input
              type="checkbox"
              checked={reviewed}
              disabled={stale || !canRemind || !draft.trim()}
              onChange={(e) => setReviewedDocument(e.target.checked ? doc : null)}
            />{" "}
            I reviewed the customer, business identity, current amount and message for sharing.
          </label>
          <div className="planning-actions">
            <button
              className="secondary"
              type="button"
              disabled={!canExport}
              onClick={() => void exportDraft(true)}
            >
              Copy reviewed reminder
            </button>
            <button
              className="secondary"
              type="button"
              disabled={!canExport}
              onClick={() => void exportDraft(false)}
            >
              Download reviewed reminder
            </button>
          </div>
        </>
      )}
      <p role="status">{source && stale ? "" : message}</p>
    </section>
  );
}

export function InvoiceItemComposer({
  apply,
}: {
  apply: (items: { amount: string; notes: string }) => void;
}) {
  const [items, setItems] = useState<InvoiceLineItem[]>([
      { description: "", quantity: "1", unitPrice: "" },
    ]),
    [message, setMessage] = useState("");
  function update(index: number, key: keyof InvoiceLineItem, value: string) {
    setItems(items.map((item, i) => (i === index ? { ...item, [key]: value } : item)));
    setMessage("");
  }
  return (
    <details>
      <summary>Compose line items (optional)</summary>
      <p>
        Whole quantities, USD unit prices. Apply replaces the invoice amount and notes with these
        items. The invoice is saved only with Save invoice.
      </p>
      {items.map((item, i) => (
        <fieldset key={i}>
          <legend>Item {i + 1}</legend>
          <div className="two-col">
            <Field label="Description">
              <input
                value={item.description}
                maxLength={200}
                onChange={(e) => update(i, "description", e.target.value)}
              />
            </Field>
            <Field label="Quantity (1–999999)">
              <input
                inputMode="numeric"
                value={item.quantity}
                onChange={(e) => update(i, "quantity", e.target.value)}
              />
            </Field>
            <Field label="Unit price (USD)">
              <input
                inputMode="decimal"
                value={item.unitPrice}
                onChange={(e) => update(i, "unitPrice", e.target.value)}
              />
            </Field>
          </div>
          <button
            className="secondary"
            type="button"
            disabled={items.length === 1}
            onClick={() => setItems(items.filter((_, j) => j !== i))}
          >
            Remove item {i + 1}
          </button>
        </fieldset>
      ))}
      <div className="planning-actions">
        <button
          className="secondary"
          type="button"
          disabled={items.length >= 50}
          onClick={() => setItems([...items, { description: "", quantity: "1", unitPrice: "" }])}
        >
          Add item
        </button>
        <button
          className="secondary"
          type="button"
          onClick={() => {
            try {
              const result = composeInvoiceItems(items);
              apply(result);
              setMessage("Items applied to the invoice draft. Review it before saving.");
            } catch (error) {
              setMessage(
                error instanceof Error
                  ? error.message
                  : "Could not apply items. The invoice draft is unchanged.",
              );
            }
          }}
        >
          Apply items to amount and notes
        </button>
      </div>
      <p role="status">{message}</p>
    </details>
  );
}

import { useMemo, useRef, useState } from "react";
import { money } from "../shared/domain.js";
import { parseMoney } from "../shared/money.js";
import { invoiceBalances, portfolioData, type PortfolioValues } from "../shared/portfolio.js";
import { categoryNames } from "../shared/workspace.js";
import { invoiceReceipts, reviewBalances, type InvoiceStatus } from "../shared/receivables.js";
import { useToday } from "./use-today.js";
import { InvoiceDocumentTools, InvoiceItemComposer } from "./invoice-document.js";
import { Field, Icon, SuggestedField, today } from "./ui.js";
import { INVOICE_FILTERS, type Route } from "./routes.js";
import { RouteLink } from "./route-link.js";
import {
  PortfolioForm as Form,
  PortfolioScalar as Scalar,
  usePortfolioSubmit,
} from "./portfolio-forms.js";
import { LinkReceipt } from "./invoice-payment.js";
import {
  Details,
  Filter,
  Frame,
  History,
  Section,
  accountOptions,
  active,
  bookOptions,
  uid,
  type PortfolioPageProps,
} from "./portfolio-ui.js";

const invoiceStatusLabels: Record<InvoiceStatus, string> = {
  open: "Open",
  "part-paid": "Part paid",
  overdue: "Overdue",
  paid: "Paid",
  cancelled: "Cancelled",
};
export function ReceivablesPage(
  props: PortfolioPageProps & { route: Route; navigate: (route: Route) => void },
) {
  const { state, busy, correct } = props,
    data = useMemo(() => portfolioData(state), [state]),
    w = usePortfolioSubmit(props);
  const book = props.route.book === "all" ? "" : (props.route.book ?? "");
  const status = INVOICE_FILTERS.find((value) => value === props.route.filter) ?? "all";
  const setBook = (value: string) => props.navigate({ ...props.route, book: value || undefined });
  const setStatus = (value: string) =>
    props.navigate({ ...props.route, filter: INVOICE_FILTERS.find((v) => v === value) });
  const [documentId, setDocumentId] = useState<string | null>(null),
    [query, setQuery] = useState(""),
    [invoice, setInvoice] = useState<PortfolioValues["invoice"] | null>(null),
    [link, setLink] = useState<PortfolioValues["invoice-payment"] | null>(null),
    [settlementKey, setSettlementKey] = useState(uid());
  const linkTrigger = useRef<HTMLButtonElement | null>(null);
  const balances = useMemo(() => invoiceBalances(state, data), [state, data]);
  const asOf = useToday();
  const review = useMemo(() => reviewBalances(balances, asOf, book), [balances, asOf, book]);
  const visible = review.rows.filter(
    (r) =>
      (!props.route.record || r.invoice.id === props.route.record) &&
      (status === "all" ||
        (status === "unpaid"
          ? r.outstanding > 0n
          : status === "due-soon"
            ? r.dueSoon
            : status === "part-paid"
              ? r.outstanding > 0n && r.outstanding < parseMoney(r.invoice.amount)
              : r.status === status)) &&
      [r.invoice.reference, r.invoice.payer, r.invoice.notes]
        .join(" ")
        .toLocaleLowerCase()
        .includes(query.trim().toLocaleLowerCase()),
  );
  function closeLink() {
    setLink(null);
    linkTrigger.current?.focus({ preventScroll: true });
  }
  const { receiptNames, sources } = useMemo(() => {
    const accounts = new Map(state.accounts.map((a) => [a.id, a.name]));
    const receipts = invoiceReceipts(state, data, balances).map((r) => ({
      ...r,
      name: `${r.date} · ${r.label} · ${r.kind === "income" ? "Income" : "Settlement"} · ${accounts.get(r.accountId) ?? r.accountId} · #${r.id.slice(-8)}`,
    }));
    return {
      receiptNames: new Map(receipts.map((r) => [r.id, r.name])),
      sources: receipts.filter((r) => r.active),
    };
  }, [state, data, balances]);
  return (
    <Frame page="receivables" title="Invoices & settlements" writer={w}>
      <p className="quiet">
        Invoices are expected receipts. Link payments to recorded income or a verified settlement;
        payment links never add a second deposit.
      </p>
      {documentId && (
        <InvoiceDocumentTools
          key={documentId}
          state={state}
          invoiceId={documentId}
          asOf={asOf}
          close={() => setDocumentId(null)}
        />
      )}
      {props.route.record && (
        <section className="panel panel-body invoice-selection">
          <p role={data.invoices.some((i) => i.id === props.route.record) ? "status" : "alert"}>
            {data.invoices.some((i) => i.id === props.route.record)
              ? `Showing selected invoice #${props.route.record}.`
              : "This invoice is unavailable in this workspace."}
          </p>
          <button
            className="text-button"
            onClick={() => props.navigate({ ...props.route, record: undefined })}
          >
            Show all invoices
          </button>
        </section>
      )}
      <section aria-label="Invoice collection overview">
        <div className="collection-toolbar">
          <Filter state={state} value={book} set={setBook} business />
          <p className="collection-scope">
            Current invoice balances in selected business books · After linked receipts
          </p>
        </div>
        <div className="collection-summary" aria-label="Invoice collection summary">
          {[
            {
              label: "Still to collect",
              amount: review.outstanding,
              count: review.unpaidCount,
              filter: "unpaid",
              icon: "invoice" as const,
            },
            {
              label: "Past due",
              amount: review.overdue,
              count: review.overdueCount,
              filter: "overdue",
              icon: "calendar" as const,
            },
            {
              label: "Due within 30 days",
              amount: review.dueSoon,
              count: review.dueSoonCount,
              filter: "due-soon",
              icon: "income" as const,
            },
          ].map((item) => (
            <button
              key={item.filter}
              className={`collection-card ${item.filter === "overdue" && item.count ? "collection-overdue" : ""}`}
              aria-pressed={status === item.filter && !query}
              onClick={() => {
                setStatus(item.filter);
                setQuery("");
              }}
            >
              <span>
                <Icon kind={item.icon} size={18} />
                {item.label}
              </span>
              <strong>{money(item.amount)}</strong>
              <small>
                {item.count} {item.count === 1 ? "invoice" : "invoices"}
                <Icon kind="chevron" size={16} />
              </small>
            </button>
          ))}
        </div>
      </section>
      {link && (
        <LinkReceipt
          navigate={props.navigate}
          key={link.id}
          state={state}
          initial={link}
          sources={sources}
          writer={w}
          busy={busy}
          done={closeLink}
        />
      )}
      <section className="panel">
        <div className="planning-heading">
          <h2>Invoices</h2>
          <button
            className="primary"
            disabled={busy || w.saving}
            onClick={() =>
              setInvoice({
                id: uid(),
                bookId: book,
                reference: "",
                payer: "",
                issuedDate: today(),
                dueDate: today(),
                amount: "",
                status: "open",
                notes: "",
              })
            }
          >
            <Icon kind="plus" size={18} />
            Add invoice
          </button>
        </div>
        {invoice && (
          <Form
            key={invoice.id}
            kind="invoice"
            initial={invoice}
            writer={w}
            busy={busy}
            done={() => setInvoice(null)}
            cancel={() => setInvoice(null)}
          >
            {(v, set) => (
              <>
                <div className="two-col">
                  <Scalar
                    value={v}
                    set={set}
                    field="bookId"
                    label="Business"
                    options={bookOptions(state, true)}
                  />
                  <Scalar value={v} set={set} field="payer" label="Customer" />
                  <Scalar value={v} set={set} field="reference" label="Invoice reference" />
                  <Scalar
                    value={v}
                    set={set}
                    field="amount"
                    label="Invoice amount (USD)"
                    type="money"
                  />
                  <Scalar value={v} set={set} field="issuedDate" label="Issued date" type="date" />
                  <Scalar value={v} set={set} field="dueDate" label="Due date" type="date" />
                  <Scalar
                    value={v}
                    set={set}
                    field="status"
                    label="Status"
                    options={[
                      ["open", "Open"],
                      ["cancelled", "Cancelled"],
                    ]}
                  />
                  <Field label="Notes">
                    <textarea
                      rows={4}
                      maxLength={2000}
                      value={v.notes}
                      onChange={(e) => set({ ...v, notes: e.target.value })}
                    />
                  </Field>
                </div>
                <InvoiceItemComposer apply={(items) => set({ ...v, ...items })} />
              </>
            )}
          </Form>
        )}
        {!data.invoices.length && (
          <p>
            Add an invoice to track expected receipts. Record actual income in the ledger before
            linking a payment here.
          </p>
        )}
        {!!data.invoices.length && (
          <>
            <div className="invoice-filters">
              <Field label="Search invoices">
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Customer, reference or notes"
                />
              </Field>
              <Field label="Invoice status">
                <select value={status} onChange={(e) => setStatus(e.target.value)}>
                  <option value="all">All invoices</option>
                  <option value="unpaid">Unpaid</option>
                  <option value="overdue">Overdue</option>
                  <option value="due-soon">Due within 30 days</option>
                  <option value="part-paid">Part paid</option>
                  <option value="paid">Paid</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </Field>
            </div>
            <div className="recurring-results">
              <p role="status">
                {visible.length} of {review.rows.length} invoices · Unpaid first, then due date
              </p>
              {(query || status !== "all") && (
                <button
                  className="text-button"
                  onClick={() => {
                    setQuery("");
                    setStatus("all");
                  }}
                >
                  Clear invoice filters
                </button>
              )}
            </div>
          </>
        )}
        <div className="table-wrap" tabIndex={0}>
          <table className="invoice-table">
            <thead>
              <tr>
                <th>Invoice / customer</th>
                <th>Due</th>
                <th>Outstanding</th>
                <th>Status / actions</th>
              </tr>
            </thead>
            <tbody>
              {visible.map(({ invoice: i, outstanding, status: invoiceStatus, daysPastDue }) => {
                const history = balances.history(i.id);
                return (
                  <tr key={i.id}>
                    <th scope="row">
                      {i.reference}
                      <small>
                        {i.payer} · {state.books.find((b) => b.id === i.bookId)?.name}
                      </small>
                      {i.notes && <small className="invoice-notes">{i.notes}</small>}
                    </th>
                    <td>
                      {i.dueDate}
                      {daysPastDue > 0 ? (
                        <small className="invoice-past-due">
                          {daysPastDue} {daysPastDue === 1 ? "day" : "days"} past due
                        </small>
                      ) : outstanding > 0n && i.dueDate === asOf ? (
                        <small>Due today</small>
                      ) : null}
                    </td>
                    <td>
                      {money(outstanding)}
                      <small>Original {money(parseMoney(i.amount))}</small>
                      {i.status !== "cancelled" && outstanding < parseMoney(i.amount) && (
                        <small>{money(parseMoney(i.amount) - outstanding)} linked</small>
                      )}
                    </td>
                    <td>
                      <span className={`invoice-status invoice-${invoiceStatus}`}>
                        {invoiceStatusLabels[invoiceStatus]}
                      </span>
                      <div className="planning-actions">
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => setDocumentId(i.id)}
                        >
                          Print / reminder<span className="sr-only"> {i.reference}</span>
                        </button>
                        <button
                          className="text-button"
                          disabled={busy || w.saving}
                          onClick={() => setInvoice(i)}
                        >
                          Edit / cancel
                          <span className="sr-only"> {i.reference}</span>
                        </button>
                        {outstanding > 0n && (
                          <button
                            data-link-invoice={i.id}
                            className="text-button"
                            disabled={busy || w.saving}
                            onClick={(e) => {
                              linkTrigger.current = e.currentTarget;
                              setLink({
                                id: uid(),
                                invoiceId: i.id,
                                transactionId: "",
                                amount: "",
                              });
                            }}
                          >
                            Link recorded payment
                            <span className="sr-only"> {i.reference}</span>
                          </button>
                        )}
                      </div>
                      {history.length > 0 && (
                        <details className="invoice-payment-history">
                          <summary>
                            <Icon kind="chevron" size={14} />
                            Payment history
                            <span className="sr-only"> for {i.reference}</span>
                          </summary>
                          {history.map((p) => (
                            <small key={p.id}>
                              {money(parseMoney(p.amount))} · {receiptNames.get(p.transactionId)}
                              <br />
                              {!active(state, p.id)
                                ? `Link removed · ${state.voids.find((v) => v.targetId === p.id)?.reason}`
                                : active(state, p.transactionId)
                                  ? "Linked actual receipt"
                                  : "Receipt voided · balance reopened"}
                              <RouteLink
                                className="text-button receipt-source-link"
                                route={{
                                  page: "transactions",
                                  record: p.transactionId,
                                  activity: "all",
                                }}
                                navigate={props.navigate}
                              >
                                View recorded receipt
                                <span className="sr-only"> #{p.transactionId}</span>
                              </RouteLink>
                              {correct && active(state, p.id) && (
                                <button
                                  className="text-button"
                                  disabled={busy || w.saving}
                                  onClick={() => correct(p.id)}
                                >
                                  Remove payment link
                                  <span className="sr-only">
                                    {" "}
                                    for {i.reference}, {money(parseMoney(p.amount))}
                                  </span>
                                </button>
                              )}
                            </small>
                          ))}
                        </details>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!!data.invoices.length && !visible.length && (
          <div className="planning-empty">
            <h3>No matching invoices</h3>
            <p>Try a different customer, business book, or status.</p>
          </div>
        )}
      </section>
      <Section title="Processor settlements">
        <Details title="Record verified settlement">
          <p>
            Use the processor statement and bank deposit. Net = gross − refunds − fees − held +
            released. The ledger records each component; changing a financial record requires void
            and replacement.
          </p>
          <Form
            key={settlementKey}
            kind="settlement"
            initial={{
              id: settlementKey,
              bookId: book,
              date: today(),
              payer: "",
              reference: "",
              category: "",
              gross: "",
              refunds: "0",
              fees: "0",
              reserveHeld: "0",
              reserveReleased: "0",
              net: "",
              accountId: "",
              memo: "",
            }}
            writer={w}
            busy={busy}
            done={() => setSettlementKey(uid())}
          >
            {(v, set) => (
              <>
                <div className="two-col">
                  <Scalar
                    value={v}
                    set={(next) =>
                      set(next.bookId !== v.bookId ? { ...next, accountId: "" } : next)
                    }
                    field="bookId"
                    label="Business"
                    options={bookOptions(state, true)}
                  />
                  <Scalar
                    value={v}
                    set={set}
                    field="accountId"
                    label="Deposit bank"
                    options={accountOptions(state, v.bookId)}
                  />
                  <Scalar value={v} set={set} field="date" label="Deposit date" type="date" />
                  <Scalar value={v} set={set} field="payer" label="Processor / payer" />
                  <Scalar value={v} set={set} field="reference" label="Reference" optional />
                  <SuggestedField
                    label="Income category"
                    value={v.category}
                    change={(category) => set({ ...v, category })}
                    choices={categoryNames(state, "business-income")}
                    choiceLabel="Use saved income category"
                  />
                  {(
                    [
                      ["gross", "Gross"],
                      ["refunds", "Refunds"],
                      ["fees", "Fees"],
                      ["reserveHeld", "Reserve held"],
                      ["reserveReleased", "Reserve released"],
                      ["net", "Verified net deposit"],
                    ] as const
                  ).map(([field, label]) => (
                    <Scalar
                      key={field}
                      value={v}
                      set={set}
                      field={field}
                      label={`${label} (USD)`}
                      type="money"
                    />
                  ))}
                  <Scalar value={v} set={set} field="memo" label="Memo" optional />
                </div>
                <label className="portfolio-check">
                  <input type="checkbox" required /> I checked these components against the
                  processor statement and bank deposit.
                </label>
              </>
            )}
          </Form>
        </Details>
        <div className="table-wrap" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th>Settlement</th>
                <th>Gross</th>
                <th>Refunds</th>
                <th>Fees</th>
                <th>Held</th>
                <th>Released</th>
                <th>Net / status</th>
              </tr>
            </thead>
            <tbody>
              {data.settlements
                .filter((s) => !book || s.bookId === book)
                .map((s) => (
                  <tr key={s.id}>
                    <th>
                      {s.payer}
                      <small>
                        {s.date} · {s.reference} ·{" "}
                        {state.books.find((b) => b.id === s.bookId)?.name}
                      </small>
                    </th>
                    {[s.gross, s.refunds, s.fees, s.reserveHeld, s.reserveReleased, s.net].map(
                      (n, i) => (
                        <td key={i}>
                          {money(parseMoney(n))}
                          {i === 5 && (
                            <>
                              <small>Recorded ledger deposit</small>
                              <History
                                state={state}
                                id={s.id}
                                correct={correct}
                                busy={busy || w.saving}
                              />
                            </>
                          )}
                        </td>
                      ),
                    )}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        {!data.settlements.some((s) => !book || s.bookId === book) && (
          <p>
            {data.settlements.length
              ? "No settlements match the selected book."
              : "No settlements recorded. Add one when you have a verified processor payout."}
          </p>
        )}
      </Section>
    </Frame>
  );
}

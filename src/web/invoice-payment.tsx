import { useEffect, useRef } from "react";
import { money, type State } from "../shared/domain.js";
import { decimal } from "../shared/money.js";
import { invoiceOutstanding, portfolioData, type PortfolioValues } from "../shared/portfolio.js";
import {
  PortfolioForm,
  PortfolioInput,
  PortfolioScalar,
  type PortfolioWriter,
} from "./portfolio-forms.js";
import { RouteLink } from "./route-link.js";
import type { Route } from "./routes.js";
import { Icon } from "./ui.js";
import "./planning.css";
import "./portfolio.css";

type ReceiptSource = {
  id: string;
  bookId: string;
  name: string;
  available: bigint;
  kind: "income" | "settlement";
};
export function LinkReceipt({
  state,
  initial,
  sources,
  writer,
  busy,
  done,
  navigate,
}: {
  state: State;
  initial: PortfolioValues["invoice-payment"];
  sources: ReceiptSource[];
  writer: PortfolioWriter;
  busy: boolean;
  done: () => void;
  navigate: (route: Route) => void;
}) {
  const region = useRef<HTMLElement>(null);
  useEffect(() => {
    region.current?.focus({ preventScroll: true });
    region.current?.scrollIntoView({ block: "start" });
  }, []);
  const invoice = portfolioData(state).invoices.find((i) => i.id === initial.invoiceId)!;
  const outstanding = invoiceOutstanding(state, invoice.id);
  const available = sources.filter((s) => s.bookId === invoice.bookId && s.available > 0n);
  return (
    <section
      ref={region}
      className="panel receipt-link-panel"
      tabIndex={-1}
      aria-labelledby="receipt-link-title"
    >
      <div className="receipt-link-heading">
        <Icon kind="invoice" />
        <div>
          <h2 id="receipt-link-title">Link payment to {invoice.reference}</h2>
          <p>
            {invoice.payer} · {state.books.find((b) => b.id === invoice.bookId)?.name}
          </p>
        </div>
        <strong>{money(outstanding)} remaining</strong>
      </div>
      <p>
        Choose a receipt already recorded for this business. Linking it reduces the invoice balance
        without adding another deposit.
      </p>
      {available.some((s) => s.kind === "settlement") && (
        <p className="quiet">
          For settlements, the available amount is gross sales less refunds. The bank deposit can be
          smaller because of fees or reserves.
        </p>
      )}
      {!available.length && (
        <p className="planning-note">
          No unallocated receipts are available for this business. Record the income or a verified
          settlement first, then return here to link it.
        </p>
      )}
      <PortfolioForm
        key={initial.id}
        kind="invoice-payment"
        initial={initial}
        writer={writer}
        busy={busy}
        submitDisabled={!available.length}
        done={done}
        cancel={done}
        cancelLabel="Cancel linking"
      >
        {(v, set) => (
          <>
            <PortfolioInput
              label="Recorded payment"
              value={v.transactionId}
              options={available.map((s) => [
                s.id,
                `${s.name} · ${money(s.available)} unallocated`,
              ])}
              change={(id) => {
                const source = available.find((s) => s.id === id);
                set({
                  ...v,
                  transactionId: id,
                  amount: source
                    ? decimal(source.available < outstanding ? source.available : outstanding)
                    : "",
                });
              }}
            />
            {v.transactionId && (
              <div className="receipt-source-summary">
                <p>{available.find((s) => s.id === v.transactionId)?.name}</p>
                <RouteLink
                  className="text-button receipt-source-link"
                  route={{ page: "transactions", record: v.transactionId, activity: "all" }}
                  navigate={navigate}
                >
                  View receipt #{v.transactionId}
                </RouteLink>
              </div>
            )}
            <PortfolioScalar
              value={v}
              set={set}
              field="amount"
              label="Amount to link (USD)"
              type="money"
            />
            <p className="quiet">
              The suggested amount is the smaller of the remaining invoice balance and the
              unallocated receipt. Review it before linking.
            </p>
          </>
        )}
      </PortfolioForm>
    </section>
  );
}

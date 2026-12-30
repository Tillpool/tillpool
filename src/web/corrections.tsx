import { useEffect, useMemo, useRef, useState } from "react";
import { TRANSFER_LABELS, money, voidFor, type State, type Command } from "../shared/domain.js";
import { transactionRecords } from "../shared/transactions.js";
import { activeReconciliations } from "../shared/reconciliation.js";
import { RouteLink } from "./route-link.js";
import type { Route } from "./routes.js";
import { Field } from "./ui.js";
import { entryTemplate } from "../shared/everyday-entry.js";
import "./corrections.css";

export function CorrectionDetails({
  state,
  targetId,
  correct,
}: {
  state: State;
  targetId: string;
  correct: (id: string) => void;
}) {
  const record = voidFor(state, targetId);
  return record ? (
    <p className="correction-note">
      Voided · {record.reason}
      <br />
      <small>Recorded {record.recordedAt}</small>
    </p>
  ) : (
    <button className="secondary small" onClick={() => correct(targetId)}>
      Void mistaken record
    </button>
  );
}
export function VoidDialog({
  state,
  targetId,
  busy,
  error,
  cancel,
  refresh,
  submit,
  navigate,
}: {
  state: State;
  targetId: string;
  busy: boolean;
  error: string;
  cancel: () => void;
  refresh: () => Promise<void>;
  submit: (cmd: Command) => Promise<boolean>;
  navigate: (route: Route) => void;
}) {
  const [reason, setReason] = useState("");
  const [replace, setReplace] = useState(false);
  const template = entryTemplate(state, targetId);
  const recordedVoid = voidFor(state, targetId);
  const pending = useRef<Command | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const purchase = state.purchases.find((p) => p.id === targetId);
  const income = state.incomes.find((i) => i.id === targetId);
  const repayment = state.repayments.find((r) => r.id === targetId);
  const transfer = state.transfers.find((t) => t.id === targetId);
  const household = state.householdTransactions.find((t) => t.id === targetId);
  const portfolio = state.portfolioEvents.find((e) => e.id === targetId);
  const paymentLink = portfolio?.type === "invoice-payment" ? portfolio.value : undefined;
  const invoice = paymentLink
    ? [...state.portfolioEvents]
        .reverse()
        .find((e) => e.type === "invoice" && e.value.id === paymentLink.invoiceId)
    : undefined;
  const portfolioLabel = portfolio
    ? "payee" in portfolio.value
      ? portfolio.value.payee
      : "payer" in portfolio.value
        ? portfolio.value.payer
        : portfolio.type === "owner-movement"
          ? `Owner ${portfolio.value.kind}`
          : "Shared expense repayment"
    : undefined;
  const linked = state.purchases.find((p) => p.id === repayment?.purchaseId);
  const record = useMemo(
    () => transactionRecords(state).find((record) => record.id === targetId),
    [state, targetId],
  );
  const originals = state.entries.filter((entry) => entry.linkId === targetId);
  const statements = activeReconciliations(state).filter((statement) =>
    originals.some(
      (entry) =>
        statement.entryIds.includes(entry.id) &&
        entry.postings.some((p) => p.accountId === statement.accountId),
    ),
  );
  const repaymentsBlock = Boolean(purchase && BigInt(purchase.repaidCents) > 0n);
  const blocked = repaymentsBlock || statements.length > 0;
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="panel modal"
      aria-labelledby="void-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) cancel();
      }}
    >
      <h2 id="void-title">{paymentLink ? "Remove payment link" : "Void mistaken record"}</h2>
      <p>
        {paymentLink && invoice?.type === "invoice"
          ? `${invoice.value.reference} · ${invoice.value.payer}`
          : (purchase?.payee ??
            income?.payer ??
            portfolioLabel ??
            record?.description ??
            (household
              ? household.type === "income"
                ? household.payer
                : household.payee
              : undefined) ??
            (transfer ? TRANSFER_LABELS[transfer.type] : `Repayment: ${linked?.payee ?? ""}`))}
      </p>
      {record && (
        <dl className="void-record-summary">
          <div>
            <dt>Date</dt>
            <dd>{record.date}</dd>
          </div>
          <div>
            <dt>{income || record.type === "settlement" ? "Gross amount" : "Full amount"}</dt>
            <dd>{money(record.cents)}</dd>
          </div>
          <div>
            <dt>Type</dt>
            <dd>{record.label}</dd>
          </div>
          <div>
            <dt>Accounts</dt>
            <dd>
              {record.accountIds
                .flatMap((id) => {
                  const account = state.accounts.find((a) => a.id === id && a.paymentType);
                  return account
                    ? [
                        `${state.books.find((b) => b.id === account.bookId)?.name} · ${account.name}`,
                      ]
                    : [];
                })
                .join("; ") || "Outside tracked accounts"}
            </dd>
          </div>
        </dl>
      )}
      {paymentLink ? (
        <p>
          Remove this allocation from the invoice. The recorded income or settlement and bank
          balance stay the same. The original link and your reason remain in history, and its amount
          becomes available to link again.
        </p>
      ) : (
        <>
          <p>
            The original and its evidence remain in history. Reversing entries use the original
            transaction date and remove its effect from every period summary. Re-enter corrected
            details as a new record.
          </p>
          <p className="quiet">
            Use this for entry mistakes. An actual refund or returned payment needs a separate
            transaction.
          </p>
        </>
      )}
      {!recordedVoid && repaymentsBlock && (
        <p className="alert error">Void the linked repayments first, using the expense details.</p>
      )}
      {!recordedVoid && statements.length > 0 && (
        <div className="alert error correction-blockers">
          <p>
            This record is included in a completed statement. Reopen its protecting statements
            before voiding it.
          </p>
          {statements.map((statement) => (
            <RouteLink
              key={statement.id}
              route={{ page: "reconcile", account: statement.accountId }}
              navigate={navigate}
              disabled={busy}
            >
              Reconcile{" "}
              {
                state.books.find(
                  (b) => b.id === state.accounts.find((a) => a.id === statement.accountId)?.bookId,
                )?.name
              }{" "}
              · {state.accounts.find((a) => a.id === statement.accountId)?.name} · through{" "}
              {statement.through}
            </RouteLink>
          ))}
        </div>
      )}
      {!recordedVoid && error && (
        <div className="alert error" role="alert">
          {error}
          <button onClick={() => void refresh()}>Refresh records</button>
        </div>
      )}
      {recordedVoid ? (
        <>
          <div className="alert success" role="status">
            <div>
              {paymentLink ? "Payment link removed" : "Record voided"}. {recordedVoid.reason}
              <br />
              <small>Recorded {recordedVoid.recordedAt}</small>
            </div>
          </div>
          <div className="form-footer">
            <button className="secondary" disabled={busy} onClick={cancel}>
              Close
            </button>
            {template && (
              <button
                className="primary"
                disabled={busy}
                onClick={() =>
                  navigate({ page: template.kind, book: template.bookId, replaceEntry: targetId })
                }
              >
                Prepare corrected entry
              </button>
            )}
          </div>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (busy || blocked || voidFor(state, targetId)) return;
            pending.current ??= {
              id: crypto.randomUUID(),
              expectedRevision: state.revision,
              type: "void",
              payload: { targetId, reason, recordedAt: new Date().toISOString() },
            };
            void submit({ ...pending.current, expectedRevision: state.revision }).then((ok) => {
              if (ok && replace && template)
                navigate({ page: template.kind, book: template.bookId, replaceEntry: targetId });
            });
          }}
        >
          <fieldset disabled={busy}>
            {!blocked && (
              <>
                {template && (
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={replace}
                      onChange={(e) => setReplace(e.target.checked)}
                    />{" "}
                    Prepare a corrected entry after voiding
                  </label>
                )}
                <div
                  className="quick-choices correction-reasons"
                  role="group"
                  aria-label={paymentLink ? "Common link corrections" : "Common correction reasons"}
                >
                  {(paymentLink
                    ? ["Linked to the wrong invoice", "Incorrect allocation amount"]
                    : ["Duplicate entry", "Test entry", "Incorrect details"]
                  ).map((value) => (
                    <button
                      type="button"
                      key={value}
                      aria-pressed={reason === value}
                      onClick={() => {
                        pending.current = null;
                        setReason(value);
                      }}
                    >
                      {value}
                    </button>
                  ))}
                </div>
                <Field label="Correction reason (choose above or write your own)">
                  <textarea
                    required
                    maxLength={500}
                    value={reason}
                    onChange={(e) => {
                      pending.current = null;
                      setReason(e.target.value);
                    }}
                  />
                </Field>
              </>
            )}
            <div className="form-footer">
              <button type="button" className="text-button" disabled={busy} onClick={cancel}>
                Cancel
              </button>
              <button
                className="primary"
                disabled={busy || blocked || Boolean(voidFor(state, targetId))}
              >
                {paymentLink ? "Remove payment link" : "Void record"}
              </button>
            </div>
          </fieldset>
        </form>
      )}
    </dialog>
  );
}

import { useEffect, useRef, useState } from "react";
import {
  decimal,
  money,
  purchaseOutstanding,
  type Command,
  type Purchase,
  type State,
} from "../shared/domain.js";
import { paymentAccounts } from "../shared/accounts.js";
import { accountLabel } from "./transfers.js";
import { Field, Icon, today } from "./ui.js";

export function RepaymentForm({
  purchase,
  state,
  busy,
  cancel,
  submit,
  error,
  refresh,
}: {
  purchase: Purchase;
  state: State;
  busy: boolean;
  cancel: () => void;
  submit: (cmd: Command) => Promise<boolean>;
  error: string;
  refresh: () => Promise<void>;
}) {
  const outstanding = purchaseOutstanding(state, purchase);
  const [amount, setAmount] = useState(decimal(outstanding)),
    [date, setDate] = useState(today()),
    [destination, setDestination] = useState("household.bank"),
    [source, setSource] = useState(`${purchase.bookId}.bank`);
  const pending = useRef<Command | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) cancel();
      }}
      aria-labelledby="repay-title"
      className="panel modal"
    >
      <h2 id="repay-title">Record repayment</h2>
      <p>
        {purchase.payee} · {money(outstanding)} outstanding
      </p>
      {error && (
        <div className="alert error" role="alert">
          {error}
          <button type="button" onClick={() => void refresh()}>
            Refresh records
          </button>
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          pending.current ??= {
            id: crypto.randomUUID(),
            expectedRevision: state.revision,
            type: "repayment",
            payload: {
              purchaseId: purchase.id,
              date,
              amount,
              destinationAccountId: destination,
              sourceAccountId: source,
            },
          };
          void submit({ ...pending.current, expectedRevision: state.revision });
        }}
      >
        <fieldset disabled={busy}>
          <Field label="Repayment amount (USD)">
            <input
              inputMode="decimal"
              value={amount}
              onChange={(e) => {
                pending.current = null;
                setAmount(e.target.value);
              }}
              required
              autoFocus
            />
          </Field>
          <Field label="Repayment date">
            <input
              type="date"
              value={date}
              min={purchase.date}
              onChange={(e) => {
                pending.current = null;
                setDate(e.target.value);
              }}
              required
            />
          </Field>
          <Field label="Repayment from">
            <select
              value={source}
              onChange={(e) => {
                pending.current = null;
                setSource(e.target.value);
              }}
            >
              {paymentAccounts(state, purchase.bookId, "bank").map((a) => (
                <option key={a.id} value={a.id}>
                  {accountLabel(state, a.id)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Returned to">
            <select
              value={destination}
              onChange={(e) => {
                pending.current = null;
                setDestination(e.target.value);
              }}
            >
              {paymentAccounts(state, "household").map((a) => (
                <option key={a.id} value={a.id}>
                  {accountLabel(state, a.id)}
                </option>
              ))}
            </select>
          </Field>
          <p className="quiet">This records a repayment you have already made.</p>
          <div className="form-footer">
            <button className="text-button" type="button" onClick={cancel} disabled={busy}>
              Cancel
            </button>
            <button className="primary" disabled={busy}>
              Save repayment <Icon kind="check" />
            </button>
          </div>
        </fieldset>
      </form>
    </dialog>
  );
}

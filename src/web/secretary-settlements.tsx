import { useRef, useState } from "react";
import { money, parseMoney, type State } from "../shared/domain.js";
import {
  secretarySettlementCommand,
  type SecretarySettlement,
  type SecretarySettlementContext,
} from "../shared/secretary-settlements.js";
import { Field, type Submission } from "./ui.js";
import { LinkReceipt } from "./invoice-payment.js";
import { usePortfolioSubmit } from "./portfolio-forms.js";
import { RouteLink } from "./route-link.js";
import type { Route } from "./routes.js";

export function SecretarySettlementForm(props: {
  state: State;
  busy: boolean;
  submit: (command: Submission) => Promise<boolean>;
  prepared: SecretarySettlement;
  operationId: string;
  context: SecretarySettlementContext;
  navigate: (route: Route) => void;
  done: () => void;
}) {
  const writer = usePortfolioSubmit(props);
  if (props.prepared.kind === "invoice-payment")
    return (
      <>
        <p role="status">{writer.message}</p>
        <LinkReceipt
          {...props}
          initial={{
            id: props.operationId,
            invoiceId: props.prepared.payload.invoiceId,
            transactionId: props.prepared.payload.transactionId,
            amount: props.prepared.payload.amount,
          }}
          writer={writer}
          sources={props.context.receipts.map((r) => ({
            id: r.id,
            bookId: r.bookId,
            name: `${r.date} · ${r.label}`,
            kind: r.kind,
            available: parseMoney(r.available),
          }))}
        />
      </>
    );
  return <ReimbursementForm {...props} prepared={props.prepared} />;
}
function ReimbursementForm({
  prepared,
  state,
  context,
  operationId,
  busy,
  submit,
  done,
  navigate,
}: {
  prepared: Extract<SecretarySettlement, { kind: "reimbursement" }>;
  state: State;
  context: SecretarySettlementContext;
  operationId: string;
  busy: boolean;
  submit: (command: Submission) => Promise<boolean>;
  done: () => void;
  navigate: (route: Route) => void;
}) {
  const [draft, setDraft] = useState(prepared.payload),
    [message, setMessage] = useState(""),
    [saving, setSaving] = useState(false),
    locked = useRef(false);
  const target = context.reimbursements.find(
    (r) => r.targetId === draft.targetId && r.type === draft.type && r.bookId === draft.bookId,
  )!;
  const accounts = (bookId: string, bankOnly: boolean) =>
    state.accounts.filter(
      (a) => a.bookId === bookId && a.paymentType && (!bankOnly || a.paymentType === "bank"),
    );
  return (
    <section className="panel panel-body">
      <p>
        {target.label} · {money(parseMoney(target.remaining))} outstanding
      </p>
      <p className="quiet">
        Record a repayment you have already made. This clears the selected obligation without
        recording another expense.
      </p>
      <RouteLink
        route={{ page: "transactions", record: target.targetId, activity: "all" }}
        navigate={navigate}
      >
        View source transaction and evidence
      </RouteLink>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (locked.current || busy) return;
          locked.current = true;
          setSaving(true);
          setMessage("");
          try {
            if (
              await submit(
                secretarySettlementCommand(
                  { ...prepared, payload: draft },
                  operationId,
                  state.revision,
                ),
              )
            )
              done();
            else setMessage("Could not save. Your draft is kept; retry when ready.");
          } catch (error) {
            setMessage(
              error instanceof Error ? error.message : "Could not save. Your draft is kept.",
            );
          } finally {
            locked.current = false;
            setSaving(false);
          }
        }}
      >
        <p role="status">{message}</p>
        <fieldset disabled={busy || saving}>
          <div className="form-grid">
            <Field label="Repayment date">
              <input
                required
                type="date"
                min={target.date}
                value={draft.date}
                onChange={(e) => setDraft({ ...draft, date: e.target.value })}
              />
            </Field>
            <Field label="Repayment amount (USD)">
              <input
                required
                inputMode="decimal"
                value={draft.amount}
                onChange={(e) => setDraft({ ...draft, amount: e.target.value })}
              />
            </Field>
            <Field label="Repayment from">
              <select
                value={draft.fromAccountId}
                onChange={(e) => setDraft({ ...draft, fromAccountId: e.target.value })}
              >
                {accounts(target.fromBookId, true).map((a) => (
                  <option key={a.id} value={a.id}>
                    {state.books.find((b) => b.id === a.bookId)?.name} · {a.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Returned to">
              <select
                value={draft.toAccountId}
                onChange={(e) => setDraft({ ...draft, toAccountId: e.target.value })}
              >
                {accounts(target.toBookId, draft.type !== "purchase").map((a) => (
                  <option key={a.id} value={a.id}>
                    {state.books.find((b) => b.id === a.bookId)?.name} · {a.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          {draft.type !== "purchase" && (
            <Field label="Repayment note">
              <input
                maxLength={200}
                value={draft.memo}
                onChange={(e) => setDraft({ ...draft, memo: e.target.value })}
              />
            </Field>
          )}
          <div className="form-footer">
            <button className="secondary" type="button" onClick={done}>
              Cancel
            </button>
            <button className="primary">Save repayment</button>
          </div>
        </fieldset>
      </form>
    </section>
  );
}

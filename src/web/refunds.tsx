import { useFinanceSubmit } from "./finance-submit.js";
import { useMemo, useState } from "react";
import { money, decimal, parseMoney, type State } from "../shared/domain.js";
import { paymentAccounts } from "../shared/accounts.js";
import {
  returnSources,
  refunds,
  returnedAmount,
  refundOwed,
  returnAllocationLabel,
  type Refund,
} from "../shared/returns-finance.js";
import { PageTitle, Field, Icon, today, type Submission } from "./ui.js";
import { RouteLink } from "./route-link.js";
import type { Route } from "./routes.js";
export function RefundsPage({
  state,
  busy,
  submit,
  navigate,
  route,
}: {
  state: State;
  busy: boolean;
  submit: (command: Submission) => Promise<boolean>;
  navigate: (route: Route) => void;
  route: Route;
}) {
  const sources = useMemo(() => returnSources(state), [state]);
  const sourceById = useMemo(() => new Map(sources.map((s) => [s.id, s])), [sources]);
  const voidedIds = useMemo(() => new Set(state.voids.map((v) => v.targetId)), [state.voids]);
  const [search, setSearch] = useState("");
  const routeSelected = route.record ?? "";
  const [selection, setSelection] = useState({ routeSelected, value: routeSelected });
  const selected = selection.routeSelected === routeSelected ? selection.value : routeSelected;
  const setSelected = (value: string) => setSelection({ routeSelected, value });
  const source = sourceById.get(selected);
  const active = !!source && !voidedIds.has(source.id),
    remaining = source ? source.total - returnedAmount(state, source.id) : 0n;
  const matches = useMemo(() => {
    const needle = search.toLowerCase();
    const order = new Map(sources.map((s, i) => [s.id, i]));
    return sources
      .filter(
        (s) =>
          !voidedIds.has(s.id) && `${s.label} ${s.date} ${s.id}`.toLowerCase().includes(needle),
      )
      .sort((a, b) => b.date.localeCompare(a.date) || order.get(b.id)! - order.get(a.id)!);
  }, [sources, voidedIds, search]);
  const allRefunds = useMemo(() => refunds(state), [state]);
  const visibleRefunds = useMemo(
    () => allRefunds.filter((r) => !selected || r.targetId === selected).reverse(),
    [allRefunds, selected],
  );
  return (
    <div className="finance-page">
      <div className="page-heading">
        <PageTitle page="refunds">Refunds & returns</PageTitle>
        <p className="page-subtitle">
          Record money returned after a real purchase, or money repaid to a customer. The original
          transaction stays in the history.
        </p>
      </div>
      <section className="panel">
        <div className="panel-heading">
          <h2>Choose the original transaction</h2>
        </div>
        <div className="panel-body">
          <Field label="Find a payee, payer, date or record ID">
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} />
          </Field>
          <Field label="Original expense or income">
            <select
              value={selected}
              onChange={(e) => {
                setSelected(e.target.value);
                navigate({ page: "refunds", record: e.target.value || undefined });
              }}
            >
              <option value="">Choose a transaction</option>
              {selected && !source && (
                <option value={selected}>Unavailable transaction · {selected}</option>
              )}
              {source && !matches.slice(0, 100).some((s) => s.id === selected) && (
                <option value={source.id}>
                  {source.date} · {source.label} · {money(source.total)}
                </option>
              )}
              {matches.slice(0, 100).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.date} · {s.label} · {money(s.total)} · {s.id.slice(0, 8)}
                </option>
              ))}
            </select>
          </Field>
          {selected && !source && (
            <p className="notice" role="alert">
              This original transaction is unavailable or does not support returns. Choose an
              eligible expense or income above, or{" "}
              <RouteLink
                route={{ page: "transactions", record: selected, activity: "all" }}
                navigate={navigate}
              >
                inspect the linked record
              </RouteLink>
              .
            </p>
          )}
          {!sources.length && (
            <p className="empty-state">
              No eligible expenses or income yet. Record an original payment before adding a return.
            </p>
          )}
          {matches.length > 100 && (
            <p className="muted">
              Showing 100 of {matches.length}. Narrow the search to find another transaction.
            </p>
          )}
          {source && (
            <div className="finance-page">
              <p>
                {source.direction === "expense"
                  ? "Unreturned expense"
                  : "Receipt remaining before returns"}
                : <strong>{money(remaining)}</strong>
              </p>
              <RouteLink
                route={{ page: "transactions", record: source.id, activity: "all" }}
                navigate={navigate}
              >
                View original transaction and evidence
              </RouteLink>
              {active && remaining > 0n ? (
                <ReturnForm
                  key={source.id}
                  {...{ state, busy, submit }}
                  targetId={source.id}
                  accountId={source.accountId}
                  bookId={source.payerBookId}
                  income={source.direction === "income"}
                  remaining={remaining}
                />
              ) : (
                <p className="notice">
                  {active
                    ? "The original amount has been fully returned."
                    : "This original record has been voided."}
                </p>
              )}
            </div>
          )}
        </div>
      </section>
      <section className="panel">
        <div className="panel-heading">
          <h2>Return history</h2>
        </div>
        <div className="panel-body">
          {visibleRefunds.map((r) => {
            const original = sourceById.get(r.targetId)!,
              voided = voidedIds.has(r.id);
            return (
              <article key={r.id} className="review-card">
                <h3>
                  {r.date} · {original.label} · {money(parseMoney(r.amount))}
                  {voided ? " · Voided" : ""}
                </h3>
                <p>{r.reason}</p>
                <p className="muted">Allocated return: {returnAllocationLabel(state, r)}</p>
                <RouteLink
                  route={{ page: "transactions", record: r.id, activity: "all" }}
                  navigate={navigate}
                >
                  View return
                </RouteLink>
                {!voided &&
                  original.shares
                    .filter(
                      (s) =>
                        s.bookId !== original.payerBookId && refundOwed(state, r.id, s.bookId) > 0n,
                    )
                    .map((s) => (
                      <RefundShare
                        key={s.bookId}
                        {...{ state, busy, submit }}
                        refundId={r.id}
                        bookId={s.bookId}
                        payerBookId={original.payerBookId}
                      />
                    ))}
              </article>
            );
          })}
          {!visibleRefunds.length && (
            <p className="empty-state">
              No returns recorded for {selected ? "this transaction" : "this workspace"}.
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
export function ReturnForm({
  state,
  busy,
  submit,
  targetId,
  accountId,
  bookId,
  income,
  remaining,
  preset,
  done,
}: {
  state: State;
  busy: boolean;
  submit: (command: Submission) => Promise<boolean>;
  targetId: string;
  accountId: string;
  bookId: string;
  income: boolean;
  remaining: bigint;
  preset?: Omit<Refund, "id">;
  done?: () => void;
}) {
  const writer = useFinanceSubmit(state, submit);
  const [date, setDate] = useState(preset?.date ?? today()),
    [amount, setAmount] = useState(preset?.amount ?? ""),
    [account, setAccount] = useState(preset?.accountId ?? accountId),
    [reason, setReason] = useState(preset?.reason ?? "");
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (await writer.save("refund", { targetId, date, amount, accountId: account, reason })) {
          setAmount("");
          setReason("");
          done?.();
        }
      }}
    >
      <p role="status">{writer.message}</p>
      <fieldset disabled={busy}>
        <div className="form-grid">
          <Field label="Return date">
            <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="Amount returned (USD)">
            <input
              required
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Field>
          <Field label={income ? "Paid from" : "Returned to"}>
            <select value={account} onChange={(e) => setAccount(e.target.value)}>
              {paymentAccounts(state, bookId, income ? "bank" : undefined).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <button type="button" className="secondary" onClick={() => setAmount(decimal(remaining))}>
          Use remaining {money(remaining)}
        </button>
        <Field label="Return or chargeback reason">
          <input
            required
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <p className="muted">
          Shared and mixed-use returns follow the original allocation, with every cent accounted
          for. Any reimbursed share is tracked as money owed back to its book. Original payment fees
          remain recorded.
        </p>
        <div className="form-footer">
          <button className="primary">
            <Icon kind="return" />
            Record return
          </button>
        </div>
      </fieldset>
    </form>
  );
}
function RefundShare({
  state,
  busy,
  submit,
  refundId,
  bookId,
  payerBookId,
}: {
  state: State;
  busy: boolean;
  submit: (command: Submission) => Promise<boolean>;
  refundId: string;
  bookId: string;
  payerBookId: string;
}) {
  const writer = useFinanceSubmit(state, submit);
  const owed = refundOwed(state, refundId, bookId),
    owedText = decimal(owed),
    [amountDraft, setAmountDraft] = useState({ base: owedText, value: owedText }),
    amount = amountDraft.base === owedText ? amountDraft.value : owedText,
    setAmount = (value: string) => setAmountDraft({ base: owedText, value }),
    [date, setDate] = useState(today()),
    [from, setFrom] = useState(paymentAccounts(state, payerBookId, "bank")[0]?.id ?? ""),
    [to, setTo] = useState(paymentAccounts(state, bookId, "bank")[0]?.id ?? "");
  return (
    <details>
      <summary>
        Repay returned share to {state.books.find((b) => b.id === bookId)?.name}: {money(owed)} owed
      </summary>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          await writer.save("refund-payment", {
            refundId,
            bookId,
            date,
            amount,
            fromAccountId: from,
            toAccountId: to,
            memo: "Returned expense share",
          });
        }}
      >
        <p role="status">{writer.message}</p>
        <fieldset disabled={busy}>
          <div className="form-grid">
            <Field label="Payment date">
              <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
            <Field label="Repayment amount (USD)">
              <input
                inputMode="decimal"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </Field>
            <Field label="From bank account">
              <select value={from} onChange={(e) => setFrom(e.target.value)}>
                {paymentAccounts(state, payerBookId, "bank").map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="To bank account">
              <select value={to} onChange={(e) => setTo(e.target.value)}>
                {paymentAccounts(state, bookId, "bank").map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <button className="secondary">Record share repayment</button>
        </fieldset>
      </form>
    </details>
  );
}

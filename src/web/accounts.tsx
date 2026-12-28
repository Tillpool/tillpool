import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  accountBalances,
  decimal,
  money,
  type Account,
  type BookId,
  type Command,
  type State,
} from "../shared/domain.js";
import { openingFor, paymentAccounts, paymentType, type PaymentType } from "../shared/accounts.js";
import { activeReconciliations } from "../shared/reconciliation.js";
import { PageTitle, Field, Icon, type Submission } from "./ui.js";
import { RouteLink } from "./route-link.js";
import type { Route } from "./routes.js";
import { canonical } from "../shared/validation.js";
import "./accounts.css";

export function AccountsPage({
  state,
  busy,
  submit,
  browse,
}: {
  state: State;
  busy: boolean;
  submit: (cmd: Submission) => Promise<boolean>;
  browse: (route: Route) => void;
}) {
  const [create, setCreate] = useState(false),
    [edit, setEdit] = useState<{ accountId: string; type: "rename" | "opening" } | null>(null);
  const editor = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    const open = create || !!edit;
    if (open) {
      wasOpen.current = true;
      editor.current?.scrollIntoView({ block: "start", behavior: "smooth" });
      if (editor.current && !editor.current.contains(document.activeElement))
        editor.current.focus({ preventScroll: true });
    } else if (wasOpen.current) {
      wasOpen.current = false;
      trigger.current?.focus();
    }
  }, [create, edit]);
  const accountSummary = useMemo(() => {
    const allPayment = paymentAccounts(state);
    const balances = accountBalances(
      state,
      allPayment.map((a) => a.id),
    );
    const latestReconciliation = new Map<string, string>();
    for (const r of activeReconciliations(state)) latestReconciliation.set(r.accountId, r.through);
    const openings = new Map(allPayment.map((a) => [a.id, openingFor(state, a)]));
    const byBook = new Map<string, Account[]>();
    for (const a of allPayment) {
      let list = byBook.get(a.bookId);
      if (!list) {
        list = [];
        byBook.set(a.bookId, list);
      }
      list.push(a);
    }
    return { balances, latestReconciliation, openings, byBook };
  }, [state]);
  return (
    <>
      <div className="page-heading heading-row">
        <div>
          <PageTitle page="accounts">Accounts</PageTitle>
          <p className="page-subtitle">
            Balances, statements and the money moving between your accounts.
          </p>
        </div>
        <div className="heading-actions">
          <RouteLink className="secondary" route={{ page: "wealth" }} navigate={browse}>
            <Icon kind="wealth" />
            Household debts & net worth
          </RouteLink>
          <button
            className="primary"
            disabled={busy}
            onClick={(e) => {
              trigger.current = e.currentTarget;
              setCreate(true);
              setEdit(null);
            }}
          >
            <Icon kind="plus" />
            Add account
          </button>
        </div>
      </div>
      <div ref={editor} tabIndex={-1} className="account-editor">
        {create && (
          <CreateAccountForm
            state={state}
            busy={busy}
            submit={submit}
            done={() => setCreate(false)}
          />
        )}
        {edit && (
          <EditAccountForm
            key={`${edit.accountId}:${edit.type}`}
            state={state}
            account={state.accounts.find((a) => a.id === edit.accountId)!}
            type={edit.type}
            busy={busy}
            submit={submit}
            done={() => setEdit(null)}
          />
        )}
      </div>
      {state.books.map((book) => (
        <section className="ledger-section" key={book.id}>
          <div className="section-header">
            <h2>{book.name}</h2>
            <span>Recorded balances through latest entry · USD</span>
          </div>
          <div className="account-list">
            {(accountSummary.byBook.get(book.id) ?? []).map((a) => {
              const opening = accountSummary.openings.get(a.id)!,
                latestThrough = accountSummary.latestReconciliation.get(a.id),
                balance = accountSummary.balances.get(a.id) ?? 0n,
                card = paymentType(a) === "card";
              return (
                <article className="account-card" key={a.id}>
                  <div className="account-card-summary">
                    <div className="account-card-identity">
                      <span className="account-type-icon">
                        <Icon kind={card ? "credit-card" : "accounts"} size={20} />
                      </span>
                      <div>
                        <h3>{a.name}</h3>
                        <p>{card ? "Credit card" : "Bank account"}</p>
                      </div>
                    </div>
                    <div className="account-card-balance">
                      <small>
                        {card ? (balance < 0n ? "Card credit" : "Card debt") : "Balance"}
                      </small>
                      <strong>{money(card && balance < 0n ? -balance : balance)}</strong>
                    </div>
                    <div className="account-statement">
                      <small>Reconciled through</small>
                      <span>{latestThrough ?? "No statement yet"}</span>
                    </div>
                    <RouteLink
                      className="secondary"
                      disabled={busy}
                      route={{ page: "transactions", account: a.id }}
                      navigate={browse}
                    >
                      Transactions
                      <span className="sr-only">
                        {" "}
                        {book.name} · {a.name}
                      </span>
                      <Icon kind="arrow" size={16} />
                    </RouteLink>
                  </div>
                  <details className="account-card-details">
                    <summary>
                      Manage account<span className="sr-only"> {a.name}</span>
                    </summary>
                    <div className="account-card-management">
                      <p>
                        Opening balance <strong>{money(opening.cents)}</strong> on{" "}
                        <strong>{opening.date}</strong>
                      </p>
                      <div className="row-actions">
                        <RouteLink
                          className="secondary small"
                          disabled={busy}
                          route={{
                            page: "transfer",
                            book: book.id,
                            account: a.id,
                            movement: card ? "card-payment" : "bank-transfer",
                          }}
                          navigate={browse}
                        >
                          <Icon kind="transfer" size={16} />
                          {card ? "Pay card" : "Move money"}
                          <span className="sr-only">
                            {" "}
                            {book.name} · {a.name}
                          </span>
                        </RouteLink>
                        <RouteLink
                          className="secondary small"
                          disabled={busy}
                          route={{ page: "reconcile", account: a.id }}
                          navigate={browse}
                        >
                          <Icon kind="reconcile" size={16} />
                          Reconcile
                          <span className="sr-only">
                            {" "}
                            {book.name} · {a.name}
                          </span>
                        </RouteLink>
                        <button
                          className="secondary small"
                          disabled={busy}
                          onClick={(e) => {
                            trigger.current = e.currentTarget;
                            setCreate(false);
                            setEdit({ accountId: a.id, type: "rename" });
                          }}
                        >
                          Rename<span className="sr-only"> {a.name}</span>
                        </button>
                        <button
                          className="secondary small"
                          disabled={busy}
                          onClick={(e) => {
                            trigger.current = e.currentTarget;
                            setCreate(false);
                            setEdit({ accountId: a.id, type: "opening" });
                          }}
                        >
                          Correct opening<span className="sr-only"> {a.name}</span>
                        </button>
                      </div>
                    </div>
                  </details>
                </article>
              );
            })}
          </div>
          <details className="account-history">
            <summary>Account change history</summary>
            {state.accountChanges.filter(
              (c) => state.accounts.find((a) => a.id === c.accountId)?.bookId === book.id,
            ).length === 0 ? (
              <p className="quiet">No changes after workspace creation.</p>
            ) : (
              <ol>
                {state.accountChanges
                  .filter(
                    (c) => state.accounts.find((a) => a.id === c.accountId)?.bookId === book.id,
                  )
                  .map((c) => (
                    <li key={c.id}>
                      <strong>
                        {state.accounts.find((a) => a.id === c.accountId)?.name} ·{" "}
                        {c.type === "create"
                          ? "Created"
                          : c.type === "rename"
                            ? "Renamed"
                            : "Opening corrected"}
                      </strong>
                      <p>
                        {c.type === "create"
                          ? `${c.openingDate} · ${money(c.openingCents)}`
                          : c.type === "rename"
                            ? `${c.beforeName} → ${c.name}`
                            : `${c.beforeDate} · ${money(c.beforeCents)} → ${c.date} · ${money(c.cents)}`}
                      </p>
                      {c.type === "opening" && <p>{c.reason}</p>}
                      <small>Recorded {c.recordedAt}</small>
                    </li>
                  ))}
              </ol>
            )}
          </details>
        </section>
      ))}
    </>
  );
}
function CreateAccountForm({
  state,
  busy,
  submit,
  done,
}: {
  state: State;
  busy: boolean;
  submit: (cmd: Submission) => Promise<boolean>;
  done: () => void;
}) {
  const [draft, setDraft] = useState({
    bookId: "household" as BookId,
    name: "",
    paymentType: "bank" as PaymentType,
    openingDate: state.openingDate,
    openingBalance: "0.00",
  });
  const pending = useRef<Command | null>(null);
  const change = (key: keyof typeof draft, value: string) => {
    pending.current = null;
    setDraft({ ...draft, [key]: value });
  };
  async function post(e: FormEvent) {
    e.preventDefault();
    pending.current ??= {
      id: crypto.randomUUID(),
      expectedRevision: state.revision,
      type: "account-create",
      payload: { ...draft, recordedAt: new Date().toISOString() },
    };
    if (await submit({ ...pending.current, expectedRevision: state.revision })) done();
  }
  return (
    <form className="panel account-editor" onSubmit={(e) => void post(e)}>
      <fieldset disabled={busy}>
        <h2>Add bank or credit-card account</h2>
        <div className="two-col">
          <Field label="Book">
            <select value={draft.bookId} onChange={(e) => change("bookId", e.target.value)}>
              {state.books.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Account type">
            <select
              value={draft.paymentType}
              onChange={(e) => change("paymentType", e.target.value)}
            >
              <option value="bank">Bank account</option>
              <option value="card">Credit card</option>
            </select>
          </Field>
        </div>
        <Field label="Account name">
          <input
            autoFocus
            required
            maxLength={100}
            value={draft.name}
            onChange={(e) => change("name", e.target.value)}
          />
        </Field>
        <div className="two-col">
          <Field label="Opening balance date">
            <input
              type="date"
              required
              value={draft.openingDate}
              onChange={(e) => change("openingDate", e.target.value)}
            />
          </Field>
          <Field label="Opening balance (USD)">
            <input
              inputMode="decimal"
              required
              value={draft.openingBalance}
              onChange={(e) => change("openingBalance", e.target.value)}
            />
          </Field>
        </div>
        <p className="quiet">
          Use the balance before your first tracked activity. Positive card balances mean debt;
          negative card balances mean a credit. Negative bank balances mean an overdraft.
        </p>
        <div className="form-footer">
          <button type="button" className="text-button" onClick={done}>
            Cancel
          </button>
          <button className="primary">Add account</button>
        </div>
      </fieldset>
    </form>
  );
}
function EditAccountForm({
  state,
  account,
  type,
  busy,
  submit,
  done,
}: {
  state: State;
  account: Account;
  type: "rename" | "opening";
  busy: boolean;
  submit: (cmd: Submission) => Promise<boolean>;
  done: () => void;
}) {
  const opening = openingFor(state, account),
    blocked = type === "opening" && activeReconciliations(state, account.id).length > 0;
  const [draft, setDraft] = useState({
    name: account.name,
    date: opening.date,
    balance: decimal(opening.cents),
    reason: "",
  });
  const pending = useRef<Command | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const current = type === "rename" ? account.name : canonical(opening);
  const [original] = useState(current);
  const alreadySaved = !!pendingId && state.operations.some((o) => o.id === pendingId);
  const stale = current !== original && !alreadySaved;
  const change = (key: keyof typeof draft, value: string) => {
    pending.current = null;
    setPendingId(null);
    setDraft({ ...draft, [key]: value });
  };
  async function post(e: FormEvent) {
    e.preventDefault();
    if (stale || blocked) return;
    pending.current ??= {
      id: crypto.randomUUID(),
      expectedRevision: state.revision,
      ...(type === "rename"
        ? {
            type: "account-rename" as const,
            payload: {
              accountId: account.id,
              name: draft.name,
              recordedAt: new Date().toISOString(),
            },
          }
        : {
            type: "account-opening" as const,
            payload: {
              accountId: account.id,
              date: draft.date,
              balance: draft.balance,
              reason: draft.reason,
              recordedAt: new Date().toISOString(),
            },
          }),
    };
    setPendingId(pending.current.id);
    if (await submit({ ...pending.current, expectedRevision: state.revision })) done();
  }
  return (
    <form className="panel account-editor" onSubmit={(e) => void post(e)}>
      <fieldset disabled={busy}>
        <h2>
          {type === "rename" ? "Rename" : "Correct opening"} · {account.name}
        </h2>
        {stale && (
          <p className="alert error" role="alert">
            This account’s {type === "rename" ? "name" : "opening balance"} changed while you were
            editing. Your draft is still shown. Cancel and reopen the editor to review the current
            values.
          </p>
        )}
        {type === "rename" ? (
          <Field label="Account name">
            <input
              autoFocus
              required
              maxLength={100}
              value={draft.name}
              onChange={(e) => change("name", e.target.value)}
            />
          </Field>
        ) : (
          <>
            {blocked && (
              <p className="alert error">
                This account has completed statements. Reopen them, latest first, in Reconcile
                before changing its opening balance.
              </p>
            )}
            <div className="two-col">
              <Field label="Opening balance date">
                <input
                  type="date"
                  required
                  value={draft.date}
                  onChange={(e) => change("date", e.target.value)}
                />
              </Field>
              <Field label="Opening balance (USD)">
                <input
                  inputMode="decimal"
                  required
                  value={draft.balance}
                  onChange={(e) => change("balance", e.target.value)}
                />
              </Field>
            </div>
            <Field label="Correction reason">
              <textarea
                autoFocus
                required
                maxLength={500}
                value={draft.reason}
                onChange={(e) => change("reason", e.target.value)}
              />
            </Field>
            <p className="quiet">
              The original opening and prior corrections remain in history. This corrects the
              starting balance; record later money movements as transactions.
            </p>
          </>
        )}
        <div className="form-footer">
          <button type="button" className="text-button" onClick={done}>
            Cancel
          </button>
          <button className="primary" disabled={blocked || stale}>
            {type === "rename" ? "Save name" : "Save opening correction"}
          </button>
        </div>
      </fieldset>
    </form>
  );
}

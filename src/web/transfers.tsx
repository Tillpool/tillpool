import type { BusinessId } from "./preferences.js";
import { useRef, useState, type FormEvent } from "react";
import {
  accountBalance,
  decimal,
  money,
  parseMoney,
  transferAccounts,
  TRANSFER_TYPES,
  TRANSFER_LABELS,
  voidFor,
  type Command,
  type State,
  type Transfer,
  type TransferType,
} from "../shared/domain.js";
import { ImportEvidence } from "./import-evidence.js";
import { CorrectionDetails } from "./corrections.js";
import { paymentAccounts } from "../shared/accounts.js";
import { PageTitle, Field, Icon, today, type Submission } from "./ui.js";
import { RouteLink } from "./route-link.js";
import type { Route } from "./routes.js";

export function accountLabel(state: State, id: string): string {
  const account = state.accounts.find((a) => a.id === id)!;
  return `${state.books.find((b) => b.id === account.bookId)!.name} · ${account.name}`;
}

export function TransferForm({
  preset,
  defaultBusiness,
  route: location,
  navigate,
  state,
  busy,
  submit,
  done,
}: {
  preset?: Extract<Command, { type: "transfer" }>["payload"];
  defaultBusiness: BusinessId;
  route: Route;
  navigate: (route: Route, replace?: boolean) => void;
  state: State;
  busy: boolean;
  submit: (command: Submission) => Promise<boolean>;
  done: () => void;
}) {
  const businesses = state.books.filter((b) => b.kind === "business");
  const ownerMovement = location.movement?.startsWith("owner-");
  const books = ownerMovement ? businesses : state.books;
  const unavailableBook = !!location.book && !books.some((b) => b.id === location.book);
  const linkedAccount = paymentAccounts(state).find(
    (a) =>
      a.id === location.account &&
      (!location.book || a.bookId === location.book) &&
      (!location.movement ||
        (location.movement === "card-payment" && a.paymentType === "card") ||
        (location.movement === "bank-transfer" && a.paymentType === "bank")),
  );
  const preferredBusiness = businesses.find((b) => b.id === defaultBusiness) ?? businesses[0];
  const [draft, setDraft] = useState(() => {
    if (preset)
      return { ...preset, fromAccountId: preset.fromAccountId!, toAccountId: preset.toAccountId! };
    let bookId =
      linkedAccount?.bookId ??
      state.books.find((b) => b.id === location.book)?.id ??
      preferredBusiness?.id ??
      "household";
    let type: TransferType =
      location.movement ??
      (linkedAccount
        ? linkedAccount.paymentType === "card"
          ? "card-payment"
          : "bank-transfer"
        : bookId === "household"
          ? "card-payment"
          : "owner-funding");
    if (["owner-funding", "owner-withdrawal"].includes(type) && bookId === "household") {
      if (preferredBusiness) bookId = preferredBusiness.id;
      else type = "card-payment";
    }
    const defaults = transferAccounts({ bookId, type });
    const fromAccountId =
      type === "bank-transfer" && linkedAccount?.paymentType === "bank"
        ? linkedAccount.id
        : defaults.from;
    return {
      bookId,
      type,
      date: today(),
      amount: "",
      memo: "",
      fromAccountId,
      toAccountId:
        type === "card-payment" && linkedAccount?.paymentType === "card"
          ? linkedAccount.id
          : type === "bank-transfer"
            ? (paymentAccounts(state, bookId, "bank").find((a) => a.id !== fromAccountId)?.id ??
              defaults.to)
            : defaults.to,
    };
  });
  const pending = useRef<Extract<Command, { type: "transfer" }> | null>(null);
  function change(key: keyof typeof draft, value: string) {
    pending.current = null;
    const next = { ...draft, [key]: value };
    if (key === "type" && !businesses.length && value.startsWith("owner-")) return;
    if (key === "type" || key === "bookId") {
      if (!["card-payment", "bank-transfer"].includes(next.type) && next.bookId === "household")
        next.bookId =
          state.books.find((b) => b.id === defaultBusiness && b.kind === "business")?.id ??
          state.books.find((b) => b.kind === "business")?.id ??
          "household";
      const defaults = transferAccounts({ bookId: next.bookId, type: next.type });
      const fromBook = next.type === "owner-funding" ? "household" : next.bookId;
      const toBook = next.type === "owner-withdrawal" ? "household" : next.bookId;
      if (!paymentAccounts(state, fromBook, "bank").some((a) => a.id === next.fromAccountId))
        next.fromAccountId = defaults.from;
      if (
        !paymentAccounts(state, toBook, next.type === "card-payment" ? "card" : "bank").some(
          (a) => a.id === next.toAccountId,
        )
      )
        next.toAccountId = defaults.to;
      next.toAccountId =
        next.type === "bank-transfer" && next.fromAccountId === next.toAccountId
          ? (paymentAccounts(state, next.bookId, "bank").find((a) => a.id !== next.fromAccountId)
              ?.id ?? defaults.to)
          : next.toAccountId;
    }
    if (next.type === "bank-transfer" && next.fromAccountId === next.toAccountId) {
      if (key === "fromAccountId") next.toAccountId = draft.fromAccountId;
      if (key === "toAccountId") next.fromAccountId = draft.toAccountId;
    }
    setDraft(next);
    if (["type", "bookId", "fromAccountId", "toAccountId"].includes(key))
      navigate(
        {
          page: "transfer",
          book: next.bookId,
          movement: next.type,
          account:
            next.type === "card-payment"
              ? next.toAccountId
              : next.type === "bank-transfer"
                ? next.fromAccountId
                : undefined,
        },
        true,
      );
  }
  const route = transferAccounts(draft);
  let amount: bigint | null = null;
  try {
    amount = parseMoney(draft.amount);
  } catch {
    /* Incomplete draft. */
  }
  const range = draft.date ? { through: draft.date } : {};
  let from = 0n,
    to = 0n;
  try {
    from = accountBalance(state, route.from, range);
    to = accountBalance(state, route.to, range);
  } catch {
    /* Incomplete date. */
  }
  async function post(e: FormEvent) {
    e.preventDefault();
    if (busy || amount === null || amount <= 0n || route.from === route.to) return;
    pending.current ??= {
      id: crypto.randomUUID(),
      expectedRevision: state.revision,
      type: "transfer",
      payload: { ...draft },
    };
    if (await submit({ ...pending.current, expectedRevision: state.revision })) done();
  }
  if (unavailableBook || (location.account && !linkedAccount) || (ownerMovement && !books.length))
    return (
      <>
        <div className="page-heading">
          <PageTitle page="transfer">Record a transfer</PageTitle>
        </div>
        <section className="panel narrow">
          <h2>Choose transfer accounts</h2>
          <p role="alert">
            The account or book in this link cannot be used for this movement. Choose a book or
            compatible account before entering a transfer.
          </p>
          <Field label="Book">
            <select
              value={location.book ?? ""}
              disabled={busy}
              onChange={(e) =>
                navigate({ page: "transfer", book: e.target.value, movement: location.movement })
              }
            >
              {!location.book && <option value="">Choose a book</option>}
              {unavailableBook && (
                <option value={location.book}>Unavailable or incompatible book</option>
              )}
              {books.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </Field>
          {!unavailableBook && location.account && !ownerMovement && (
            <Field label="Account">
              <select
                value={location.account}
                disabled={busy}
                onChange={(e) => {
                  const account = paymentAccounts(state).find((a) => a.id === e.target.value)!;
                  navigate({
                    page: "transfer",
                    book: account.bookId,
                    account: account.id,
                    movement: location.movement,
                  });
                }}
              >
                <option value={location.account}>Unavailable or incompatible account</option>
                {paymentAccounts(
                  state,
                  location.book,
                  location.movement === "card-payment"
                    ? "card"
                    : location.movement === "bank-transfer"
                      ? "bank"
                      : undefined,
                ).map((a) => (
                  <option key={a.id} value={a.id}>
                    {accountLabel(state, a.id)}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {!books.length && (
            <p>
              Owner funding and withdrawals need a business book.{" "}
              <RouteLink route={{ page: "configuration" }} navigate={navigate}>
                Manage businesses
              </RouteLink>
            </p>
          )}
          <div className="planning-actions">
            {location.book && !unavailableBook && (
              <button
                className="secondary"
                disabled={busy}
                onClick={() =>
                  navigate({ page: "transfer", book: location.book, movement: location.movement })
                }
              >
                Choose accounts manually
              </button>
            )}
            <button className="secondary" disabled={busy} onClick={done}>
              Cancel
            </button>
          </div>
        </section>
      </>
    );
  return (
    <>
      <div className="page-heading">
        <PageTitle page="transfer">Record a transfer</PageTitle>
      </div>
      <div className="form-layout">
        <form className="panel" onSubmit={(e) => void post(e)}>
          <fieldset disabled={busy}>
            <div className="panel-heading">
              <h2>Money movement</h2>
            </div>
            <Field label="Transfer type">
              <select value={draft.type} onChange={(e) => change("type", e.target.value)}>
                {TRANSFER_TYPES.map((type) => (
                  <option
                    key={type}
                    value={type}
                    disabled={!businesses.length && type.startsWith("owner-")}
                  >
                    {TRANSFER_LABELS[type]}
                  </option>
                ))}
              </select>
            </Field>
            {!businesses.length && (
              <p className="quiet">
                Owner funding and withdrawals need a business book.{" "}
                <RouteLink route={{ page: "configuration" }} navigate={navigate}>
                  Manage businesses
                </RouteLink>{" "}
                in Workspace.
              </p>
            )}
            <div className="two-col">
              <Field
                label={["card-payment", "bank-transfer"].includes(draft.type) ? "Book" : "Business"}
              >
                <select value={draft.bookId} onChange={(e) => change("bookId", e.target.value)}>
                  {state.books
                    .filter(
                      (b) =>
                        ["card-payment", "bank-transfer"].includes(draft.type) ||
                        b.kind === "business",
                    )
                    .map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                </select>
              </Field>
              <Field label="Transfer date">
                <input
                  type="date"
                  required
                  value={draft.date}
                  onChange={(e) => change("date", e.target.value)}
                />
              </Field>
            </div>
            <div className="two-col">
              <Field label="From account">
                <select
                  value={draft.fromAccountId}
                  onChange={(e) => change("fromAccountId", e.target.value)}
                >
                  {paymentAccounts(
                    state,
                    draft.type === "owner-funding" ? "household" : draft.bookId,
                    "bank",
                  ).map((a) => (
                    <option key={a.id} value={a.id}>
                      {accountLabel(state, a.id)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="To account">
                <select
                  value={draft.toAccountId}
                  onChange={(e) => change("toAccountId", e.target.value)}
                >
                  {paymentAccounts(
                    state,
                    draft.type === "owner-withdrawal" ? "household" : draft.bookId,
                    draft.type === "card-payment" ? "card" : "bank",
                  ).map((a) => (
                    <option
                      key={a.id}
                      value={a.id}
                      disabled={draft.type === "bank-transfer" && a.id === draft.fromAccountId}
                    >
                      {accountLabel(state, a.id)}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            {draft.type === "bank-transfer" && route.from === route.to && (
              <p className="quiet">
                Choose two different bank accounts.{" "}
                <RouteLink route={{ page: "accounts" }} navigate={navigate}>
                  Add another bank account
                </RouteLink>{" "}
                in Accounts if needed.
              </p>
            )}
            {draft.type === "card-payment" && to > 0n && (
              <div className="quick-choices">
                <button
                  type="button"
                  className="secondary"
                  onClick={() => change("amount", decimal(to))}
                >
                  Use recorded card balance · {money(to)}
                </button>
              </div>
            )}
            <Field label="Amount (USD)">
              <input
                inputMode="decimal"
                required
                value={draft.amount}
                onChange={(e) => change("amount", e.target.value)}
              />
            </Field>
            {draft.amount.trim() && (amount === null || amount <= 0n) && (
              <p className="inline-error" role="alert">
                Enter a positive dollar amount (for example, 25.00).
              </p>
            )}
            <Field label="Transfer note">
              <textarea
                maxLength={500}
                value={draft.memo}
                onChange={(e) => change("memo", e.target.value)}
              />
            </Field>
            <p className="quiet">
              Repay an owner-paid expense from that expense’s details, so its outstanding balance is
              updated.
            </p>
            <div className="form-footer">
              <button type="button" className="text-button" onClick={done}>
                Cancel
              </button>
              <button
                className="primary"
                disabled={busy || amount === null || amount <= 0n || route.from === route.to}
              >
                Save transfer <Icon kind="arrow" />
              </button>
            </div>
          </fieldset>
        </form>
        <aside className="allocation panel" aria-label="Transfer preview">
          <h2>{TRANSFER_LABELS[draft.type]}</h2>
          <p>From {accountLabel(state, route.from)}</p>
          <p>To {accountLabel(state, route.to)}</p>
          <div className="allocation-row">
            <span>Amount</span>
            <strong>{amount === null ? "—" : money(amount)}</strong>
          </div>
          <p className="quiet">
            Recorded balances through {draft.date || "latest entry"}, before this transfer.
          </p>
          <div className="allocation-row">
            <span>From account balance</span>
            <strong>{money(from)}</strong>
          </div>
          {draft.type === "card-payment" && (
            <div className="allocation-row">
              <span>Card owed</span>
              <strong>{money(to)}</strong>
            </div>
          )}
          {amount !== null && amount > from && (
            <p className="inline-error">
              This amount exceeds the recorded balance in the source account. Review missing
              transactions or opening balances.
            </p>
          )}
          {draft.type === "card-payment" && amount !== null && amount > to && (
            <p className="quiet">This payment would leave a credit on the card.</p>
          )}
          <p>Income and expense totals stay the same.</p>
          {draft.type === "card-payment" && (
            <p className="quiet">
              Use the amount actually paid; the recorded balance may differ from your statement.
              Record interest or card fees as separate expenses.
            </p>
          )}
        </aside>
      </div>
    </>
  );
}

export function TransferRow({
  transfer: t,
  state,
  correct,
}: {
  transfer: Transfer;
  state: State;
  correct: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const voided = voidFor(state, t.id),
    route = transferAccounts(t);
  return (
    <>
      <tr className={`${expanded ? "expanded" : ""} ${voided ? "voided" : ""}`}>
        <td className="date-cell">{t.date}</td>
        <th scope="row">
          <button
            className="payee-button"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {TRANSFER_LABELS[t.type]}
            <span aria-hidden="true">{expanded ? "−" : "+"}</span>
          </button>
          <small>
            {state.books.find((b) => b.id === t.bookId)?.name}
            {voided && " · Voided"}
          </small>
        </th>
        <td className="source-cell">{accountLabel(state, route.from)}</td>
        <td className="source-cell">{accountLabel(state, route.to)}</td>
        <td className="amount-cell">{money(t.cents)}</td>
      </tr>
      {expanded && (
        <tr className="detail-row">
          <td colSpan={5}>
            <div className="transaction-detail">
              <div>
                <h3>Transfer details</h3>
                {t.memo && <p>{t.memo}</p>}
                <CorrectionDetails state={state} targetId={t.id} correct={correct} />
                <ImportEvidence state={state} targetId={t.id} />
              </div>
              <div className="entry-list">
                {state.entries
                  .filter((e) => e.linkId === t.id || e.linkId === voided?.id)
                  .map((e) => (
                    <div className="entry" key={e.id}>
                      <strong>
                        {state.books.find((b) => b.id === e.bookId)?.name} · {e.date} · {e.kind}
                      </strong>
                      {e.postings.map((p) => (
                        <div key={p.accountId}>
                          <span>{state.accounts.find((a) => a.id === p.accountId)?.name}</span>
                          <span>
                            {p.side} {money(p.cents)}
                          </span>
                        </div>
                      ))}
                    </div>
                  ))}
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

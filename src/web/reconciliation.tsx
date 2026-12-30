import { unresolvedImportCounts } from "../shared/imports.js";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  accountBalance,
  money,
  parseSignedMoney,
  type Command,
  type State,
} from "../shared/domain.js";
import { paymentAccount, paymentAccounts, paymentMovement } from "../shared/accounts.js";
import {
  activeReconciliations,
  statementEntries,
  statementStart,
  type Reconciliation,
} from "../shared/reconciliation.js";
import { PageTitle, Field, today, entryTypeLabel, type Submission } from "./ui.js";
import { accountLabel } from "./transfers.js";
import type { Route } from "./routes.js";
import { RouteLink } from "./route-link.js";
import "./reconciliation.css";

export function ReconciliationPage({
  initial,
  state,
  busy,
  submit,
  route,
  navigate,
}: {
  initial?: { endingBalance: string; entryIds: string[] };
  state: State;
  busy: boolean;
  submit: (cmd: Submission) => Promise<boolean>;
  route: Route;
  navigate: (route: Route) => void;
}) {
  const accounts = useMemo(() => paymentAccounts(state), [state]);
  const accountId = route.account ?? "household.bank";
  const validAccount = accounts.some((account) => account.id === accountId);
  const [through, setThrough] = useState(route.through || today()),
    [ending, setEnding] = useState(initial?.endingBalance ?? "");
  const [selected, setSelected] = useState<Set<string>>(() => new Set(initial?.entryIds ?? [])),
    [reopen, setReopen] = useState<Reconciliation | null>(null),
    [pendingId, setPendingId] = useState<string | null>(null),
    [detailsId, setDetailsId] = useState<string | null>(null);
  const pending = useRef<Command | null>(null);
  const statementData = useMemo(() => {
    if (!validAccount)
      return {
        entries: [] as ReturnType<typeof statementEntries>,
        bookBalance: null as bigint | null,
      };
    try {
      return {
        entries: statementEntries(state, accountId, through),
        bookBalance: accountBalance(state, accountId, { through }),
      };
    } catch {
      return {
        entries: [] as ReturnType<typeof statementEntries>,
        bookBalance: null as bigint | null,
      };
    }
  }, [state, validAccount, accountId, through]);
  const pendingImports = useMemo(() => {
    if (!validAccount) return 0;
    const counts = unresolvedImportCounts(state, { through });
    return state.imports
      .filter((b) => b.accountId === accountId)
      .reduce((count, batch) => count + (counts.get(batch.id) ?? 0), 0);
  }, [state, validAccount, accountId, through]);
  const active = useMemo(
    () => (validAccount ? activeReconciliations(state, accountId) : []),
    [state, validAccount, accountId],
  );
  const a = useMemo(
    () => (validAccount ? paymentAccount(state, accountId) : null),
    [state, validAccount, accountId],
  );
  const start = useMemo(() => (a ? statementStart(state, a) : null), [state, a]);
  // A refresh can add or remove this account while mounted, so hooks stay above this return.
  if (!a || !start)
    return (
      <>
        <div className="page-heading">
          <PageTitle page="reconcile">Reconcile</PageTitle>
        </div>
        <p className="alert" role="alert">
          The account in this link is unavailable. Choose an account to continue.
        </p>
        <Field label="Account">
          <select
            value=""
            disabled={busy}
            onChange={(e) =>
              navigate({ page: "reconcile", account: e.target.value, through: route.through })
            }
          >
            <option value="" disabled>
              Choose an account
            </option>
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {accountLabel(state, account.id)}
              </option>
            ))}
          </select>
        </Field>
      </>
    );
  const { entries, bookBalance } = statementData;
  const chosen: typeof entries = [];
  let cleared = BigInt(start.cents),
    uncleared = 0n;
  for (const e of entries) {
    const movement = paymentMovement(a, e);
    if (selected.has(e.id)) {
      chosen.push(e);
      cleared += movement;
    } else uncleared += movement;
  }
  let statementEnding: bigint | null = null;
  try {
    statementEnding = parseSignedMoney(ending);
  } catch {
    /* Incomplete amount. */
  }
  const difference = statementEnding === null ? null : cleared - statementEnding;
  const staleSelection = chosen.length !== selected.size;
  const alreadySaved = Boolean(pendingId && state.operations.some((o) => o.id === pendingId));
  function dropPending() {
    pending.current = null;
    setPendingId(null);
  }
  function reset() {
    dropPending();
    setSelected(new Set());
  }
  async function post(e: FormEvent) {
    e.preventDefault();
    pending.current ??= {
      id: crypto.randomUUID(),
      expectedRevision: state.revision,
      type: "reconcile",
      payload: {
        accountId,
        through,
        endingBalance: ending,
        entryIds: [...selected],
        recordedAt: new Date().toISOString(),
      },
    };
    setPendingId(pending.current.id);
    if (await submit({ ...pending.current, expectedRevision: state.revision })) {
      reset();
      setEnding("");
    }
  }
  const latest = active.at(-1);
  return (
    <>
      <div className="page-heading">
        <PageTitle page="reconcile">Reconcile</PageTitle>
      </div>
      {pendingImports > 0 && (
        <p className="alert">
          {pendingImports} imported rows for this account still need review.
          <RouteLink
            route={{ page: "imports", view: "bank", account: accountId, through }}
            navigate={navigate}
            disabled={busy}
          >
            Open Imports
          </RouteLink>
        </p>
      )}
      <form onSubmit={(e) => void post(e)}>
        <fieldset disabled={busy}>
          <div className="reconcile-inputs panel">
            <Field label="Account">
              <select
                value={accountId}
                onChange={(e) => {
                  navigate({
                    page: "reconcile",
                    account: e.target.value,
                    through: through || undefined,
                  });
                  setEnding("");
                  reset();
                }}
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {accountLabel(state, a.id)}
                  </option>
                ))}
              </select>
            </Field>
            <div className="two-col">
              <Field label="Statement ending date">
                <input
                  type="date"
                  value={through}
                  required
                  min={alreadySaved ? undefined : start.from}
                  onChange={(e) => {
                    setThrough(e.target.value);
                    if (e.target.value)
                      navigate({ page: "reconcile", account: accountId, through: e.target.value });
                    reset();
                  }}
                />
              </Field>
              <Field label="Statement ending balance (USD)">
                <input
                  required
                  inputMode="decimal"
                  value={ending}
                  onChange={(e) => {
                    setEnding(e.target.value);
                    dropPending();
                  }}
                />
              </Field>
            </div>
            <p className="quiet">
              {a.kind === "liability"
                ? "Enter card debt as positive; a card credit is negative."
                : "Enter an overdraft as negative."}{" "}
              Mark only movements that appear on this statement. Older uncleared entries can clear
              in this period.
            </p>
            <RouteLink
              route={{ page: "transactions", account: accountId, activity: "all" }}
              navigate={navigate}
            >
              View this account’s transactions
            </RouteLink>
          </div>
          <div className="ledger-totals reconciliation-totals" aria-live="polite">
            <div>
              <span>Starting balance · {start.from}</span>
              <strong>{money(start.cents)}</strong>
              <small>{latest ? "Prior completed statement" : "Account opening"}</small>
            </div>
            <div>
              <span>Cleared ending balance</span>
              <strong>{money(cleared)}</strong>
            </div>
            <div>
              <span>Statement ending balance</span>
              <strong>{statementEnding === null ? "—" : money(statementEnding)}</strong>
            </div>
            <div>
              <span>Difference</span>
              <strong
                className={
                  difference === null
                    ? undefined
                    : difference === 0n
                      ? "matched-balance"
                      : "unmatched-balance"
                }
              >
                {difference === null ? "—" : money(difference)}
              </strong>
            </div>
          </div>
          <section className="ledger-section reconciliation-movements">
            <div className="section-header">
              <h2>Unreconciled movements</h2>
              <span>
                {chosen.length} of {entries.length} marked cleared
              </span>
            </div>
            {(entries.length > 0 || selected.size > 0) && (
              <div className="reconcile-actions">
                <button
                  className="secondary small"
                  type="button"
                  disabled={chosen.length === entries.length}
                  onClick={() => {
                    dropPending();
                    setSelected(new Set(entries.map((e) => e.id)));
                  }}
                >
                  Mark all cleared
                </button>
                <button
                  className="text-button"
                  type="button"
                  disabled={!selected.size}
                  onClick={reset}
                >
                  Clear selection
                </button>
              </div>
            )}
            {staleSelection && !alreadySaved && (
              <p className="alert error">
                Some selected entries changed. Clear the selection and review the current movements.
              </p>
            )}
            {entries.length === 0 ? (
              <div className="empty">
                <p>
                  {!through
                    ? "Choose a statement ending date to view movements."
                    : through < start.from
                      ? `Choose an ending date on or after ${start.from}.`
                      : "No unreconciled movements through this date."}
                </p>
              </div>
            ) : (
              <div className="table-scroll">
                <table className="reconciliation-table">
                  <thead>
                    <tr>
                      <th>Cleared</th>
                      <th>Date</th>
                      <th>Description</th>
                      <th>Type</th>
                      <th>Balance change</th>
                    </tr>
                  </thead>
                  <tbody>
                    {entries.map((e) => (
                      <tr key={e.id}>
                        <td className="clear-cell">
                          <label className="clear-target">
                            <input
                              type="checkbox"
                              aria-label={`Cleared: ${e.memo} · ${e.date} · ${money(paymentMovement(a, e))}`}
                              checked={selected.has(e.id)}
                              onChange={(event) => {
                                dropPending();
                                const next = new Set(selected);
                                if (event.target.checked) next.add(e.id);
                                else next.delete(e.id);
                                setSelected(next);
                              }}
                            />
                          </label>
                        </td>
                        <td className="date-cell">{e.date}</td>
                        <th scope="row">{e.memo}</th>
                        <td className="source-cell">{entryTypeLabel(state, e)}</td>
                        <td>{money(paymentMovement(a, e))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="statement-note">
              <span>
                Book balance through {through || "selected date"}:{" "}
                {bookBalance === null ? "—" : money(bookBalance)}
              </span>
              <span>Uncleared movements: {money(uncleared)}</span>
            </div>
            <div className="form-footer">
              <button
                className="primary"
                disabled={
                  !alreadySaved &&
                  (difference !== 0n || staleSelection || !through || through < start.from)
                }
              >
                {alreadySaved ? "Confirm saved reconciliation" : "Complete reconciliation"}
              </button>
            </div>
          </section>
        </fieldset>
      </form>
      <section className="ledger-section">
        <div className="section-header">
          <h2>Statement history</h2>
          <span>{a.name}</span>
        </div>
        {state.reconciliations.filter((r) => r.accountId === accountId).length === 0 ? (
          <div className="empty">
            <p>No statements completed for this account.</p>
          </div>
        ) : (
          <div className="table-scroll">
            <table className="statement-history">
              <thead>
                <tr>
                  <th>Period</th>
                  <th>Starting</th>
                  <th>Ending</th>
                  <th>Cleared entries</th>
                  <th>Status</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {[...state.reconciliations.filter((r) => r.accountId === accountId)]
                  .reverse()
                  .map((r) => {
                    const reopened = state.reconciliationReopens.find(
                      (o) => o.reconciliationId === r.id,
                    );
                    return (
                      <tr key={r.id}>
                        <th scope="row">
                          {r.from} → {r.through}
                          <small>Recorded {r.recordedAt}</small>
                        </th>
                        <td>{money(r.startingCents)}</td>
                        <td>{money(r.endingCents)}</td>
                        <td>{r.entryIds.length}</td>
                        <td className="source-cell">
                          {reopened ? "Reopened" : "Completed"}
                          {reopened && (
                            <small>
                              {reopened.reason}
                              <br />
                              Recorded {reopened.recordedAt}
                            </small>
                          )}
                        </td>
                        <td>
                          <button
                            className="secondary small"
                            disabled={busy}
                            onClick={() => setDetailsId(detailsId === r.id ? null : r.id)}
                          >
                            {detailsId === r.id ? "Hide cleared entries" : "View cleared entries"}
                          </button>
                          {latest?.id === r.id && (
                            <button
                              className="secondary small"
                              disabled={busy}
                              onClick={() => setReopen(r)}
                            >
                              Reopen statement
                            </button>
                          )}
                          {!reopened && latest?.id !== r.id && (
                            <small>Reopen later statements first</small>
                          )}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {detailsId &&
        state.reconciliations.find((r) => r.id === detailsId && r.accountId === accountId) && (
          <section className="ledger-section">
            <div className="section-header">
              <h2>
                Cleared entries · through{" "}
                {state.reconciliations.find((r) => r.id === detailsId)!.through}
              </h2>
            </div>
            <div className="table-scroll">
              <table className="reconciliation-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Description</th>
                    <th>Balance change</th>
                    <th>Current status</th>
                  </tr>
                </thead>
                <tbody>
                  {state.reconciliations
                    .find((r) => r.id === detailsId)!
                    .entryIds.map((entryId) => {
                      const e = state.entries.find((e) => e.id === entryId)!;
                      return (
                        <tr key={e.id}>
                          <td className="date-cell">{e.date}</td>
                          <th scope="row">{e.memo}</th>
                          <td>{money(paymentMovement(a, e))}</td>
                          <td className="source-cell">
                            {state.voids.some((v) => v.targetId === e.linkId)
                              ? "Voided after reopening"
                              : "Recorded"}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </section>
        )}
      {reopen && (
        <ReopenDialog
          state={state}
          record={reopen}
          busy={busy}
          submit={submit}
          done={() => setReopen(null)}
        />
      )}
    </>
  );
}
function ReopenDialog({
  state,
  record,
  busy,
  submit,
  done,
}: {
  state: State;
  record: Reconciliation;
  busy: boolean;
  submit: (cmd: Submission) => Promise<boolean>;
  done: () => void;
}) {
  const [reason, setReason] = useState(""),
    pending = useRef<Command | null>(null),
    dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const e = dialog.current;
    e?.showModal();
    return () => e?.close();
  }, []);
  async function post(e: FormEvent) {
    e.preventDefault();
    pending.current ??= {
      id: crypto.randomUUID(),
      expectedRevision: state.revision,
      type: "reconciliation-reopen",
      payload: { reconciliationId: record.id, reason, recordedAt: new Date().toISOString() },
    };
    if (await submit({ ...pending.current, expectedRevision: state.revision })) done();
  }
  return (
    <dialog
      ref={dialog}
      className="panel modal"
      aria-labelledby="reopen-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) done();
      }}
    >
      <h2 id="reopen-title">Reopen statement</h2>
      <p>
        {accountLabel(state, record.accountId)} · through {record.through}
      </p>
      <p>
        The statement and its cleared selections remain in history. Reopening releases these
        movements for review and a new reconciliation.
      </p>
      <form onSubmit={(e) => void post(e)}>
        <fieldset disabled={busy}>
          <Field label="Reopen reason">
            <textarea
              autoFocus
              required
              maxLength={500}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                pending.current = null;
              }}
            />
          </Field>
          <div className="form-footer">
            <button className="text-button" type="button" onClick={done}>
              Cancel
            </button>
            <button className="primary">Reopen statement</button>
          </div>
        </fieldset>
      </form>
    </dialog>
  );
}

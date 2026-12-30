import { MonthlyInsights } from "./monthly-insights.js";
import { useFinanceSubmit } from "./finance-submit.js";
import { useMemo, useState } from "react";
import { money, type State } from "../shared/domain.js";
import { monthReview, periodClosures, REVIEW_CHECKS } from "../shared/period-close.js";
import { adjacentReviewMonth, monthlyReviewSummary } from "../shared/monthly-review.js";
import { paymentType } from "../shared/accounts.js";
import { PageTitle, Field, Icon, today, type Submission } from "./ui.js";
import type { Route } from "./routes.js";
import { RouteLink } from "./route-link.js";
import "./monthly-review.css";
const labels = {
  statements: "Review and reconcile bank and card statements",
  documents: "Review supporting documents and pending imports",
  transactions: "Check categories, duplicates, income and expenses",
  balances: "Review balances, reimbursements and owner activity",
};
export function MonthlyReviewPage({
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
  const routeBook = route.book ?? "household",
    routeMonth = route.from ? route.from.slice(0, 7) : today().slice(0, 7);
  const [selection, setSelection] = useState({
    routeBook,
    routeMonth,
    book: routeBook,
    month: routeMonth,
  });
  const book = selection.routeBook === routeBook ? selection.book : routeBook;
  const month = selection.routeMonth === routeMonth ? selection.month : routeMonth;
  const setBook = (value: string) => setSelection({ routeBook, routeMonth, book: value, month });
  const setMonth = (value: string) => setSelection({ routeBook, routeMonth, book, month: value });
  const validBook = state.books.some((b) => b.id === book),
    validMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(month),
    previous = validMonth ? adjacentReviewMonth(month, -1) : undefined,
    next = validMonth ? adjacentReviewMonth(month, 1) : undefined;
  const chooseMonth = (value: string) => {
    setMonth(value);
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(value))
      navigate({ page: "monthly-review", book, from: `${value}-01` });
  };
  return (
    <div className="finance-page monthly-review-page">
      <div className="page-heading">
        <PageTitle page="monthly-review">Monthly review</PageTitle>
        <p className="page-subtitle">
          Review one book at a time, then close the month to protect its dated activity.
        </p>
      </div>
      <div className="panel monthly-review-toolbar">
        <Field label="Book">
          <select
            value={book}
            onChange={(e) => {
              setBook(e.target.value);
              navigate({ page: "monthly-review", book: e.target.value, from: `${month}-01` });
            }}
          >
            {!validBook && <option value={book}>Unavailable book</option>}
            {state.books.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Month">
          <input
            type="month"
            required
            value={month}
            onChange={(e) => chooseMonth(e.target.value)}
          />
        </Field>
        <div className="monthly-review-month-actions">
          <button
            type="button"
            className="secondary"
            disabled={!previous}
            onClick={() => previous && chooseMonth(previous)}
          >
            <Icon kind="chevron-left" /> Previous month
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => chooseMonth(today().slice(0, 7))}
          >
            This month
          </button>
          <button
            type="button"
            className="secondary"
            disabled={!next}
            onClick={() => next && chooseMonth(next)}
          >
            Next month <Icon kind="chevron-right" />
          </button>
        </div>
      </div>
      {!validBook && (
        <p className="alert" role="alert">
          The book in this link is unavailable. Choose a book to review its checklist.
        </p>
      )}
      {validBook && validMonth && (
        <Review
          key={`${state.id}/${book}/${month}`}
          {...{ state, busy, submit, navigate, book, month }}
        />
      )}
    </div>
  );
}
function Review({
  state,
  busy,
  submit,
  navigate,
  book,
  month,
}: {
  state: State;
  busy: boolean;
  submit: (command: Submission) => Promise<boolean>;
  navigate: (route: Route) => void;
  book: string;
  month: string;
}) {
  const saved = useMemo(() => monthReview(state, book, month), [state, book, month]),
    closed = useMemo(
      () => periodClosures(state).get(`${book}/${month}`)?.action === "close",
      [state, book, month],
    );
  const [base, setBase] = useState(saved?.id),
    [checks, setChecks] = useState(saved?.checks ?? []),
    [note, setNote] = useState(saved?.note ?? ""),
    [reason, setReason] = useState("");
  const summary = useMemo(() => monthlyReviewSummary(state, book, month), [state, book, month]);
  const stale = base !== saved?.id,
    { from, through, totals, accounts } = summary,
    importAccount =
      accounts.find((a) => a.pendingImports > 0)?.account.id ?? accounts[0]?.account.id;
  const writer = useFinanceSubmit(state, submit);
  async function save(action?: "close" | "reopen") {
    const id = await writer.save(
      action ? "period-close" : "month-review",
      {
        bookId: book,
        month,
        checks,
        note: action === "reopen" ? reason : note,
        ...(action ? { action } : {}),
      },
      true,
    );
    if (id) {
      setBase(id);
      setReason("");
    }
  }

  return (
    <div className="finance-page">
      <section className="panel monthly-review-summary" aria-label="Monthly activity totals">
        <div className="panel-heading">
          <h2>This month's activity</h2>
          <span>
            {summary.activeCount} active · {summary.voidedCount} voided records
          </span>
        </div>
        <div className="panel-body">
          <dl className="monthly-review-totals">
            <div>
              <dt>Income after returns</dt>
              <dd>{money(totals.income)}</dd>
            </div>
            <div>
              <dt>Expenses after refunds</dt>
              <dd>{money(totals.expense)}</dd>
            </div>
            <div>
              <dt>Income − expenses</dt>
              <dd>{money(totals.income - totals.expense)}</dd>
            </div>
            <div>
              <dt>Net bank change</dt>
              <dd>
                {totals.bank > 0n ? "+" : ""}
                {money(totals.bank)}
              </dd>
            </div>
          </dl>
          <p className="quiet">
            Actual ledger effects in this book, including splits and fees. Transfers and principal
            are not expenses; voided records contribute zero. Bank change excludes opening balances.
          </p>
        </div>
      </section>
      <MonthlyInsights {...{ state, book, month, navigate }} />
      <section className="panel">
        <div className="panel-heading">
          <h2>{closed ? "Month closed" : "Review checklist"}</h2>
          <span className={`badge ${closed ? "success" : ""}`}>
            {closed ? "Protected" : "Open"}
          </span>
        </div>
        <div className="panel-body">
          <p>
            Closing blocks new entries, opening corrections and voids dated in this book and month.
            Statement reconciliation remains a separate protection.
          </p>
          <div className="quick-actions">
            <RouteLink
              route={{ page: "transactions", book, from, through, activity: "all" }}
              navigate={navigate}
            >
              Browse this month's transactions
            </RouteLink>
            <RouteLink
              route={{ page: "reconcile", account: accounts[0]?.account.id, through }}
              navigate={navigate}
            >
              Reconcile statements
            </RouteLink>
            <RouteLink route={{ page: "inbox", book, status: "new" }} navigate={navigate}>
              Review this book's inbox ({summary.inboxCount})
            </RouteLink>
            <RouteLink
              route={{ page: "imports", view: "bank", account: importAccount, book, from, through }}
              navigate={navigate}
            >
              Unresolved import rows ({summary.pendingImports})
            </RouteLink>
          </div>
          {summary.unassignedInboxCount > 0 && (
            <p className="quiet">
              {summary.unassignedInboxCount}{" "}
              {summary.unassignedInboxCount === 1 ? "inbox item has" : "inbox items have"} no book
              assigned.{" "}
              <RouteLink route={{ page: "inbox", status: "new" }} navigate={navigate}>
                Review the full inbox
              </RouteLink>{" "}
              to assign them.
            </p>
          )}
          <p className="quiet">Inbox counts show the current backlog across all dates.</p>
          {summary.pendingImports > 0 && (
            <p className="notice">
              There are {summary.pendingImports} unresolved bank-import rows in this month. Review
              them before acknowledging the checklist.
            </p>
          )}
          <p className="quiet">
            Balances are through {through}; positive card balances mean debt owed. Statement
            coverage does not mean every movement is cleared. Uncleared counts below cover this
            month only. Undated import rows use the file's intake date.
          </p>
          <div className="table-wrap">
            <table className="monthly-review-accounts">
              <thead>
                <tr>
                  <th>Account</th>
                  <th className="numeric">End balance</th>
                  <th>Statement coverage</th>
                  <th>Uncleared movements</th>
                  <th>Review actions</th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((a) => (
                  <tr key={a.account.id}>
                    <td>
                      <RouteLink
                        route={{
                          page: "transactions",
                          book,
                          account: a.account.id,
                          from,
                          through,
                          activity: "all",
                        }}
                        navigate={navigate}
                      >
                        {a.account.name}
                      </RouteLink>
                      <small>
                        {paymentType(a.account) === "card" ? "Credit card" : "Bank account"}
                      </small>
                    </td>
                    <td className="numeric">{money(a.balance)}</td>
                    <td>
                      {a.coverage === "not-open"
                        ? `Opens ${a.openingDate}`
                        : a.coverage === "complete"
                          ? "Reconciled through month end"
                          : a.coverage === "partial"
                            ? `Partial · through ${a.coverageThrough}`
                            : "Review statement"}
                      {a.coverage === "complete" && a.openingDate > from && (
                        <small>From opening on {a.openingDate}</small>
                      )}
                      {a.coverage === "none" && a.coverageThrough && (
                        <small>Last completed through {a.coverageThrough}</small>
                      )}
                    </td>
                    <td>{a.unclearedCount}</td>
                    <td>
                      <div className="monthly-review-account-actions">
                        {a.coverage !== "not-open" && (
                          <RouteLink
                            route={{ page: "reconcile", account: a.account.id, through }}
                            navigate={navigate}
                          >
                            {a.coverage === "complete" ? "View statements" : "Reconcile"}
                          </RouteLink>
                        )}
                        {a.pendingImports > 0 && (
                          <RouteLink
                            route={{
                              page: "imports",
                              view: "bank",
                              account: a.account.id,
                              book,
                              from,
                              through,
                            }}
                            navigate={navigate}
                          >
                            Review {a.pendingImports} import rows
                          </RouteLink>
                        )}
                        {a.coverage === "not-open" && a.pendingImports === 0 && "—"}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {stale && !closed && (
            <div className="notice" role="alert">
              This review changed elsewhere. Your draft is retained.{" "}
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setBase(saved?.id);
                  setChecks(saved?.checks ?? []);
                  setNote(saved?.note ?? "");
                }}
              >
                Load saved review
              </button>
            </div>
          )}
          <p role="status">{writer.message}</p>
          <div className="monthly-review-progress">
            <span>
              {checks.length} of {REVIEW_CHECKS.length} checks acknowledged
            </span>
            <progress
              aria-label="Review checklist progress"
              value={checks.length}
              max={REVIEW_CHECKS.length}
            />
          </div>
          <fieldset disabled={busy || closed || stale}>
            {REVIEW_CHECKS.map((c) => (
              <label className="check-row" key={c}>
                <input
                  type="checkbox"
                  checked={checks.includes(c)}
                  onChange={(e) =>
                    setChecks(e.target.checked ? [...checks, c] : checks.filter((x) => x !== c))
                  }
                />
                <span>{labels[c]}</span>
              </label>
            ))}
            <Field label="Review notes">
              <textarea value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
            </Field>
            {!closed && summary.pendingImports > 0 && (
              <p className="quiet">
                If you close with unresolved import rows, reopen this month before posting those
                rows into it.
              </p>
            )}
            <div className="form-footer">
              <button type="button" className="secondary" onClick={() => void save()}>
                Save checklist
              </button>
              <button
                type="button"
                className="primary"
                disabled={checks.length !== REVIEW_CHECKS.length}
                onClick={() => void save("close")}
              >
                <Icon kind="lock" />
                Close month
              </button>
            </div>
          </fieldset>
          {closed && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void save("reopen");
              }}
            >
              <Field label="Reason for reopening">
                <input
                  required
                  value={reason}
                  maxLength={500}
                  onChange={(e) => setReason(e.target.value)}
                />
              </Field>
              <button className="secondary" disabled={busy || !reason.trim()}>
                <Icon kind="unlock" />
                Reopen month
              </button>
            </form>
          )}
        </div>
      </section>
      <section className="panel">
        <div className="panel-heading">
          <h2>Review history</h2>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Saved</th>
                <th>Action</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {state.financeEvents
                .filter(
                  (e) =>
                    ["month-review", "period-close"].includes(e.type) &&
                    e.value.bookId === book &&
                    e.value.month === month,
                )
                .slice()
                .reverse()
                .map((e) => (
                  <tr key={e.id}>
                    <td>{new Date(String(e.value.recordedAt)).toLocaleString()}</td>
                    <td>
                      {e.value.action === "close"
                        ? "Month closed"
                        : e.value.action === "reopen"
                          ? "Month reopened"
                          : "Checklist saved"}
                    </td>
                    <td>{String(e.value.note) || "—"}</td>
                  </tr>
                ))}
              {!saved && (
                <tr>
                  <td colSpan={3}>No review saved for this book and month yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

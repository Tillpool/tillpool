import { useMemo } from "react";
import { money, type State } from "../shared/domain.js";
import type { AttentionItem, CalendarItem } from "../shared/attention.js";
import { todaySummary } from "../shared/today-summary.js";
import { Field, Icon, today } from "./ui.js";
import { RouteLink } from "./route-link.js";
import type { Route } from "./routes.js";
import "./today-summary.css";

export function todaySourceRoute(item: AttentionItem | CalendarItem): Route {
  switch (item.kind) {
    case "review":
      return { page: "support-forecast", supportTab: "benefits" };
    case "invoice":
      return { page: "receivables", book: item.bookId, record: item.sourceId };
    case "import":
      return { page: "imports", view: "bank", account: item.accountId, record: item.sourceId };
    case "inbox":
      return { page: "inbox", item: item.sourceId };
    case "reconcile":
      return { page: "reconcile", account: item.sourceId, through: item.date };
    default:
      return {
        page: "recurring-tracking",
        book: item.bookId,
        from: `${item.date.slice(0, 7)}-01`,
        record: item.sourceId,
      };
  }
}

export function TodaySummary({
  state,
  book = "all",
  asOf = today(),
  loading = false,
  summary: prepared,
  navigate,
  changeBook,
}: {
  state: State;
  book?: string;
  asOf?: string;
  loading?: boolean;
  summary?: ReturnType<typeof todaySummary>;
  navigate: (route: Route) => void;
  changeBook?: (book: string) => void;
}) {
  const summary = useMemo(
    () => (loading ? null : (prepared ?? todaySummary(state, asOf, book))),
    [state, asOf, book, loading, prepared],
  );
  const name =
    book === "all"
      ? "All books"
      : (state.books.find((b) => b.id === book)?.name ?? "Unavailable book");
  return (
    <section
      className="today-summary overview-panel"
      aria-labelledby="today-summary-title"
      aria-busy={loading}
    >
      <div className="overview-panel-heading">
        <div>
          <h2 id="today-summary-title" className="section-title">
            <Icon kind="calendar" size={19} /> Today
          </h2>
          <p>
            {asOf} · {name} · Independent of the report period below
          </p>
        </div>
        {changeBook && (
          <Field label="Today’s book">
            <select value={book} onChange={(event) => changeBook(event.target.value)}>
              <option value="all">All books</option>
              {state.books.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </Field>
        )}
      </div>
      {!summary ? (
        <p className="today-note" role="status">
          Loading today’s recorded balances and review items…
        </p>
      ) : (
        <>
          <div className="today-cash">
            <h3>Bank cash · recorded through {asOf}</h3>
            <p>
              Recorded balances are not live bank balances or a guarantee of available cash.
              Unentered activity and unresolved imports may change them.
            </p>
            {!summary.banks.length || !summary.banks.some((a) => a.ready) ? (
              <p className="today-warning">
                No bank opening balances are available through today in this scope.{" "}
                <RouteLink route={{ page: "accounts" }} navigate={navigate}>
                  Review accounts and opening dates
                </RouteLink>
                .
              </p>
            ) : null}
            <ul className="today-account-list">
              {summary.banks.map((account) => (
                <li key={account.id}>
                  <div className="today-account-heading">
                    <RouteLink
                      route={{
                        page: "transactions",
                        account: account.id,
                        book: account.bookId,
                        through: asOf,
                        activity: "all",
                      }}
                      navigate={navigate}
                    >
                      {state.books.find((b) => b.id === account.bookId)?.name} · {account.name}
                    </RouteLink>
                    <strong>
                      {account.ready ? money(account.recorded) : "Opening not yet in effect"}
                    </strong>
                  </div>
                  {!account.ready ? (
                    <p>Opening date {account.openingDate}; cash projection unavailable.</p>
                  ) : (
                    account.projection && (
                      <p className={account.projection.low < 0n ? "today-warning" : undefined}>
                        Projected low through {summary.through}:{" "}
                        <strong>{money(account.projection.low)}</strong> on{" "}
                        {account.projection.lowDate}.
                        {account.projection.low < 0n
                          ? " Expected account shortfall; review funding and timing."
                          : " Based on assigned events only."}
                      </p>
                    )
                  )}
                  {account.unresolved > 0 && (
                    <p>
                      {account.unresolved} unresolved import rows ·{" "}
                      <RouteLink
                        route={{ page: "imports", view: "bank", account: account.id }}
                        navigate={navigate}
                      >
                        Review imports
                      </RouteLink>
                    </p>
                  )}
                  {(account.unassigned.length > 0 || account.overdue.length > 0) && (
                    <p className="today-warning">
                      Excluded from this account’s projection: {account.unassigned.length} book
                      estimates without a bank destination; {account.overdue.length} due-today or
                      overdue assumptions needing review.{" "}
                      <RouteLink route={{ page: "forecast" }} navigate={navigate}>
                        Review forecast assumptions
                      </RouteLink>
                      .
                    </p>
                  )}
                </li>
              ))}
            </ul>
            <p>
              {summary.unresolved > 0
                ? `${summary.unresolved} unresolved import rows across bank and card accounts in this scope. `
                : "No unresolved imports in this scope. "}
              <RouteLink route={{ page: "attention", book }} navigate={navigate}>
                Review coverage and pending work
              </RouteLink>
              .
            </p>
            {!summary.banks.length &&
              (summary.unassigned.length > 0 || summary.overdue.length > 0) && (
                <p className="today-warning">
                  {summary.unassigned.length} estimates have no bank destination;{" "}
                  {summary.overdue.length} due-today or overdue assumptions are excluded from cash
                  projections.{" "}
                  <RouteLink route={{ page: "forecast" }} navigate={navigate}>
                    Review forecast assumptions
                  </RouteLink>
                  .
                </p>
              )}
          </div>
          <div className="today-columns">
            <section aria-labelledby="today-calendar-title">
              <h3 id="today-calendar-title">Next 7 days · including today</h3>
              <p>
                {summary.through
                  ? `${asOf} through ${summary.through} · Planned amounts in USD`
                  : "The seven-day window extends beyond the supported calendar. Projections are unavailable."}
              </p>
              {summary.through &&
                (summary.calendar.length ? (
                  <ul className="today-source-list">
                    {summary.calendar.slice(0, 5).map((item) => (
                      <li key={item.id}>
                        <RouteLink route={todaySourceRoute(item)} navigate={navigate}>
                          <span>{item.title}</span>
                          <small>
                            {item.date} · {item.kind} ·{" "}
                            {state.books.find((b) => b.id === item.bookId)?.name}
                            {item.cents !== undefined && ` · ${money(item.cents)}`}
                          </small>
                        </RouteLink>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>
                    No planned events in this window. This does not establish that all bills or
                    income are entered.
                  </p>
                ))}
              {summary.calendar.length > 5 && (
                <p>
                  Showing the first 5 of {summary.calendar.length} events. Open the full calendar
                  below for the remaining events.
                </p>
              )}
              <p className="today-note">
                Matched bills are omitted. Card bills appear here but do not reduce projected bank
                cash. Stale schedules remain in the review queue.
              </p>
            </section>
            <section aria-labelledby="today-attention-title">
              <h3 id="today-attention-title">Next to review · {summary.attention.length}</h3>
              {summary.attention.length > 3 && (
                <p>Showing the first 3 tasks, oldest dates first.</p>
              )}
              {summary.attention.length ? (
                <ul className="today-source-list">
                  {summary.attention.slice(0, 3).map((item) => (
                    <li key={item.id}>
                      <RouteLink route={todaySourceRoute(item)} navigate={navigate}>
                        <span>{item.title}</span>
                        <small>
                          {item.date} · {item.kind} ·{" "}
                          {state.books.find((b) => b.id === item.bookId)?.name ?? "Unassigned"}
                        </small>
                      </RouteLink>
                      <p>{item.detail}</p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>
                  No outstanding tasks found by these checks. Missing accounts, bills or documents
                  may still need to be entered.
                </p>
              )}
            </section>
          </div>
          <div className="overview-panel-footer">
            <RouteLink route={{ page: "attention", book }} navigate={navigate}>
              Open full review queue & calendar <Icon kind="arrow" size={16} />
            </RouteLink>
          </div>
        </>
      )}
    </section>
  );
}

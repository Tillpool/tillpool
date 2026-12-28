import { useToday } from "./use-today.js";
import { useMemo, useState } from "react";
import type { State } from "../shared/domain.js";
import { money } from "../shared/domain.js";
import {
  attentionItems,
  calendarEnd,
  calendarIcs,
  financialCalendar,
  type AttentionItem,
  type CalendarItem,
} from "../shared/attention.js";
import { paymentAccounts } from "../shared/accounts.js";
import { workspaceData } from "../shared/workspace.js";
import { PageTitle, Field, download } from "./ui.js";
import { RouteLink } from "./route-link.js";
import type { Route } from "./routes.js";
import "./attention.css";

function sourceRoute(item: AttentionItem | CalendarItem): Route {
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
export function AttentionPage({
  state,
  route,
  navigate,
}: {
  state: State;
  route: Route;
  navigate: (route: Route) => void;
}) {
  const currentDate = useToday();
  const book = route.book ?? "all",
    asOf = route.from || currentDate;
  const validBook = book === "all" || state.books.some((b) => b.id === book);
  const [days, setDays] = useState("90"),
    [kind, setKind] = useState("all"),
    [reminders, setReminders] = useState(false);
  const end = useMemo(() => {
    try {
      return calendarEnd(asOf, Number(days));
    } catch {
      return "";
    }
  }, [asOf, days]);
  const items = useMemo(
    () => (validBook ? attentionItems(state, asOf, book === "all" ? "" : book) : []),
    [state, asOf, book, validBook],
  );
  const calendar = useMemo(
    () => (validBook && end ? financialCalendar(state, asOf, end, book === "all" ? "" : book) : []),
    [state, asOf, end, book, validBook],
  );
  const visible = items.filter((i) => kind === "all" || i.kind === kind);
  const names = new Map(state.books.map((b) => [b.id, b.name]));
  const accounts = paymentAccounts(state).filter((a) => book === "all" || a.bookId === book);
  const recurring = workspaceData(state).recurring.filter(
    (r) => book === "all" || r.bookId === book,
  );
  const change = (nextBook: string, date?: string) =>
    navigate({ page: "attention", book: nextBook, from: date });
  return (
    <div className="finance-page attention-page">
      <div className="page-heading">
        <PageTitle page="attention">Needs attention & calendar</PageTitle>
        <p className="page-subtitle">
          Review outstanding work, upcoming bills and expected receipts.
        </p>
      </div>
      <section className="panel">
        <div className="attention-scope">
          <Field label="Book">
            <select value={book} onChange={(e) => change(e.target.value, route.from)}>
              <option value="all">All books</option>
              {!validBook && <option value={book}>Unavailable book</option>}
              {state.books.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Review date">
            <input
              type="date"
              required
              value={asOf}
              onChange={(e) => {
                if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) change(book, e.target.value);
              }}
            />
          </Field>
          {route.from && (
            <button type="button" className="secondary" onClick={() => change(book)}>
              Use today
            </button>
          )}
        </div>
        <p className="quiet">
          The queue uses current record status at the selected date, rather than reconstructing past
          configurations. Unassigned inbox items appear under All books.
        </p>
      </section>
      {!validBook ? (
        <p className="alert" role="alert">
          Choose an available book to review its records.
        </p>
      ) : (
        <>
          <section className="panel" aria-labelledby="attention-queue-title">
            <div className="panel-heading">
              <h2 id="attention-queue-title">Review queue · {items.length}</h2>
            </div>
            <div className="panel-body">
              <Field label="Show tasks">
                <select value={kind} onChange={(e) => setKind(e.target.value)}>
                  <option value="all">All tasks</option>
                  <option value="invoice">Overdue invoices</option>
                  <option value="recurring">Due schedules</option>
                  <option value="renewal">Renewals</option>
                  <option value="review">Household reviews</option>
                  <option value="cancellation">Cancellation deadlines</option>
                  <option value="import">Pending imports</option>
                  <option value="inbox">New documents</option>
                  <option value="reconcile">Statement coverage</option>
                </select>
              </Field>
              {!visible.length ? (
                <p>
                  {items.length
                    ? "No tasks match this filter."
                    : "No outstanding tasks were found in the checks shown here. Review the setup and coverage checklist below for missing information."}
                </p>
              ) : (
                <ul className="attention-list">
                  {visible.map((item) => (
                    <li key={item.id}>
                      <div>
                        <span className="quiet">
                          {item.date} · {names.get(item.bookId) ?? "Unassigned"} · {item.kind}
                        </span>
                        <h3>{item.title}</h3>
                        <p>{item.detail}</p>
                        {item.cents !== undefined && <p>{money(item.cents)}</p>}
                      </div>
                      <RouteLink route={sourceRoute(item)} navigate={navigate}>
                        Review
                      </RouteLink>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
          <section className="panel" aria-labelledby="attention-calendar-title">
            <div className="panel-heading">
              <h2 id="attention-calendar-title">Upcoming calendar</h2>
            </div>
            <div className="panel-body">
              <div className="form-grid">
                <Field label="Calendar window">
                  <select value={days} onChange={(e) => setDays(e.target.value)}>
                    <option value="30">30 days</option>
                    <option value="90">90 days</option>
                    <option value="366">366 days</option>
                  </select>
                </Field>
              </div>
              <p>
                Planned bills, recurring income, outstanding invoices and renewal deadlines. Matched
                bill occurrences are omitted. Overdue schedules stay in the review queue until their
                next date is updated. Card purchases are bills here even though they are excluded
                from bank cash forecasts.
              </p>
              {!end ? (
                <p className="alert" role="alert">
                  The window extends past the supported calendar. Choose an earlier review date or
                  shorter window.
                </p>
              ) : (
                <>
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={reminders}
                      onChange={(e) => setReminders(e.target.checked)}
                    />{" "}
                    Include a reminder one day before each event
                  </label>
                  <button
                    type="button"
                    className="secondary"
                    disabled={!calendar.length}
                    onClick={() =>
                      download(
                        calendarIcs(state.id, calendar, new Date().toISOString(), reminders),
                        `tillpool-calendar-${asOf}.ics`,
                        "text/calendar;charset=utf-8",
                      )
                    }
                  >
                    Export calendar (.ics)
                  </button>
                  <p className="quiet">
                    The file contains financial event names. Import only into a calendar you intend
                    to share them with. Reminders depend on that calendar’s settings; Tillpool sends
                    no background notifications. Reimporting updates depends on your calendar app;
                    remove outdated events after schedule changes.
                  </p>
                  {!calendar.length ? (
                    <p>No upcoming events in this window.</p>
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <caption>
                          {asOf} through {end} · planned amounts in USD
                        </caption>
                        <thead>
                          <tr>
                            <th>Date</th>
                            <th>Event</th>
                            <th>Book</th>
                            <th>Type</th>
                            <th>Amount</th>
                            <th>Source</th>
                          </tr>
                        </thead>
                        <tbody>
                          {calendar.map((item) => (
                            <tr key={item.id}>
                              <td>{item.date}</td>
                              <th scope="row">{item.title}</th>
                              <td>{names.get(item.bookId)}</td>
                              <td>{item.kind}</td>
                              <td className="numeric">
                                {item.cents === undefined ? "—" : money(item.cents)}
                              </td>
                              <td>
                                <RouteLink route={sourceRoute(item)} navigate={navigate}>
                                  Review source
                                </RouteLink>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </div>
          </section>
          <section className="panel">
            <div className="panel-heading">
              <h2>Setup & completeness</h2>
            </div>
            <div className="panel-body">
              <p>
                These checks describe recorded coverage. They cannot detect an account or bill you
                have not entered.
              </p>
              <ol className="attention-setup">
                <li>
                  <RouteLink route={{ page: "configuration" }} navigate={navigate}>
                    Review household members and business books
                  </RouteLink>
                  . {state.books.length} books configured.
                </li>
                <li>
                  <RouteLink route={{ page: "accounts" }} navigate={navigate}>
                    Review accounts and opening balances
                  </RouteLink>
                  . {accounts.length} payment accounts in this scope. Confirm that all active bank
                  and card accounts are represented.
                </li>
                <li>
                  <RouteLink
                    route={{ page: "recurring", book: book === "all" ? undefined : book }}
                    navigate={navigate}
                  >
                    Review bills and paydays
                  </RouteLink>
                  . {recurring.filter((r) => r.status === "active").length} active schedules.
                  Variable amounts and card payment dates require your review.
                </li>
                <li>
                  <RouteLink
                    route={{
                      page: "monthly-review",
                      book: book === "all" ? "household" : book,
                      from: `${asOf.slice(0, 7)}-01`,
                    }}
                    navigate={navigate}
                  >
                    Reconcile and review a representative month
                  </RouteLink>{" "}
                  before relying on forecasts or importing older records.
                </li>
                <li>
                  <RouteLink route={{ page: "backup" }} navigate={navigate}>
                    Keep an independent encrypted backup
                  </RouteLink>{" "}
                  and confirm you can restore it.
                </li>
              </ol>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

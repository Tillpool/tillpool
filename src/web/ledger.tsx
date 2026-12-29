import { TodaySummary } from "./today-summary.js";
import { todaySummary } from "../shared/today-summary.js";
import { PeriodFilter, periodLabel } from "./period-filter.js";
import { useEffect, useMemo } from "react";
import { inRange, money, type BookId, type State, type DateRange } from "../shared/domain.js";
import { filterTransactions, transactionRecords } from "../shared/transactions.js";
import { ownershipLabel, portfolioData } from "../shared/portfolio.js";
import { paymentAccounts, paymentType, openingFor } from "../shared/accounts.js";
import { financialTotals, summaryCsv } from "../shared/reports.js";
import { defaultRange, type Preferences } from "./preferences.js";
import type { Route } from "./routes.js";
import { PageTitle, Icon, Field, download, type Submission } from "./ui.js";
import { useToday } from "./use-today.js";
import { InboxCapture } from "./inbox-capture.js";
import type { DocumentStorage } from "./documents.js";
import { InboxOverview } from "./inbox-overview.js";
import { MediaSummary } from "./media-summary.js";
import { RouteLink } from "./route-link.js";
import "./overview.css";
import quietWater from "../../assets/illustrations/quiet-water.svg";
import honeycombCoral from "../../assets/illustrations/honeycomb-coral.svg";
import paperBoat from "../../assets/illustrations/paper-boat.svg";
import { entryTemplate } from "../shared/everyday-entry.js";

export function Overview({
  preferences,
  route,
  changeRoute,
  state,
  busy,
  submit,
  documents,
  record,
  recordIncome,
  browse,
}: {
  preferences: Preferences;
  route: Route;
  changeRoute: (route: Route, replace?: boolean) => void;
  state: State;
  busy: boolean;
  submit: (command: Submission) => Promise<boolean>;
  documents: DocumentStorage;
  record: (book: BookId) => void;
  recordIncome: (book: BookId) => void;
  browse: (route: Route) => void;
}) {
  const asOf = useToday();
  const requestedBook = route.book ?? preferences.defaultBook;
  const book =
    requestedBook === "all" || state.books.some((b) => b.id === requestedBook)
      ? requestedBook
      : "all";
  const current = useMemo(() => todaySummary(state, asOf, book), [state, asOf, book]);
  const range: DateRange = useMemo(
    () =>
      route.from !== undefined || route.through !== undefined
        ? { from: route.from || undefined, through: route.through || undefined }
        : defaultRange(preferences, asOf),
    [route.from, route.through, preferences, asOf],
  );
  useEffect(() => {
    if (route.book !== book || route.from === undefined || route.through === undefined)
      changeRoute(
        { page: "overview", book, from: range.from ?? "", through: range.through ?? "" },
        true,
      );
  }, [route.book, route.from, route.through, book, range.from, range.through, changeRoute]);
  const changeScope = (value: { book?: string; range?: DateRange }) =>
    changeRoute({
      page: "overview",
      book: value.book ?? book,
      from: (value.range ?? range).from ?? "",
      through: (value.range ?? range).through ?? "",
    });
  const books = useMemo(
    () => state.books.filter((b) => book === "all" || b.id === book),
    [state.books, book],
  );
  const { income, expense } = useMemo(
    () => financialTotals(state, range, book),
    [state, range, book],
  );
  const rows = useMemo(
    () =>
      filterTransactions(state, transactionRecords(state), {
        book,
        ...range,
        activity: "all",
        sort: "saved-desc",
      }),
    [state, book, range],
  );
  const predatesOpening = useMemo(() => {
    const openingDates = new Map(
      paymentAccounts(state).map((a) => [a.id, openingFor(state, a).date]),
    );
    const voided = new Set(state.voids.map((v) => v.targetId));
    return state.entries.some(
      (e) =>
        (book === "all" || e.bookId === book) &&
        [
          "income",
          "purchase",
          "transfer",
          "repayment",
          "household",
          "portfolio",
          "finance",
        ].includes(e.kind) &&
        !voided.has(e.linkId) &&
        e.postings.some((p) => (openingDates.get(p.accountId) ?? "") > e.date),
    );
  }, [state, book]);
  const recurringDue = current.attention.filter((item) => item.recurringAction === "match").length;
  const advanceOnly = current.attention.filter((item) => item.recurringAction === "advance").length;
  const overdueInvoices = useMemo(
    () => current.attention.filter((item) => item.kind === "invoice").length,
    [current.attention],
  );
  const bookSummaries = useMemo(() => {
    const endRange: DateRange = { through: range.through };
    const bookIds = new Set(books.map((b) => b.id));
    const accountRoles = new Map<string, { bookId: string; role: "bank" | "card" | "owner-due" }>();
    const latestDate = new Map<string, string>();
    for (const a of state.accounts) {
      if (!bookIds.has(a.bookId)) continue;
      const pt = paymentType(a);
      if (pt) {
        accountRoles.set(a.id, { bookId: a.bookId, role: pt });
        const openDate = openingFor(state, a).date;
        if (openDate > (latestDate.get(a.bookId) ?? "")) latestDate.set(a.bookId, openDate);
      } else if (a.id === `${a.bookId}.owner-due`) {
        accountRoles.set(a.id, { bookId: a.bookId, role: "owner-due" });
      }
    }
    const bankByBook = new Map<string, bigint>();
    const cardByBook = new Map<string, bigint>();
    const dueByBook = new Map<string, bigint>();
    for (const e of state.entries) {
      if (bookIds.has(e.bookId) && e.date > (latestDate.get(e.bookId) ?? ""))
        latestDate.set(e.bookId, e.date);
      if (!inRange(e.date, endRange)) continue;
      for (const p of e.postings) {
        const info = accountRoles.get(p.accountId);
        if (!info) continue;
        const debit = BigInt(p.cents) * (p.side === "debit" ? 1n : -1n);
        if (info.role === "bank")
          bankByBook.set(info.bookId, (bankByBook.get(info.bookId) ?? 0n) + debit);
        else if (info.role === "card")
          cardByBook.set(info.bookId, (cardByBook.get(info.bookId) ?? 0n) - debit);
        else dueByBook.set(info.bookId, (dueByBook.get(info.bookId) ?? 0n) - debit);
      }
    }
    const unresolvedByBook = new Map<string, number>();
    for (const i of current.imports)
      unresolvedByBook.set(i.bookId, (unresolvedByBook.get(i.bookId) ?? 0) + i.count);
    const pData = portfolioData(state);
    const ownerDate = range.through ?? asOf;
    return books.map((b) => ({
      book: b,
      ownerLabel: ownershipLabel(state, b.id, ownerDate, pData),
      through: range.through || latestDate.get(b.id),
      unresolved: unresolvedByBook.get(b.id) ?? 0,
      bank: bankByBook.get(b.id) ?? 0n,
      card: cardByBook.get(b.id) ?? 0n,
      ownerDue: dueByBook.get(b.id) ?? 0n,
    }));
  }, [state, books, range.through, asOf, current.imports]);
  const recentRows = useMemo(
    () =>
      rows.slice(0, 6).map((r) => ({
        row: r,
        template: entryTemplate(state, r.id),
        isRefund: state.financeEvents.some((e) => e.id === r.id && e.type === "refund"),
      })),
    [state, rows],
  );
  const booksById = useMemo(() => new Map(state.books.map((b) => [b.id, b.name])), [state.books]);
  const transactionRoute: Route = {
    page: "transactions",
    book,
    from: range.from ?? "",
    through: range.through ?? "",
    activity: "all",
  };
  const entryBook =
    book !== "all"
      ? book
      : state.books.some((b) => b.id === preferences.defaultBusiness)
        ? preferences.defaultBusiness
        : "household";
  const dailyBook = book === "all" ? "household" : book;
  const dailyAccount = paymentAccounts(state, dailyBook, "bank")[0]?.id;
  return (
    <div className="overview-page">
      <div className="overview-welcome">
        <div className="overview-welcome-copy">
          <PageTitle page="overview">Overview</PageTitle>
          <p className="page-subtitle">Balances, recent activity, and items to review.</p>
          <div className="heading-actions">
            <button className="primary" onClick={() => record(entryBook)}>
              <Icon kind="expense" size={18} /> Record expense
            </button>
            <button className="secondary" onClick={() => recordIncome(entryBook)}>
              <Icon kind="income" size={18} /> Record income
            </button>
            <RouteLink className="overview-browse-link" route={transactionRoute} navigate={browse}>
              View activity <Icon kind="arrow" size={16} />
            </RouteLink>
          </div>
        </div>
        <svg
          className="overview-water-art"
          viewBox="0 0 440 220"
          width="440"
          height="220"
          aria-hidden="true"
          focusable="false"
        >
          <image href={quietWater} width="440" height="220" />
          <image href={honeycombCoral} x="198" y="157" width="67" height="42" />
        </svg>
      </div>
      <TodaySummary
        summary={current}
        state={state}
        book={book}
        asOf={asOf}
        navigate={browse}
        changeBook={(value) => changeScope({ book: value })}
      />
      <section className="overview-finances" aria-label="Financial snapshot">
        <h2 className="overview-report-title section-title">
          <Icon kind="chart" size={19} />
          Financial snapshot
        </h2>
        <section className="overview-scope" aria-label="Overview filters">
          <Field label="Book">
            <select value={book} onChange={(e) => changeScope({ book: e.target.value })}>
              <option value="all">All books</option>
              {state.books.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </Field>
          <PeriodFilter
            key={`${range.from ?? ""}/${range.through ?? ""}`}
            range={range}
            setRange={(value) => changeScope({ range: value })}
          />
          <button
            className="secondary overview-export"
            onClick={() =>
              download(
                summaryCsv(state, range, book, asOf),
                `tillpool-summary-${range.from || "all"}-${range.through || "all"}.csv`,
                "text/csv;charset=utf-8",
              )
            }
          >
            <Icon kind="download" size={16} /> Export summary
          </button>
        </section>
        {predatesOpening && (
          <p className="alert error">
            Some movements predate their account’s opening balance. Review opening dates in Accounts
            before relying on these reports.
          </p>
        )}
        <section className="overview-snapshot" aria-labelledby="overview-snapshot-title">
          <div className="overview-caption">
            <h2 id="overview-snapshot-title">In this period</h2>
            <span>{periodLabel(range)} · USD</span>
          </div>
          <dl className="overview-metrics">
            <div>
              <dt>Income</dt>
              <dd>{money(income)}</dd>
            </div>
            <div>
              <dt>Expenses</dt>
              <dd>{money(expense)}</dd>
            </div>
            <div>
              <dt>Income − expenses</dt>
              <dd>{money(income - expense)}</dd>
            </div>
          </dl>
          <details className="overview-explanation">
            <summary>What’s included?</summary>
            <p>
              Income and expenses for{" "}
              {book === "all" ? "the household and every business" : "this book"}, including fees
              and refunds. Transfers and repayments are excluded from these totals.
              {book === "all" || book === "household"
                ? " Household income includes take-home deposits, rather than gross wages or withholding."
                : ""}{" "}
              This difference is not the change in your bank balance.
            </p>
          </details>
        </section>
      </section>
      <div className="overview-columns overview-workbench">
        <InboxOverview state={state} local={documents.local} open={() => browse({ page: "inbox" })}>
          <InboxCapture
            state={state}
            busy={busy}
            submit={submit}
            documents={documents}
            compact
            navigate={browse}
          />
        </InboxOverview>
        <section
          className="overview-panel overview-attention"
          aria-labelledby="overview-attention-title"
        >
          <div className="overview-panel-heading">
            <div>
              <h2 id="overview-attention-title" className="section-title">
                <Icon kind="reconcile" size={19} />
                Needs attention
              </h2>
              <p>
                {book === "all" ? "All books" : state.books.find((b) => b.id === book)?.name} · As
                of today
              </p>
            </div>
          </div>
          <RouteLink
            className="overview-attention-link"
            route={{ page: "attention", book }}
            navigate={browse}
          >
            Open review queue & calendar <Icon kind="arrow" size={16} />
          </RouteLink>
          {recurringDue > 0 && (
            <RouteLink
              className="overview-attention-link"
              route={{
                page: "recurring",
                book: book === "all" ? undefined : book,
                filter: "due",
              }}
              navigate={browse}
            >
              <Icon kind="calendar" />
              <span>
                <strong>
                  {recurringDue} recurring {recurringDue === 1 ? "item" : "items"} due
                </strong>
                <small>Today or earlier</small>
              </span>
              <Icon kind="chevron" size={16} />
            </RouteLink>
          )}
          {advanceOnly > 0 && (
            <RouteLink
              className="overview-attention-link"
              route={{
                page: "recurring",
                book: book === "all" ? undefined : book,
                filter: "advance",
              }}
              navigate={browse}
            >
              <Icon kind="calendar" />
              <span>
                <strong>
                  {advanceOnly} matched {advanceOnly === 1 ? "schedule" : "schedules"} to review
                </strong>
                <small>Advance the saved date in Schedule &amp; status</small>
              </span>
              <Icon kind="chevron" size={16} />
            </RouteLink>
          )}
          {overdueInvoices > 0 && (
            <RouteLink
              className="overview-attention-link"
              route={{
                page: "receivables",
                book: book === "all" ? undefined : book,
                filter: "overdue",
              }}
              navigate={browse}
            >
              <Icon kind="invoice" />
              <span>
                <strong>
                  {overdueInvoices} overdue {overdueInvoices === 1 ? "invoice" : "invoices"}
                </strong>
                <small>Review customer payments</small>
              </span>
              <Icon kind="chevron" size={16} />
            </RouteLink>
          )}
          {!recurringDue && !advanceOnly && !overdueInvoices && (
            <p className="overview-all-clear">
              <Icon kind="check" size={18} /> No recurring items due or overdue invoices.
            </p>
          )}
          <nav className="overview-shortcuts" aria-label="Daily shortcuts">
            <RouteLink route={{ page: "transfer", book: dailyBook }} navigate={browse}>
              <Icon kind="transfer" size={17} /> Transfer money
            </RouteLink>
            <RouteLink route={{ page: "reconcile", account: dailyAccount }} navigate={browse}>
              <Icon kind="reconcile" size={17} /> Reconcile an account
            </RouteLink>
            <RouteLink
              route={{ page: "budgets", book: dailyBook, from: `${asOf.slice(0, 7)}-01` }}
              navigate={browse}
            >
              <Icon kind="budget" size={17} /> This month’s budget
            </RouteLink>
            <small>
              Shortcuts: {state.books.find((b) => b.id === dailyBook)?.name} · Current month
            </small>
          </nav>
        </section>
      </div>
      <section
        className="overview-panel overview-balances"
        aria-labelledby="overview-balances-title"
      >
        <div className="overview-panel-heading">
          <div>
            <h2 id="overview-balances-title" className="section-title">
              <Icon kind="accounts" size={19} />
              Your books
            </h2>
            <p>
              Recorded balances through {range.through || "each book’s latest recorded date below"}.
              These are not live bank balances.
            </p>
          </div>
          <RouteLink route={{ page: "accounts" }} navigate={browse}>
            Manage accounts
          </RouteLink>
        </div>
        <div className="overview-book-list">
          {bookSummaries.map(
            ({ book: b, ownerLabel, through, unresolved, bank, card, ownerDue }) => (
              <article className="overview-book" key={b.id}>
                <div className="overview-book-heading">
                  <span className="overview-book-icon">
                    <Icon kind={b.kind === "household" ? "home" : "briefcase"} size={18} />
                  </span>
                  <div>
                    <RouteLink
                      className="overview-book-name"
                      route={{ ...transactionRoute, book: b.id }}
                      navigate={browse}
                    >
                      {b.name}
                      <Icon kind="chevron" size={14} />
                    </RouteLink>
                    <p>{ownerLabel}</p>
                  </div>
                </div>
                <dl className="overview-book-balances">
                  <div>
                    <dt>In bank</dt>
                    <dd>{money(bank)}</dd>
                  </div>
                  <div>
                    <dt>Card debt</dt>
                    <dd>{money(card)}</dd>
                  </div>
                  <div>
                    <dt>Owed to household</dt>
                    <dd>{b.kind === "business" ? money(ownerDue) : "—"}</dd>
                  </div>
                </dl>
                <p className="overview-balance-context">
                  Recorded through {through ?? "no recorded date"} · {unresolved} unresolved import
                  rows.{" "}
                  <RouteLink route={{ page: "attention", book: b.id }} navigate={browse}>
                    Review coverage
                  </RouteLink>
                  . Unentered or unresolved activity may change these balances; see Today for
                  account cash projections and omitted assumptions.
                </p>
              </article>
            ),
          )}
        </div>
        <div className="overview-panel-footer">
          <RouteLink
            route={{
              page: "monthly-review",
              book: book === "all" ? "household" : book,
              from: `${(range.through && range.through < asOf ? range.through : asOf).slice(0, 7)}-01`,
            }}
            navigate={browse}
          >
            <Icon kind="reconcile" size={16} /> Open monthly review
          </RouteLink>
        </div>
      </section>
      <section className="overview-panel overview-recent" aria-labelledby="overview-recent-title">
        <div className="overview-panel-heading">
          <div>
            <h2 id="overview-recent-title" className="section-title">
              <Icon kind="transactions" size={19} />
              Recent activity
            </h2>
            <p>
              {rows.length
                ? `Last ${Math.min(rows.length, 6)} of ${rows.length} transactions · Most recently saved first`
                : "Selected books and period"}
            </p>
          </div>
          <RouteLink route={{ ...transactionRoute, sort: "saved-desc" }} navigate={browse}>
            View all transactions <Icon kind="arrow" size={16} />
          </RouteLink>
        </div>
        {recentRows.length ? (
          <ul className="overview-activity">
            {recentRows.map(({ row: r, template, isRefund }) => (
              <li key={r.id}>
                <RouteLink
                  className="overview-activity-link"
                  route={{ page: "transactions", record: r.id, activity: "all", book }}
                  navigate={browse}
                >
                  <span className="overview-activity-icon">
                    <Icon
                      kind={
                        isRefund
                          ? "return"
                          : r.type === "income"
                            ? "income"
                            : r.type === "expense"
                              ? "expense"
                              : r.type === "repayment"
                                ? "repeat"
                                : r.type === "owner"
                                  ? "ownership"
                                  : r.type === "settlement"
                                    ? "invoice"
                                    : "transfer"
                      }
                      size={18}
                    />
                  </span>
                  <span className="overview-activity-description">
                    <strong>{r.description}</strong>
                    <small>
                      {r.date} · {r.label} · {r.bookIds.map((id) => booksById.get(id)).join(" · ")}
                    </small>
                  </span>
                  <span className="overview-activity-amount">
                    <strong>{money(r.cents)}</strong>
                    {r.voided && <small>Voided</small>}
                  </span>
                  <Icon kind="chevron" size={16} />
                </RouteLink>
                {template && (
                  <RouteLink
                    className="overview-repeat text-button"
                    route={{
                      page: r.type === "income" ? "income" : "expense",
                      book: template.bookId,
                      repeat: r.id,
                    }}
                    navigate={browse}
                  >
                    Record another like this
                  </RouteLink>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <div className="empty">
            <img className="empty-illustration" src={paperBoat} width="180" height="120" alt="" />
            <p>No transactions in this period.</p>
            <p>Choose another period or record your first income or expense.</p>
          </div>
        )}
        {rows.length > 0 && (
          <p className="overview-activity-note">
            Amounts are full payments, including transfers and repayments; they are not income or
            expense totals.
          </p>
        )}
      </section>
      <MediaSummary state={state} />
    </div>
  );
}

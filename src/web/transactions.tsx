import { returnSource } from "../shared/returns-finance.js";
import { isDebtMovement } from "../shared/wealth-finance.js";
import { parseMoney } from "../shared/money.js";
import { useId, useMemo, useState } from "react";
import {
  money,
  purchaseOutstanding,
  type Account,
  type Purchase,
  type State,
} from "../shared/domain.js";
import {
  transactionRecords,
  transactionCategories,
  transactionEffects,
  transactionEffectTotals,
  filterTransactions,
  transactionsCsv,
  TRANSACTION_TYPES,
  type TransactionRecord,
} from "../shared/transactions.js";
import { workspaceData, intakeTransactionIds } from "../shared/workspace.js";
import { paymentAccounts, paymentType } from "../shared/accounts.js";
import { fromBase64 } from "../shared/backup.js";
import type { Route } from "./routes.js";
import { PageTitle, Field, Icon, download, today } from "./ui.js";
import { PERIOD_PRESETS, presetRange } from "./preferences.js";
import { CorrectionDetails } from "./corrections.js";
import { ImportEvidence } from "./import-evidence.js";
import { RouteLink } from "./route-link.js";
import "./transactions.css";
import { entryTemplate } from "../shared/everyday-entry.js";

const typeLabels = {
  expense: "Expenses",
  income: "Income",
  transfer: "Transfers",
  repayment: "Repayments",
  owner: "Owner transactions",
  settlement: "Settlements",
};
const sortOptions = [
  ["date-desc", "Date: newest first"],
  ["date-asc", "Date: oldest first"],
  ["amount-desc", "Amount: largest first"],
  ["amount-asc", "Amount: smallest first"],
  ["description", "Description: A–Z"],
  ["saved-desc", "Recently saved"],
] as const;
const signedMoney = (cents: bigint) => `${cents > 0n ? "+" : ""}${money(cents)}`;
export function TransactionsPage({
  state,
  route,
  navigate,
  correct,
  repay,
}: {
  state: State;
  route: Route;
  navigate: (route: Route) => void;
  correct: (id: string) => void;
  repay: (purchase: Purchase) => void;
}) {
  const [search, setSearch] = useState("");
  const records = useMemo(() => transactionRecords(state), [state]);
  const rows = useMemo(
    () => filterTransactions(state, records, { ...route, search }),
    [state, records, route, search],
  );
  const effects = useMemo(() => transactionEffects(state, rows, route), [state, rows, route]);
  const totals = useMemo(() => transactionEffectTotals(effects), [effects]);
  const activeCount = useMemo(() => rows.filter((r) => !r.voided).length, [rows]);
  const booksById = useMemo(() => new Map(state.books.map((b) => [b.id, b.name])), [state.books]);
  const accountsById = useMemo(
    () => new Map(state.accounts.map((a) => [a.id, a])),
    [state.accounts],
  );
  const selectedAccount = route.account ? accountsById.get(route.account) : undefined,
    accountRole = selectedAccount ? paymentType(selectedAccount) : undefined,
    bookName =
      !route.book || route.book === "all"
        ? "all books"
        : (booksById.get(route.book) ?? "an unavailable book");
  const linkedRecord = route.record
    ? records.find((record) => record.id === route.record)
    : undefined;
  const [limit, setLimit] = useState(50);
  const dateKey = `${route.from ?? ""}/${route.through ?? ""}`;
  const [dateDraft, setDateDraft] = useState({
    base: dateKey,
    from: route.from ?? "",
    through: route.through ?? "",
  });
  const dates =
    dateDraft.base === dateKey
      ? dateDraft
      : { base: dateKey, from: route.from ?? "", through: route.through ?? "" };
  const setDates = (value: { from: string; through: string }) =>
    setDateDraft({ ...value, base: dateKey });
  const [dateError, setDateError] = useState("");
  const change = (values: Partial<Route>) => {
    setLimit(50);
    navigate({ ...route, ...values });
  };
  const reset = () => {
    setSearch("");
    setDates({ from: "", through: "" });
    setDateError("");
    setLimit(50);
    navigate({ page: "transactions" });
  };
  const accounts = useMemo(() => {
    const relatedAccounts = new Set(
      records.filter((r) => r.bookIds.includes(route.book ?? "")).flatMap((r) => r.accountIds),
    );
    return paymentAccounts(state).filter(
      (a) =>
        !route.book || route.book === "all" || a.bookId === route.book || relatedAccounts.has(a.id),
    );
  }, [state, records, route.book]);
  const categories = useMemo(
    () =>
      [
        ...new Set(
          records
            .filter((r) => !route.book || route.book === "all" || r.bookIds.includes(route.book))
            .flatMap((r) => transactionCategories(r, route.book)),
        ),
      ].sort(),
    [records, route.book],
  );
  const appliedFilters: { name: string; label: string; clear: Partial<Route> }[] = [];
  if (route.account)
    appliedFilters.push({
      name: "account",
      label: `Account: ${selectedAccount ? `${state.books.find((b) => b.id === selectedAccount.bookId)?.name} · ${selectedAccount.name}` : "Unavailable account"}`,
      clear: { account: undefined },
    });
  if (route.category)
    appliedFilters.push({
      name: "category",
      label: `Category: ${route.category}`,
      clear: { category: undefined },
    });
  if (route.from || route.through)
    appliedFilters.push({
      name: "date",
      label: `Dates: ${route.from || "First entry"} – ${route.through || "Latest entry"}`,
      clear: { from: undefined, through: undefined },
    });
  if (route.activity && route.activity !== "active")
    appliedFilters.push({
      name: "status",
      label: route.activity === "voided" ? "Voided records" : "All records",
      clear: { activity: undefined },
    });
  if (route.sort && route.sort !== "date-desc")
    appliedFilters.push({
      name: "sort",
      label: sortOptions.find(([value]) => value === route.sort)![1],
      clear: { sort: undefined },
    });
  const unknown =
    (route.book && route.book !== "all" && !state.books.some((b) => b.id === route.book)) ||
    (route.account && !state.accounts.some((a) => a.id === route.account));
  return (
    <>
      <div className="page-heading heading-row">
        <div>
          <PageTitle page="transactions">Transactions</PageTitle>
          <p className="page-subtitle">
            Browse the money moving through your household and businesses.
          </p>
        </div>
        <div className="transaction-page-actions">
          <RouteLink
            className="primary"
            route={{ page: "expense", book: route.book === "all" ? undefined : route.book }}
            navigate={navigate}
          >
            <Icon kind="expense" size={18} /> Record expense
          </RouteLink>
          <RouteLink
            className="secondary"
            route={{ page: "income", book: route.book === "all" ? undefined : route.book }}
            navigate={navigate}
          >
            <Icon kind="income" size={18} /> Record income
          </RouteLink>
          <button
            className="secondary"
            disabled={!rows.length}
            onClick={() =>
              download(
                transactionsCsv(state, rows, route),
                "tillpool-transactions.csv",
                "text/csv;charset=utf-8",
              )
            }
          >
            <Icon kind="download" size={18} />
            Export results
          </button>
        </div>
      </div>
      {route.record && (
        <p className="alert">
          {linkedRecord
            ? "Viewing one linked transaction."
            : "This linked transaction is unavailable in this workspace."}{" "}
          <button className="text-button" onClick={() => change({ record: undefined })}>
            Browse all transactions
          </button>
        </p>
      )}
      {!route.record && (
        <section
          className={`panel transaction-filters${records.length ? "" : " transaction-filters-empty"}`}
          aria-label="Transaction filters"
        >
          <div className="transaction-primary-filters">
            {records.length > 0 && (
              <div className="transaction-search">
                <Field label="Search descriptions, owners, notes or references">
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setLimit(50);
                    }}
                    placeholder="Payee, payer, owner, reference, memo…"
                  />
                </Field>
              </div>
            )}
            <Field label="Book">
              <select
                value={route.book ?? "all"}
                onChange={(e) => change({ book: e.target.value, account: undefined })}
              >
                <option value="all">All books</option>
                {route.book &&
                  route.book !== "all" &&
                  !state.books.some((b) => b.id === route.book) && (
                    <option value={route.book}>Unavailable book</option>
                  )}
                {state.books.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </Field>
            {(records.length > 0 || route.type) && (
              <Field label="Transaction type">
                <select
                  value={route.type ?? ""}
                  onChange={(e) => change({ type: (e.target.value as Route["type"]) || undefined })}
                >
                  <option value="">All types</option>
                  {TRANSACTION_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {typeLabels[t]}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </div>
          {(records.length > 0 || route.type || appliedFilters.length > 0) && (
            <div className="transaction-filter-actions">
              {search && (
                <button
                  className="secondary"
                  onClick={() => {
                    setSearch("");
                    setLimit(50);
                  }}
                >
                  Clear search
                </button>
              )}
              <button className="secondary" onClick={reset}>
                Reset filters
              </button>
            </div>
          )}
          {appliedFilters.length > 0 && (
            <div
              className="transaction-applied-filters"
              role="group"
              aria-label="Applied transaction filters"
            >
              {appliedFilters.map((filter) => (
                <button
                  key={filter.name}
                  type="button"
                  aria-label={`Remove ${filter.name} filter: ${filter.label}`}
                  onClick={() => {
                    if (filter.name === "date") {
                      setDates({ from: "", through: "" });
                      setDateError("");
                    }
                    change(filter.clear);
                  }}
                >
                  <span>{filter.label}</span>
                  <Icon kind="close" size={14} />
                </button>
              ))}
            </div>
          )}
          {(records.length > 0 || appliedFilters.length > 0) && (
            <details className="transaction-more-filters">
              <summary>
                More filters{" "}
                <span>
                  {appliedFilters.length
                    ? `${appliedFilters.length} applied`
                    : "Account, category, dates & sorting"}
                </span>
              </summary>
              <div className="transaction-filter-grid">
                {" "}
                <Field label="Account">
                  <select
                    value={route.account ?? ""}
                    onChange={(e) => change({ account: e.target.value || undefined })}
                  >
                    <option value="">All accounts</option>
                    {route.account && !accounts.some((a) => a.id === route.account) && (
                      <option value={route.account}>
                        {state.accounts.some((a) => a.id === route.account)
                          ? "Selected account outside this book"
                          : "Unavailable account"}
                      </option>
                    )}
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {state.books.find((b) => b.id === a.bookId)?.name} · {a.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Status">
                  <select
                    value={route.activity ?? "active"}
                    onChange={(e) => change({ activity: e.target.value as Route["activity"] })}
                  >
                    <option value="active">Active records</option>
                    <option value="voided">Voided records</option>
                    <option value="all">All records</option>
                  </select>
                </Field>
                <Field label="Category">
                  <select
                    value={route.category ?? ""}
                    onChange={(e) => change({ category: e.target.value || undefined })}
                  >
                    <option value="">All categories</option>
                    {route.category && !categories.includes(route.category) && (
                      <option>{route.category}</option>
                    )}
                    {categories.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Sort by">
                  <select
                    value={route.sort ?? "date-desc"}
                    onChange={(e) => change({ sort: e.target.value as Route["sort"] })}
                  >
                    {sortOptions.map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>{" "}
              <div className="quick-choices" role="group" aria-label="Transaction date presets">
                {PERIOD_PRESETS.map((p) => (
                  <button
                    type="button"
                    key={p}
                    aria-pressed={
                      (route.from ?? "") === (presetRange(p, today()).from ?? "") &&
                      (route.through ?? "") === (presetRange(p, today()).through ?? "")
                    }
                    onClick={() => {
                      const d = presetRange(p, today());
                      setDates({ from: d.from ?? "", through: d.through ?? "" });
                      setDateError("");
                      change({ from: d.from ?? "", through: d.through ?? "" });
                    }}
                  >
                    {p}
                  </button>
                ))}
              </div>
              <form
                className="transaction-date-filter"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (dates.from && dates.through && dates.from > dates.through) {
                    setDateError("From must be on or before Through.");
                    return;
                  }
                  setDateError("");
                  change({ from: dates.from, through: dates.through });
                }}
              >
                <Field label="From">
                  <input
                    type="date"
                    value={dates.from}
                    onChange={(e) => setDates({ ...dates, from: e.target.value })}
                  />
                </Field>
                <Field label="Through">
                  <input
                    type="date"
                    value={dates.through}
                    onChange={(e) => setDates({ ...dates, through: e.target.value })}
                  />
                </Field>
                <button className="secondary">Apply dates</button>
              </form>
              {dateError && (
                <p className="alert error" role="alert">
                  {dateError}
                </p>
              )}
            </details>
          )}
        </section>
      )}
      {unknown && (
        <p className="alert error">
          This link refers to a book or account that is unavailable. Reset filters to browse your
          records.
        </p>
      )}
      {rows.length > 0 && (
        <section className="panel transaction-summary" aria-label="Filtered transaction totals">
          <div className="panel-heading">
            <h2>Filtered totals</h2>
            <span>
              {activeCount} active · {rows.length - activeCount} voided · All matching results
            </span>
          </div>
          <dl className="transaction-total-grid">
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
              <dt>
                {route.account
                  ? accountRole === "card"
                    ? "Card debt change"
                    : "Account change"
                  : "Net bank change"}
              </dt>
              <dd>{signedMoney(route.account ? totals.account : totals.bank)}</dd>
            </div>
          </dl>
          <details className="transaction-total-help">
            <summary>How to read these totals</summary>{" "}
            <p>
              Income and expenses use actual ledger amounts in {bookName}, including splits and
              fees. Voided records contribute zero.
            </p>
            {route.category && (
              <p>
                A category match selects a whole transaction. Totals include its other allocations
                in the selected books.
              </p>
            )}
            <p>
              {route.account ? (
                <>
                  Change in{" "}
                  {selectedAccount
                    ? `${state.books.find((b) => b.id === selectedAccount.bookId)?.name} · ${selectedAccount.name}`
                    : "the selected account"}{" "}
                  from matching records, not its balance.{" "}
                  {accountRole === "card"
                    ? "Positive adds to debt; negative reduces it."
                    : "Positive increases the account; negative reduces it."}
                </>
              ) : (
                <>
                  Bank change uses matching bank postings. Transfers between included bank accounts
                  cancel; card purchases affect cash when a card payment is included.
                </>
              )}
            </p>
          </details>
        </section>
      )}
      <section className="ledger-section transaction-results">
        <div className="section-header">
          <h2>
            {rows.length} {rows.length === 1 ? "transaction" : "transactions"}
          </h2>
          <span>
            Business income is gross; household income shows deposits; other amounts show full
            payments · USD
          </span>
        </div>
        {!rows.length ? (
          <div className="empty">
            {route.record ? (
              linkedRecord ? (
                <>
                  <p>This transaction is hidden by the current filters.</p>
                  <button
                    className="secondary"
                    onClick={() => {
                      setSearch("");
                      setDateError("");
                      navigate({ page: "transactions", record: linkedRecord.id, activity: "all" });
                    }}
                  >
                    Clear filters and view transaction
                  </button>
                </>
              ) : (
                <p>
                  It may belong to another workspace. Browse all transactions to find a record here.
                </p>
              )
            ) : !records.length && !unknown ? (
              <>
                <h3>No transactions yet</h3>
                <p>
                  Record an expense or income above, import bank activity, or add documents to the
                  inbox for review.
                </p>
                <div className="transaction-empty-actions">
                  <RouteLink
                    className="secondary"
                    route={{ page: "imports", view: "bank", account: route.account }}
                    navigate={navigate}
                  >
                    <Icon kind="import" size={18} /> Import bank activity
                  </RouteLink>
                  <RouteLink
                    className="secondary"
                    route={{ page: "inbox", book: route.book === "all" ? undefined : route.book }}
                    navigate={navigate}
                  >
                    <Icon kind="inbox" size={18} /> Add a document
                  </RouteLink>
                </div>
              </>
            ) : (
              <>
                <p>No transactions match these filters.</p>
                <p>Try another account, date range or status.</p>
                <button className="secondary" onClick={reset}>
                  Reset filters
                </button>
              </>
            )}
          </div>
        ) : route.record && rows[0] ? (
          <article className="transaction-record">
            <div className="transaction-record-heading">
              <div>
                <h3>{rows[0].description}</h3>
                <p>
                  {rows[0].date} · {rows[0].label}
                  {rows[0].voided ? " · Voided" : ""}
                </p>
                <p>{rows[0].category}</p>
              </div>
              <div className="transaction-record-amounts">
                <span>
                  Full amount<strong>{money(rows[0].cents)}</strong>
                </span>
                {route.account && (
                  <span>
                    {accountRole === "card" ? "Card debt change" : "Account change"}
                    <strong>{signedMoney(effects.get(rows[0].id)!.account)}</strong>
                  </span>
                )}
              </div>
            </div>
            <TransactionDetails
              record={rows[0]}
              state={state}
              correct={correct}
              repay={repay}
              navigate={navigate}
              scope={route}
            />
          </article>
        ) : (
          <div className="table-scroll">
            <table className="transaction-browser" role="table" aria-label="Transactions">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">
                    Date
                  </th>
                  <th role="columnheader" scope="col">
                    Description / type
                  </th>
                  <th role="columnheader" scope="col">
                    Books / accounts
                  </th>
                  <th role="columnheader" scope="col">
                    Category
                  </th>
                  <th role="columnheader" scope="col" className="numeric-cell">
                    Full amount
                  </th>
                  {route.account && (
                    <th role="columnheader" scope="col" className="numeric-cell">
                      {accountRole === "card" ? "Card debt change" : "Account change"}
                    </th>
                  )}
                </tr>
              </thead>
              <tbody role="rowgroup">
                {rows.slice(0, limit).map((r) => (
                  <TransactionRow
                    key={r.id}
                    record={r}
                    state={state}
                    booksById={booksById}
                    accountsById={accountsById}
                    correct={correct}
                    repay={repay}
                    navigate={navigate}
                    initiallyExpanded={route.record === r.id}
                    accountChange={route.account ? effects.get(r.id)!.account : undefined}
                    accountRole={accountRole}
                    scope={route}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
        {rows.length > limit && (
          <div className="transaction-more">
            <p>
              Showing {limit} of {rows.length}
            </p>
            <button className="secondary" onClick={() => setLimit(limit + 50)}>
              Show {Math.min(50, rows.length - limit)} more
            </button>
          </div>
        )}
      </section>
      <p className="quiet">
        Row amounts show full payments. Transfers and repayments may move money already recorded as
        income or expenses. Manage opening balances in{" "}
        <RouteLink route={{ page: "accounts" }} navigate={navigate}>
          Accounts
        </RouteLink>
        {"."}
      </p>
    </>
  );
}
function TransactionRow({
  record: r,
  state,
  booksById,
  accountsById,
  correct,
  repay,
  navigate,
  initiallyExpanded,
  accountChange,
  accountRole,
  scope,
}: {
  record: TransactionRecord;
  state: State;
  booksById: Map<string, string>;
  accountsById: Map<string, Account>;
  correct: (id: string) => void;
  repay: (purchase: Purchase) => void;
  navigate: (route: Route) => void;
  initiallyExpanded: boolean;
  accountChange?: bigint;
  accountRole?: "bank" | "card";
  scope: Pick<Route, "book" | "account">;
}) {
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const detailId = useId();
  const accounts = r.accountIds.map((id) => accountsById.get(id)).filter((a) => a?.paymentType);
  return (
    <>
      <tr role="row" className={`transaction-row${r.voided ? " voided" : ""}`}>
        <td role="cell" className="date-cell">
          <time dateTime={r.date}>{r.date}</time>
        </td>
        <th role="rowheader" scope="row" className="transaction-description">
          <button
            className="payee-button"
            aria-expanded={expanded}
            aria-controls={expanded ? detailId : undefined}
            onClick={() => setExpanded(!expanded)}
          >
            {r.description}
            <span aria-hidden="true">{expanded ? "−" : "+"}</span>
          </button>
          <small>
            {r.label}
            {r.voided ? " · Voided" : ""}
          </small>
        </th>
        <td role="cell" className="transaction-accounts">
          {r.bookIds.map((id) => booksById.get(id)).join(" · ")}
          <small>{accounts.map((a) => a!.name).join(" · ") || "Outside tracked accounts"}</small>
        </td>
        <td role="cell" className="transaction-category">
          <span className="transaction-mobile-label" aria-hidden="true">
            Category
          </span>
          <span>{r.category || "—"}</span>
        </td>
        <td role="cell" className="numeric-cell transaction-amount">
          <span className="transaction-mobile-label" aria-hidden="true">
            Full amount
          </span>
          <span>{money(r.cents)}</span>
        </td>
        {accountChange !== undefined && (
          <td role="cell" className="numeric-cell transaction-account-change">
            <span className="transaction-mobile-label" aria-hidden="true">
              {accountRole === "card" ? "Card debt change" : "Account change"}
            </span>
            <span>{signedMoney(accountChange)}</span>
            <small>
              {!accountChange
                ? "No change"
                : accountRole === "card"
                  ? accountChange > 0n
                    ? "Debt added"
                    : "Debt reduced"
                  : accountRole === "bank"
                    ? accountChange > 0n
                      ? "Money in"
                      : "Money out"
                    : accountChange > 0n
                      ? "Increase"
                      : "Decrease"}
            </small>
          </td>
        )}
      </tr>
      {expanded && (
        <tr role="row" className="detail-row" id={detailId}>
          <td role="cell" colSpan={accountChange === undefined ? 5 : 6}>
            <TransactionDetails
              record={r}
              state={state}
              correct={correct}
              repay={repay}
              navigate={navigate}
              scope={scope}
            />
          </td>
        </tr>
      )}
    </>
  );
}

function TransactionDetails({
  record: r,
  state,
  correct,
  repay,
  navigate,
  scope,
}: {
  record: TransactionRecord;
  state: State;
  correct: (id: string) => void;
  repay: (purchase: Purchase) => void;
  navigate: (route: Route) => void;
  scope: Pick<Route, "book" | "account">;
}) {
  const purchase = state.purchases.find((p) => p.id === r.id),
    income = state.incomes.find((i) => i.id === r.id),
    outstanding = purchase ? purchaseOutstanding(state, purchase) : 0n;
  const event = state.financeEvents.find((e) => e.id === r.id);
  const debt = event && isDebtMovement(event) ? event : undefined;
  const documents = workspaceData(state).inbox.filter((i) =>
    intakeTransactionIds(i).includes(r.id),
  );
  const accounts = r.accountIds
    .map((id) => state.accounts.find((a) => a.id === id))
    .filter((a) => a?.paymentType);
  const receiptIds =
    purchase?.receiptIds ??
    income?.receiptIds ??
    state.householdTransactions.find((t) => t.id === r.id)?.receiptIds ??
    [];
  const template = useMemo(() => entryTemplate(state, r.id), [state, r.id]);
  const canReturn = useMemo(
    () => !r.voided && !!returnSource(state, r.id),
    [state, r.id, r.voided],
  );
  return (
    <div className="transaction-browser-detail">
      <div>
        <h3>{r.label} details</h3>
        <p>
          <RouteLink
            route={{
              page: "transactions",
              record: r.id,
              activity: "all",
              book: scope.book,
              account: scope.account,
            }}
            navigate={navigate}
          >
            <Icon kind="link" size={16} /> Open transaction link
          </RouteLink>
        </p>
        {template && (
          <p>
            <RouteLink
              route={{
                page: r.type === "income" ? "income" : "expense",
                book: template.bookId,
                repeat: r.id,
              }}
              navigate={navigate}
            >
              Record another like this
            </RouteLink>
          </p>
        )}
        {r.voided && template && (
          <p>
            <RouteLink
              route={{
                page: r.type === "income" ? "income" : "expense",
                book: template.bookId,
                replaceEntry: r.id,
              }}
              navigate={navigate}
            >
              Prepare corrected entry
            </RouteLink>
          </p>
        )}
        {r.memo && <p>{r.memo}</p>}
        {r.reference && !debt && <p>Reference: {r.reference}</p>}
        {debt?.type === "debt-payment" && (
          <p>
            {money(parseMoney(debt.value.principal))} principal ·{" "}
            {money(parseMoney(debt.value.interest))} interest · {money(parseMoney(debt.value.fees))}{" "}
            fees
          </p>
        )}
        {debt && (
          <p>
            <RouteLink
              route={{
                page: "wealth",
                wealthSection: "debts",
                record: debt.value.debtId,
                through: r.date,
              }}
              navigate={navigate}
            >
              View debt · {r.description} as of {r.date}
            </RouteLink>
          </p>
        )}
        {purchase && (
          <p>
            Business share {money(purchase.businessCents)} · Personal share{" "}
            {money(purchase.personalCents)}
          </p>
        )}
        {purchase && (
          <div className="transaction-reimbursement">
            <p>
              Still owed to household: <strong>{money(outstanding)}</strong>
            </p>
            {!r.voided && outstanding > 0n && (
              <button className="secondary" onClick={() => repay(purchase)}>
                <Icon kind="repeat" size={16} /> Record repayment
              </button>
            )}
            {state.repayments
              .filter((p) => p.purchaseId === purchase.id)
              .map((p) => (
                <p key={p.id}>
                  <RouteLink
                    route={{ page: "transactions", record: p.id, activity: "all" }}
                    navigate={navigate}
                  >
                    Repayment · {p.date} · {money(p.cents)}
                    {state.voids.some((v) => v.targetId === p.id) ? " · Voided" : ""}
                  </RouteLink>
                </p>
              ))}
          </div>
        )}
        {r.type === "repayment" && r.reference && !debt && (
          <p>
            <RouteLink
              route={{ page: "transactions", record: r.reference, activity: "all" }}
              navigate={navigate}
            >
              {event?.type === "refund-payment" ? "View original refund" : "View original expense"}
            </RouteLink>
          </p>
        )}
        {income && (
          <p>
            Gross {money(income.grossCents)} · Fees {money(income.feesCents)} · Deposited{" "}
            {money(income.netCents)}
          </p>
        )}
        {canReturn && (
          <p>
            <RouteLink route={{ page: "refunds", record: r.id }} navigate={navigate}>
              <Icon kind="return" size={16} /> Record a refund or return
            </RouteLink>
          </p>
        )}
        {event?.type === "refund" && (
          <p>
            <RouteLink
              route={{ page: "transactions", record: r.reference, activity: "all" }}
              navigate={navigate}
            >
              View original transaction
            </RouteLink>
          </p>
        )}
        <CorrectionDetails state={state} targetId={r.id} correct={correct} />
        <ImportEvidence state={state} targetId={r.id} />
        {receiptIds.map((id) => {
          const receipt = state.receipts.find((r) => r.id === id);
          return (
            receipt && (
              <p key={id}>
                <button
                  className="secondary small"
                  onClick={() =>
                    download(fromBase64(receipt.data), receipt.name, "application/octet-stream")
                  }
                >
                  Download receipt: {receipt.name}
                </button>
              </p>
            )
          );
        })}
        {documents.map((i) => (
          <p key={i.id}>
            <RouteLink route={{ page: "inbox", item: i.id }} navigate={navigate}>
              View document: {i.title}
            </RouteLink>
          </p>
        ))}
        {accounts.map((a) => (
          <p key={a!.id}>
            <RouteLink
              route={{ page: "transactions", account: a!.id, activity: "all" }}
              navigate={navigate}
            >
              All transactions in {state.books.find((b) => b.id === a!.bookId)?.name} · {a!.name}
            </RouteLink>
          </p>
        ))}
        <small>Record ID: {r.id}</small>
      </div>
      <div className="entry-list">
        {state.entries
          .filter(
            (e) =>
              e.linkId === r.id ||
              state.voids.some((v) => v.targetId === r.id && v.id === e.linkId),
          )
          .map((e) => (
            <div className="entry" key={e.id}>
              <strong>
                {state.books.find((b) => b.id === e.bookId)?.name} · {e.date} · {e.kind}
              </strong>
              {e.postings.map((p, i) => (
                <div key={i}>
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
  );
}

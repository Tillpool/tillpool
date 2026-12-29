import { useMemo, useState } from "react";
import type { State } from "../shared/domain.js";
import { money } from "../shared/money.js";
import { accountForecast, affordability, type ForecastOptions } from "../shared/forecast.js";
import { fundingSuggestions } from "../shared/cash-transfers.js";
import { Field } from "./ui.js";

export function CashPlanning({
  state,
  options,
  bookFilter,
}: {
  state: State;
  options: ForecastOptions;
  bookFilter: string;
}) {
  const projection = useMemo(() => accountForecast(state, options), [state, options]);
  const allSuggestions = useMemo(() => fundingSuggestions(state, options), [state, options]);
  const suggestions = useMemo(
    () => allSuggestions.filter((r) => !bookFilter || r.bookId === bookFilter),
    [allSuggestions, bookFilter],
  );
  const [bookId, setBookId] = useState(state.books[0]?.id ?? "");
  const [accountId, setAccountId] = useState("");
  const [selectedDate, setDate] = useState<string | null>(null);
  const date = selectedDate ?? options.asOf;
  const pastEnd = date > projection.end;
  const outsideForecast = !date || date < options.asOf || pastEnd;
  const [amount, setAmount] = useState("");
  const [reviewed, setReviewed] = useState(false);
  let preview: ReturnType<typeof affordability> | null = null,
    error = "";
  if (outsideForecast) {
    error = `Choose a purchase date from ${options.asOf} through ${projection.end}.`;
  } else if (reviewed) {
    try {
      preview = affordability(state, options, { bookId, accountId, date, amount });
    } catch (e) {
      error = e instanceof Error ? e.message : "Review the purchase details.";
    }
  }
  const bookName = (id: string) => state.books.find((b) => b.id === id)?.name ?? id;
  const accountName = (id: string | null) =>
    id === null
      ? "Unassigned · no destination recorded"
      : (state.accounts.find((a) => a.id === id)?.name ?? id);
  const visibleEvents = projection.events.filter((e) => !bookFilter || e.bookId === bookFilter);
  return (
    <>
      <section className="panel">
        <h2>Cash by bank account</h2>
        <p>
          Only recorded bank postings and bank-funded recurring templates have known accounts.
          Invoice and manual estimates stay unassigned, even when a book has just one bank account.
          Book earmarks are not allocated to individual accounts.
        </p>
        <div
          className="table-wrap"
          tabIndex={0}
          role="region"
          aria-label="Account cash projections"
        >
          <table>
            <caption>Account cash · day-end balances, before book earmarks</caption>
            <thead>
              <tr>
                <th scope="col">Book / account</th>
                <th scope="col">Starting cash</th>
                <th scope="col">Low cash / date</th>
                <th scope="col">End cash</th>
              </tr>
            </thead>
            <tbody>
              {projection.accounts
                .filter((a) => !bookFilter || a.bookId === bookFilter)
                .map((a) => (
                  <tr key={a.accountId}>
                    <th scope="row">
                      {bookName(a.bookId)}
                      <small>{a.name}</small>
                    </th>
                    <td>{money(a.starting)}</td>
                    <td className={a.low < 0n ? "portfolio-negative" : ""}>
                      {money(a.low)}
                      <small>{a.lowDate}</small>
                    </td>
                    <td>{money(a.end)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        <p>
          {projection.unassigned.filter((e) => !bookFilter || e.bookId === bookFilter).length}{" "}
          future estimates have no account destination. They affect book cash only; account totals
          can differ from book totals.
        </p>
        <details>
          <summary>Review account funding shortfalls</summary>
          <p>
            Suggestions use the selected forecast and known account destinations. Each donor keeps a
            nonnegative minimum throughout the horizon, and its suggested funds are allocated only
            once. Earmarks remain at book scope. Review bank availability and transfer timing; these
            suggestions do not move money.
          </p>
          {!suggestions.length ? (
            <p>No known account shortfalls in this period.</p>
          ) : (
            <ul>
              {suggestions.map((r) => (
                <li key={r.accountId}>
                  <strong>{accountName(r.accountId)}</strong>: {money(r.needed)} shortfall by {r.by}
                  . {r.reason}
                  {r.transfers.length > 0 && (
                    <ul>
                      {r.transfers.map((t) => (
                        <li key={t.fromAccountId}>
                          Consider {money(t.cents)} from {accountName(t.fromAccountId)} to{" "}
                          {accountName(t.toAccountId)} by {t.by}.
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
        </details>
        <details>
          <summary>Account movements and unassigned estimates</summary>
          {visibleEvents.length ? (
            <div className="table-wrap" tabIndex={0} role="region" aria-label="Account movements">
              <table>
                <caption>Transfers retain both bank postings; book cash nets them together</caption>
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Book / account</th>
                    <th scope="col">Source / movement</th>
                    <th scope="col">Cash change</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleEvents.map((e, i) => (
                    <tr key={`${e.id}:${i}`}>
                      <td>{e.date}</td>
                      <td>
                        {bookName(e.bookId)}
                        <small>{accountName(e.accountId)}</small>
                      </td>
                      <td>
                        {e.name}
                        <small>{e.source}</small>
                      </td>
                      <td>{money(e.cents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p>No account movements or future estimates in this period.</p>
          )}
        </details>
      </section>
      <section className="panel">
        <h2>Can I afford this?</h2>
        <p>
          Preview one purchase within the current forecast period. This does not post a payment or
          save an estimate. The purchase book is selected independently of the display filter above.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setDate(date);
            setReviewed(true);
          }}
        >
          <div className="two-col">
            <Field label="Purchase book">
              <select
                value={bookId}
                required
                onChange={(e) => {
                  setBookId(e.target.value);
                  setAccountId("");
                }}
              >
                {state.books.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Funding bank account">
              <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                <option value="">Book only · funding account unknown</option>
                {projection.accounts
                  .filter((a) => a.bookId === bookId)
                  .map((a) => (
                    <option key={a.accountId} value={a.accountId}>
                      {a.name}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Purchase date">
              <input
                type="date"
                required
                min={options.asOf}
                max={projection.end}
                value={date}
                aria-invalid={outsideForecast}
                aria-describedby={outsideForecast ? "purchase-error" : undefined}
                onChange={(e) => setDate(e.target.value)}
              />
            </Field>
            <Field label="Purchase amount (USD)">
              <input
                type="text"
                inputMode="decimal"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </Field>
          </div>
          {error && (
            <p className="inline-error" role="alert" id="purchase-error">
              {error}
            </p>
          )}
          <div className="row-actions">
            {outsideForecast && (
              <button
                type="button"
                className="secondary"
                onClick={() => setDate(pastEnd ? projection.end : options.asOf)}
              >
                Use forecast {pastEnd ? "end" : "start"} · {pastEnd ? projection.end : options.asOf}
              </button>
            )}
            <button type="submit" className="primary" disabled={outsideForecast}>
              Preview purchase
            </button>
          </div>
        </form>
        <div aria-live="polite">
          {preview && (
            <>
              <h3>
                {preview.account
                  ? preview.coversPurchase
                    ? "Projected cash covers this purchase"
                    : "Projected cash shortfall"
                  : "Book-only preview · choose a funding account to check account cash"}
              </h3>
              <p>
                Purchase: {money(preview.purchase.cents)} on {preview.purchase.date} ·{" "}
                {bookName(bookId)} · {accountName(accountId || null)}.
              </p>
              <div
                className="table-wrap"
                tabIndex={0}
                role="region"
                aria-label="Purchase comparison"
              >
                <table>
                  <caption>Lowest cash over the entire forecast, including the start date</caption>
                  <thead>
                    <tr>
                      <th scope="col">Scope</th>
                      <th scope="col">Before / low date</th>
                      <th scope="col">After / low date</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <th scope="row">
                        Book available · after earmarks of {money(preview.book.before.reserved)}
                      </th>
                      <td>
                        {money(preview.book.before.lowAvailable)}
                        <small>{preview.book.before.lowDate}</small>
                      </td>
                      <td
                        className={preview.book.after.lowAvailable < 0n ? "portfolio-negative" : ""}
                      >
                        {money(preview.book.after.lowAvailable)}
                        <small>{preview.book.after.lowDate}</small>
                      </td>
                    </tr>
                    {preview.account && (
                      <tr>
                        <th scope="row">Funding account cash · before book earmarks</th>
                        <td>
                          {money(preview.account.before.low)}
                          <small>{preview.account.before.lowDate}</small>
                        </td>
                        <td className={preview.account.after.low < 0n ? "portfolio-negative" : ""}>
                          {money(preview.account.after.low)}
                          <small>{preview.account.after.lowDate}</small>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <p>
                Assumes selected estimates occur on their listed dates, with day-end netting and no
                automatic funding transfers. Earmarks remain at book scope. This is a projection,
                not a guarantee.
              </p>
              <p>
                {preview.unassigned.length} future estimates have no account destination;{" "}
                {preview.overdue.length} overdue or due-as-of estimates are excluded. Review them
                before relying on this preview.
              </p>
              {(preview.unassigned.length > 0 || preview.overdue.length > 0) && (
                <details>
                  <summary>Review missing destinations and overdue estimates</summary>
                  <ul>
                    {[...preview.unassigned, ...preview.overdue].map((e, i) => (
                      <li key={`${e.id}:${i}`}>
                        {e.date} · {e.name} · {money(e.cents)} ·{" "}
                        {e.date <= options.asOf
                          ? "Overdue / due-as-of, excluded"
                          : "Future estimate"}{" "}
                        · {accountName(e.accountId)}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </>
          )}
        </div>
      </section>
    </>
  );
}

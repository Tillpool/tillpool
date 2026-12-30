import { useMemo, useState } from "react";
import { money } from "../shared/domain.js";
import { parseMoney } from "../shared/money.js";
import { portfolioData, type PortfolioValues } from "../shared/portfolio.js";
import { addDays, forecast, type Scenario } from "../shared/forecast.js";
import { CashPlanning } from "./affordability.js";
import { goalProgress } from "../shared/goal-progress.js";
import { GoalProgress } from "./goal-progress.js";
import { today } from "./ui.js";
import { RouteLink } from "./route-link.js";
import {
  PortfolioForm as Form,
  PortfolioInput as Input,
  PortfolioScalar as Scalar,
  usePortfolioSubmit,
} from "./portfolio-forms.js";
import {
  Details,
  Filter,
  Frame,
  Section,
  bookOptions,
  goalLabels,
  uid,
  type PortfolioPageProps,
} from "./portfolio-ui.js";

export function ForecastPage(props: PortfolioPageProps) {
  const { state, busy } = props,
    data = useMemo(() => portfolioData(state), [state]),
    w = usePortfolioSubmit(props);
  const [asOf, setAsOf] = useState(today()),
    [days, setDays] = useState("90"),
    [scenario, setScenario] = useState<Scenario>("base"),
    [book, setBook] = useState(""),
    [exclude, setExclude] = useState<string[]>([]);
  const [goal, setGoal] = useState<PortfolioValues["goal"] | null>(null),
    [manual, setManual] = useState<PortfolioValues["forecast-event"] | null>(null);
  const [periodError, setPeriodError] = useState("");
  function changePeriod(date: string, horizon: string) {
    try {
      addDays(date, Number(horizon));
      setAsOf(date);
      setDays(horizon);
      setPeriodError("");
    } catch {
      setPeriodError("Choose a valid date and horizon ending by December 31, 9999.");
    }
  }
  const goalRows = useMemo(
    () => new Map(goalProgress(state, asOf).map((row) => [row.goal.id, row])),
    [state, asOf],
  );
  const forecastDays = Number(days);
  const result = useMemo(
    () => forecast(state, { asOf, days: forecastDays, scenario, exclude }),
    [state, asOf, forecastDays, scenario, exclude],
  );
  const candidates = useMemo(
    () => forecast(state, { asOf, days: forecastDays, scenario }),
    [state, asOf, forecastDays, scenario],
  );
  const choices = useMemo(
    () => [
      ...new Map(
        [...candidates.events, ...candidates.overdue]
          .filter((e) => e.source !== "recorded")
          .map((e) => [e.id, e]),
      ).values(),
    ],
    [candidates],
  );
  return (
    <Frame page="forecast" title="Cash forecast & goals" writer={w}>
      <RouteLink route={{ page: "support-forecast" }}>
        Compare care, benefits and savings in Support forecast
      </RouteLink>
      <p className="quiet">
        Expected cash, not actual income. Business cash stays separate from household cash;
        consolidated business totals do not make those funds available to the household.
      </p>
      <section className="panel">
        <div className="two-col">
          <Input
            label="As of"
            value={asOf}
            type="date"
            change={(v) => {
              if (v) changePeriod(v, days);
            }}
          />
          <Input
            label="Horizon"
            value={days}
            options={[
              ["30", "30 days"],
              ["90", "90 days"],
              ["365", "365 days"],
            ]}
            change={(v) => {
              if (["30", "90", "365"].includes(v)) changePeriod(asOf, v);
            }}
          />
          <Input
            label="Scenario"
            value={scenario}
            options={[
              ["base", "Base"],
              ["optimistic", "Optimistic (base + optimistic events)"],
              ["conservative", "Conservative (base + conservative events)"],
            ]}
            change={(v) => {
              if (["base", "optimistic", "conservative"].includes(v)) setScenario(v as Scenario);
            }}
          />
          <Filter state={state} value={book} set={setBook} />
        </div>
        {periodError && <p role="alert">{periodError}</p>}
        <p className="forecast-period">
          Forecast period: after {asOf} through {result.end}
        </p>
        <Details title="How this forecast works">
          <p>
            Recorded future bank movements are included once. Credit cards and new card purchases
            are excluded. Add expected card repayments as bank-funded recurring or manual outflows.
          </p>
        </Details>
        <Details title="Review sources and prevent overlapping estimates">
          <p>
            Open invoices use remaining balances after active receipt links. Active bank-funded
            recurring templates and selected scenario events are also included. If an invoice,
            recurring template, manual estimate, or recorded scheduled receipt describes the same
            money, exclude the duplicate estimate here. Inclusion choices apply to this preview
            only. No matching is guessed.
          </p>
          {choices.length === 0 ? (
            <p>
              No estimated sources in this period. Add an invoice, active recurring bank template,
              or manual forecast event.
            </p>
          ) : (
            choices
              .filter((e) => !book || e.bookId === book)
              .map((e) => (
                <label key={e.id} className="portfolio-check">
                  <input
                    type="checkbox"
                    checked={!exclude.includes(e.id)}
                    onChange={(ev) =>
                      setExclude(
                        ev.target.checked
                          ? exclude.filter((id) => id !== e.id)
                          : [...exclude, e.id],
                      )
                    }
                  />
                  <span>
                    {e.name} · {e.source} · {state.books.find((b) => b.id === e.bookId)?.name} ·{" "}
                    {money(e.cents)}
                    {e.source === "recurring" ? " each occurrence" : ""}
                  </span>
                </label>
              ))
          )}
        </Details>
      </section>
      <Section title="Expected bank cash">
        <div className="portfolio-summary">
          {(
            [
              ["Household", result.household],
              ["Businesses combined", result.business],
            ] as const
          ).map(([name, t]) => (
            <div key={name}>
              <h3>{name}</h3>
              <p>
                End cash <strong>{money(t.end)}</strong>
              </p>
              <p>
                Reserved {money(t.reserved)} · Available {money(t.available)}
              </p>
            </div>
          ))}
        </div>
        <div className="table-wrap" tabIndex={0}>
          <table>
            <caption>Per-book forecast · negative values signal a projected shortfall</caption>
            <thead>
              <tr>
                <th>Book</th>
                <th>Starting bank cash</th>
                <th>Low cash / date</th>
                <th>End cash</th>
                <th>Reserved</th>
                <th>End available</th>
                <th>Lowest available</th>
              </tr>
            </thead>
            <tbody>
              {result.books
                .filter((b) => !book || b.bookId === book)
                .map((b) => (
                  <tr key={b.bookId}>
                    <th>{b.name}</th>
                    <td>{money(b.starting)}</td>
                    <td className={b.low < 0n ? "portfolio-negative" : ""}>
                      {money(b.low)}
                      <small>{b.lowDate}</small>
                    </td>
                    <td>{money(b.end)}</td>
                    <td>{money(b.reserved)}</td>
                    <td className={b.available < 0n ? "portfolio-negative" : ""}>
                      {money(b.available)}
                    </td>
                    <td className={b.lowAvailable < 0n ? "portfolio-negative" : ""}>
                      {money(b.lowAvailable)}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        <Details title="Dated cash movements">
          <div className="table-wrap" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Book / source</th>
                  <th>Movement</th>
                  <th>Cash change</th>
                </tr>
              </thead>
              <tbody>
                {result.events
                  .filter((e) => !book || e.bookId === book)
                  .map((e, i) => (
                    <tr key={`${e.id}:${i}`}>
                      <td>{e.date}</td>
                      <td>
                        {state.books.find((b) => b.id === e.bookId)?.name}
                        <small>
                          {e.source === "recorded"
                            ? "Recorded scheduled bank movement"
                            : `Expected · ${e.source}`}
                        </small>
                      </td>
                      <td>{e.name}</td>
                      <td>{money(e.cents)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </Details>
      </Section>
      <CashPlanning
        state={state}
        options={{ asOf, days: Number(days), scenario, exclude }}
        bookFilter={book}
      />
      <Section title="Due as of forecast start · excluded from projected cash">
        <p>
          Resolve these dates or record actual receipts/payments before including them in a future
          period. An overdue recurring template is listed once; future catch-up occurrences are not
          assumed.
        </p>
        <ul className="planning-list">
          {result.overdue
            .filter((e) => !book || e.bookId === book)
            .map((e) => (
              <li key={e.id}>
                <span>
                  {e.name}
                  <small>
                    {e.date} · {state.books.find((b) => b.id === e.bookId)?.name} · {e.source}
                  </small>
                </span>
                {money(e.cents)}
              </li>
            ))}
        </ul>
        {!result.overdue.some((e) => !book || e.bookId === book) && (
          <p>
            {result.overdue.length
              ? "No overdue estimates match the selected book."
              : "No included estimates due on or before the forecast start."}
          </p>
        )}
      </Section>
      <Section title="Cash reserves & goals">
        <p>
          Set aside part of your bank balance for annual bills, taxes, or a savings goal. Earmarking
          money reduces available cash without moving it. Targets stay separate from the amount you
          have reserved. Update each earmark when you spend it. These are current configuration
          amounts, including when the forecast As of date is in the past.
        </p>
        <button
          className="secondary"
          disabled={busy || w.saving}
          onClick={() =>
            setGoal({
              id: uid(),
              bookId: book,
              name: "",
              target: "",
              reserved: "0",
              dueDate: "",
              kind: "goal",
              archived: false,
              notes: "",
            })
          }
        >
          Add reserve or goal
        </button>
        {goal && (
          <Form
            key={goal.id}
            kind="goal"
            initial={goal}
            writer={w}
            busy={busy}
            done={() => setGoal(null)}
            cancel={() => setGoal(null)}
          >
            {(v, set) => (
              <>
                <div className="two-col">
                  <Scalar
                    value={v}
                    set={set}
                    field="bookId"
                    label="Book"
                    options={bookOptions(state)}
                  />
                  <Scalar value={v} set={set} field="name" label="Fund name" />
                  <Scalar
                    value={v}
                    set={set}
                    field="kind"
                    label="Fund type"
                    options={[
                      ["reserve", "Cash reserve"],
                      ["tax", "Tax earmark"],
                      ["annual-bill", "Annual bill"],
                      ["goal", "Goal"],
                    ]}
                  />
                  <Scalar value={v} set={set} field="target" label="Target (USD)" type="money" />
                  <Scalar
                    value={v}
                    set={set}
                    field="reserved"
                    label="Currently earmarked (USD)"
                    type="money"
                  />
                  <Scalar
                    value={v}
                    set={set}
                    field="dueDate"
                    label="Target date (optional)"
                    type="date"
                    optional
                  />
                  <Scalar value={v} set={set} field="notes" label="Notes" optional />
                </div>
              </>
            )}
          </Form>
        )}
        <ul className="planning-list">
          {data.goals
            .filter((g) => !book || g.bookId === book)
            .map((g) => (
              <li key={g.id}>
                <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                  <strong>
                    {g.name}
                    {g.archived ? " · Archived" : ""}
                  </strong>
                  <small>
                    {state.books.find((b) => b.id === g.bookId)?.name} · {goalLabels[g.kind]} ·{" "}
                    {g.dueDate || "No due date"}
                  </small>
                  <GoalProgress state={state} progress={goalRows.get(g.id)!} asOf={asOf} />
                </div>
                <div className="planning-actions">
                  <button
                    className="text-button"
                    disabled={busy || w.saving}
                    onClick={() => setGoal(g)}
                  >
                    Edit earmark / rollover
                  </button>
                  <button
                    className="text-button"
                    disabled={busy || w.saving}
                    onClick={() => void w.save("goal", { ...g, archived: !g.archived })}
                  >
                    {g.archived ? "Restore" : "Archive"}
                  </button>
                </div>
              </li>
            ))}
        </ul>
      </Section>
      <Section title="Manual forecast events">
        <p>
          Use expected receipts and spending that are not represented by another included source.
          Loans and owner movements enter cash forecasts through their recorded ledger bank postings
          only; do not estimate them again here.
        </p>
        <button
          className="secondary"
          disabled={busy || w.saving}
          onClick={() =>
            setManual({
              id: uid(),
              bookId: book,
              name: "",
              date: addDays(asOf, 1),
              amount: "",
              direction: "out",
              scenario: "base",
              active: true,
            })
          }
        >
          Add forecast event
        </button>
        {manual && (
          <Form
            key={manual.id}
            kind="forecast-event"
            initial={manual}
            writer={w}
            busy={busy}
            done={() => setManual(null)}
            cancel={() => setManual(null)}
          >
            {(v, set) => (
              <>
                <div className="two-col">
                  <Scalar
                    value={v}
                    set={set}
                    field="bookId"
                    label="Book"
                    options={bookOptions(state)}
                  />
                  <Scalar value={v} set={set} field="name" label="Expected event" />
                  <Scalar value={v} set={set} field="date" label="Expected date" type="date" />
                  <Scalar value={v} set={set} field="amount" label="Amount (USD)" type="money" />
                  <Scalar
                    value={v}
                    set={set}
                    field="direction"
                    label="Cash direction"
                    options={[
                      ["in", "Incoming"],
                      ["out", "Outgoing"],
                    ]}
                  />
                  <Scalar
                    value={v}
                    set={set}
                    field="scenario"
                    label="Scenario"
                    options={[
                      ["base", "All scenarios (base)"],
                      ["optimistic", "Optimistic only"],
                      ["conservative", "Conservative only"],
                    ]}
                  />
                </div>
              </>
            )}
          </Form>
        )}
        <ul className="planning-list">
          {data.forecastEvents
            .filter((e) => !book || e.bookId === book)
            .map((e) => (
              <li key={e.id}>
                <span>
                  {e.name}
                  <small>
                    {e.date} · {state.books.find((b) => b.id === e.bookId)?.name} · {e.direction} ·{" "}
                    {money(parseMoney(e.amount))} · {e.scenario} ·{" "}
                    {e.active ? "Active" : "Inactive"}
                  </small>
                </span>
                <button
                  className="text-button"
                  disabled={busy || w.saving}
                  onClick={() => setManual(e)}
                >
                  Edit
                </button>
                <button
                  className="text-button"
                  disabled={busy || w.saving}
                  onClick={() => void w.save("forecast-event", { ...e, active: !e.active })}
                >
                  {e.active ? "Deactivate" : "Activate"}
                </button>
              </li>
            ))}
        </ul>
      </Section>
    </Frame>
  );
}

import { useMemo } from "react";
import type { State } from "../shared/domain.js";
import { money } from "../shared/domain.js";
import { monthlyInsights } from "../shared/monthly-insights.js";
import { monthEnd } from "../shared/period-close.js";
import { RouteLink } from "./route-link.js";
import type { Route } from "./routes.js";
export function MonthlyInsights({
  state,
  book,
  month,
  navigate,
}: {
  state: State;
  book: string;
  month: string;
  navigate: (route: Route) => void;
}) {
  const result = useMemo(() => monthlyInsights(state, book, month), [state, book, month]);
  return (
    <section className="panel">
      <div className="panel-heading">
        <h2>What changed this month?</h2>
      </div>
      <div className="panel-body">
        <p>
          Compare {month} with {result.previous ?? "the prior month (unavailable)"}. These are
          complete calendar months of entered activity, including refunds in their recorded month.
          The current month may be incomplete; missing imports or statements can change the
          comparison.
        </p>
        <div className="table-wrap">
          <table>
            <caption>Income and expense changes · USD</caption>
            <thead>
              <tr>
                <th>Measure</th>
                <th>Previous month</th>
                <th>Selected month</th>
                <th>Change</th>
              </tr>
            </thead>
            <tbody>
              {(
                [
                  ["Income", result.prior?.income, result.current.income],
                  ["Expenses", result.prior?.expense, result.current.expense],
                ] as const
              ).map(([label, before, now]) => (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  <td className="numeric">
                    {before === undefined ? "Unavailable" : money(before)}
                  </td>
                  <td className="numeric">{money(now)}</td>
                  <td className="numeric">
                    {before === undefined ? "Unavailable" : money(now - before)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <details>
          <summary>Expense changes by category · {result.changes.length}</summary>
          {!result.changes.length ? (
            <p>No categorized expense activity in these months.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <caption>Largest absolute changes first; all categories remain available</caption>
                <thead>
                  <tr>
                    <th>Category</th>
                    <th>Previous</th>
                    <th>Selected</th>
                    <th>Change</th>
                    <th>Evidence</th>
                  </tr>
                </thead>
                <tbody>
                  {result.changes.map((r) => (
                    <tr key={r.category}>
                      <th scope="row">{r.category}</th>
                      <td className="numeric">
                        {result.previous ? money(r.previous) : "Unavailable"}
                      </td>
                      <td className="numeric">{money(r.current)}</td>
                      <td className="numeric">
                        {result.previous ? money(r.change) : "Unavailable"}
                      </td>
                      <td>
                        <RouteLink
                          route={{
                            page: "transactions",
                            book,
                            category: r.category,
                            type: "expense",
                            from: `${month}-01`,
                            through: monthEnd(month),
                            activity: "all",
                          }}
                          navigate={navigate}
                        >
                          This month
                        </RouteLink>
                        {result.previous && (
                          <>
                            {" "}
                            ·{" "}
                            <RouteLink
                              route={{
                                page: "transactions",
                                book,
                                category: r.category,
                                type: "expense",
                                from: `${result.previous}-01`,
                                through: monthEnd(result.previous),
                                activity: "all",
                              }}
                              navigate={navigate}
                            >
                              Previous month
                            </RouteLink>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </details>
        <p className="quiet">
          Income includes fees in its expense counterpart. Category rows cover expense transaction
          categories; they do not allocate processor or income fees into purchase categories.
          Changes indicate recorded differences, rather than errors or spending advice.
        </p>
      </div>
    </section>
  );
}

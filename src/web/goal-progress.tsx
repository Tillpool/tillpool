import type { State } from "../shared/domain.js";
import type { goalProgress } from "../shared/goal-progress.js";
import { money } from "../shared/money.js";
import { RouteLink } from "./route-link.js";

export function GoalProgress({
  state,
  progress,
  asOf,
}: {
  state: State;
  progress: ReturnType<typeof goalProgress>[number];
  asOf: string;
}) {
  const { goal, target, earmarked, remaining, overdue, months, monthlyNeeded, history } = progress;
  const bookName = (id: string) => state.books.find((b) => b.id === id)?.name ?? id;
  return (
    <div>
      <small>
        Target {money(target)} · Earmarked {money(earmarked)} · Remaining {money(remaining)}
      </small>
      {goal.archived ? (
        <small>
          Archived: excluded from forecast reserves. Retained earmark {money(earmarked)}; restoring
          includes it again.
        </small>
      ) : remaining === 0n ? (
        <small>Target covered by earmark. Monthly contribution needed: {money(0n)}.</small>
      ) : overdue ? (
        <small className="portfolio-negative">
          Target overdue as of {asOf}. Remaining {money(remaining)}; no future monthly schedule.
        </small>
      ) : monthlyNeeded !== null ? (
        <small>
          Monthly contribution needed: {money(monthlyNeeded)} across {months} calendar month
          {months === 1 ? "" : "s"}, including {asOf.slice(0, 7)} and {goal.dueDate.slice(0, 7)}.
          Rounded up to the next cent; reduce the final contribution to avoid excess.
        </small>
      ) : (
        <small>Set a target date in the existing editor to calculate monthly contributions.</small>
      )}
      <details>
        <summary>
          Reserved-cash history · {history.length} saved version{history.length === 1 ? "" : "s"}
        </summary>
        <p className="quiet">
          Current configuration, not a historical balance at {asOf}. Monthly planning includes both
          the forecast start month and due month, even partial months. Earmarks allocate existing
          cash; they do not record bank transfers or automatically schedule contributions.
        </p>
        <ol>
          {history.map((item, index) => (
            <li key={item.eventId}>
              <div>
                <strong>
                  Version {index + 1} ·{" "}
                  {!item.prior
                    ? "Created"
                    : item.prior.archived !== item.current.archived
                      ? item.current.archived
                        ? "Archived"
                        : "Restored"
                      : "Edited"}
                </strong>
                <small>
                  Earmark {money(item.priorEarmarked)} → {money(item.currentEarmarked)} ·{" "}
                  {item.earmarkChange > 0n
                    ? "Increase"
                    : item.earmarkChange < 0n
                      ? "Decrease"
                      : "Unchanged"}{" "}
                  {money(item.earmarkChange < 0n ? -item.earmarkChange : item.earmarkChange)}
                </small>
                <small>
                  Included in forecast reserves: {money(item.priorActive)} →{" "}
                  {money(item.currentActive)} ·{" "}
                  {item.prior && item.prior.bookId !== item.current.bookId
                    ? `${bookName(item.prior.bookId)} → `
                    : ""}
                  {bookName(item.current.bookId)}
                </small>
                <small>
                  Target {item.current.target} USD · Due {item.current.dueDate || "not set"} ·{" "}
                  {item.current.name}
                </small>
                <small>Notes: {item.current.notes || "None"}</small>
                <small>
                  Audit event: {item.eventId} · Saved order; no event timestamp is stored.
                </small>
              </div>
            </li>
          ))}
        </ol>
        <RouteLink route={{ page: "transactions", book: goal.bookId, activity: "all" }}>
          Review account activity for actual transfers
        </RouteLink>
      </details>
    </div>
  );
}

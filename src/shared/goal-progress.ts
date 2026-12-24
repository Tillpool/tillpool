import type { State } from "./domain.js";
import { parseMoney } from "./money.js";
import { portfolioData, type CashGoal } from "./portfolio.js";
import { validDate } from "./validation.js";

/** Goal snapshots are current configuration, never effective-dated cash movements. */
export function goalProgress(
  state: Pick<State, "portfolioEvents">,
  asOf: string,
  bookId?: string,
  goalId?: string,
) {
  validDate(asOf);
  return portfolioData(state)
    .goals.filter((goal) => (!bookId || goal.bookId === bookId) && (!goalId || goal.id === goalId))
    .map((goal) => {
      const target = parseMoney(goal.target),
        earmarked = parseMoney(goal.reserved);
      const remaining = target > earmarked ? target - earmarked : 0n;
      const overdue = !goal.archived && !!goal.dueDate && goal.dueDate < asOf && remaining > 0n;
      // Include both calendar months, even when asOf is the last day of its month.
      const months =
        !goal.dueDate || goal.dueDate < asOf
          ? null
          : (Number(goal.dueDate.slice(0, 4)) - Number(asOf.slice(0, 4))) * 12 +
            Number(goal.dueDate.slice(5, 7)) -
            Number(asOf.slice(5, 7)) +
            1;
      const monthlyNeeded = goal.archived
        ? null
        : remaining === 0n
          ? 0n
          : months === null
            ? null
            : (remaining + BigInt(months) - 1n) / BigInt(months);
      let previous: CashGoal | null = null;
      const history = state.portfolioEvents.flatMap((event) => {
        if (event.type !== "goal" || event.value.id !== goal.id) return [];
        const prior = previous;
        previous = event.value;
        const priorEarmarked = prior ? parseMoney(prior.reserved) : 0n;
        const currentEarmarked = parseMoney(event.value.reserved);
        return [
          {
            eventId: event.id,
            prior,
            current: event.value,
            priorEarmarked,
            currentEarmarked,
            earmarkChange: currentEarmarked - priorEarmarked,
            priorActive: prior && !prior.archived ? priorEarmarked : 0n,
            currentActive: event.value.archived ? 0n : currentEarmarked,
          },
        ];
      });
      return {
        goal,
        target,
        earmarked,
        remaining,
        overdue,
        months,
        monthlyNeeded,
        activeEarmarked: goal.archived ? 0n : earmarked,
        history,
      };
    });
}

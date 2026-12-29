import { accountBalances, type State } from "./domain.js";
import { openingFor, paymentAccounts } from "./accounts.js";
import { attentionItems, calendarEnd, financialCalendar } from "./attention.js";
import { accountForecast } from "./forecast.js";
import { unresolvedImportCounts } from "./imports.js";
import { recurringSchedule } from "./planning-finance.js";
import { workspaceData } from "./workspace.js";
import { validDate } from "./validation.js";

/** Read-only summary. Calendar includes today; forecasts start after today's recorded balance. */
export function todaySummary(state: State, asOf: string, book = "all") {
  validDate(asOf);
  const scope = book === "all" ? "" : book;
  const scoped = (bookId: string) => !scope || bookId === scope;
  let through: string | null = null;
  try {
    through = calendarEnd(asOf, 7);
  } catch {
    // Do not silently shorten a seven-day window at the end of the supported calendar.
  }
  const shared = { workspace: workspaceData(state), schedule: recurringSchedule(state) };
  const projection = through
    ? accountForecast(state, { asOf, days: 6, scenario: "base" }, undefined, shared)
    : null;
  const importCounts = unresolvedImportCounts(state);
  const accountsById = new Map(state.accounts.map((a) => [a.id, a]));
  const imports = state.imports.flatMap((batch) => {
    const account = accountsById.get(batch.accountId);
    if (!account || !scoped(account.bookId)) return [];
    const count = importCounts.get(batch.id) ?? 0;
    return count
      ? [{ batchId: batch.id, accountId: account.id, bookId: account.bookId, count }]
      : [];
  });
  const bankAccounts = paymentAccounts(state, scope || undefined, "bank");
  const projByAccount = projection
    ? new Map(projection.accounts.map((a) => [a.accountId, a]))
    : null;
  const fallbackBalances = projByAccount
    ? null
    : accountBalances(
        state,
        bankAccounts.map((a) => a.id),
        { through: asOf },
      );
  const banks = bankAccounts.map((account) => {
    const openingDate = openingFor(state, account).date;
    const proj = projByAccount?.get(account.id);
    return {
      ...account,
      openingDate,
      ready: openingDate <= asOf,
      recorded: proj ? proj.starting : fallbackBalances!.get(account.id)!,
      projection: proj,
      unresolved: imports
        .filter((i) => i.accountId === account.id)
        .reduce((n, i) => n + i.count, 0),
      unassigned: projection?.unassigned.filter((e) => e.bookId === account.bookId) ?? [],
      overdue: projection?.overdue.filter((e) => e.bookId === account.bookId) ?? [],
    };
  });
  return {
    asOf,
    through,
    banks,
    imports,
    unresolved: imports.reduce((n, i) => n + i.count, 0),
    unassigned: projection?.unassigned.filter((e) => scoped(e.bookId)) ?? [],
    overdue: projection?.overdue.filter((e) => scoped(e.bookId)) ?? [],
    calendar: through ? financialCalendar(state, asOf, through, scope, shared) : [],
    attention: attentionItems(state, asOf, scope, importCounts, shared),
  };
}

import { module as supportForecast } from "./support-plan.js";
import { module as householdPlan } from "./household-plan.js";
import { module as returns } from "./returns-finance.js";
import { module as closing, requireOpenPeriod } from "./period-close.js";
import type { Account, Entry, State } from "./domain.js";
import type { FinanceEvent, FinanceModule } from "./finance-types.js";
import { module as planning } from "./planning-finance.js";
import { module as business } from "./business-finance.js";
import { module as wealth } from "./wealth-finance.js";
import { module as projections } from "./tax-projection.js";
import { module as wages } from "./tax-wages.js";
import { module as tax } from "./tax-finance.js";
import { canonical, check, id, object } from "./validation.js";

const modules = (): FinanceModule[] => [
  planning,
  business,
  wealth,
  returns,
  closing,
  tax,
  wages,
  projections,
  householdPlan,
  supportForecast,
];
function handler(event: FinanceEvent): FinanceModule {
  const found = modules().find((m) => m.kinds.includes(event.type));
  check(found, "Unknown financial workflow.");
  return found;
}
export function financeAccounts(state: State): Account[] {
  if (!state.financeEvents.length) return [];
  return modules().flatMap((m) => m.accounts(state));
}
export function financeRecords(state: State) {
  return modules().flatMap((m) => m.records(state));
}
export function financialEvent(state: Pick<State, "financeEvents">, target: string) {
  const event = state.financeEvents.find((e) => e.id === target);
  return !!event && handler(event).financialKinds.includes(event.type);
}
export function applyFinance(state: State, operationId: string, payload: Record<string, unknown>) {
  const event: FinanceEvent = {
    id: operationId,
    type: String(payload.kind),
    value: structuredClone(object(payload.value)),
  };
  const module = handler(event);
  validateEvent(state, event, module);
  if (event.type === "debt-opening")
    requireOpenPeriod(state, "household", event.value.date as string);
  state.financeEvents.push(event);
  for (const account of financeAccounts(state))
    if (!state.accounts.some((a) => a.id === account.id)) state.accounts.push(account);
  state.entries.push(...module.entries(state, event));
}
function validateEvent(state: State, event: FinanceEvent, module: FinanceModule) {
  object(event);
  id(event.id);
  object(event.value);
  check(
    !state.financeEvents.some((e) => e.type !== event.type && e.value.id === event.value.id),
    "This record ID is already in use by another financial workflow.",
  );
  if (module.financialKinds.includes(event.type))
    check(event.value.id === event.id, "Financial record identity must match its operation.");
  module.validate(state, event);
}
/** Reconstruct source visibility at each operation, including void and configuration history. */
export function financePrefix(
  state: State,
  index: number,
  operationOrder?: Map<string, number>,
): State {
  const order = operationOrder ?? new Map(state.operations.map((o, i) => [o.id, i]));
  const earlier = <T extends { id: string }>(rows: T[]) =>
    rows.filter((r) => (order.get(r.id) ?? Infinity) < index);
  const createdBooks = new Map<string, number>();
  for (const c of state.workspaceChanges)
    if (c.type === "book") createdBooks.set(c.value.id, order.get(c.id)!);
  const createdAccounts = new Map<string, number>();
  const historicalNames = new Map<string, string>();
  for (const c of state.accountChanges) {
    const changeIndex = order.get(c.id) ?? Infinity;
    if (c.type === "create") createdAccounts.set(c.accountId, changeIndex);
    else if (c.type === "rename" && changeIndex < index) historicalNames.set(c.accountId, c.name);
  }
  const accounts = [];
  for (const a of state.accounts) {
    if (
      (createdBooks.has(a.bookId) && createdBooks.get(a.bookId)! >= index) ||
      (createdAccounts.has(a.id) && createdAccounts.get(a.id)! >= index)
    )
      continue;
    const expectedName = historicalNames.get(a.id) ?? a.baseName ?? a.name;
    accounts.push(expectedName === a.name ? a : { ...a, name: expectedName });
  }
  return {
    ...state,
    revision: index + 1,
    operations: state.operations.slice(0, index),
    financeEvents: earlier(state.financeEvents),
    portfolioEvents: earlier(state.portfolioEvents),
    workspaceChanges: earlier(state.workspaceChanges),
    purchases: earlier(state.purchases),
    repayments: earlier(state.repayments),
    incomes: earlier(state.incomes),
    householdTransactions: earlier(state.householdTransactions),
    transfers: earlier(state.transfers),
    voids: earlier(state.voids),
    imports: earlier(state.imports),
    importResolutions: earlier(state.importResolutions),
    accountChanges: earlier(state.accountChanges),
    reconciliations: earlier(state.reconciliations),
    reconciliationReopens: earlier(state.reconciliationReopens),
    books: state.books.filter((b) => !createdBooks.has(b.id) || createdBooks.get(b.id)! < index),
    accounts,
    entries: state.entries.filter(
      (e) => e.kind === "opening" || (order.get(e.linkId) ?? Infinity) < index,
    ),
  };
}
export function validateFinance(state: State): Entry[] {
  if (!state.financeEvents.length) return [];
  const expected: Entry[] = [],
    order = new Map(state.operations.map((o, i) => [o.id, i]));
  let previous = -1;
  for (const event of state.financeEvents) {
    object(event);
    const index = order.get(event.id);
    check(index !== undefined && index > previous, "Invalid financial workflow order.");
    previous = index;
    const prefix = financePrefix(state, index, order),
      module = handler(event);
    validateEvent(prefix, event, module);
    check(
      state.operations[index]!.fingerprint ===
        canonical({ type: "finance-change", payload: { kind: event.type, value: event.value } }),
      "Financial workflow identity does not match its history.",
    );
    prefix.financeEvents.push(event);
    expected.push(...module.entries(prefix, event));
  }
  for (const module of modules()) module.validateHistory?.(state);
  return expected;
}

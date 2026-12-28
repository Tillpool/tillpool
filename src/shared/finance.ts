import { module as supportForecast } from "./support-plan.js";
import { module as householdPlan } from "./household-plan.js";
import { module as returns } from "./returns-finance.js";
import { module as closing, requireOpenPeriod } from "./period-close.js";
import type { Account, Book, Entry, State } from "./domain.js";
import type { FinanceEvent, FinanceModule, FinanceValidationContext } from "./finance-types.js";
import { module as planning } from "./planning-finance.js";
import { module as business } from "./business-loans.js";
import { module as wealth } from "./wealth-finance.js";
import { module as projections } from "./tax-projection.js";
import { module as wages } from "./tax-wages.js";
import { module as tax } from "./tax-finance.js";
import { transactionRecords, type TransactionRecord } from "./transactions.js";
import { workspaceData, type IntakeItem, type WorkspaceData } from "./workspace.js";
import { canonical, check, id, object } from "./validation.js";

let cachedModules: FinanceModule[] | undefined;
let cachedByKind: Map<string, FinanceModule> | undefined;
let cachedFinancialKinds: Set<string> | undefined;
function modules(): FinanceModule[] {
  if (!cachedModules) {
    cachedModules = [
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
    cachedByKind = new Map();
    cachedFinancialKinds = new Set();
    for (const m of cachedModules) {
      for (const kind of m.kinds) cachedByKind.set(kind, m);
      for (const kind of m.financialKinds) cachedFinancialKinds.add(kind);
    }
  }
  return cachedModules;
}
function handler(event: FinanceEvent): FinanceModule {
  modules();
  const found = cachedByKind!.get(event.type);
  check(found, "Unknown financial workflow.");
  return found;
}
export function isFinancialKind(type: string): boolean {
  modules();
  return cachedFinancialKinds!.has(type);
}
export function financeAccounts(state: State): Account[] {
  if (!state.financeEvents.length) return [];
  return modules().flatMap((m) => m.accounts(state));
}
export function financeRecords(state: State) {
  if (!state.financeEvents.length) return [];
  return modules().flatMap((m) => m.records(state));
}
export function financialEvent(state: Pick<State, "financeEvents">, target: string) {
  const event = state.financeEvents.find((e) => e.id === target);
  return !!event && isFinancialKind(event.type);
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
function validateEvent(
  state: State,
  event: FinanceEvent,
  module: FinanceModule,
  ctx?: FinanceValidationContext,
) {
  object(event);
  id(event.id);
  object(event.value);
  if (ctx) {
    const existingType = ctx.recordTypes.get(String(event.value.id));
    check(
      existingType === undefined || existingType === event.type,
      "This record ID is already in use by another financial workflow.",
    );
  } else {
    check(
      !state.financeEvents.some((e) => e.type !== event.type && e.value.id === event.value.id),
      "This record ID is already in use by another financial workflow.",
    );
  }
  if (module.financialKinds.includes(event.type))
    check(event.value.id === event.id, "Financial record identity must match its operation.");
  module.validate(state, event, ctx);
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
    order = new Map<string, number>();
  for (let i = 0; i < state.operations.length; i++) order.set(state.operations[i]!.id, i);
  const createdBooks = new Map<string, number>();
  for (const c of state.workspaceChanges)
    if (c.type === "book") createdBooks.set(c.value.id, order.get(c.id)!);
  const createdAccounts = new Map<string, number>();
  for (const c of state.accountChanges)
    if (c.type === "create") createdAccounts.set(c.accountId, order.get(c.id) ?? Infinity);
  const prefix: State = {
    ...state,
    revision: 1,
    operations: [],
    financeEvents: [],
    portfolioEvents: [],
    workspaceChanges: [],
    purchases: [],
    repayments: [],
    incomes: [],
    householdTransactions: [],
    transfers: [],
    voids: [],
    imports: [],
    importResolutions: [],
    accountChanges: [],
    reconciliations: [],
    reconciliationReopens: [],
    books: [],
    accounts: [],
    entries: [],
  };
  const booksByCreationOp = new Map<number, typeof state.books>();
  for (const b of state.books) {
    const at = createdBooks.get(b.id);
    if (at === undefined) prefix.books.push(b);
    else {
      let list = booksByCreationOp.get(at);
      if (!list) {
        list = [];
        booksByCreationOp.set(at, list);
      }
      list.push(b);
    }
  }
  const accountIndexById = new Map<string, number>();
  const historicalNames = new Map<string, string>();
  const accountsByReadyOp = new Map<number, typeof state.accounts>();
  for (const a of state.accounts) {
    const bookAt = createdBooks.get(a.bookId);
    const accAt = createdAccounts.get(a.id);
    const readyAt =
      bookAt !== undefined && accAt !== undefined ? Math.max(bookAt, accAt) : (bookAt ?? accAt);
    if (readyAt === undefined) {
      const expectedName = a.baseName ?? a.name;
      accountIndexById.set(a.id, prefix.accounts.length);
      prefix.accounts.push(expectedName === a.name ? a : { ...a, name: expectedName });
    } else {
      let list = accountsByReadyOp.get(readyAt);
      if (!list) {
        list = [];
        accountsByReadyOp.set(readyAt, list);
      }
      list.push(a);
    }
  }
  const entriesByLink = new Map<string, Entry[]>();
  for (const e of state.entries) {
    if (e.kind === "opening") prefix.entries.push(e);
    else {
      let list = entriesByLink.get(e.linkId);
      if (!list) {
        list = [];
        entriesByLink.set(e.linkId, list);
      }
      list.push(e);
    }
  }
  const byId = <T extends { id: string }>(rows: T[]) => {
    const m = new Map<string, T>();
    for (const r of rows) m.set(r.id, r);
    return m;
  };
  const purchasesByOp = byId(state.purchases);
  const repaymentsByOp = byId(state.repayments);
  const incomesByOp = byId(state.incomes);
  const householdByOp = byId(state.householdTransactions);
  const transfersByOp = byId(state.transfers);
  const voidsByOp = byId(state.voids);
  const importsByOp = byId(state.imports);
  const resolutionsByOp = byId(state.importResolutions);
  const accountChangesByOp = byId(state.accountChanges);
  const reconciliationsByOp = byId(state.reconciliations);
  const reopensByOp = byId(state.reconciliationReopens);
  const portfolioByOp = byId(state.portfolioEvents);
  const workspaceByOp = byId(state.workspaceChanges);

  const recordTypes = new Map<string, string>();
  const latestByKind = new Map<string, Map<string, Record<string, unknown>>>();
  const latestVersionByKey = new Map<string, string>();
  const operationOrder = new Map<string, number>();
  const ctxEntriesByLink = new Map<string, Entry[]>();
  for (const e of prefix.entries) {
    if (e.kind === "void") continue;
    let list = ctxEntriesByLink.get(e.linkId);
    if (!list) {
      list = [];
      ctxEntriesByLink.set(e.linkId, list);
    }
    list.push(e);
  }
  const voidedTargets = new Set<string>();
  const intakeIds = new Set<string>();
  const latestIntakeById = new Map<string, IntakeItem>();
  const intakeFingerprints = new Map<string, string>();
  const accountsById = new Map<string, Account>();
  for (const a of prefix.accounts) accountsById.set(a.id, a);
  const booksById = new Map<string, Book>();
  for (const b of prefix.books) booksById.set(b.id, b);
  const sourceFingerprints = new Map<string, string>();
  const moduleData = new Map<string, unknown>();
  let txDirty = true;
  let cachedTxRecords = new Map<string, TransactionRecord>();
  let wsDirty = true;
  let cachedWsData: WorkspaceData | undefined;
  const ctx: FinanceValidationContext = {
    recordTypes,
    latestByKind,
    latestVersionByKey,
    operationOrder,
    entriesByLink: ctxEntriesByLink,
    voidedTargets,
    intakeIds,
    latestIntakeById,
    intakeFingerprints,
    accountsById,
    booksById,
    sourceFingerprints,
    moduleData,
    getTransactionRecords() {
      if (txDirty) {
        cachedTxRecords = new Map(transactionRecords(prefix).map((r) => [r.id, r]));
        sourceFingerprints.clear();
        txDirty = false;
      }
      return cachedTxRecords;
    },
    getWorkspaceData() {
      if (wsDirty || !cachedWsData) {
        cachedWsData = workspaceData(prefix);
        wsDirty = false;
      }
      return cachedWsData;
    },
  };

  let replayIndex = 0;
  let previous = -1;
  for (const event of state.financeEvents) {
    object(event);
    const index = order.get(event.id);
    check(index !== undefined && index > previous, "Invalid financial workflow order.");
    previous = index;
    while (replayIndex < index) {
      const op = state.operations[replayIndex]!;
      const opId = op.id;
      prefix.operations.push(op);
      operationOrder.set(opId, replayIndex);
      const purchase = purchasesByOp.get(opId);
      if (purchase) {
        prefix.purchases.push(purchase);
        txDirty = true;
      }
      const repayment = repaymentsByOp.get(opId);
      if (repayment) {
        prefix.repayments.push(repayment);
        txDirty = true;
      }
      const income = incomesByOp.get(opId);
      if (income) {
        prefix.incomes.push(income);
        txDirty = true;
      }
      const hh = householdByOp.get(opId);
      if (hh) {
        prefix.householdTransactions.push(hh);
        txDirty = true;
      }
      const transfer = transfersByOp.get(opId);
      if (transfer) {
        prefix.transfers.push(transfer);
        txDirty = true;
      }
      const v = voidsByOp.get(opId);
      if (v) {
        prefix.voids.push(v);
        voidedTargets.add(v.targetId);
        txDirty = true;
      }
      const imp = importsByOp.get(opId);
      if (imp) prefix.imports.push(imp);
      const res = resolutionsByOp.get(opId);
      if (res) prefix.importResolutions.push(res);
      const ac = accountChangesByOp.get(opId);
      if (ac) {
        prefix.accountChanges.push(ac);
        if (ac.type === "rename") {
          historicalNames.set(ac.accountId, ac.name);
          const idx = accountIndexById.get(ac.accountId);
          if (idx !== undefined) {
            const cur = prefix.accounts[idx]!;
            const next = cur.name === ac.name ? cur : { ...cur, name: ac.name };
            prefix.accounts[idx] = next;
            accountsById.set(next.id, next);
          }
        }
      }
      const rec = reconciliationsByOp.get(opId);
      if (rec) prefix.reconciliations.push(rec);
      const reop = reopensByOp.get(opId);
      if (reop) prefix.reconciliationReopens.push(reop);
      const pe = portfolioByOp.get(opId);
      if (pe) {
        prefix.portfolioEvents.push(pe);
        txDirty = true;
      }
      const wc = workspaceByOp.get(opId);
      if (wc) {
        prefix.workspaceChanges.push(wc);
        wsDirty = true;
        if (wc.type === "intake") {
          intakeIds.add(wc.value.id);
          latestIntakeById.set(wc.value.id, wc.value);
          intakeFingerprints.delete(wc.value.id);
        }
      }
      const addedBooks = booksByCreationOp.get(replayIndex);
      if (addedBooks) {
        for (const b of addedBooks) {
          prefix.books.push(b);
          booksById.set(b.id, b);
        }
      }
      const addedAccounts = accountsByReadyOp.get(replayIndex);
      if (addedAccounts) {
        for (const a of addedAccounts) {
          const expectedName = historicalNames.get(a.id) ?? a.baseName ?? a.name;
          const next = expectedName === a.name ? a : { ...a, name: expectedName };
          accountIndexById.set(a.id, prefix.accounts.length);
          prefix.accounts.push(next);
          accountsById.set(next.id, next);
        }
      }
      const addedEntries = entriesByLink.get(opId);
      if (addedEntries) {
        for (const e of addedEntries) {
          prefix.entries.push(e);
          if (e.kind !== "void") {
            let list = ctxEntriesByLink.get(e.linkId);
            if (!list) {
              list = [];
              ctxEntriesByLink.set(e.linkId, list);
            }
            list.push(e);
          }
        }
        txDirty = true;
      }
      replayIndex++;
    }
    prefix.revision = index + 1;
    const module = handler(event);
    validateEvent(prefix, event, module, ctx);
    check(
      state.operations[index]!.fingerprint ===
        canonical({ type: "finance-change", payload: { kind: event.type, value: event.value } }),
      "Financial workflow identity does not match its history.",
    );
    prefix.financeEvents.push(event);
    const valueId = String(event.value.id);
    recordTypes.set(valueId, event.type);
    let byKind = latestByKind.get(event.type);
    if (!byKind) {
      byKind = new Map();
      latestByKind.set(event.type, byKind);
    }
    byKind.set(valueId, event.value);
    latestVersionByKey.set(`${event.type}:${valueId}`, event.id);
    if (
      module.financialKinds.length > 0 ||
      event.type === "business-loan" ||
      event.type === "wealth-debt"
    )
      txDirty = true;
    expected.push(...module.entries(prefix, event));
  }
  for (const module of modules()) module.validateHistory?.(state);
  return expected;
}

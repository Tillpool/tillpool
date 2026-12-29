import type { Account, Entry, Posting, State } from "./domain.js";
import { openingFor, paymentAccount, paymentAccounts } from "./accounts.js";
import type { FinanceEvent, FinanceModule, FinanceValidationContext } from "./finance-types.js";
import { parseMoney } from "./money.js";
import { check, id, integer, object, text, validDate } from "./validation.js";

export const DEBT_KINDS = ["mortgage", "vehicle", "student", "other"] as const;
export const ASSET_KINDS = ["retirement", "investment", "property", "vehicle", "other"] as const;
interface Editable {
  id: string;
  /** Last definition operation seen by the editor, or null when creating. */
  beforeVersion: string | null;
}
export interface DebtDefinition extends Editable {
  name: string;
  kind: (typeof DEBT_KINDS)[number];
  lender: string;
  openingDate: string;
  openingPrincipal: string;
  ratePercent: string;
  termMonths: string;
  plannedPayment: string;
  notes: string;
  archived: boolean;
}
export interface AssetDefinition extends Editable {
  name: string;
  kind: (typeof ASSET_KINDS)[number];
  acquiredDate: string;
  includeInNetWorth: boolean;
  notes: string;
  archived: boolean;
}
export interface DebtOpening {
  id: string;
  debtId: string;
  date: string;
  principal: string;
  memo: string;
}
export interface DebtDraw {
  id: string;
  debtId: string;
  date: string;
  amount: string;
  accountId: string;
  memo: string;
}
export interface DebtPayment {
  id: string;
  debtId: string;
  date: string;
  principal: string;
  interest: string;
  fees: string;
  total: string;
  accountId: string;
  memo: string;
}
export interface AssetValuation extends Editable {
  assetId: string;
  date: string;
  amount: string;
  notes: string;
  excluded: boolean;
}
export interface AssetContribution extends Editable {
  assetId: string;
  date: string;
  employee: string;
  employer: string;
  notes: string;
  excluded: boolean;
}
export interface WealthValues {
  "wealth-debt": DebtDefinition;
  "wealth-asset": AssetDefinition;
  "debt-opening": DebtOpening;
  "debt-draw": DebtDraw;
  "debt-payment": DebtPayment;
  "asset-valuation": AssetValuation;
  "asset-contribution": AssetContribution;
}
export type WealthKind = keyof WealthValues;
const financialKinds = ["debt-opening", "debt-draw", "debt-payment"] as const;
type MovementKind = (typeof financialKinds)[number];
type Movement = {
  [K in MovementKind]: { id: string; type: K; value: WealthValues[K] };
}[MovementKind];
const fields: Record<WealthKind, readonly string[]> = {
  "wealth-debt": [
    "id",
    "beforeVersion",
    "name",
    "kind",
    "lender",
    "openingDate",
    "openingPrincipal",
    "ratePercent",
    "termMonths",
    "plannedPayment",
    "notes",
    "archived",
  ],
  "wealth-asset": [
    "id",
    "beforeVersion",
    "name",
    "kind",
    "acquiredDate",
    "includeInNetWorth",
    "notes",
    "archived",
  ],
  "debt-opening": ["id", "debtId", "date", "principal", "memo"],
  "debt-draw": ["id", "debtId", "date", "amount", "accountId", "memo"],
  "debt-payment": [
    "id",
    "debtId",
    "date",
    "principal",
    "interest",
    "fees",
    "total",
    "accountId",
    "memo",
  ],
  "asset-valuation": ["id", "beforeVersion", "assetId", "date", "amount", "notes", "excluded"],
  "asset-contribution": [
    "id",
    "beforeVersion",
    "assetId",
    "date",
    "employee",
    "employer",
    "notes",
    "excluded",
  ],
};
const isFinancial = (kind: string): kind is MovementKind =>
  (financialKinds as readonly string[]).includes(kind);
/** Single-pass typed projections of validated event values. */
export function wealthData(state: Pick<State, "financeEvents">) {
  const debts = new Map<string, DebtDefinition>();
  const assets = new Map<string, AssetDefinition>();
  const valuations = new Map<string, AssetValuation>();
  const contributions = new Map<string, AssetContribution>();
  const openings = new Map<string, DebtOpening>();
  const draws = new Map<string, DebtDraw>();
  const payments = new Map<string, DebtPayment>();
  for (const e of state.financeEvents) {
    const key = String(e.value.id);
    switch (e.type) {
      case "wealth-debt":
        debts.set(key, e.value as unknown as DebtDefinition);
        break;
      case "wealth-asset":
        assets.set(key, e.value as unknown as AssetDefinition);
        break;
      case "asset-valuation":
        valuations.set(key, e.value as unknown as AssetValuation);
        break;
      case "asset-contribution":
        contributions.set(key, e.value as unknown as AssetContribution);
        break;
      case "debt-opening":
        openings.set(key, e.value as unknown as DebtOpening);
        break;
      case "debt-draw":
        draws.set(key, e.value as unknown as DebtDraw);
        break;
      case "debt-payment":
        payments.set(key, e.value as unknown as DebtPayment);
        break;
    }
  }
  return {
    debts: [...debts.values()],
    assets: [...assets.values()],
    valuations: [...valuations.values()],
    contributions: [...contributions.values()],
    openings: [...openings.values()],
    draws: [...draws.values()],
    payments: [...payments.values()],
  };
}
export function wealthVersion(
  state: Pick<State, "financeEvents">,
  kind: WealthKind,
  entityId: string,
) {
  for (let i = state.financeEvents.length - 1; i >= 0; i--) {
    const e = state.financeEvents[i]!;
    if (e.type === kind && e.value.id === entityId) return e.id;
  }
  return null;
}
export const debtAccountId = (debtId: string) => `household.debt.${debtId}`;
const active = (s: Pick<State, "voids">, eventId: string) =>
  !s.voids.some((v) => v.targetId === eventId);
export function isDebtMovement(event: FinanceEvent): event is FinanceEvent & Movement {
  return isFinancial(event.type);
}
function movements(state: Pick<State, "financeEvents">): Movement[] {
  return state.financeEvents.filter(isDebtMovement);
}
function amount(value: unknown, positive = false) {
  const n = parseMoney(text(value, "USD amount", 30));
  check(!positive || n > 0n, "Amount must be greater than zero.");
  return n;
}
function bool(value: unknown) {
  check(typeof value === "boolean", "Expected a boolean.");
}
function dated(state: State, value: unknown) {
  const date = validDate(value);
  check(date >= state.openingDate, "Date precedes this workspace's opening date.");
  return date;
}
interface DebtTimelineTracker {
  opened: boolean;
  maxDate: string;
  balance: bigint;
  voidsSeen: number;
  events: Movement[];
}
function getWealthTrackers(ctx: FinanceValidationContext): Map<string, DebtTimelineTracker> {
  let map = ctx.moduleData.get("wealth-debts") as Map<string, DebtTimelineTracker> | undefined;
  if (!map) {
    map = new Map();
    ctx.moduleData.set("wealth-debts", map);
  }
  return map;
}
function editable(
  state: State,
  event: FinanceEvent,
  kind: WealthKind,
  ctx?: FinanceValidationContext,
) {
  const p = event.value;
  check(
    p.beforeVersion === null || typeof p.beforeVersion === "string",
    "Invalid editor baseline.",
  );
  if (p.beforeVersion !== null) id(p.beforeVersion);
  const currentVersion = ctx
    ? (ctx.latestVersionByKey.get(`${kind}:${String(p.id)}`) ?? null)
    : wealthVersion(state, kind, String(p.id));
  check(p.beforeVersion === currentVersion, "This definition changed. Reopen it before saving.");
  if (ctx) {
    const existingType = ctx.recordTypes.get(String(p.id));
    check(existingType === undefined || existingType === kind, "This record ID is already in use.");
  } else {
    check(
      !state.financeEvents.some((e) => e.type !== kind && e.value.id === p.id),
      "This record ID is already in use.",
    );
  }
  check(p.id !== event.id, "Use a separate operation ID for editable records.");
}
function validate(state: State, event: FinanceEvent, ctx?: FinanceValidationContext) {
  const kind = event.type as WealthKind;
  check(Object.hasOwn(fields, kind), "Unknown wealth workflow.");
  const p = object(event.value),
    expected = fields[kind];
  check(
    Object.keys(p).length === expected.length && expected.every((key) => Object.hasOwn(p, key)),
    "Invalid wealth fields.",
  );
  id(p.id);
  if (isFinancial(kind)) {
    check(p.id === event.id, "Financial record identity must match its operation.");
    if (ctx) {
      check(!ctx.recordTypes.has(String(p.id)), "This financial record ID is already in use.");
    } else {
      check(
        !state.financeEvents.some((e) => e.value.id === p.id),
        "This financial record ID is already in use.",
      );
    }
  } else editable(state, event, kind, ctx);
  const data = ctx ? null : wealthData(state);
  const debtsMap = ctx
    ? (ctx.latestByKind.get("wealth-debt") as ReadonlyMap<string, DebtDefinition> | undefined)
    : undefined;
  const assetsMap = ctx
    ? (ctx.latestByKind.get("wealth-asset") as ReadonlyMap<string, AssetDefinition> | undefined)
    : undefined;
  const openingsMap = ctx
    ? (ctx.latestByKind.get("debt-opening") as ReadonlyMap<string, DebtOpening> | undefined)
    : undefined;
  const valuationsMap = ctx
    ? (ctx.latestByKind.get("asset-valuation") as ReadonlyMap<string, AssetValuation> | undefined)
    : undefined;
  const contributionsMap = ctx
    ? (ctx.latestByKind.get("asset-contribution") as
        | ReadonlyMap<string, AssetContribution>
        | undefined)
    : undefined;
  if (kind === "wealth-debt") {
    check(String(p.id).length <= 60, "Debt ID is too long.");
    text(p.name, "Debt name", 100);
    text(p.lender, "Lender", 140);
    check(DEBT_KINDS.includes(p.kind as DebtDefinition["kind"]), "Choose a debt type.");
    dated(state, p.openingDate);
    amount(p.openingPrincipal);
    text(p.ratePercent, "Rate", 8, true);
    check(
      p.ratePercent === "" ||
        /^(0|[1-9]\d?)(\.\d{1,4})?$/.test(String(p.ratePercent)) ||
        p.ratePercent === "100",
      "Use a rate between 0 and 100 percent, with at most four decimals.",
    );
    text(p.termMonths, "Term", 4, true);
    if (p.termMonths !== "") {
      check(/^[1-9]\d{0,3}$/.test(String(p.termMonths)), "Use a term in whole months.");
      integer(Number(p.termMonths), 1, 1200);
    }
    if (p.plannedPayment !== "") amount(p.plannedPayment);
    else text(p.plannedPayment, "Planned payment", 30, true);
    text(p.notes, "Notes", 2000, true);
    bool(p.archived);
    const before = ctx ? debtsMap?.get(String(p.id)) : data!.debts.find((d) => d.id === p.id);
    if (before) {
      let hasOpening = false;
      if (ctx) {
        if (openingsMap) {
          for (const o of openingsMap.values()) {
            if (o.debtId === p.id) {
              hasOpening = true;
              break;
            }
          }
        }
      } else hasOpening = data!.openings.some((o) => o.debtId === p.id);
      if (hasOpening)
        check(
          before.openingDate === p.openingDate && before.openingPrincipal === p.openingPrincipal,
          "Opening terms are locked after recording the liability; void and replace a mistaken debt.",
        );
    }
  } else if (kind === "wealth-asset") {
    text(p.name, "Asset name", 100);
    check(ASSET_KINDS.includes(p.kind as AssetDefinition["kind"]), "Choose an asset type.");
    dated(state, p.acquiredDate);
    bool(p.includeInNetWorth);
    bool(p.archived);
    text(p.notes, "Notes", 2000, true);
    const before = ctx ? assetsMap?.get(String(p.id)) : data!.assets.find((a) => a.id === p.id);
    if (before)
      check(
        before.acquiredDate === p.acquiredDate,
        "The asset start date is immutable; archive and create a replacement if needed.",
      );
    let hasContrib = false;
    if (ctx) {
      if (contributionsMap) {
        for (const c of contributionsMap.values()) {
          if (c.assetId === p.id) {
            hasContrib = true;
            break;
          }
        }
      }
    } else hasContrib = data!.contributions.some((c) => c.assetId === p.id);
    if (hasContrib)
      check(
        p.kind === "investment" || p.kind === "retirement",
        "Assets with contribution history must remain investment or retirement assets.",
      );
  } else if (isFinancial(kind)) {
    id(p.debtId);
    const debt = ctx ? debtsMap?.get(String(p.debtId)) : data!.debts.find((d) => d.id === p.debtId);
    check(debt && !debt.archived, "Choose an active household debt.");
    const date = dated(state, p.date);
    check(date >= debt.openingDate, "Debt activity cannot precede its opening.");
    text(p.memo, "Memo", 2000, true);
    const isActive = (eventId: string) =>
      ctx ? !ctx.voidedTargets.has(eventId) : active(state, eventId);
    if (kind === "debt-opening") {
      amount(p.principal);
      check(
        p.date === debt.openingDate && p.principal === debt.openingPrincipal,
        "Opening must match the debt definition's date and principal.",
      );
      let hasActiveOpening = false;
      if (ctx) {
        if (openingsMap) {
          for (const o of openingsMap.values()) {
            if (o.debtId === debt.id && isActive(o.id)) {
              hasActiveOpening = true;
              break;
            }
          }
        }
      } else hasActiveOpening = data!.openings.some((o) => o.debtId === debt.id && isActive(o.id));
      check(!hasActiveOpening, "This debt already has an active opening.");
    } else {
      id(p.accountId);
      const account = paymentAccount(state, p.accountId, "household", "bank");
      check(
        date >= openingFor(state, account).date,
        "Debt activity precedes the bank account opening.",
      );
      if (kind === "debt-draw") amount(p.amount, true);
      else {
        const principal = amount(p.principal),
          interest = amount(p.interest),
          fees = amount(p.fees);
        check(
          amount(p.total, true) === principal + interest + fees,
          "Payment total must equal principal plus interest plus fees exactly.",
        );
      }
    }
    const mov = event as unknown as Movement;
    if (ctx) {
      const trackers = getWealthTrackers(ctx);
      let tracker = trackers.get(debt.id);
      if (!tracker) {
        tracker = { opened: false, maxDate: "", balance: 0n, voidsSeen: 0, events: [] };
        trackers.set(debt.id, tracker);
      }
      const voidsCount = ctx.voidedTargets.size;
      if (
        voidsCount === tracker.voidsSeen &&
        mov.type !== "debt-opening" &&
        tracker.opened &&
        mov.value.date >= tracker.maxDate
      ) {
        const delta =
          mov.type === "debt-draw"
            ? parseMoney(mov.value.amount)
            : -parseMoney(mov.value.principal);
        const nextBalance = tracker.balance + delta;
        check(
          nextBalance >= 0n,
          "Debt principal would be overpaid. Correct dependent payments first.",
        );
        tracker.balance = nextBalance;
        tracker.maxDate = mov.value.date;
        tracker.events.push(mov);
      } else {
        const live =
          voidsCount === tracker.voidsSeen
            ? tracker.events
            : tracker.events.filter((e) => !ctx.voidedTargets.has(e.id));
        const nextEvents = [...live, mov];
        const summary = checkDebtTimeline(nextEvents, debt.id);
        tracker.events = nextEvents;
        tracker.opened = summary.opened;
        tracker.maxDate = summary.maxDate;
        tracker.balance = summary.balance;
        tracker.voidsSeen = voidsCount;
      }
    } else {
      checkDebtTimeline([...movements(state).filter((e) => active(state, e.id)), mov], debt.id);
    }
  } else {
    id(p.assetId);
    const asset = ctx
      ? assetsMap?.get(String(p.assetId))
      : data!.assets.find((a) => a.id === p.assetId);
    check(asset && !asset.archived, "Choose an active household asset.");
    const date = dated(state, p.date);
    check(date >= asset.acquiredDate, "Asset history cannot precede its start date.");
    text(p.notes, "Notes", 2000, true);
    bool(p.excluded);
    const prior = ctx
      ? kind === "asset-valuation"
        ? valuationsMap?.get(String(p.id))
        : contributionsMap?.get(String(p.id))
      : kind === "asset-valuation"
        ? data!.valuations.find((v) => v.id === p.id)
        : data!.contributions.find((v) => v.id === p.id);
    if (prior) check(prior.assetId === p.assetId, "A snapshot cannot be moved to another asset.");
    if (kind === "asset-valuation") {
      amount(p.amount);
      if (!p.excluded) {
        let duplicateDate = false;
        if (ctx) {
          if (valuationsMap) {
            for (const v of valuationsMap.values()) {
              if (v.id !== p.id && v.assetId === p.assetId && v.date === date && !v.excluded) {
                duplicateDate = true;
                break;
              }
            }
          }
        } else {
          duplicateDate = data!.valuations.some(
            (v) => v.id !== p.id && v.assetId === p.assetId && v.date === date && !v.excluded,
          );
        }
        check(
          !duplicateDate,
          "An included valuation already exists on this date. Edit that snapshot.",
        );
      }
    } else {
      check(
        asset.kind === "investment" || asset.kind === "retirement",
        "Contribution metadata belongs to investment or retirement assets.",
      );
      check(
        amount(p.employee) + amount(p.employer) > 0n,
        "Enter an employee or employer contribution.",
      );
    }
  }
}
/** Check every dated prefix, including zero-principal openings and interest-only payments. */
function checkDebtTimeline(rows: Movement[], debtId: string) {
  const relevant: Movement[] = [];
  let openingsCount = 0;
  for (const e of rows) {
    if (e.value.debtId !== debtId) continue;
    relevant.push(e);
    if (e.type === "debt-opening") openingsCount++;
  }
  check(openingsCount <= 1, "Duplicate active debt opening.");
  relevant.sort((a, b) => a.value.date.localeCompare(b.value.date));
  let opened = false,
    balance = 0n,
    maxDate = "";
  for (const e of relevant) {
    if (e.value.date > maxDate) maxDate = e.value.date;
    if (e.type === "debt-opening") {
      opened = true;
      balance += parseMoney(e.value.principal);
    } else {
      check(
        opened,
        "Record the debt opening first; void dependent payments and draws before its opening.",
      );
      balance +=
        e.type === "debt-draw" ? parseMoney(e.value.amount) : -parseMoney(e.value.principal);
    }
    check(balance >= 0n, "Debt principal would be overpaid. Correct dependent payments first.");
  }
  return { opened, maxDate, balance };
}
function validateHistory(state: State) {
  const movList = movements(state);
  if (!movList.length) return;
  const byId = new Map(movList.map((e) => [e.id, e])),
    reversals = new Map(state.voids.map((v) => [v.id, v.targetId])),
    visibleByDebt = new Map<
      string,
      { group: Map<string, Movement>; opened: boolean; maxDate: string; balance: bigint }
    >();
  // Replay reversals in operation order: a later reversal cannot excuse an invalid earlier one.
  for (const operation of state.operations) {
    const event = byId.get(operation.id),
      target = byId.get(reversals.get(operation.id) ?? "");
    const debtId = event?.value.debtId ?? target?.value.debtId;
    if (!debtId) continue;
    let entry = visibleByDebt.get(debtId);
    if (!entry) {
      entry = { group: new Map<string, Movement>(), opened: false, maxDate: "", balance: 0n };
      visibleByDebt.set(debtId, entry);
    }
    if (event && !target) {
      if (event.type === "debt-opening" && entry.group.size === 0) {
        entry.group.set(event.id, event);
        entry.opened = true;
        entry.maxDate = event.value.date;
        entry.balance = parseMoney(event.value.principal);
        continue;
      }
      if (event.type !== "debt-opening" && entry.opened && event.value.date >= entry.maxDate) {
        const delta =
          event.type === "debt-draw"
            ? parseMoney(event.value.amount)
            : -parseMoney(event.value.principal);
        const nextBalance = entry.balance + delta;
        check(
          nextBalance >= 0n,
          "Debt principal would be overpaid. Correct dependent payments first.",
        );
        entry.group.set(event.id, event);
        entry.maxDate = event.value.date;
        entry.balance = nextBalance;
        continue;
      }
    }
    if (event) entry.group.set(event.id, event);
    if (target) entry.group.delete(target.id);
    const summary = checkDebtTimeline([...entry.group.values()], debtId);
    entry.opened = summary.opened;
    entry.maxDate = summary.maxDate;
    entry.balance = summary.balance;
  }
}
function accounts(state: State): Account[] {
  return wealthData(state).debts.map((d) => ({
    id: debtAccountId(d.id),
    bookId: "household",
    name: `Debt principal: ${d.id}`,
    kind: "liability" as const,
  }));
}
function entries(_state: State, event: FinanceEvent): Entry[] {
  if (!isFinancial(event.type)) return [];
  const e = event as unknown as Movement,
    v = e.value,
    debt = debtAccountId(v.debtId),
    postings: Posting[] = [];
  const post = (accountId: string, side: Posting["side"], value: string) => {
    const n = parseMoney(value);
    if (n) postings.push({ accountId, side, cents: n.toString() });
  };
  if (e.type === "debt-opening") {
    post(debt, "credit", e.value.principal);
    post("household.equity", "debit", e.value.principal);
  } else if (e.type === "debt-draw") {
    post(e.value.accountId, "debit", e.value.amount);
    post(debt, "credit", e.value.amount);
  } else {
    post(debt, "debit", e.value.principal);
    post("household.expense", "debit", e.value.interest);
    post("household.expense", "debit", e.value.fees);
    post(e.value.accountId, "credit", e.value.total);
  }
  if (!postings.length) return [];
  return [
    {
      id: `${e.id}.wealth`,
      bookId: "household",
      date: v.date,
      memo:
        v.memo.trim().slice(0, 200) ||
        (e.type === "debt-opening"
          ? "Opening household debt"
          : e.type === "debt-draw"
            ? "Household debt draw"
            : "Household debt payment"),
      kind: "portfolio",
      linkId: e.id,
      postings,
    },
  ];
}
function principalChange(e: Movement) {
  if (e.type === "debt-draw") return parseMoney(e.value.amount);
  const principal = parseMoney(e.value.principal);
  return e.type === "debt-opening" ? principal : -principal;
}
export function debtBalance(
  state: State,
  debtId: string,
  through: string,
  voided?: ReadonlySet<string>,
): bigint {
  validDate(through);
  const canceled = voided ?? new Set(state.voids.map((v) => v.targetId));
  let sum = 0n;
  for (const e of movements(state))
    if (e.value.debtId === debtId && e.value.date <= through && !canceled.has(e.id))
      sum += principalChange(e);
  return sum;
}

/** A new payment follows existing entries on its date. Every later prefix must stay funded. */
function principalAvailable(
  state: State,
  draft: Pick<DebtPayment, "debtId" | "date" | "accountId">,
) {
  const date = validDate(draft.date);
  const bank = paymentAccount(state, draft.accountId, "household", "bank");
  const bankStart = openingFor(state, bank).date;
  check(date >= bankStart, `Choose a date on or after the bank opening on ${bankStart}.`);
  const voided = new Set(state.voids.map((v) => v.targetId));
  const rows = movements(state).filter((e) => e.value.debtId === draft.debtId && !voided.has(e.id));
  const opening = rows.find((e) => e.type === "debt-opening");
  check(opening, "Record the debt opening before making a payment.");
  check(
    date >= opening.value.date,
    `Choose a date on or after the debt opening on ${opening.value.date}.`,
  );
  let before = 0n;
  const later: Movement[] = [];
  for (const row of rows) {
    if (row.value.date <= date) before += principalChange(row);
    else later.push(row);
  }
  let balance = before,
    available = before,
    limitDate = "";
  for (const row of later.sort((a, b) => a.value.date.localeCompare(b.value.date))) {
    balance += principalChange(row);
    if (balance < available) {
      available = balance;
      limitDate = row.value.date;
    }
  }
  return { before, available, limitDate };
}
/** Review a partially entered split without posting or inferring a missing component. */
export function debtPaymentPreview(state: State, draft: Omit<DebtPayment, "id" | "memo">) {
  function cents(value: string) {
    try {
      return parseMoney(value);
    } catch {
      return null;
    }
  }
  const principal = cents(draft.principal),
    interest = cents(draft.interest),
    fees = cents(draft.fees),
    total = cents(draft.total);
  let limit: ReturnType<typeof principalAvailable> | undefined;
  let dateError = "";
  try {
    limit = principalAvailable(state, draft);
  } catch (error) {
    dateError = error instanceof Error ? error.message : "Review the date and payment account.";
  }
  const before = limit?.before ?? null;
  const split =
    principal === null || interest === null || fees === null ? null : principal + interest + fees;
  return {
    before,
    available: limit?.available ?? null,
    limitDate: limit?.limitDate ?? "",
    overLimit: !!limit && principal !== null && principal > limit.available,
    dateError,
    after: before === null || principal === null ? null : before - principal,
    split,
    difference: total === null || split === null ? null : total - split,
  };
}
export function valuationAt(state: State, assetId: string, through: string) {
  validDate(through);
  return wealthData(state)
    .valuations.filter((v) => v.assetId === assetId && !v.excluded && v.date <= through)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
}
export function contributionBalance(state: State, assetId: string, through: string) {
  validDate(through);
  return wealthData(state)
    .contributions.filter((v) => v.assetId === assetId && !v.excluded && v.date <= through)
    .reduce(
      (sum, v) => ({
        employee: sum.employee + parseMoney(v.employee),
        employer: sum.employer + parseMoney(v.employer),
      }),
      { employee: 0n, employer: 0n },
    );
}
export function netWorth(state: State, through: string) {
  validDate(through);
  const data = wealthData(state),
    cashAccounts = paymentAccounts(state, "household"),
    cashById = new Map(cashAccounts.map((a) => [a.id, a]));
  let bank = 0n,
    cards = 0n;
  for (const entry of state.entries) {
    if (entry.date > through) continue;
    for (const p of entry.postings) {
      const a = cashById.get(p.accountId);
      if (!a) continue;
      const n = BigInt(p.cents);
      if (a.kind === "asset") bank += p.side === "debit" ? n : -n;
      else cards += p.side === "credit" ? n : -n;
    }
  }
  const latestValuation = new Map<string, AssetValuation>();
  for (const v of data.valuations) {
    if (v.excluded || v.date > through) continue;
    const prev = latestValuation.get(v.assetId);
    if (!prev || v.date > prev.date) latestValuation.set(v.assetId, v);
  }
  const voided = new Set(state.voids.map((v) => v.targetId));
  const debtBalances = new Map<string, bigint>();
  const openedDebts = new Set<string>();
  for (const e of movements(state)) {
    if (e.value.date > through || voided.has(e.id)) continue;
    if (e.type === "debt-opening") openedDebts.add(e.value.debtId);
    const delta =
      e.type === "debt-opening"
        ? parseMoney(e.value.principal)
        : e.type === "debt-draw"
          ? parseMoney(e.value.amount)
          : -parseMoney(e.value.principal);
    debtBalances.set(e.value.debtId, (debtBalances.get(e.value.debtId) ?? 0n) + delta);
  }
  const assets = data.assets
      .filter((a) => a.acquiredDate <= through)
      .map((asset) => ({ asset, valuation: latestValuation.get(asset.id) })),
    estimates = assets.filter((a) => a.asset.includeInNetWorth && a.valuation),
    assetTotal = estimates.reduce((n, a) => n + parseMoney(a.valuation!.amount), 0n),
    debts = data.debts
      .filter((d) => d.openingDate <= through)
      .map((debt) => ({
        debt,
        balance: debtBalances.get(debt.id) ?? 0n,
        opened: openedDebts.has(debt.id),
      })),
    debtTotal = debts.reduce((n, d) => n + d.balance, 0n);
  return {
    through,
    bank,
    cards,
    assetTotal,
    debtTotal,
    total: bank - cards + assetTotal - debtTotal,
    assets,
    debts,
    omittedAssets: assets.filter((a) => !a.asset.includeInNetWorth || !a.valuation),
    pendingDebts: debts.filter((d) => !d.opened),
    excludedAccounts: state.accounts.filter(
      (a) => !cashById.has(a.id) && !a.id.startsWith("household.debt."),
    ),
  };
}
export const module: FinanceModule = {
  kinds: Object.keys(fields),
  financialKinds,
  validate,
  entries,
  accounts,
  validateHistory,
  records(state) {
    const names = new Map(wealthData(state).debts.map((d) => [d.id, d.name]));
    return movements(state).map((e) => ({
      id: e.id,
      bookIds: ["household"],
      type: e.type === "debt-payment" ? "repayment" : "transfer",
      label:
        e.type === "debt-opening"
          ? "Opening debt (no cash)"
          : e.type === "debt-draw"
            ? "Debt draw"
            : "Debt payment",
      date: e.value.date,
      description: names.get(e.value.debtId) ?? e.value.debtId,
      category: "Household debt",
      memo: e.value.memo,
      reference: e.value.debtId,
      cents: parseMoney(
        e.type === "debt-payment"
          ? e.value.total
          : e.type === "debt-draw"
            ? e.value.amount
            : e.value.principal,
      ).toString(),
    }));
  },
};

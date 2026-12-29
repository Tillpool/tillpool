import { trustIssues, trustSummary, validateTrust, type TrustReporting } from "./trust-rentals.js";
import { currentPlan } from "./household-plan.js";
import { taxWages, taxWageStale, taxWageSummary, WAGE_BOXES, type TaxWage } from "./tax-wages.js";
import type { Account, Entry, State } from "./domain.js";
import type { FinanceEvent, FinanceModule, FinanceValidationContext } from "./finance-types.js";
import {
  findTransactionRecord,
  transactionRecords,
  type TransactionRecord,
} from "./transactions.js";
import { workspaceData, intakeTransactionIds } from "./workspace.js";
import {
  canonical,
  check,
  id,
  integer,
  object,
  signedCents,
  text,
  validDate,
} from "./validation.js";
import { formatCsv, type CsvCell } from "./csv-format.js";
import { decimal } from "./money.js";
import { TAX_REFERENCES, TAX_REFERENCE_REVIEWED } from "./tax-references.js";

interface Editable {
  id: string;
  beforeVersion: string | null;
  notes: string;
  sourceItemId: string;
}
export interface TaxYear extends Editable {
  year: number;
  filingStatus:
    | "unknown"
    | "single"
    | "joint"
    | "separate"
    | "head-of-household"
    | "surviving-spouse";
  personIds: string[];
  residency: "unknown" | "full-year-mo" | "part-year-mo" | "nonresident-mo";
}
export interface TaxActivity extends Editable {
  yearId: string;
  kind: "business" | "rental";
  name: string;
  personId: string;
  bookId: string;
  classification:
    | "sole-proprietor"
    | "single-member-llc"
    | "direct-property"
    | "trust-property"
    | "needs-review";
  trust?: TrustReporting;
  location: string;
  ownership: string;
  availableDate: string;
  rentalDays: number | null;
  personalDays: number | null;
  priorDepreciationCents: string | null;
  suspendedLossCents: string | null;
  archived: boolean;
}
export const TAX_LINES = [
  {
    id: "c-advertising",
    label: "Schedule C · Advertising",
    schedule: "business",
    group: "expense",
  },
  {
    id: "c-commissions",
    label: "Schedule C · Commissions and fees",
    schedule: "business",
    group: "expense",
  },
  {
    id: "c-contract-labor",
    label: "Schedule C · Contract labor",
    schedule: "business",
    group: "expense",
  },
  {
    id: "c-insurance",
    label: "Schedule C · Insurance other than health",
    schedule: "business",
    group: "expense",
  },
  {
    id: "c-legal",
    label: "Schedule C · Legal and professional services",
    schedule: "business",
    group: "expense",
  },
  { id: "c-office", label: "Schedule C · Office expense", schedule: "business", group: "expense" },
  {
    id: "c-rent",
    label: "Schedule C · Rent or lease payments",
    schedule: "business",
    group: "expense",
  },
  {
    id: "c-repairs",
    label: "Schedule C · Repairs and maintenance",
    schedule: "business",
    group: "expense",
  },
  { id: "c-supplies", label: "Schedule C · Supplies", schedule: "business", group: "expense" },
  {
    id: "c-taxes",
    label: "Schedule C · Taxes and licenses",
    schedule: "business",
    group: "expense",
  },
  {
    id: "c-travel",
    label: "Schedule C · Travel · reviewed amount",
    schedule: "business",
    group: "expense",
  },
  {
    id: "c-meals",
    label: "Schedule C · Deductible meals · reviewed amount",
    schedule: "business",
    group: "expense",
  },
  { id: "c-utilities", label: "Schedule C · Utilities", schedule: "business", group: "expense" },
  { id: "c-wages", label: "Schedule C · Wages", schedule: "business", group: "expense" },
  {
    id: "c-other",
    label: "Schedule C · Other expenses · detail in notes",
    schedule: "business",
    group: "expense",
  },

  { id: "receipts", label: "Business receipts", schedule: "business", group: "income" },
  {
    id: "business-costs",
    label: "Business expenses (detail in notes)",
    schedule: "business",
    group: "expense",
  },
  { id: "cogs", label: "Cost of goods sold · reviewed", schedule: "business", group: "expense" },
  {
    id: "trust-k1-rent",
    label: "Form 1041 Schedule K-1 · box 7 rental real estate",
    schedule: "rental",
    group: "income",
  },
  { id: "rent", label: "Rent received", schedule: "rental", group: "income" },
  { id: "advertising", label: "Advertising", schedule: "rental", group: "expense" },
  { id: "travel", label: "Auto and travel · reviewed", schedule: "rental", group: "expense" },
  { id: "cleaning", label: "Cleaning and maintenance", schedule: "rental", group: "expense" },
  { id: "commissions", label: "Commissions", schedule: "rental", group: "expense" },
  { id: "insurance", label: "Insurance", schedule: "rental", group: "expense" },
  { id: "legal", label: "Legal and professional fees", schedule: "rental", group: "expense" },
  { id: "management", label: "Management fees", schedule: "rental", group: "expense" },
  {
    id: "mortgage-interest",
    label: "Mortgage interest · reviewed",
    schedule: "rental",
    group: "expense",
  },
  {
    id: "other-interest",
    label: "Other interest · reviewed",
    schedule: "rental",
    group: "expense",
  },
  { id: "repairs", label: "Repairs", schedule: "rental", group: "expense" },
  { id: "supplies", label: "Supplies", schedule: "rental", group: "expense" },
  { id: "taxes", label: "Taxes · reviewed", schedule: "rental", group: "expense" },
  { id: "utilities", label: "Utilities", schedule: "rental", group: "expense" },
  {
    id: "other-rental",
    label: "Other rental expenses (detail in notes)",
    schedule: "rental",
    group: "expense",
  },
  {
    id: "depreciation",
    label: "Annual depreciation · reviewed input",
    schedule: "both",
    group: "expense",
  },
  {
    id: "excluded",
    label: "Outside income/expenses · deposits, principal or capital",
    schedule: "both",
    group: "excluded",
  },
] as const;
export interface TaxWorkpaper extends Editable {
  contextVersion: string;
  activityId: string;
  line: (typeof TAX_LINES)[number]["id"];
  amountCents: string;
  transactionId: string;
  sourceBookId: string;
  sourceFingerprint: string;
  status: "draft" | "reviewed" | "excluded";
}
export interface TaxPayment extends Editable {
  contextVersion: string;
  yearId: string;
  jurisdiction: "federal" | "missouri";
  kind: "estimated" | "extension" | "return" | "refund" | "credit";
  date: string;
  amountCents: string;
  period: string;
  confirmation: string;
  transactionId: string;
  sourceBookId: string;
  sourceFingerprint: string;
  status: "draft" | "reviewed" | "excluded";
}
export interface TaxValues {
  "tax-year": TaxYear;
  "tax-activity": TaxActivity;
  "tax-workpaper": TaxWorkpaper;
  "tax-payment": TaxPayment;
}
export type TaxKind = keyof TaxValues;
const common = ["id", "beforeVersion", "notes", "sourceItemId"];
const FIELDS: Record<TaxKind, string[]> = {
  "tax-year": [...common, "year", "filingStatus", "personIds", "residency"],
  "tax-activity": [
    ...common,
    "yearId",
    "kind",
    "name",
    "personId",
    "bookId",
    "classification",
    "location",
    "ownership",
    "availableDate",
    "rentalDays",
    "personalDays",
    "priorDepreciationCents",
    "suspendedLossCents",
    "archived",
  ],
  "tax-workpaper": [
    ...common,
    "contextVersion",
    "activityId",
    "line",
    "amountCents",
    "transactionId",
    "sourceBookId",
    "sourceFingerprint",
    "status",
  ],
  "tax-payment": [
    ...common,
    "contextVersion",
    "yearId",
    "jurisdiction",
    "kind",
    "date",
    "amountCents",
    "period",
    "confirmation",
    "transactionId",
    "sourceBookId",
    "sourceFingerprint",
    "status",
  ],
};
export function taxRows<K extends TaxKind>(
  state: Pick<State, "financeEvents">,
  kind: K,
): TaxValues[K][] {
  const rows = new Map<string, TaxValues[K]>();
  for (const e of state.financeEvents)
    if (e.type === kind) rows.set(String(e.value.id), e.value as unknown as TaxValues[K]);
  return [...rows.values()];
}
export function taxVersion(
  state: Pick<State, "financeEvents">,
  kind: TaxKind,
  target: string,
): string | null {
  for (let i = state.financeEvents.length - 1; i >= 0; i--) {
    const e = state.financeEvents[i]!;
    if (e.type === kind && e.value.id === target) return e.id;
  }
  return null;
}
const TAX_LINES_BY_ID = new Map<string, (typeof TAX_LINES)[number]>(
  TAX_LINES.map((l) => [l.id, l]),
);
export const taxLine = (line: string) => TAX_LINES_BY_ID.get(line);
/** Content relevant to a preparation review; filing/processing status and links are separate. */
export function taxEvidenceFingerprint(
  state: State,
  itemId: string,
  ctx?: FinanceValidationContext,
): string {
  if (!itemId) return "";
  if (ctx) {
    const cached = ctx.intakeFingerprints.get(itemId);
    if (cached !== undefined) return cached;
    const item = ctx.latestIntakeById.get(itemId);
    if (!item) return "missing";
    const fp = canonical({
      id: item.id,
      title: item.title,
      text: item.text,
      kind: item.kind,
      bookId: item.bookId,
      personId: item.personId,
      documents: item.documents,
      instructions: item.instructions,
    });
    ctx.intakeFingerprints.set(itemId, fp);
    return fp;
  }
  for (let i = state.workspaceChanges.length - 1; i >= 0; i--) {
    const c = state.workspaceChanges[i]!;
    if (c.type !== "intake" || c.value.id !== itemId) continue;
    const item = c.value;
    return canonical({
      id: item.id,
      title: item.title,
      text: item.text,
      kind: item.kind,
      bookId: item.bookId,
      personId: item.personId,
      documents: item.documents,
      instructions: item.instructions,
    });
  }
  return "missing";
}
export function taxEvidenceContext(state: State, kind: TaxKind, value: TaxValues[TaxKind]) {
  const activity =
    kind === "tax-workpaper"
      ? taxRows(state, "tax-activity").find((a) => a.id === (value as TaxWorkpaper).activityId)
      : undefined;
  const yearId = "yearId" in value ? value.yearId : activity?.yearId;
  const year = taxRows(state, "tax-year").find((y) => y.id === yearId);
  return {
    source: taxEvidenceFingerprint(state, value.sourceItemId),
    parent: canonical({
      year: taxEvidenceFingerprint(state, year?.sourceItemId ?? ""),
      activity: taxEvidenceFingerprint(state, activity?.sourceItemId ?? ""),
    }),
  };
}
export interface TaxLookupIndex {
  order: ReadonlyMap<string, number>;
  records: ReadonlyMap<string, TransactionRecord>;
  entriesByLink: ReadonlyMap<string, readonly Entry[]>;
  fingerprints: Map<string, string>;
  intakeHistory: Map<string, { order: number; fingerprint: string }[]>;
  taxEventHistory: Map<string, { order: number; event: FinanceEvent }[]>;
  latestRows: Map<TaxKind, Map<string, TaxValues[TaxKind]>>;
  latestVersions: Map<string, string>;
}
export function buildTaxIndex(state: State, ctx?: FinanceValidationContext): TaxLookupIndex {
  const order = ctx ? ctx.operationOrder : new Map(state.operations.map((o, i) => [o.id, i]));
  const records = ctx
    ? ctx.getTransactionRecords()
    : new Map(transactionRecords(state).map((r) => [r.id, r]));
  let entriesByLink: ReadonlyMap<string, readonly Entry[]>;
  if (ctx) {
    entriesByLink = ctx.entriesByLink;
  } else {
    const map = new Map<string, Entry[]>();
    for (const e of state.entries) {
      if (e.kind === "void") continue;
      let list = map.get(e.linkId);
      if (!list) {
        list = [];
        map.set(e.linkId, list);
      }
      list.push(e);
    }
    entriesByLink = map;
  }
  const intakeHistory = new Map<string, { order: number; fingerprint: string }[]>();
  for (const c of state.workspaceChanges) {
    if (c.type !== "intake") continue;
    const item = c.value;
    const fp = canonical({
      id: item.id,
      title: item.title,
      text: item.text,
      kind: item.kind,
      bookId: item.bookId,
      personId: item.personId,
      documents: item.documents,
      instructions: item.instructions,
    });
    let list = intakeHistory.get(item.id);
    if (!list) {
      list = [];
      intakeHistory.set(item.id, list);
    }
    list.push({ order: order.get(c.id) ?? -1, fingerprint: fp });
  }
  const taxEventHistory = new Map<string, { order: number; event: FinanceEvent }[]>();
  const latestRows = new Map<TaxKind, Map<string, TaxValues[TaxKind]>>();
  const latestVersions = new Map<string, string>();
  for (const e of state.financeEvents) {
    if (!Object.hasOwn(FIELDS, e.type)) continue;
    const kind = e.type as TaxKind;
    const valueId = String(e.value.id);
    const key = `${kind}:${valueId}`;
    let list = taxEventHistory.get(key);
    if (!list) {
      list = [];
      taxEventHistory.set(key, list);
    }
    list.push({ order: order.get(e.id) ?? -1, event: e });
    let rows = latestRows.get(kind);
    if (!rows) {
      rows = new Map();
      latestRows.set(kind, rows);
    }
    rows.set(valueId, e.value as unknown as TaxValues[TaxKind]);
    latestVersions.set(key, e.id);
  }
  return {
    order,
    records,
    entriesByLink,
    fingerprints: ctx ? ctx.sourceFingerprints : new Map(),
    intakeHistory,
    taxEventHistory,
    latestRows,
    latestVersions,
  };
}
export function intakeFingerprintBefore(
  index: TaxLookupIndex,
  itemId: string,
  beforeOrder: number,
): string {
  if (!itemId) return "";
  const list = index.intakeHistory.get(itemId);
  if (!list) return "missing";
  for (let i = list.length - 1; i >= 0; i--)
    if (list[i]!.order < beforeOrder) return list[i]!.fingerprint;
  return "missing";
}
function taxRowBefore<K extends TaxKind>(
  index: TaxLookupIndex,
  kind: K,
  targetId: string,
  beforeOrder: number,
): TaxValues[K] | undefined {
  const list = index.taxEventHistory.get(`${kind}:${targetId}`);
  if (!list) return undefined;
  for (let i = list.length - 1; i >= 0; i--)
    if (list[i]!.order < beforeOrder) return list[i]!.event.value as unknown as TaxValues[K];
  return undefined;
}
function evidenceContextPartsAt(
  index: TaxLookupIndex,
  kind: TaxKind,
  value: TaxValues[TaxKind],
  beforeOrder: number,
) {
  const activity =
    kind === "tax-workpaper"
      ? taxRowBefore(index, "tax-activity", (value as TaxWorkpaper).activityId, beforeOrder)
      : undefined;
  const yearId = "yearId" in value ? value.yearId : activity?.yearId;
  const year = yearId ? taxRowBefore(index, "tax-year", yearId, beforeOrder) : undefined;
  return {
    source: intakeFingerprintBefore(index, value.sourceItemId, beforeOrder),
    year: intakeFingerprintBefore(index, year?.sourceItemId ?? "", beforeOrder),
    activity: intakeFingerprintBefore(index, activity?.sourceItemId ?? "", beforeOrder),
  };
}
/** Audit order supplies the saved evidence baseline, including for existing schema-14 records. */
export function taxEvidenceStale(
  state: State,
  kind: TaxKind,
  value: TaxValues[TaxKind],
  index?: TaxLookupIndex,
): boolean {
  if (index) {
    const history = index.taxEventHistory.get(`${kind}:${value.id}`);
    const latest = history?.at(-1);
    if (!latest) return false;
    if (latest.order < 0) return true;
    const saved = evidenceContextPartsAt(
      index,
      kind,
      latest.event.value as unknown as TaxValues[TaxKind],
      latest.order,
    );
    const current = evidenceContextPartsAt(index, kind, value, Infinity);
    return (
      saved.source !== current.source ||
      saved.year !== current.year ||
      saved.activity !== current.activity
    );
  }
  const event = [...state.financeEvents]
    .reverse()
    .find((e) => e.type === kind && e.value.id === value.id);
  if (!event) return false;
  const opIndex = state.operations.findIndex((o) => o.id === event.id);
  if (opIndex < 0) return true;
  const before = new Set(state.operations.slice(0, opIndex).map((o) => o.id));
  const prefix = {
    ...state,
    financeEvents: state.financeEvents.filter((e) => before.has(e.id)),
    workspaceChanges: state.workspaceChanges.filter((c) => before.has(c.id)),
  };
  return (
    canonical(taxEvidenceContext(prefix, kind, event.value as unknown as TaxValues[TaxKind])) !==
    canonical(taxEvidenceContext(state, kind, value))
  );
}
export function taxContextVersion(
  state: State,
  value: TaxWorkpaper | TaxPayment,
  index?: TaxLookupIndex,
  ctx?: FinanceValidationContext,
): string {
  const activity =
    "activityId" in value
      ? index
        ? (index.latestRows.get("tax-activity")?.get(value.activityId) as TaxActivity | undefined)
        : ctx
          ? (ctx.latestByKind.get("tax-activity")?.get(value.activityId) as TaxActivity | undefined)
          : taxRows(state, "tax-activity").find((a) => a.id === value.activityId)
      : undefined;
  const yearId = "yearId" in value ? value.yearId : (activity?.yearId ?? "");
  return canonical({
    year: index
      ? (index.latestVersions.get(`tax-year:${yearId}`) ?? null)
      : ctx
        ? (ctx.latestVersionByKey.get(`tax-year:${yearId}`) ?? null)
        : taxVersion(state, "tax-year", yearId),
    activity: activity
      ? index
        ? (index.latestVersions.get(`tax-activity:${activity.id}`) ?? null)
        : ctx
          ? (ctx.latestVersionByKey.get(`tax-activity:${activity.id}`) ?? null)
          : taxVersion(state, "tax-activity", activity.id)
      : null,
  });
}
export function taxSourceFingerprint(
  state: State,
  transactionId: string,
  index?: TaxLookupIndex,
  ctx?: FinanceValidationContext,
): string {
  if (index) {
    const cached = index.fingerprints.get(transactionId);
    if (cached !== undefined) return cached;
    const r = index.records.get(transactionId);
    const result = r
      ? canonical({
          id: r.id,
          date: r.date,
          cents: r.cents,
          voided: r.voided,
          entries: (index.entriesByLink.get(transactionId) ?? []).map((e) => ({
            bookId: e.bookId,
            date: e.date,
            postings: e.postings,
          })),
        })
      : "";
    index.fingerprints.set(transactionId, result);
    return result;
  }
  if (ctx) {
    const cached = ctx.sourceFingerprints.get(transactionId);
    if (cached !== undefined) return cached;
    const r = ctx.getTransactionRecords().get(transactionId);
    const result = r
      ? canonical({
          id: r.id,
          date: r.date,
          cents: r.cents,
          voided: r.voided,
          entries: (ctx.entriesByLink.get(transactionId) ?? []).map((e) => ({
            bookId: e.bookId,
            date: e.date,
            postings: e.postings,
          })),
        })
      : "";
    ctx.sourceFingerprints.set(transactionId, result);
    return result;
  }
  const r = findTransactionRecord(state, transactionId);
  if (!r) return "";
  return canonical({
    id: r.id,
    date: r.date,
    cents: r.cents,
    voided: r.voided,
    entries: state.entries
      .filter((e) => e.kind !== "void" && e.linkId === transactionId)
      .map((e) => ({ bookId: e.bookId, date: e.date, postings: e.postings })),
  });
}
/** Signed ledger contribution. Uses actual book postings, never a mixed transaction's gross. */
export function taxSourceAmount(
  state: State,
  transactionId: string,
  bookId: string,
  group: "income" | "expense" | "excluded",
  preloaded?: {
    record?: TransactionRecord;
    entries?: readonly Entry[];
    accountsById?: ReadonlyMap<string, Account>;
  },
): bigint {
  const r = preloaded ? preloaded.record : findTransactionRecord(state, transactionId);
  if (!r || r.voided || !r.bookIds.includes(bookId)) return 0n;
  const linked = preloaded?.entries ?? state.entries;
  if (group === "excluded") {
    const gross = BigInt(r.cents);
    const sign = gross < 0n ? -1n : 1n;
    const absGross = gross * sign;
    let bookMagnitude = 0n;
    for (const e of linked) {
      if (e.kind === "void" || e.linkId !== transactionId || e.bookId !== bookId) continue;
      for (const p of e.postings) if (p.side === "debit") bookMagnitude += BigInt(p.cents);
    }
    return (bookMagnitude < absGross ? bookMagnitude : absGross) * sign;
  }
  const accountsById = preloaded?.accountsById;
  const accounts = accountsById
    ? null
    : new Set(
        state.accounts.filter((a) => a.bookId === bookId && a.kind === group).map((a) => a.id),
      );
  let total = 0n;
  for (const e of linked) {
    if (e.kind === "void" || e.linkId !== transactionId || e.bookId !== bookId) continue;
    for (const p of e.postings) {
      const match = accountsById
        ? (() => {
            const a = accountsById.get(p.accountId);
            return !!a && a.bookId === bookId && a.kind === group;
          })()
        : accounts!.has(p.accountId);
      if (match)
        total += BigInt(p.cents) * ((p.side === "credit") === (group === "income") ? 1n : -1n);
    }
  }
  return total;
}
/** Cash direction for actual paid amounts; a transfer's two books remain distinct. */
export function taxPaymentSourceAmount(
  state: State,
  transactionId: string,
  bookId: string,
  refund: boolean,
  preloaded?: {
    record?: TransactionRecord;
    entries?: readonly Entry[];
    accountsById?: ReadonlyMap<string, Account>;
  },
): bigint {
  const r = preloaded ? preloaded.record : findTransactionRecord(state, transactionId);
  if (!r || r.voided) return 0n;
  const linked = preloaded?.entries ?? state.entries;
  const accountsById = preloaded?.accountsById;
  const banks = accountsById
    ? null
    : new Set(
        state.accounts
          .filter((a) => a.bookId === bookId && a.paymentType === "bank")
          .map((a) => a.id),
      );
  let total = 0n;
  for (const e of linked) {
    if (e.kind === "void" || e.linkId !== transactionId || e.bookId !== bookId) continue;
    for (const p of e.postings) {
      const match = accountsById
        ? (() => {
            const a = accountsById.get(p.accountId);
            return !!a && a.bookId === bookId && a.paymentType === "bank";
          })()
        : banks!.has(p.accountId);
      if (match) total += BigInt(p.cents) * ((p.side === "debit") === refund ? 1n : -1n);
    }
  }
  return total;
}
const abs = (n: bigint) => (n < 0n ? -n : n);
function oneOf(value: unknown, options: readonly string[], message: string) {
  check(typeof value === "string" && options.includes(value), message);
}
function optionalId(value: unknown) {
  return value === "" ? "" : id(value);
}
function validateSource(
  state: State,
  v: TaxWorkpaper | TaxPayment,
  before: TaxWorkpaper | TaxPayment | undefined,
  ctx?: FinanceValidationContext,
): TransactionRecord | undefined {
  optionalId(v.transactionId);
  optionalId(v.sourceBookId);
  text(v.sourceFingerprint, "Source version", 100000, true);
  // Excluding a retained, now-voided source must remain possible without rewriting its evidence.
  if (
    v.status === "excluded" &&
    before &&
    before.transactionId === v.transactionId &&
    before.sourceBookId === v.sourceBookId &&
    before.sourceFingerprint === v.sourceFingerprint
  )
    return undefined;
  if (!v.transactionId) {
    check(
      v.sourceBookId === "" && v.sourceFingerprint === "",
      "Clear the source book and version for a manual entry.",
    );
    return undefined;
  }
  const source = ctx
    ? ctx.getTransactionRecords().get(v.transactionId)
    : findTransactionRecord(state, v.transactionId);
  check(
    source && !source.voided && source.bookIds.includes(v.sourceBookId),
    "Choose an active transaction and its participating book.",
  );
  check(
    v.sourceFingerprint === taxSourceFingerprint(state, v.transactionId, undefined, ctx),
    "This source changed. Review and select it again.",
  );
  return source;
}
function validate(state: State, event: FinanceEvent, ctx?: FinanceValidationContext) {
  const kind = event.type as TaxKind,
    p = object(event.value),
    keys =
      kind === "tax-activity" && p.classification === "trust-property"
        ? [...FIELDS[kind], "trust"]
        : FIELDS[kind];
  check(
    keys && Object.keys(p).length === keys.length && keys.every((k) => Object.hasOwn(p, k)),
    "Invalid tax preparation fields.",
  );
  id(p.id);
  check(p.id !== event.id, "Use a separate operation ID for tax preparation changes.");
  check(
    p.beforeVersion === null || typeof p.beforeVersion === "string",
    "Invalid tax editor version.",
  );
  const currentVersion = ctx
    ? (ctx.latestVersionByKey.get(`${kind}:${String(p.id)}`) ?? null)
    : taxVersion(state, kind, String(p.id));
  check(p.beforeVersion === currentVersion, "This tax record changed. Reopen it before saving.");
  text(p.notes, "Notes", 4000, true);
  optionalId(p.sourceItemId);
  if (p.sourceItemId) {
    const hasIntake = ctx
      ? ctx.intakeIds.has(String(p.sourceItemId))
      : workspaceData(state).inbox.some((i) => i.id === p.sourceItemId);
    check(hasIntake, "Choose an existing inbox item.");
  }
  const yearsMap = ctx
    ? (ctx.latestByKind.get("tax-year") as ReadonlyMap<string, TaxYear> | undefined)
    : undefined;
  const activitiesMap = ctx
    ? (ctx.latestByKind.get("tax-activity") as ReadonlyMap<string, TaxActivity> | undefined)
    : undefined;
  if (kind === "tax-year") {
    const v = p as unknown as TaxYear;
    const years = yearsMap ? [...yearsMap.values()] : taxRows(state, "tax-year");
    const activities = activitiesMap ? [...activitiesMap.values()] : taxRows(state, "tax-activity");
    integer(v.year, 1900, 9998);
    oneOf(
      v.filingStatus,
      ["unknown", "single", "joint", "separate", "head-of-household", "surviving-spouse"],
      "Choose a filing status.",
    );
    oneOf(
      v.residency,
      ["unknown", "full-year-mo", "part-year-mo", "nonresident-mo"],
      "Choose a Missouri residency status.",
    );
    check(
      Array.isArray(v.personIds) &&
        v.personIds.length >= 1 &&
        v.personIds.length <= 2 &&
        new Set(v.personIds).size === v.personIds.length,
      "Choose one or two distinct people for this preparation profile.",
    );
    const plan = ctx
      ? (ctx.latestByKind.get("household-plan")?.get(`household-plan.${v.year}`) as
          | { people: { archived: boolean; member: string }[] }
          | undefined)
      : currentPlan(state, v.year)?.plan;
    check(
      !plan?.people.some((d) => !d.archived && d.member && v.personIds.includes(d.member)),
      "Remove the dependent link before adding this filer.",
    );
    const people = ctx ? ctx.getWorkspaceData().people : workspaceData(state).people;
    for (const person of v.personIds)
      check(
        people.some((p) => p.id === id(person)),
        "Choose an existing household member.",
      );
    check(
      v.filingStatus === "unknown" || v.personIds.length === (v.filingStatus === "joint" ? 2 : 1),
      "A joint profile needs two people; other filing profiles need one.",
    );
    check(
      !years.some((y) => y.id !== v.id && y.year === v.year),
      "A preparation profile already exists for this year.",
    );
    const wagesList = ctx
      ? ([...(ctx.latestByKind.get("tax-wage")?.values() ?? [])] as unknown as TaxWage[])
      : taxWages(state);
    check(
      wagesList.filter((w) => w.yearId === v.id).every((w) => v.personIds.includes(w.personId)),
      "Keep members associated with annual wage history in this profile.",
    );
    const before = yearsMap ? yearsMap.get(v.id) : years.find((y) => y.id === v.id);
    if (before)
      check(before.year === v.year, "Keep the original tax year; create a separate year instead.");
    check(
      activities.filter((a) => a.yearId === v.id).every((a) => v.personIds.includes(a.personId)),
      "Keep people associated with existing activities in this profile.",
    );
    check(
      activities
        .filter((a) => a.yearId === v.id && a.trust?.secondId)
        .every((a) => v.filingStatus === "joint" && v.personIds.includes(a.trust!.secondId)),
      "Keep both grantor owners on the joint profile or revise the trust reporting first.",
    );
    return;
  }
  if (kind === "tax-activity") {
    const v = p as unknown as TaxActivity,
      year = yearsMap
        ? yearsMap.get(v.yearId)
        : taxRows(state, "tax-year").find((y) => y.id === v.yearId);
    check(year, "Create a tax-year profile first.");
    oneOf(v.kind, ["business", "rental"], "Choose a business or rental activity.");
    text(v.name, "Activity name", 140);
    id(v.personId);
    check(year.personIds.includes(v.personId), "Choose a person from this tax profile.");
    optionalId(v.bookId);
    const chosenBook = v.bookId
      ? ctx
        ? ctx.booksById.get(v.bookId)
        : state.books.find((b) => b.id === v.bookId)
      : undefined;
    if (v.bookId) check(chosenBook, "Choose an existing book.");
    if (v.kind === "business")
      check(chosenBook && chosenBook.kind === "business", "Choose a business book.");
    oneOf(
      v.classification,
      v.kind === "business"
        ? ["sole-proprietor", "single-member-llc", "needs-review"]
        : ["direct-property", "trust-property", "single-member-llc", "needs-review"],
      "Choose a supported classification or Needs review.",
    );
    if (v.classification === "trust-property") validateTrust(v, year);
    text(v.location, "Location", 300, true);
    text(v.ownership, "Ownership and reporting notes", 1000, true);
    if (v.availableDate !== "") validDate(v.availableDate);
    const yearDays =
      year.year % 4 === 0 && (year.year % 100 !== 0 || year.year % 400 === 0) ? 366 : 365;
    for (const days of [v.rentalDays, v.personalDays])
      if (days !== null) integer(days, 0, yearDays);
    if (v.rentalDays !== null && v.personalDays !== null)
      check(
        v.rentalDays + v.personalDays <= yearDays,
        "Rental and personal-use days cannot exceed the year.",
      );
    for (const amount of [v.priorDepreciationCents, v.suspendedLossCents])
      if (amount !== null)
        check(BigInt(signedCents(amount)) >= 0n, "Opening amounts cannot be negative.");
    check(typeof v.archived === "boolean", "Choose an archive status.");
    const before = activitiesMap
      ? activitiesMap.get(v.id)
      : taxRows(state, "tax-activity").find((a) => a.id === v.id);
    if (
      before &&
      (before.trust?.method === "beneficiary") !== (v.trust?.method === "beneficiary")
    ) {
      const papers = ctx
        ? ([
            ...(ctx.latestByKind.get("tax-workpaper")?.values() ?? []),
          ] as unknown as TaxWorkpaper[])
        : taxRows(state, "tax-workpaper");
      check(
        !papers.some((w) => w.activityId === v.id && w.status !== "excluded"),
        "Exclude existing lines before switching between property and K-1 reporting.",
      );
    }
    if (before)
      check(
        before.yearId === v.yearId && before.kind === v.kind && before.bookId === v.bookId,
        "Keep this activity's original year, schedule and book; create another activity for a change.",
      );
    return;
  }
  const v = p as unknown as TaxWorkpaper | TaxPayment;
  text(v.contextVersion, "Tax context version", 1000);
  check(
    v.contextVersion === taxContextVersion(state, v, undefined, ctx),
    "The tax profile or activity changed. Reopen this draft before saving.",
  );
  oneOf(v.status, ["draft", "reviewed", "excluded"], "Choose a review status.");
  signedCents(v.amountCents);
  if (v.status === "reviewed")
    check(
      v.sourceItemId || v.notes.trim(),
      "Add source evidence or an explanation before marking this reviewed.",
    );
  const existingMap = ctx
    ? (ctx.latestByKind.get(kind) as ReadonlyMap<string, TaxWorkpaper | TaxPayment> | undefined)
    : undefined;
  const before = existingMap
    ? existingMap.get(v.id)
    : taxRows(state, kind).find((x) => x.id === v.id);
  const source = validateSource(state, v, before, ctx);
  if (kind === "tax-workpaper") {
    const w = v as TaxWorkpaper,
      activity = activitiesMap
        ? activitiesMap.get(w.activityId)
        : taxRows(state, "tax-activity").find((a) => a.id === w.activityId),
      line = taxLine(w.line);
    check(activity, "Choose an existing activity.");
    const priorWp = before as TaxWorkpaper | undefined;
    if (!priorWp || w.status !== "excluded")
      check(
        !activity.archived,
        "Restore this activity before adding or reviewing workpaper lines.",
      );
    check(
      !priorWp || priorWp.activityId === w.activityId,
      "Keep the original activity; exclude and replace the line instead.",
    );
    check(
      line && (line.schedule === "both" || line.schedule === activity.kind),
      "Choose a line for this activity's schedule.",
    );
    if (w.status !== "excluded") {
      check(
        (activity.trust?.method === "beneficiary") === (w.line === "trust-k1-rent"),
        "Use the K-1 category only for a beneficiary and keep property income and expenses separate.",
      );
      if (w.line === "trust-k1-rent") {
        check(
          !w.transactionId,
          "Use a manual K-1 amount from the beneficiary statement, not a distribution.",
        );
        const papers = existingMap ? existingMap.values() : taxRows(state, "tax-workpaper");
        for (const other of papers)
          check(
            !("activityId" in other) ||
              other.id === w.id ||
              other.activityId !== w.activityId ||
              other.status === "excluded",
            "Edit the existing beneficiary rental line instead of counting it twice.",
          );
      }
    }
    if (!w.transactionId || w.status === "excluded") {
      if (ctx) {
        const allocMap = ctx.moduleData.get("tax-workpaper-used") as
          | Map<string, bigint>
          | undefined;
        const priorWorkpaper = before as TaxWorkpaper | undefined;
        if (
          allocMap &&
          priorWorkpaper &&
          priorWorkpaper.status !== "excluded" &&
          priorWorkpaper.transactionId
        ) {
          const priorAct = activitiesMap?.get(priorWorkpaper.activityId);
          const priorLine = taxLine(priorWorkpaper.line);
          if (priorAct && priorLine) {
            const oldKey = `${priorAct.yearId}:${priorWorkpaper.transactionId}:${priorWorkpaper.sourceBookId}:${priorLine.group}`;
            allocMap.set(
              oldKey,
              (allocMap.get(oldKey) ?? 0n) - abs(BigInt(priorWorkpaper.amountCents)),
            );
          }
        }
      }
      return;
    }
    const year = yearsMap
      ? yearsMap.get(activity.yearId)!
      : taxRows(state, "tax-year").find((y) => y.id === activity.yearId)!;
    check(
      Number(source!.date.slice(0, 4)) === year.year,
      "Linked workpaper transactions must fall in this tax year. Use a documented manual adjustment for timing differences.",
    );
    if (activity.bookId)
      check(activity.bookId === w.sourceBookId, "Choose a source in this activity's book.");
    const capacity = taxSourceAmount(
        state,
        w.transactionId,
        w.sourceBookId,
        line.group,
        ctx
          ? {
              record: source,
              entries: ctx.entriesByLink.get(w.transactionId) ?? [],
              accountsById: ctx.accountsById,
            }
          : { record: source },
      ),
      amount = BigInt(w.amountCents);
    check(
      capacity !== 0n && (amount === 0n || capacity > 0n === amount > 0n),
      "Use an amount with the same direction as the source's income or expense.",
    );
    let used = 0n;
    if (ctx) {
      let allocMap = ctx.moduleData.get("tax-workpaper-used") as Map<string, bigint> | undefined;
      if (!allocMap) {
        allocMap = new Map();
        ctx.moduleData.set("tax-workpaper-used", allocMap);
      }
      const key = `${activity.yearId}:${w.transactionId}:${w.sourceBookId}:${line.group}`;
      used = allocMap.get(key) ?? 0n;
      const priorWorkpaper = before as TaxWorkpaper | undefined;
      if (priorWorkpaper && priorWorkpaper.status !== "excluded" && priorWorkpaper.transactionId) {
        const priorAct = activitiesMap?.get(priorWorkpaper.activityId);
        const priorLine = taxLine(priorWorkpaper.line);
        if (priorAct && priorLine) {
          const oldKey = `${priorAct.yearId}:${priorWorkpaper.transactionId}:${priorWorkpaper.sourceBookId}:${priorLine.group}`;
          if (oldKey === key) used -= abs(BigInt(priorWorkpaper.amountCents));
        }
      }
      check(
        used + abs(amount) <= abs(capacity),
        "This source amount is already allocated. Reduce another workpaper line or use the remaining amount.",
      );
      if (priorWorkpaper && priorWorkpaper.status !== "excluded" && priorWorkpaper.transactionId) {
        const priorAct = activitiesMap?.get(priorWorkpaper.activityId);
        const priorLine = taxLine(priorWorkpaper.line);
        if (priorAct && priorLine) {
          const oldKey = `${priorAct.yearId}:${priorWorkpaper.transactionId}:${priorWorkpaper.sourceBookId}:${priorLine.group}`;
          allocMap.set(
            oldKey,
            (allocMap.get(oldKey) ?? 0n) - abs(BigInt(priorWorkpaper.amountCents)),
          );
        }
      }
      allocMap.set(key, (allocMap.get(key) ?? 0n) + abs(amount));
    } else {
      const workpapersIter = existingMap
        ? (existingMap.values() as Iterable<TaxWorkpaper>)
        : taxRows(state, "tax-workpaper");
      const actLookup =
        activitiesMap ?? new Map(taxRows(state, "tax-activity").map((a) => [a.id, a]));
      for (const other of workpapersIter) {
        if (
          other.id !== w.id &&
          other.status !== "excluded" &&
          other.transactionId === w.transactionId &&
          other.sourceBookId === w.sourceBookId &&
          taxLine(other.line)?.group === line.group &&
          actLookup.get(other.activityId)?.yearId === activity.yearId
        )
          used += abs(BigInt(other.amountCents));
      }
      check(
        used + abs(amount) <= abs(capacity),
        "This source amount is already allocated. Reduce another workpaper line or use the remaining amount.",
      );
    }
  } else {
    const payment = v as TaxPayment,
      year = yearsMap
        ? yearsMap.get(payment.yearId)
        : taxRows(state, "tax-year").find((y) => y.id === payment.yearId);
    check(year, "Choose an existing tax-year profile.");
    oneOf(payment.jurisdiction, ["federal", "missouri"], "Choose a tax authority.");
    oneOf(
      payment.kind,
      ["estimated", "extension", "return", "refund", "credit"],
      "Choose a payment type.",
    );
    validDate(payment.date);
    text(payment.period, "Period", 100, true);
    text(payment.confirmation, "Confirmation", 300, true);
    check(BigInt(payment.amountCents) > 0n, "Record a positive payment or credit amount.");
    const priorPay = before as TaxPayment | undefined;
    check(
      !priorPay || priorPay.yearId === payment.yearId,
      "Keep the original tax year; exclude and replace a mistaken payment.",
    );
    if (!payment.transactionId || payment.status === "excluded") {
      if (ctx) {
        const allocMap = ctx.moduleData.get("tax-payment-used") as Map<string, bigint> | undefined;
        if (allocMap && priorPay && priorPay.status !== "excluded" && priorPay.transactionId) {
          const oldKey = `${priorPay.transactionId}:${priorPay.sourceBookId}`;
          allocMap.set(oldKey, (allocMap.get(oldKey) ?? 0n) - BigInt(priorPay.amountCents));
        }
      }
      return;
    }
    check(
      source?.date === payment.date,
      "Use the linked bank transaction's date, or clear the link for a documented manual effective date.",
    );
    check(
      payment.kind !== "credit",
      "An overpayment credit has no new bank movement. Clear the transaction link.",
    );
    const capacity = taxPaymentSourceAmount(
      state,
      payment.transactionId,
      payment.sourceBookId,
      payment.kind === "refund",
      ctx
        ? {
            record: source,
            entries: ctx.entriesByLink.get(payment.transactionId) ?? [],
            accountsById: ctx.accountsById,
          }
        : { record: source },
    );
    if (ctx) {
      let allocMap = ctx.moduleData.get("tax-payment-used") as Map<string, bigint> | undefined;
      if (!allocMap) {
        allocMap = new Map();
        ctx.moduleData.set("tax-payment-used", allocMap);
      }
      const key = `${payment.transactionId}:${payment.sourceBookId}`;
      let used = allocMap.get(key) ?? 0n;
      if (priorPay && priorPay.status !== "excluded" && priorPay.transactionId) {
        const oldKey = `${priorPay.transactionId}:${priorPay.sourceBookId}`;
        if (oldKey === key) used -= BigInt(priorPay.amountCents);
      }
      check(
        used + BigInt(payment.amountCents) <= capacity,
        "Linked payments exceed this transaction's bank movement or use the wrong cash direction.",
      );
      if (priorPay && priorPay.status !== "excluded" && priorPay.transactionId) {
        const oldKey = `${priorPay.transactionId}:${priorPay.sourceBookId}`;
        allocMap.set(oldKey, (allocMap.get(oldKey) ?? 0n) - BigInt(priorPay.amountCents));
      }
      allocMap.set(key, (allocMap.get(key) ?? 0n) + BigInt(payment.amountCents));
    } else {
      const paymentsIter = existingMap
        ? (existingMap.values() as Iterable<TaxPayment>)
        : taxRows(state, "tax-payment");
      let used = 0n;
      for (const other of paymentsIter) {
        if (
          other.id !== payment.id &&
          other.status !== "excluded" &&
          other.transactionId === payment.transactionId &&
          other.sourceBookId === payment.sourceBookId
        )
          used += BigInt(other.amountCents);
      }
      check(
        used + BigInt(payment.amountCents) <= capacity,
        "Linked payments exceed this transaction's bank movement or use the wrong cash direction.",
      );
    }
  }
}
export function taxSourceStale(
  state: State,
  value: TaxWorkpaper | TaxPayment,
  index?: TaxLookupIndex,
): boolean {
  return (
    value.contextVersion !== taxContextVersion(state, value, index) ||
    taxEvidenceStale(
      state,
      "activityId" in value ? "tax-workpaper" : "tax-payment",
      value,
      index,
    ) ||
    (!!value.transactionId &&
      value.sourceFingerprint !== taxSourceFingerprint(state, value.transactionId, index))
  );
}
export function taxWorkpaperSummary(state: State, activityId: string, index?: TaxLookupIndex) {
  const allWorkpapers = index
    ? ([...(index.latestRows.get("tax-workpaper")?.values() ?? [])] as TaxWorkpaper[])
    : taxRows(state, "tax-workpaper");
  const lines = allWorkpapers.filter((w) => w.activityId === activityId),
    totals = { income: 0n, expense: 0n, excluded: 0n };
  for (const w of lines)
    if (w.status !== "excluded") totals[taxLine(w.line)!.group] += BigInt(w.amountCents);
  return {
    lines,
    ...totals,
    net: totals.income - totals.expense,
    needsReview: lines.filter(
      (w) =>
        w.status !== "excluded" && (w.status !== "reviewed" || taxSourceStale(state, w, index)),
    ).length,
  };
}
export function taxPreparationIssues(
  state: State,
  yearId: string,
  activityId?: string,
  index = buildTaxIndex(state),
): string[] {
  const year = index.latestRows.get("tax-year")?.get(yearId) as TaxYear | undefined;
  if (!year) return ["Create this year's preparation profile."];
  const issues = [
    "Workpaper amounts are preparation inputs before limitations. Use the separate bounded projection review for supported annual federal/Missouri estimates; depreciation and allowed losses require separate calculations.",
    "Transaction coverage and manual-summary overlap require review; these workpapers do not certify a complete return.",
  ];
  if (!activityId && currentPlan(state, year.year))
    issues.push(
      "Review household planning assumptions separately. The handoff excludes private planner details.",
    );
  if (year.filingStatus === "unknown" || year.residency === "unknown")
    issues.push("Confirm filing status and Missouri residency.");
  if (taxEvidenceStale(state, "tax-year", year, index))
    issues.push(
      "Annual-profile evidence changed. Review the profile and its supporting inbox item.",
    );
  if (year.residency === "part-year-mo" || year.residency === "nonresident-mo")
    issues.push("Missouri allocation and residency treatment need separate review.");
  const activities = (
    [...(index.latestRows.get("tax-activity")?.values() ?? [])] as TaxActivity[]
  ).filter((a) => a.yearId === yearId && (!activityId || a.id === activityId));
  if (!activities.length) issues.push("Add the business and rental activities for this year.");
  for (const a of activities) {
    if (taxEvidenceStale(state, "tax-activity", a, index))
      issues.push(`${a.name}: supporting evidence changed. Review the activity details.`);
    if (a.kind === "rental" && a.personalDays !== null && a.personalDays > 0)
      issues.push(`${a.name}: personal use needs allocation and loss-limit review.`);
    if (a.classification === "needs-review")
      issues.push(`${a.name}: review the tax classification.`);
    issues.push(...trustIssues(a, year.year));
    if (!a.ownership.trim()) issues.push(`${a.name}: confirm ownership and reporting treatment.`);
    if (
      a.kind === "rental" &&
      a.trust?.method !== "beneficiary" &&
      (!a.availableDate ||
        !a.location ||
        a.rentalDays === null ||
        a.personalDays === null ||
        a.priorDepreciationCents === null ||
        a.suspendedLossCents === null)
    )
      issues.push(
        `${a.name}: complete property use, location, prior depreciation and loss history. Unknown is not zero.`,
      );
    const report = taxWorkpaperSummary(state, a.id, index);
    if (
      a.kind === "business" &&
      report.lines.some((w) => w.status !== "excluded" && w.line === "business-costs")
    )
      issues.push(
        `${a.name}: classify general business expenses into Schedule C categories; they are not automatically Other expenses.`,
      );
    if (!report.lines.length) issues.push(`${a.name}: no workpaper lines recorded.`);
    if (report.needsReview)
      issues.push(
        `${a.name}: ${report.needsReview} workpaper line(s) need review or have changed sources.`,
      );
  }
  const payments = (
    [...(index.latestRows.get("tax-payment")?.values() ?? [])] as TaxPayment[]
  ).filter((p) => p.yearId === yearId && p.status !== "excluded");
  if (
    !activityId &&
    payments.some((p) => p.status !== "reviewed" || taxSourceStale(state, p, index))
  )
    issues.push("Review draft payments or changed payment sources.");
  if (!activityId) {
    const wages = taxWages(state).filter((w) => w.yearId === yearId && w.status !== "excluded");
    if (!wages.length)
      issues.push("Confirm whether annual W-2 wage statements are needed; none are recorded.");
    if (wages.some((w) => w.status !== "reviewed" || taxWageStale(state, w, index)))
      issues.push("Review draft annual wage facts, unknown boxes or changed wage evidence.");
    issues.push(
      "Confirm every employer and all W-2 boxes, state/local rows and W-2c corrections; supported box totals do not establish complete wage coverage.",
    );
  }
  return issues;
}
function taxPreparationCore(
  state: State,
  yearId: string,
  createdAt: string,
  ctx?: FinanceValidationContext,
  precomputedIndex?: TaxLookupIndex,
) {
  const index = precomputedIndex ?? buildTaxIndex(state, ctx);
  const year = index.latestRows.get("tax-year")?.get(yearId) as TaxYear | undefined;
  check(year, "Choose a tax year.");
  const activities = (
      [...(index.latestRows.get("tax-activity")?.values() ?? [])] as TaxActivity[]
    ).filter((a) => a.yearId === yearId),
    ids = new Set(activities.map((a) => a.id));
  const lines = (
      [...(index.latestRows.get("tax-workpaper")?.values() ?? [])] as TaxWorkpaper[]
    ).filter((w) => ids.has(w.activityId)),
    payments = ([...(index.latestRows.get("tax-payment")?.values() ?? [])] as TaxPayment[]).filter(
      (p) => p.yearId === yearId,
    );
  const wages = (
    ctx
      ? ([...(ctx.latestByKind.get("tax-wage")?.values() ?? [])] as unknown as TaxWage[])
      : taxWages(state)
  ).filter((w) => w.yearId === yearId);
  const allIds = new Set([
    ...wages.map((w) => w.id),
    year.id,
    ...ids,
    ...lines.map((w) => w.id),
    ...payments.map((p) => p.id),
  ]);
  const history = state.financeEvents.filter((e) => allIds.has(String(e.value.id))),
    transactionIds = new Set<string>(),
    itemIds = new Set<string>();
  for (const e of history) {
    const txId = String(e.value.transactionId ?? "");
    if (txId) transactionIds.add(txId);
    const srcItem = String(e.value.sourceItemId ?? "");
    if (srcItem) itemIds.add(srcItem);
  }
  for (const c of state.workspaceChanges)
    if (c.type === "intake" && intakeTransactionIds(c.value).some((id) => transactionIds.has(id)))
      itemIds.add(c.value.id);
  const receiptIds = new Set<string>();
  for (const r of state.purchases)
    if (transactionIds.has(r.id)) for (const rid of r.receiptIds) receiptIds.add(rid);
  for (const r of state.incomes)
    if (transactionIds.has(r.id)) for (const rid of r.receiptIds) receiptIds.add(rid);
  for (const r of state.householdTransactions)
    if (transactionIds.has(r.id)) for (const rid of r.receiptIds) receiptIds.add(rid);
  const sourceVoids = state.voids.filter((v) => transactionIds.has(v.targetId)),
    entryIds = new Set([...transactionIds, ...sourceVoids.map((v) => v.id)]),
    entries = state.entries.filter((e) => entryIds.has(e.linkId)),
    bookIds = new Set<string>(),
    personIds = new Set<string>(),
    accountIds = new Set<string>();
  for (const e of history) {
    bookIds.add(String(e.value.bookId ?? ""));
    bookIds.add(String(e.value.sourceBookId ?? ""));
    personIds.add(String(e.value.personId ?? ""));
    if (Array.isArray(e.value.personIds))
      for (const pid of e.value.personIds) personIds.add(String(pid));
  }
  for (const e of entries) {
    bookIds.add(e.bookId);
    for (const p of e.postings) accountIds.add(p.accountId);
  }
  const order = index.order;
  const ws = ctx ? ctx.getWorkspaceData() : workspaceData(state);
  const sources: TransactionRecord[] = [];
  for (const r of index.records.values()) if (transactionIds.has(r.id)) sources.push(r);
  const core = {
    schemaVersion: state.schemaVersion,
    workspaceId: state.id,
    createdAt,
    year: { ...year, sourceChanged: taxEvidenceStale(state, "tax-year", year, index) },
    activities: activities.map((a) => ({
      ...a,
      sourceChanged: taxEvidenceStale(state, "tax-activity", a, index),
    })),
    people: ws.people.filter((p) => personIds.has(p.id)),
    books: state.books.filter((b) => bookIds.has(b.id)),
    accounts: state.accounts.filter((a) => accountIds.has(a.id)),
    lines: lines.map((w) => ({ ...w, sourceChanged: taxSourceStale(state, w, index) })),
    payments: payments.map((p) => ({ ...p, sourceChanged: taxSourceStale(state, p, index) })),
    wages: wages.map((w) => ({ ...w, sourceChanged: taxWageStale(state, w, index) })),
    history: history.map((e) => ({ ...e, operationIndex: order.get(e.id) })),
    sources,
    entries,
    sourceVoids,
    receipts: state.receipts
      .filter((r) => receiptIds.has(r.id))
      .map(({ data: _data, ...ref }) => ref),
    evidence: ws.inbox.filter((i) => itemIds.has(i.id)),
    evidenceHistory: state.workspaceChanges
      .filter((c) => c.type === "intake" && itemIds.has(String(c.value.id)))
      .map((c) => ({ ...c, operationIndex: order.get(c.id) })),
  };
  return { core, index };
}
/** Core preparation inputs hashed by projectionContext, skipping derived UI issues and references. */
export function taxProjectionInputs(state: State, yearId: string, ctx?: FinanceValidationContext) {
  return taxPreparationCore(state, yearId, "", ctx);
}
export function taxPreparationSnapshot(
  state: State,
  yearId: string,
  createdAt: string,
  precomputedIndex?: TaxLookupIndex,
) {
  const { core, index } = taxPreparationCore(state, yearId, createdAt, undefined, precomputedIndex);
  return {
    format: "FINTAX01",
    revision: state.revision,
    scope: "Preparation records only; not a return, estimate, backup or filing certification.",
    ...core,
    wageSummary: taxWageSummary(state, yearId, index),
    issues: taxPreparationIssues(state, yearId, undefined, index),
    references: TAX_REFERENCES,
    referencesReviewed: TAX_REFERENCE_REVIEWED,
  };
}
export function taxWorkpapersCsv(
  state: State,
  yearId: string,
  snapshot = taxPreparationSnapshot(state, yearId, ""),
): string {
  const rows: (string | { number: string })[][] = [
    [
      "Year",
      "Activity",
      "Schedule",
      "Line",
      "USD",
      "Review",
      "Source changed",
      "Transaction ID",
      "Source book",
      "Inbox item",
      "Notes",
      "Activity ID",
      "Reporting member",
      "Reporting member ID",
      "Source book name",
      "Trust reporting and allocation",
    ],
  ];
  const activitiesById = new Map(snapshot.activities.map((a) => [a.id, a]));
  const peopleById = new Map(snapshot.people.map((p) => [p.id, p.name]));
  const booksById = new Map(snapshot.books.map((b) => [b.id, b.name]));
  for (const w of snapshot.lines) {
    const a = activitiesById.get(w.activityId)!;
    rows.push([
      String(snapshot.year.year),
      a.name,
      a.kind === "rental" ? "E" : "C",
      taxLine(w.line)!.label,
      { number: decimal(w.amountCents) },
      w.status,
      w.sourceChanged ? "yes" : "no",
      w.transactionId,
      w.sourceBookId,
      w.sourceItemId,
      w.notes,
      a.id,
      peopleById.get(a.personId) ?? a.personId,
      a.personId,
      booksById.get(w.sourceBookId) ?? w.sourceBookId,
      a.trust ? trustSummary(a.trust) : "",
    ]);
  }
  return formatCsv(rows);
}
export function taxPaymentsCsv(
  state: State,
  yearId: string,
  snapshot = taxPreparationSnapshot(state, yearId, ""),
): string {
  const rows: CsvCell[][] = [
    [
      "Tax year",
      "Payment / effective date",
      "Authority",
      "Type",
      "Period",
      "USD",
      "Review",
      "Source changed",
      "Confirmation",
      "Transaction ID",
      "Source book ID",
      "Source book name",
      "Inbox item ID",
      "Notes",
      "Payment ID",
    ],
  ];
  const types: Record<TaxPayment["kind"], string> = {
    estimated: "Estimated payment",
    extension: "Extension payment",
    return: "Return balance payment",
    refund: "Refund received",
    credit: "Prior-year overpayment applied",
  };
  const booksById = new Map(snapshot.books.map((b) => [b.id, b.name]));
  for (const p of snapshot.payments)
    rows.push([
      String(snapshot.year.year),
      p.date,
      p.jurisdiction === "federal" ? "U.S. federal" : "Missouri",
      types[p.kind],
      p.period,
      { number: decimal(p.amountCents) },
      p.status,
      p.sourceChanged ? "yes" : "no",
      p.confirmation,
      p.transactionId,
      p.sourceBookId,
      booksById.get(p.sourceBookId) ?? p.sourceBookId,
      p.sourceItemId,
      p.notes,
      p.id,
    ]);
  return formatCsv(rows);
}
export function taxWagesCsv(
  state: State,
  yearId: string,
  s = taxPreparationSnapshot(state, yearId, ""),
): string {
  const rows: CsvCell[][] = [
    [
      "Year",
      "Member",
      "Member ID",
      "Employer",
      "Statement reference",
      "Statement type",
      ...WAGE_BOXES.map((b) => `${b.label} USD`),
      "Review",
      "Source changed",
      "Inbox item ID",
      "Notes",
      "Wage record ID",
    ],
  ];
  const peopleById = new Map(s.people.map((p) => [p.id, p.name]));
  for (const w of s.wages)
    rows.push([
      String(s.year.year),
      peopleById.get(w.personId) ?? w.personId,
      w.personId,
      w.employer,
      w.statementReference,
      w.statementKind,
      ...WAGE_BOXES.map((b) => (w[b.key] === null ? "unknown" : { number: decimal(w[b.key]!) })),
      w.status,
      w.sourceChanged ? "yes" : "no",
      w.sourceItemId,
      w.notes,
      w.id,
    ]);
  return formatCsv(rows);
}
export const module: FinanceModule = {
  kinds: Object.keys(FIELDS),
  financialKinds: [],
  validate,
  entries: () => [],
  accounts: () => [],
  records: () => [],
};

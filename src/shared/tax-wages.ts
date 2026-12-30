import type { State } from "./domain.js";
import type { FinanceModule, FinanceValidationContext } from "./finance-types.js";
import { canonical, check, id, object, signedCents, text } from "./validation.js";
import {
  intakeFingerprintBefore,
  taxEvidenceFingerprint,
  taxRows,
  taxVersion,
  type TaxLookupIndex,
  type TaxYear,
} from "./tax-finance-core.js";

export const WAGE_BOXES = [
  { key: "federalWagesCents", label: "Box 1 · Federal wages" },
  { key: "federalWithholdingCents", label: "Box 2 · Federal income tax withheld" },
  { key: "socialSecurityWagesCents", label: "Box 3 · Social Security wages" },
  { key: "socialSecurityWithholdingCents", label: "Box 4 · Social Security tax withheld" },
  { key: "medicareWagesCents", label: "Box 5 · Medicare wages and tips" },
  { key: "medicareWithholdingCents", label: "Box 6 · Medicare tax withheld" },
  { key: "missouriWagesCents", label: "Box 16 · Missouri wages" },
  { key: "missouriWithholdingCents", label: "Box 17 · Missouri income tax withheld" },
] as const;
export type WageBox = (typeof WAGE_BOXES)[number]["key"];
export type TaxWage = Record<WageBox, string | null> & {
  id: string;
  beforeVersion: string | null;
  yearId: string;
  personId: string;
  employer: string;
  statementReference: string;
  statementKind: "original" | "corrected";
  status: "draft" | "reviewed" | "excluded";
  sourceItemId: string;
  sourceFingerprint: string;
  contextVersion: string;
  notes: string;
};
export function taxWages(state: Pick<State, "financeEvents">): TaxWage[] {
  const rows = new Map<string, TaxWage>();
  for (const e of state.financeEvents)
    if (e.type === "tax-wage") rows.set(String(e.value.id), e.value as unknown as TaxWage);
  return [...rows.values()];
}
export function taxWageVersion(state: State, target: string): string | null {
  for (let i = state.financeEvents.length - 1; i >= 0; i--) {
    const e = state.financeEvents[i]!;
    if (e.type === "tax-wage" && e.value.id === target) return e.id;
  }
  return null;
}
export function taxWageContext(
  state: State,
  yearId: string,
  index?: TaxLookupIndex,
  ctx?: FinanceValidationContext,
): string {
  const year = index
    ? (index.latestRows.get("tax-year")?.get(yearId) as TaxYear | undefined)
    : ctx
      ? (ctx.latestByKind.get("tax-year")?.get(yearId) as TaxYear | undefined)
      : taxRows(state, "tax-year").find((y) => y.id === yearId);
  const yearVersion = index
    ? (index.latestVersions.get(`tax-year:${yearId}`) ?? null)
    : ctx
      ? (ctx.latestVersionByKey.get(`tax-year:${yearId}`) ?? null)
      : taxVersion(state, "tax-year", yearId);
  const evidence = index
    ? intakeFingerprintBefore(index, year?.sourceItemId ?? "", Infinity)
    : taxEvidenceFingerprint(state, year?.sourceItemId ?? "", ctx);
  return canonical({ year: yearVersion, evidence });
}
export function taxWageStale(state: State, wage: TaxWage, index?: TaxLookupIndex): boolean {
  const evidence = index
    ? intakeFingerprintBefore(index, wage.sourceItemId, Infinity)
    : taxEvidenceFingerprint(state, wage.sourceItemId);
  return (
    wage.contextVersion !== taxWageContext(state, wage.yearId, index) ||
    wage.sourceFingerprint !== evidence
  );
}
export function taxWageSummary(state: State, yearId: string, index?: TaxLookupIndex) {
  const rows = taxWages(state).filter((w) => w.yearId === yearId && w.status !== "excluded");
  return {
    count: rows.length,
    needsReview: rows.filter((w) => w.status !== "reviewed" || taxWageStale(state, w, index))
      .length,
    boxes: Object.fromEntries(
      WAGE_BOXES.map((b) => [
        b.key,
        rows.length === 0 || rows.some((w) => w[b.key] === null)
          ? null
          : rows.reduce((n, w) => n + BigInt(w[b.key]!), 0n).toString(),
      ]),
    ) as Record<WageBox, string | null>,
  };
}
export const module: FinanceModule = {
  kinds: ["tax-wage"],
  financialKinds: [],
  entries: () => [],
  accounts: () => [],
  records: () => [],
  validate(state, event, ctx) {
    const v = object(event.value) as unknown as TaxWage;
    const fields = [
      "id",
      "beforeVersion",
      "yearId",
      "personId",
      "employer",
      "statementReference",
      "statementKind",
      "status",
      "sourceItemId",
      "sourceFingerprint",
      "contextVersion",
      "notes",
      ...WAGE_BOXES.map((b) => b.key),
    ];
    check(
      Object.keys(v).length === fields.length && fields.every((key) => Object.hasOwn(v, key)),
      "Invalid annual wage fields.",
    );
    id(v.id);
    id(v.yearId);
    id(v.personId);
    check(v.id !== event.id, "Use a separate annual wage operation ID.");
    const currentVersion = ctx
      ? (ctx.latestVersionByKey.get(`tax-wage:${v.id}`) ?? null)
      : taxWageVersion(state, v.id);
    check(
      v.beforeVersion === currentVersion,
      "This annual wage record changed. Reopen it before saving.",
    );
    const year = ctx
      ? (ctx.latestByKind.get("tax-year")?.get(v.yearId) as TaxYear | undefined)
      : taxRows(state, "tax-year").find((y) => y.id === v.yearId);
    check(
      year && year.personIds.includes(v.personId),
      "Choose a member of this annual preparation profile.",
    );
    const wagesMap = ctx
      ? (ctx.latestByKind.get("tax-wage") as ReadonlyMap<string, TaxWage> | undefined)
      : undefined;
    const before = wagesMap ? wagesMap.get(v.id) : taxWages(state).find((w) => w.id === v.id);
    check(
      !before || (before.yearId === v.yearId && before.personId === v.personId),
      "Keep the original year and member; exclude and replace a mistaken wage record.",
    );
    text(v.employer, "Employer", 140);
    text(v.statementReference, "Statement reference", 140);
    text(v.notes, "Annual wage notes", 4000, true);
    check(
      ["original", "corrected"].includes(v.statementKind),
      "Choose original or corrected annual statement.",
    );
    check(
      ["draft", "reviewed", "excluded"].includes(v.status),
      "Choose an annual wage review status.",
    );
    for (const b of WAGE_BOXES)
      if (v[b.key] !== null)
        check(BigInt(signedCents(v[b.key])) >= 0n, "Annual wage boxes cannot be negative.");
    const evidenceFp = taxEvidenceFingerprint(state, v.sourceItemId, ctx);
    if (v.sourceItemId !== "") {
      id(v.sourceItemId);
      check(evidenceFp !== "missing", "Choose existing annual wage evidence.");
    }
    text(v.sourceFingerprint, "Wage evidence version", 200000, true);
    text(v.contextVersion, "Annual wage context", 200000);
    // Exclusion must remain possible after evidence or the annual profile changes.
    const retainedExclusion =
      before &&
      v.status === "excluded" &&
      before.sourceItemId === v.sourceItemId &&
      before.sourceFingerprint === v.sourceFingerprint;
    if (!retainedExclusion) {
      check(
        v.contextVersion === taxWageContext(state, v.yearId, undefined, ctx),
        "The annual profile changed. Review the current context before saving.",
      );
      check(
        v.sourceFingerprint === evidenceFp,
        "Annual wage evidence changed. Review current evidence before saving.",
      );
    }
    if (v.status === "reviewed") {
      check(
        WAGE_BOXES.every((b) => v[b.key] !== null),
        "Confirm each supported wage box; unknown is not zero.",
      );
      check(
        v.sourceItemId || v.notes.trim(),
        "Add source evidence or an explanation before reviewing wages.",
      );
    }
    if (v.status !== "excluded") {
      const wagesList = wagesMap ? [...wagesMap.values()] : taxWages(state);
      const employerNorm = v.employer.trim().toLowerCase();
      const refNorm = v.statementReference.trim().toLowerCase();
      check(
        !wagesList.some(
          (w) =>
            w.id !== v.id &&
            w.status !== "excluded" &&
            w.yearId === v.yearId &&
            w.personId === v.personId &&
            w.employer.trim().toLowerCase() === employerNorm &&
            w.statementReference.trim().toLowerCase() === refNorm,
        ),
        "This annual statement is already recorded. Correct its existing record, including W-2c changes, instead of counting it twice.",
      );
    }
  },
};

import { trustIssues, trustSummary } from "./trust-rentals.js";
import { currentPlan } from "./household-plan.js";
import { taxWages, taxWageStale, taxWageSummary, WAGE_BOXES } from "./tax-wages.js";
import type { State } from "./domain.js";
import { formatCsv, type CsvCell } from "./csv-format.js";
import { decimal } from "./money.js";
import { TAX_REFERENCES, TAX_REFERENCE_REVIEWED } from "./tax-references.js";
import {
  buildTaxIndex,
  taxEvidenceStale,
  taxLine,
  taxPreparationCore,
  taxRows,
  taxSourceStale,
  type TaxActivity,
  type TaxLookupIndex,
  type TaxPayment,
  type TaxWorkpaper,
  type TaxYear,
} from "./tax-finance-core.js";
export * from "./tax-finance-core.js";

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

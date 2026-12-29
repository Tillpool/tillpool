import { taxWages, taxWageStale } from "./tax-wages.js";
import type { State } from "./domain.js";
import {
  buildTaxIndex,
  taxSourceStale,
  taxEvidenceStale,
  taxWorkpaperSummary,
  taxPreparationIssues,
  TAX_LINES,
  type TaxActivity,
  type TaxPayment,
  type TaxWorkpaper,
  type TaxYear,
} from "./tax-finance.js";
import { TAX_REFERENCES, TAX_REFERENCE_REVIEWED } from "./tax-references.js";
import { workspaceData } from "./workspace.js";
import { check, integer, object, text } from "./validation.js";

export interface TaxReviewScope {
  year: number;
  activityId: string;
}
export function validateTaxReviewScope(value: unknown): TaxReviewScope {
  const v = object(value);
  return {
    year: integer(v.year, 1900, 9998),
    activityId: text(v.activityId, "Tax review activity", 100, true),
  };
}
/** A current preparation view, never a tax calculation or a restorable snapshot. */
export function taxReviewContext(state: State, scope: TaxReviewScope) {
  const index = buildTaxIndex(state);
  const years = [...(index.latestRows.get("tax-year")?.values() ?? [])] as TaxYear[];
  const profile = years.find((y) => y.year === scope.year);
  const allActivities = [
    ...(index.latestRows.get("tax-activity")?.values() ?? []),
  ] as TaxActivity[];
  const activities = allActivities.filter(
    (a) => a.yearId === profile?.id && (!scope.activityId || a.id === scope.activityId),
  );
  check(!scope.activityId || activities.length === 1, "Choose an activity in this tax year.");
  const activityIds = new Set(activities.map((a) => a.id));
  const workpapers = [...(index.latestRows.get("tax-workpaper")?.values() ?? [])].filter((w) =>
    activityIds.has((w as TaxWorkpaper).activityId),
  ) as TaxWorkpaper[];
  // Year-wide payments have no property allocation; omit them in a single-activity review.
  const payments = scope.activityId
    ? []
    : ([...(index.latestRows.get("tax-payment")?.values() ?? [])].filter(
        (p) => (p as TaxPayment).yearId === profile?.id,
      ) as TaxPayment[]);
  const issues = taxPreparationIssues(state, profile?.id ?? "", scope.activityId, index);
  return {
    scope,
    workspaceRevision: state.revision,
    profile: profile
      ? { ...profile, evidenceChanged: taxEvidenceStale(state, "tax-year", profile, index) }
      : null,
    people: workspaceData(state)
      .people.filter((p) => profile?.personIds.includes(p.id))
      .map(({ id, name, archived }) => ({ id, name, archived })),
    activities: activities.map((a) => {
      const summary = taxWorkpaperSummary(state, a.id, index);
      return {
        ...a,
        evidenceChanged: taxEvidenceStale(state, "tax-activity", a, index),
        totalsCents: {
          income: summary.income.toString(),
          expense: summary.expense.toString(),
          beforeLossLimitations: summary.net.toString(),
          outsideIncomeExpenses: summary.excluded.toString(),
          needsReview: summary.needsReview,
        },
      };
    }),
    workpapers: workpapers.map((w) => ({ ...w, sourceChanged: taxSourceStale(state, w, index) })),
    payments: payments.map((p) => ({ ...p, sourceChanged: taxSourceStale(state, p, index) })),
    wages: (scope.activityId ? [] : taxWages(state).filter((w) => w.yearId === profile?.id)).map(
      (w) => ({ ...w, sourceChanged: taxWageStale(state, w, index) }),
    ),
    issues,
    categories: TAX_LINES,
    references: TAX_REFERENCES,
    referencesReviewed: TAX_REFERENCE_REVIEWED,
  };
}
export type TaxReviewContext = ReturnType<typeof taxReviewContext>;
export const TAX_FINDING_TARGETS = [
  "general",
  "profile",
  "activity",
  "workpaper",
  "payment",
  "transaction",
  "inbox",
  "media",
] as const;
export interface TaxReviewFinding {
  priority: "needs-information" | "check" | "observation";
  title: string;
  detail: string;
  nextStep: string;
  targetType: (typeof TAX_FINDING_TARGETS)[number];
  targetId: string;
  referenceIds: string[];
}
export const TAX_FINDING_SCHEMA = {
  type: "array",
  maxItems: 30,
  items: {
    type: "object",
    additionalProperties: false,
    required: ["priority", "title", "detail", "nextStep", "targetType", "targetId", "referenceIds"],
    properties: {
      priority: { type: "string", enum: ["needs-information", "check", "observation"] },
      title: { type: "string", maxLength: 140 },
      detail: { type: "string", maxLength: 2000 },
      nextStep: { type: "string", maxLength: 1000 },
      targetType: { type: "string", enum: TAX_FINDING_TARGETS },
      targetId: { type: "string" },
      referenceIds: {
        type: "array",
        maxItems: 5,
        items: { type: "string", enum: TAX_REFERENCES.map((r) => r.id) },
      },
    },
  },
};

export const TAX_REVIEW_INSTRUCTIONS = `Review the selected year's preparation records. Identify missing facts and evidence, changed sources, possible duplicate counting between annual statements and bank activity, and questions for my tax preparer. For trust rentals, check reporting evidence and owner splits or beneficiary K-1 treatment before attributing income. For property workpapers, check property use, opening depreciation/loss history, deposits, manager gross receipts versus net deposits, and mortgage components. Keep federal and Missouri treatment separate. Give specific next steps with source links. Do not make changes or treat this as a complete return.`;

export const TAX_INPUT_GUIDANCE: Partial<
  Record<(typeof TAX_LINES)[number]["id"], { text: string; referenceId: string }>
> = {
  "trust-k1-rent": {
    text: "Enter this beneficiary’s net rental real estate item from Schedule K-1 (Form 1041), box 7, once. Use separate statement detail for each activity. Exclude distributions and the trust’s underlying rents and costs.",
    referenceId: "trust-beneficiary",
  },
  rent: {
    text: "Use rent supported by your records. Compare a manager's gross rent and fees with the net bank deposit before entering both. Review refundable deposits separately.",
    referenceId: "rental",
  },
  "mortgage-interest": {
    text: "Use the reviewed interest portion, rather than the full mortgage payment. Keep principal and escrow funding separate; use statements to identify actual costs.",
    referenceId: "rental",
  },
  repairs: {
    text: "Describe what was repaired. Review work that adds value or extends useful life separately as a possible improvement.",
    referenceId: "rental",
  },
  depreciation: {
    text: "Enter this year's reviewed deduction from a depreciation schedule. Prior accumulated depreciation belongs in activity details. A net-worth estimate is not tax basis.",
    referenceId: "rental",
  },
  excluded: {
    text: "Track amounts needing separate treatment, such as refundable deposits, principal or capital costs. This category stays outside the income/expense net. The Excluded review status instead removes a line from active totals.",
    referenceId: "rental",
  },
  receipts: {
    text: "Compare annual information forms with receipts already recorded. A statement may describe the same income as bank deposits; explain gross-to-net differences before adding a manual total.",
    referenceId: "schedule-c",
  },
  "business-costs": {
    text: "Record a Schedule C category in notes, such as advertising, commissions and fees, contract labor, insurance, legal/professional services, office expense, rent, repairs, supplies, taxes/licenses, travel, utilities or wages. Separate personal portions, COGS, assets/depreciation and home-office treatment for review. General expenses do not automatically belong in Other expenses. Choose a saved transaction to reuse its book allocation, or explain a manual summary and check for overlap.",
    referenceId: "schedule-c",
  },
};
export function taxInputGuidance(line: string, kind: "business" | "rental") {
  if (kind === "business" && line === "depreciation")
    return {
      text: "Enter this year's reviewed deduction from the business depreciation schedule. Retain the prior schedule and asset records with your evidence; a net-worth estimate is not tax basis.",
      referenceId: "schedule-c",
    };
  const guidance = TAX_INPUT_GUIDANCE[line as keyof typeof TAX_INPUT_GUIDANCE];
  return guidance
    ? { ...guidance, referenceId: kind === "business" ? "schedule-c" : guidance.referenceId }
    : {
        text: "Choose a category, use the supported amount for this activity, and keep the source and any allocation explanation with the entry.",
        referenceId: kind === "rental" ? "schedule-e" : "schedule-c",
      };
}

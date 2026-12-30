import { sha256 } from "@noble/hashes/sha2.js";
import type { State } from "./domain.js";
import type { FinanceModule, FinanceValidationContext } from "./finance-types.js";
import { currentPlan, supportSources, type HouseholdPlan } from "./household-plan.js";
import {
  PROJECTION_RULE_ID,
  claimRows,
  healthPeriods,
  marketplacePeriods,
  validChildIdChecks,
  validCreditChoices,
  validateHealth,
  type HealthChoice,
} from "./projection-validation.js";
import {
  taxProjectionInputs,
  taxRows,
  type TaxActivity,
  type TaxYear,
} from "./tax-finance-core.js";
import type { taxPreparationSnapshot } from "./tax-finance.js";
import { transactionRecords } from "./transactions.js";
import {
  bytesToHex,
  canonical,
  cents,
  check,
  exactFields,
  id,
  object,
  signedCents,
  text,
  timestamp,
  utf8Bytes,
} from "./validation.js";

export const PROJECTION_CHECKS = [
  {
    id: "annual-coverage",
    label:
      "These are complete full-year amounts for every employer, business, rental and payment. I reviewed overlap with manual summaries, unrecorded activity and any remaining-year expectations; the app does not annualize partial-year records.",
  },
  {
    id: "ordinary-wages",
    label:
      "Wages are ordinary W-2 earnings subject to normal Social Security/Medicare, with one Missouri row. No statutory employee, railroad, unreported tips, special benefits or wage-tax corrections need separate treatment.",
  },
  {
    id: "standard-deduction",
    label:
      "Each filer is age 25–64, not blind and not another person's dependent. We use the standard deduction, with no adjustments or deductions beyond those modeled here (including no IRA/SEP, tips, overtime, car interest or cash charity deductions).",
  },
  {
    id: "ordinary-tax",
    label:
      "All dependents and potential earned income credit children are listed in the annual plan, or there are none. I marked potential earned income credit children as children even when unclaimed. All Marketplace policies and potential self-employed health deductions are recorded. No other credits, care benefits, investments outside these activities, other income, AMT preferences, foreign exclusions or taxes, recapture, carryforwards or special taxes apply.",
  },
  {
    id: "business-scope",
    label:
      "Business amounts are domestic, individually owned Schedule C profits after reviewed deductions and depreciation; no optional SE method, basis/at-risk limits, inventory adjustments or additional QBI adjustments apply. Each activity's material participation and rental treatment below have been reviewed. Rentals are ordinary long-term rentals with no substantial services or personal use; allowed income/loss and rental QBI come from a separate documented review.",
  },
  {
    id: "missouri-scope",
    label:
      "All reported income is Missouri-source, full-year resident income. I reviewed qualified health premiums for MO-A line 13. Blank means none apply. No other Missouri adjustments, credits or other-state allocation apply. Local earnings taxes are outside this federal/state projection.",
  },
] as const;

export function projectionHousehold(
  state: State,
  year: TaxYear,
  activities: TaxActivity[] = taxRows(state, "tax-activity").filter((a) => a.yearId === year.id),
  plan: HouseholdPlan | undefined = currentPlan(state, year.year)?.plan,
  precomputedSources?: ReturnType<typeof supportSources>,
) {
  const sources = plan?.people.some((d) => !d.archived && d.costs.length)
    ? (precomputedSources ?? supportSources(state, year.year))
    : new Map();
  // Forward-year illustrations belong to Household planner only.
  const rows = plan?.year === 2026 ? claimRows(plan, sources) : [];
  const claims = rows.filter((r) => r.person.claim === "yes");
  const checks: { id: string; label: string }[] = [...PROJECTION_CHECKS];
  if (activities.some((a) => a.trust))
    checks.push({
      id: "trust-reporting",
      label:
        "I confirmed domestic trust reporting and full-year ownership. Each owner reports the documented share of both allowed rent and QBI. Each beneficiary item uses only that person's K-1 rental detail. I checked loss limits, other statements and Missouri adjustments separately.",
    });
  if (activities.some((a) => a.kind === "business") && healthPeriods(plan).length)
    checks.push({
      id: "health-scope",
      label:
        "I reviewed all health periods and employer offers. Each selected plan was established under the chosen business for those months and covers eligible people only. Premiums were fully paid, after tax and unreimbursed except Marketplace advances. No duplicate Schedule C or Missouri deduction, long-term care, special allocation or income-sensitive loss adjustment applies. Unassigned periods have no deduction.",
    });
  if (marketplacePeriods(plan).length) {
    checks.push({
      id: "marketplace-scope",
      label:
        "I checked all Form 1095-A months, payments, corrected benchmarks, tax family, employer offers and other coverage. Each period has one eligibility result. No shared allocations, special exceptions or marriage alternative apply.",
    });
  }
  if (rows.length) {
    checks.push({
      id: "dependent-care",
      label:
        "I reviewed work-related care, W-2 box 10, reimbursements and Missouri Shared Care for everyone supported. No care credit, employer care benefit or other related tax adjustment applies.",
    });
  }
  if (claims.length) {
    checks.push(
      {
        id: "dependent-tests",
        label:
          "I checked the relationship, residence, joint return and full-year support tests for each claim. Each person is a U.S. citizen, national or resident alien. No exception, shared claim, prior credit denial or multiple support agreement needs review.",
      },
      {
        id: "dependent-ids",
        label:
          "Each filer has a timely SSN or ITIN and each claimed dependent has a timely qualifying tax ID. For the child credit, at least one filer and each child marked for it have work-valid SSNs issued before the return deadline including extensions.",
      },
    );
  }
  const coResident = claims.some(
    (r) => r.together && ["child", "relative"].includes(r.person.relation),
  );
  const possibleParent = claims.some((r) => r.person.relation === "relative");
  if (year.filingStatus === "head-of-household") {
    checks.push({
      id: "home-upkeep",
      label:
        "I was unmarried at year end. My separate home upkeep worksheet shows I paid more than half the annual cost of keeping up the qualifying home. I checked Publication 501 and documented the source below.",
    });
    if (coResident || possibleParent) {
      const routes = [
        ...(coResident
          ? [
              "a claimed qualifying child or listed relative who shared my main home for more than half the year",
            ]
          : []),
        ...(possibleParent
          ? [
              "my claimed dependent father or mother whose main home I maintained for the entire year",
            ]
          : []),
      ];
      checks.push({
        id: "home-person",
        label:
          "My qualifying person is " +
          routes.join(" or ") +
          ". No other filer uses this person to qualify.",
      });
    }
  }
  return { plan, rows, checks, hasHomeCandidate: coResident || possibleParent };
}

export interface ProjectionActivity {
  activityId: string;
  materiallyParticipates: boolean;
  allowedRentalCents: string | null;
  rentalQbiCents: string | null;
  notes: string;
}

export interface TaxProjectionReview {
  id: string;
  beforeVersion: string | null;
  yearId: string;
  ruleVersion: string;
  contextVersion: string;
  recordedAt: string;
  checks: string[];
  activities: ProjectionActivity[];
  health?: HealthChoice[];
  moPremiumsCents?: string[];
  notes: string;
}

export function projectionReviews(state: Pick<State, "financeEvents">) {
  const rows = new Map<string, TaxProjectionReview>();
  for (const e of state.financeEvents)
    if (e.type === "tax-projection-review")
      rows.set(String(e.value.id), e.value as unknown as TaxProjectionReview);
  return [...rows.values()];
}

export function projectionVersion(state: State, target: string) {
  for (let i = state.financeEvents.length - 1; i >= 0; i--) {
    const e = state.financeEvents[i]!;
    if (e.type === "tax-projection-review" && e.value.id === target) return e.id;
  }
  return null;
}

/** Excludes projection reviews and revision, includes retained input history and current source flags. */
export function projectionContext(
  state: State,
  yearId: string,
  precomputedSnapshot?: ReturnType<typeof taxPreparationSnapshot>,
  ctx?: FinanceValidationContext,
  precomputedRecords?: Iterable<ReturnType<typeof transactionRecords>[number]>,
) {
  let snapshot: Record<string, unknown>;
  let yearNum: number;
  let annualLedger: ReturnType<typeof transactionRecords>;
  if (precomputedSnapshot) {
    const {
      revision: _revision,
      references: _references,
      referencesReviewed: _referencesReviewed,
      issues: _issues,
      wageSummary: _wageSummary,
      scope: _scope,
      format: _format,
      ...rest
    } = { ...precomputedSnapshot, createdAt: "" };
    snapshot = rest;
    yearNum = precomputedSnapshot.year.year;
    const prefix = `${yearNum}-`;
    const records = precomputedRecords
      ? [...precomputedRecords]
      : ctx
        ? [...ctx.getTransactionRecords().values()]
        : transactionRecords(state);
    annualLedger = records.filter((r) => r.date.startsWith(prefix));
  } else {
    const { core, index } = taxProjectionInputs(state, yearId, ctx);
    snapshot = core;
    yearNum = core.year.year;
    const prefix = `${yearNum}-`;
    annualLedger = [];
    for (const r of index.records.values()) if (r.date.startsWith(prefix)) annualLedger.push(r);
  }
  const planVersion = currentPlan(state, yearNum)?.version;
  return bytesToHex(
    sha256(
      utf8Bytes(
        canonical({
          snapshot,
          ...(planVersion ? { planVersion } : {}),
          annualLedger,
        }),
      ),
    ),
  );
}

function fields(value: unknown, names: string[], label: string) {
  return exactFields(value, names, `Invalid ${label} fields.`);
}

export const module: FinanceModule = {
  kinds: ["tax-projection-review"],
  financialKinds: [],
  entries: () => [],
  accounts: () => [],
  records: () => [],
  validate(state, event, ctx) {
    const v = fields(
      event.value,
      [
        "id",
        "beforeVersion",
        "yearId",
        "ruleVersion",
        "contextVersion",
        "recordedAt",
        "checks",
        "activities",
        ...(Object.hasOwn(event.value, "health") ? ["health"] : []),
        ...(Object.hasOwn(event.value, "moPremiumsCents") ? ["moPremiumsCents"] : []),
        "notes",
      ],
      "projection review",
    ) as unknown as TaxProjectionReview;
    id(v.id);
    id(v.yearId);
    timestamp(v.recordedAt);
    check(v.id !== event.id, "Use a separate projection review operation ID.");
    const currentVersion = ctx
      ? (ctx.latestVersionByKey.get(`tax-projection-review:${v.id}`) ?? null)
      : projectionVersion(state, v.id);
    check(
      v.beforeVersion === currentVersion,
      "The projection review changed. Reopen it before saving.",
    );
    const reviewsMap = ctx
      ? (ctx.latestByKind.get("tax-projection-review") as
          | ReadonlyMap<string, TaxProjectionReview>
          | undefined)
      : undefined;
    const reviews = reviewsMap ? [...reviewsMap.values()] : projectionReviews(state);
    const before = reviewsMap ? reviewsMap.get(v.id) : reviews.find((r) => r.id === v.id);
    check(!before || before.yearId === v.yearId, "Keep the original projection year.");
    check(
      !reviews.some((r) => r.id !== v.id && r.yearId === v.yearId),
      "Edit the existing projection review for this year.",
    );
    check(
      [
        "US-MO-2026.1",
        "US-MO-2026.2",
        "US-MO-2026.3",
        "US-MO-2026.4",
        "US-MO-2026.5",
        PROJECTION_RULE_ID,
      ].includes(v.ruleVersion),
      "Review the installed projection rules before saving.",
    );
    check(
      v.contextVersion === projectionContext(state, v.yearId, undefined, ctx),
      "Projection sources changed. Review the current inputs before saving.",
    );
    const year = ctx
      ? (ctx.latestByKind.get("tax-year")?.get(v.yearId) as unknown as TaxYear)
      : taxRows(state, "tax-year").find((y) => y.id === v.yearId)!;
    const activities = (
      ctx
        ? ([...(ctx.latestByKind.get("tax-activity")?.values() ?? [])] as unknown as TaxActivity[])
        : taxRows(state, "tax-activity")
    ).filter((a) => a.yearId === v.yearId);
    const healthVersion = v.ruleVersion === PROJECTION_RULE_ID || v.ruleVersion === "US-MO-2026.5";
    const creditsVersion = healthVersion || v.ruleVersion === "US-MO-2026.4";
    const scope =
      creditsVersion || v.ruleVersion === "US-MO-2026.3"
        ? projectionHousehold(state, year, activities)
        : null;
    if (Object.hasOwn(v, "health")) {
      check(healthVersion, "Use current projection rules for self-employed health coverage.");
      validateHealth(v.health!, scope!.plan, activities);
    }
    const checks = (scope?.checks ?? PROJECTION_CHECKS).filter(
      (c) =>
        healthVersion ||
        (!["trust-reporting", "health-scope"].includes(c.id) &&
          (creditsVersion || c.id !== "marketplace-scope")),
    );
    if (Object.hasOwn(v, "moPremiumsCents")) {
      check(
        creditsVersion &&
          Array.isArray(v.moPremiumsCents) &&
          v.moPremiumsCents.length === year.personIds.length,
        "Review Missouri health premiums for each filer.",
      );
      for (const premium of v.moPremiumsCents) cents(premium);
    }
    check(
      Array.isArray(v.checks) &&
        new Set(v.checks).size === v.checks.length &&
        v.checks.every((c) => typeof c === "string"),
      "Invalid projection scope confirmations.",
    );
    const extra = v.checks.filter((c) => !checks.some((s) => s.id === c));
    check(
      creditsVersion
        ? validCreditChoices(
            scope!.rows,
            scope!.plan,
            activities.filter((a) => a.kind === "rental"),
            extra,
          )
        : validChildIdChecks(scope?.rows ?? [], extra),
      "Invalid projection scope confirmations.",
    );
    text(v.notes, "Projection review and source notes", 4000);
    check(
      Array.isArray(v.activities) &&
        v.activities.length === activities.length &&
        new Set(v.activities.map((a) => object(a).activityId)).size === activities.length,
      "Review each annual activity exactly once.",
    );
    for (const a of v.activities) {
      fields(
        a,
        ["activityId", "materiallyParticipates", "allowedRentalCents", "rentalQbiCents", "notes"],
        "projection activity",
      );
      id(a.activityId);
      const source = activities.find((s) => s.id === a.activityId);
      check(source, "Choose an activity in this annual profile.");
      check(typeof a.materiallyParticipates === "boolean", "Confirm material participation.");
      text(a.notes, "Activity projection review", 2000);
      if (source.kind === "business")
        check(
          a.allowedRentalCents === null && a.rentalQbiCents === null,
          "Rental amounts do not apply to Schedule C activities.",
        );
      else {
        signedCents(a.allowedRentalCents);
        signedCents(a.rentalQbiCents);
      }
    }
  },
};

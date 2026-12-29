import { amount, currentPlan, supportSources, type HouseholdPlan } from "./household-plan.js";
import {
  additionalChildCredit,
  claimCounts,
  claimRows,
  dependentCredits,
  possibleEic,
  validChildIdChecks,
} from "./dependent-credits.js";
import { refundablePortion, workingFamilyCredit } from "./earned-income.js";
import { marketplacePeriods } from "./marketplace.js";
import {
  healthPeriods,
  projectHealth,
  validateHealth,
  type HealthChoice,
} from "./self-employed-health.js";
import { rentalShares, trustIssues } from "./trust-rentals.js";
import { projectEic, validCreditChoices } from "./projection-credits.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { transactionRecords } from "./transactions.js";
import type { State } from "./domain.js";
import type { FinanceModule, FinanceValidationContext } from "./finance-types.js";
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
import {
  taxLine,
  taxPreparationSnapshot,
  taxProjectionInputs,
  taxRows,
  type TaxActivity,
  type TaxYear,
} from "./tax-finance.js";
import { reconciliationCoverage } from "./reconciliation.js";
import {
  PROJECTION_RULES,
  federalRateTax,
  missouriFederalDeduction,
  missouriRateTax,
  positive,
  qbiDeduction,
  ratio,
  selfEmploymentTax,
  wholeDollars,
} from "./tax-projection-rules.js";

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
  const rows = claimRows(plan, sources);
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
  for (const event of state.financeEvents)
    if (event.type === "tax-projection-review")
      rows.set(String(event.value.id), event.value as unknown as TaxProjectionReview);
  return [...rows.values()];
}
export function projectionVersion(state: State, target: string) {
  return (
    [...state.financeEvents]
      .reverse()
      .find((e) => e.type === "tax-projection-review" && e.value.id === target)?.id ?? null
  );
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
        PROJECTION_RULES.id,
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
    const healthVersion = v.ruleVersion === PROJECTION_RULES.id || v.ruleVersion === "US-MO-2026.5";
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

export function taxProjection(
  state: State,
  yearId: string,
  createdAt: string,
  precomputedSnapshot?: ReturnType<typeof taxPreparationSnapshot>,
  precomputedRecords?: Iterable<ReturnType<typeof transactionRecords>[number]>,
  precomputedHousehold?: ReturnType<typeof projectionHousehold>,
) {
  timestamp(createdAt);
  const snapshot = precomputedSnapshot ?? taxPreparationSnapshot(state, yearId, createdAt);
  const year = snapshot.year;
  const review = projectionReviews(state).find((r) => r.yearId === yearId) ?? null;
  const context = projectionContext(state, yearId, snapshot, undefined, precomputedRecords);
  const household = precomputedHousehold ?? projectionHousehold(state, year, snapshot.activities);
  const { showEicReview, status, issues, ...amounts } = projectionAmounts(
    snapshot,
    review,
    context,
    household,
  );
  return {
    format: "FINTAXPROJ01",
    workspaceId: state.id,
    revision: state.revision,
    schemaVersion: state.schemaVersion,
    createdAt,
    yearId,
    rulePack: PROJECTION_RULES,
    contextFingerprint: context,
    showEicReview,
    status,
    issues,
    scope:
      "Annual federal and Missouri planning only. Not a return, allowed-loss decision, installment/safe-harbor calculation, penalty calculation, filing certification or backup. Positive balance means projected amount remaining; negative means projected overpayment, not a refund promise. No automatic annualization.",
    review: review ? { ...review, operationId: projectionVersion(state, review.id) } : null,
    reviewHistory: state.financeEvents.filter(
      (e) => e.type === "tax-projection-review" && e.value.yearId === yearId,
    ),
    inputs: snapshot,
    reconciliation: reconciliationCoverage(state, year.year),
    ...amounts,
  };
}

type Snapshot = ReturnType<typeof taxPreparationSnapshot>;
export function projectionActivity(snapshot: Snapshot, activityId: string) {
  const activityLines = snapshot.lines.filter((w) => w.activityId === activityId);
  let income = 0n,
    expense = 0n,
    needsReview = 0;
  for (const w of activityLines) {
    if (w.status === "excluded") continue;
    const group = taxLine(w.line)!.group;
    if (group === "income") income += BigInt(w.amountCents);
    else if (group === "expense") expense += BigInt(w.amountCents);
    if (w.status !== "reviewed" || w.sourceChanged) needsReview++;
  }
  return { lines: activityLines, income, expense, net: income - expense, needsReview };
}

// Shared arithmetic only. A temporary scenario cannot produce a checkpoint,
// change review history or override the inputs used by the annual archive.
export function projectionAmounts(
  snapshot: Snapshot,
  review: TaxProjectionReview | null,
  context: string,
  household: ReturnType<typeof projectionHousehold>,
  profits?: ReadonlyMap<string, bigint>,
) {
  const year = snapshot.year;
  const { plan, rows, checks, hasHomeCandidate } = household;
  const issues: string[] = [];
  const add = (condition: unknown, message: string) => {
    if (condition) issues.push(message);
  };
  if (plan) {
    add(
      (rows.length || plan.filers || marketplacePeriods(plan).length) &&
        Number(plan.filers) !== year.personIds.length,
      "Resolve the household planner filer count.",
    );
  }
  const joint = year.filingStatus === "joint";
  const head = year.filingStatus === "head-of-household";
  const current = review?.ruleVersion === PROJECTION_RULES.id && review.contextVersion === context;
  const currentChecks = current ? review.checks : [];
  const counts = claimCounts(rows, currentChecks);
  const unresolvedClaims = rows.some((r) => r.problems.length);
  add(
    unresolvedClaims,
    "Dependent claims need review. Complete the missing facts or revise the claims in Household planner.",
  );
  add(
    !counts && !unresolvedClaims,
    "Confirm identification for each child under 17 in the projection review.",
  );
  add(
    head && !hasHomeCandidate,
    "Head of household requires a claimed qualifying person in this projection. Review residence and home upkeep separately.",
  );
  add(year.year !== 2026, "Only rule year 2026 is supported.");
  add(
    !["single", "joint", "head-of-household"].includes(year.filingStatus),
    "Only single, head of household and married filing jointly are supported.",
  );
  add(year.personIds.length !== (joint ? 2 : 1), "Confirm one filer or two joint filers.");
  add(year.residency !== "full-year-mo", "Only full-year Missouri residents are supported.");
  add(year.sourceChanged, "Annual profile evidence changed.");
  add(!review, "Save an explicit projection scope review.");
  if (review) {
    add(
      review.ruleVersion !== PROJECTION_RULES.id,
      "Installed projection rules changed; review them again.",
    );
    add(review.contextVersion !== context, "Projection input sources changed; review them again.");
    for (const c of checks) add(!review.checks.includes(c.id), `Scope not confirmed: ${c.label}`);
  }
  add(
    snapshot.activities.some((a) => !year.personIds.includes(a.personId)),
    "An activity belongs to a member outside this annual profile.",
  );
  const wages = snapshot.wages.filter((w) => w.status !== "excluded");
  for (const w of wages) {
    add(
      w.status !== "reviewed" || w.sourceChanged,
      `Wage statement ${w.statementReference}: review incomplete boxes or changed evidence.`,
    );
    add(
      w.missouriWagesCents !== w.federalWagesCents,
      `Wage statement ${w.statementReference}: differing Missouri and federal wages need unsupported modifications.`,
    );
    add(
      BigInt(w.medicareWagesCents ?? "0") > 20000000n,
      `Wage statement ${w.statementReference}: additional Medicare withholding needs separate treatment.`,
    );
  }
  const businesses: { activityId: string; personId: string; profit: bigint; active: boolean }[] =
    [];
  const rentals = snapshot.activities
    .filter((a) => a.kind === "rental")
    .flatMap((a) => {
      const input = review?.activities.find((r) => r.activityId === a.id);
      const allowed = BigInt(input?.allowedRentalCents ?? "0");
      const qbi = BigInt(input?.rentalQbiCents ?? "0");
      return rentalShares(a, allowed, qbi).map((share) => ({
        ...share,
        activityId: a.id,
        active: !!input?.materiallyParticipates,
        trust: !!a.trust,
      }));
    });
  const members = year.personIds.map((personId) => {
    const memberWages = wages.filter((w) => w.personId === personId);
    const wageSum = (
      key:
        | "federalWagesCents"
        | "socialSecurityWagesCents"
        | "medicareWagesCents"
        | "socialSecurityWithholdingCents",
    ) => memberWages.reduce((n, w) => n + BigInt(w[key] ?? "0"), 0n);
    let profit = 0n,
      activeProfit = 0n,
      rental = 0n,
      rentalQbi = 0n,
      activeRentalQbi = 0n;
    for (const share of rentals.filter((r) => r.personId === personId)) {
      rental += share.allowed;
      rentalQbi += share.qbi;
      if (share.active) activeRentalQbi += share.qbi;
    }
    for (const a of snapshot.activities.filter((a) => a.personId === personId)) {
      const report = projectionActivity(snapshot, a.id);
      const input = review?.activities.find((r) => r.activityId === a.id);
      add(!input, `${a.name}: save an activity projection review.`);
      add(
        a.sourceChanged || report.needsReview,
        `${a.name}: review changed activity evidence or workpapers.`,
      );
      add(
        !report.lines.some((l) => l.status !== "excluded"),
        `${a.name}: no active workpaper amounts; confirm annual coverage.`,
      );
      add(
        a.archived,
        `${a.name}: archived activities require separate treatment; no amounts are silently omitted.`,
      );
      add(!a.ownership.trim(), `${a.name}: document ownership and reporting.`);
      if (a.kind === "business") {
        const net = profits?.get(a.id) ?? report.net;
        add(
          !["sole-proprietor", "single-member-llc"].includes(a.classification),
          `${a.name}: only individually owned Schedule C activities are supported.`,
        );
        add(
          net < 0n,
          `${a.name}: business losses and loss/QBI limitations require separate treatment.`,
        );
        add(
          report.lines.some((l) => l.status !== "excluded" && l.line === "business-costs"),
          `${a.name}: classify general business expenses before projecting.`,
        );
        businesses.push({
          activityId: a.id,
          personId,
          profit: net,
          active: !!input?.materiallyParticipates,
        });
        profit += net;
        if (input?.materiallyParticipates) activeProfit += net;
      } else {
        issues.push(...trustIssues(a, year.year));
        const allowed = BigInt(input?.allowedRentalCents ?? "0"),
          qbi = BigInt(input?.rentalQbiCents ?? "0");
        if (a.trust?.method === "beneficiary") {
          add(
            !!a.personalDays || allowed > positive(report.net) || allowed < -positive(-report.net),
            a.name +
              ": use only the reviewed share of the box 7 amount. Personal use or additional losses need separate review.",
          );
        } else {
          add(
            !["direct-property", "trust-property"].includes(a.classification) ||
              a.personalDays !== 0 ||
              a.rentalDays === null ||
              !a.availableDate ||
              !a.location ||
              a.priorDepreciationCents === null ||
              a.suspendedLossCents === null,
            a.name +
              ": complete property and loss history for a direct or grantor rental without personal use.",
          );
        }
        add(
          qbi < 0n,
          `${a.name}: negative rental QBI and carryforwards require separate treatment.`,
        );
        add(
          qbi > positive(allowed),
          `${a.name}: rental QBI exceeds allowed positive rental income; review separate adjustments.`,
        );
      }
    }
    const se = selfEmploymentTax(profit, wageSum("socialSecurityWagesCents"));
    add(
      wageSum("socialSecurityWithholdingCents") > 1143900n,
      `${personId}: excess Social Security withholding credit needs separate treatment.`,
    );
    // Allocate the half-SE adjustment proportionally when material participation differs across trades.
    const activeDeduction = profit > 0n ? ratio(se.deduction, activeProfit, profit) : 0n;
    const agi = wageSum("federalWagesCents") + profit + rental - se.deduction;
    return {
      personId,
      health: 0n,
      wages: wageSum("federalWagesCents"),
      medicareWages: wageSum("medicareWagesCents"),
      profit,
      rental,
      rentalQbi,
      se,
      agi,
      qbi: positive(profit - se.deduction) + rentalQbi,
      activeQbi: positive(activeProfit - activeDeduction) + activeRentalQbi,
      moBusinessSubtraction: wholeDollars(ratio(positive(profit), 1n, 5n)),
    };
  });
  const { premium, detail: healthInsurance } = projectHealth(
    plan,
    current ? (review.health ?? []) : [],
    businesses,
    members,
    currentChecks,
    issues,
  );
  for (const member of members) {
    for (const trade of healthInsurance?.trades ?? []) {
      if (member.personId !== trade.personId) continue;
      const deduction = BigInt(trade.deductionCents);
      member.health += deduction;
      member.agi -= deduction;
      member.qbi -= deduction;
      if (trade.active) member.activeQbi -= deduction;
    }
    add(
      member.agi < 0n,
      member.personId + ": negative member AGI and spouse allocation need separate treatment.",
    );
  }
  const sum = (f: (m: (typeof members)[number]) => bigint) =>
    members.reduce((n, m) => n + f(m), 0n);
  const agi = sum((m) => m.agi),
    seTax = sum((m) => m.se.total),
    qbi = sum((m) => m.qbi),
    activeQbi = sum((m) => m.activeQbi);
  const standard = joint ? 3220000n : head ? 2415000n : 1610000n;
  const beforeQbi = positive(agi - standard);
  add(
    beforeQbi > (joint ? 40350000n : 20175000n),
    "Income exceeds the simplified QBI threshold; phase-ins and wage/property limits need separate treatment.",
  );
  add(
    sum((m) => m.medicareWages + m.se.earnings) > (joint ? 25000000n : 20000000n),
    "Additional Medicare tax is outside this projection.",
  );
  add(
    agi > (joint ? 25000000n : 20000000n) && members.some((m) => m.rental > 0n),
    "Potential Net Investment Income Tax on rental income requires separate treatment.",
  );
  const earned = sum((m) => m.wages + m.profit - m.se.deduction);
  const repayment = BigInt(premium?.repaymentCents ?? "0");
  const netPremium = BigInt(premium?.netCreditCents ?? "0");
  const eic = projectEic(
    joint,
    earned,
    agi,
    rows,
    snapshot.activities.filter((a) => a.kind === "rental"),
    review?.activities ?? [],
    currentChecks,
    issues,
  );
  // The planner groups tax-exempt interest with other MAGI additions.
  // That aggregate cannot also establish Worksheet 1 investment income.
  add(
    premium && eic.investment !== null && amount(plan!.additions)! > 0n,
    "Separate filer Marketplace additions before relying on the EIC investment test. Use the temporary worksheet in Household planner for reviewed amounts.",
  );
  const qbiAmount = qbiDeduction(qbi, activeQbi, beforeQbi);
  const taxable = positive(beforeQbi - qbiAmount),
    beforeCredits = federalRateTax(taxable, joint, head);
  // 1040 line 18 includes the Schedule 2 line 3 repayment. SE tax and
  // withholding never enter the Schedule 8812 nonrefundable credit limit.
  const capacity = beforeCredits + repayment;
  const credits = dependentCredits(counts ?? { children: 0, others: 0 }, joint, agi, capacity);
  const creditUsed = credits.used!;
  const federalIncomeTax = capacity - creditUsed;
  const totalTax = federalIncomeTax + seTax;
  const payroll = wages.reduce(
    (n, w) =>
      n +
      BigInt(w.socialSecurityWithholdingCents ?? "0") +
      BigInt(w.medicareWithholdingCents ?? "0"),
    0n,
  );
  const alternative = positive(payroll + sum((m) => m.se.deduction) - eic.amount);
  const actc = additionalChildCredit(
    credits.children,
    credits.possibleAdditional,
    earned,
    alternative,
  );
  const additional = actc.additional!;
  const portion = refundablePortion(eic.amount, additional, totalTax);
  const exclude = currentChecks.includes("refund-exclude");
  add(
    portion > 0n && !exclude && !currentChecks.includes("refund-receive"),
    "Review Schedule 3-A for the earned income credit or Additional Child Tax Credit before using the refunded portion.",
  );
  const excluded = exclude ? portion : 0n;
  const refundable = netPremium + eic.amount + additional - excluded;

  // MO-A line 13 / Form 5695 lines 7-17. Standard deduction only. Allocate
  // the capped whole-dollar amount by the filers' reviewed after-tax shares.
  const premiums = members.map((_, i) => wholeDollars(BigInt(review?.moPremiumsCents?.[i] ?? "0")));
  const premiumTotal = premiums.reduce((n, p) => n + p, 0n);
  const qualified = premiumTotal < wholeDollars(taxable) ? premiumTotal : wholeDollars(taxable);
  const firstPremium = premiumTotal
    ? ratio(qualified, premiums[0]!, premiumTotal * 100n) * 100n
    : 0n;
  const moAgis = members.map(
    (m, i) =>
      wholeDollars(m.agi) -
      m.moBusinessSubtraction -
      (i === 0 ? firstPremium : qualified - firstPremium),
  );
  add(
    moAgis.some((a) => a < 0n),
    "Negative Missouri member income needs separate spouse allocation treatment.",
  );
  const moAgi = moAgis.reduce((a, b) => a + b, 0n);
  const moExemption = head ? 140000n : 0n;
  const firstShare = moAgi > 0n ? ratio(positive(moAgis[0] ?? 0n), 100n, moAgi) : 100n;
  function missouri(incomeTax: bigint) {
    // MO-1040 lines 9-11 remove Schedule 2 line 3 and add it back.
    // Line 9 subtracts EIC and net PTC. It does not subtract ACTC.
    const base = positive(incomeTax - eic.amount - netPremium);
    const federalDeduction = missouriFederalDeduction(moAgi, base, joint);
    const moTaxable = positive(moAgi - standard - moExemption - federalDeduction);
    const moMembers = members.map((m, i) => {
      const percent = joint ? (i === 0 ? firstShare : 100n - firstShare) : 100n;
      const allocated = wholeDollars(ratio(moTaxable, percent, 100n));
      return {
        personId: m.personId,
        agiCents: (moAgis[i] ?? 0n).toString(),
        percent: percent.toString(),
        taxableCents: allocated.toString(),
        taxCents: missouriRateTax(allocated).toString(),
      };
    });
    const moBefore = moMembers.reduce((n, m) => n + BigInt(m.taxCents), 0n);
    const workingFamily = workingFamilyCredit(eic.amount, eic.investment ?? 0n, moBefore);
    return {
      federalDeduction,
      moTaxable,
      moMembers,
      moBefore,
      workingFamily,
      moTax: moBefore - (workingFamily ?? 0n),
    };
  }
  const { federalDeduction, moTaxable, moMembers, moBefore, workingFamily, moTax } =
    missouri(federalIncomeTax);
  const baseline = missouri(capacity);
  add(
    workingFamily === null || baseline.workingFamily === null,
    "At exactly $4,500 of investment income Missouri guidance differs. Confirm Working Family credit eligibility separately.",
  );
  const moChange = moTax - baseline.moTax;
  const baselineExcluded = exclude ? refundablePortion(eic.amount, 0n, capacity + seTax) : 0n;
  const payments = snapshot.payments.filter((p) => p.status !== "excluded");
  for (const p of payments) {
    add(
      p.status !== "reviewed" || p.sourceChanged,
      `Payment ${p.id}: review changed sources or draft amounts.`,
    );
    add(
      p.kind === "return" || p.kind === "refund",
      `Payment ${p.id}: return balance/refund adjustments need separate treatment.`,
    );
  }
  const paid = (jurisdiction: "federal" | "missouri") =>
    payments
      .filter(
        (p) =>
          p.jurisdiction === jurisdiction && ["estimated", "extension", "credit"].includes(p.kind),
      )
      .reduce((n, p) => n + BigInt(p.amountCents), 0n) +
    wages.reduce(
      (n, w) =>
        n +
        BigInt(
          w[jurisdiction === "federal" ? "federalWithholdingCents" : "missouriWithholdingCents"] ??
            "0",
        ),
      0n,
    );
  const federalPaid = paid("federal"),
    missouriPaid = paid("missouri");
  const totals = {
    agiCents: agi.toString(),
    standardDeductionCents: standard.toString(),
    selfEmploymentTaxCents: seTax.toString(),
    healthDeductionCents: sum((m) => m.health).toString(),
    halfSeDeductionCents: sum((m) => m.se.deduction).toString(),
    qbiCents: qbi.toString(),
    activeQbiCents: activeQbi.toString(),
    qbiDeductionCents: qbiAmount.toString(),
    federalTaxableCents: taxable.toString(),
    federalIncomeTaxBeforeCreditsCents: beforeCredits.toString(),
    excessAdvanceCents: repayment.toString(),
    dependentCreditCents: creditUsed.toString(),
    netPremiumCreditCents: netPremium.toString(),
    earnedIncomeCreditCents: eic.amount.toString(),
    additionalChildCreditCents: additional.toString(),
    schedule3aExclusionCents: excluded.toString(),
    refundableCreditsCents: refundable.toString(),
    federalIncomeTaxCents: federalIncomeTax.toString(),
    federalTaxCents: totalTax.toString(),
    federalPaidCents: federalPaid.toString(),
    federalBalanceCents: (totalTax - refundable - federalPaid).toString(),
    missouriAgiCents: moAgi.toString(),
    missouriBusinessSubtractionCents: sum((m) => m.moBusinessSubtraction).toString(),
    missouriFederalDeductionCents: federalDeduction.toString(),
    missouriAdditionalExemptionCents: moExemption.toString(),
    missouriTaxableCents: moTaxable.toString(),
    missouriPremiumSubtractionCents: qualified.toString(),
    missouriTaxBeforeCreditsCents: moBefore.toString(),
    workingFamilyCreditCents: (workingFamily ?? 0n).toString(),
    missouriTaxCents: moTax.toString(),
    missouriPaidCents: missouriPaid.toString(),
    missouriBalanceCents: (moTax - missouriPaid).toString(),
  };
  return {
    // Rental treatment is decided in the form. Keep the EIC questions
    // available when earned income alone leaves room for a credit.
    showEicReview: possibleEic(joint, rows, earned, 0n),
    status: issues.length ? "blocked" : "estimate",
    issues,
    // No partial liability or balances escape when any unsupported or unresolved input exists.
    totals: issues.length ? null : totals,
    marketplace: issues.length ? null : premium,
    healthInsurance: issues.length ? null : healthInsurance,
    trustAllocations: issues.length
      ? []
      : rentals
          .filter((r) => r.trust)
          .map((r) => ({
            activityId: r.activityId,
            personId: r.personId,
            allowedRentalCents: r.allowed.toString(),
            rentalQbiCents: r.qbi.toString(),
          })),
    refundable: issues.length
      ? null
      : {
          earnedCents: earned.toString(),
          eicChildren: eic.children,
          investmentCents: eic.investment?.toString() ?? null,
          additionalLimitCents: credits.possibleAdditional!.toString(),
          earningsAllowanceCents: actc.regular!.toString(),
          payrollAlternativeCents: actc.needsPayroll ? alternative.toString() : null,
          refundedPortionCents: portion.toString(),
        },
    dependentCredits:
      issues.length || !counts || !(counts.children + counts.others)
        ? null
        : {
            ...counts,
            childMaximumCents: credits.child.toString(),
            otherMaximumCents: credits.other.toString(),
            phaseoutCents: credits.reduction.toString(),
            afterPhaseoutCents: credits.available.toString(),
            unusedCents: (credits.remainder! - additional).toString(),
            missouriTaxChangeCents: moChange.toString(),
            combinedReductionCents: (
              creditUsed +
              additional -
              excluded +
              baselineExcluded -
              moChange
            ).toString(),
          },
    members: issues.length
      ? []
      : members.map((m) => ({
          personId: m.personId,
          wageCents: m.wages.toString(),
          businessProfitCents: m.profit.toString(),
          allowedRentalCents: m.rental.toString(),
          rentalQbiCents: m.rentalQbi.toString(),
          agiCents: m.agi.toString(),
          seEarningsCents: m.se.earnings.toString(),
          seSocialSecurityCents: m.se.socialSecurity.toString(),
          seMedicareCents: m.se.medicare.toString(),
          seTaxCents: m.se.total.toString(),
          healthDeductionCents: m.health.toString(),
          halfSeDeductionCents: m.se.deduction.toString(),
        })),
    missouriMembers: issues.length ? [] : moMembers,
  };
}

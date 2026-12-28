import { currentPlan, supportSources } from "./household-plan.js";
import {
  claimCounts,
  claimRows,
  dependentCredits,
  possibleEic,
  validChildIdChecks,
} from "./dependent-credits.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { transactionRecords } from "./transactions.js";
import type { State } from "./domain.js";
import type { FinanceModule, FinanceValidationContext } from "./finance-types.js";
import { canonical, check, id, object, signedCents, text, timestamp } from "./validation.js";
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
      "Each filer is age 25–64, not blind and not another person's dependent. We use the standard deduction, with no other adjustments or deductions (including IRA/SEP, self-employed health insurance, tips, overtime, car interest or cash charity).",
  },
  {
    id: "ordinary-tax",
    label:
      "All dependents and potential earned income credit children are listed in the annual plan, or there are none. I marked potential earned income credit children as children even when unclaimed. No other credits, care benefits, Marketplace reconciliation, investments, other income, AMT preferences, foreign exclusions or taxes, recapture, carryforwards or special taxes apply.",
  },
  {
    id: "business-scope",
    label:
      "Business amounts are domestic, individually owned Schedule C profits after reviewed deductions and depreciation; no optional SE method, basis/at-risk limits, inventory adjustments or additional QBI adjustments apply. Each activity's material participation and rental treatment below have been reviewed. Rentals are ordinary long-term rentals with no substantial services or personal use; allowed income/loss and rental QBI come from a separate documented review.",
  },
  {
    id: "missouri-scope",
    label:
      "All reported income is Missouri-source, full-year resident income. No other Missouri additions, subtractions, deductions, credits or other-state allocation apply. Local earnings taxes are outside this federal/state projection.",
  },
] as const;
export function projectionHousehold(state: State, year: TaxYear) {
  const plan = currentPlan(state, year.year)?.plan;
  const sources = plan?.people.some((d) => !d.archived && d.costs.length)
    ? supportSources(state, year.year)
    : new Map();
  const rows = claimRows(plan, sources);
  const claims = rows.filter((r) => r.person.claim === "yes");
  const checks: { id: string; label: string }[] = [...PROJECTION_CHECKS];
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
    annualLedger = (
      ctx ? [...ctx.getTransactionRecords().values()] : transactionRecords(state)
    ).filter((r) => r.date.startsWith(prefix));
  } else {
    const { core, index } = taxProjectionInputs(state, yearId, ctx);
    snapshot = core;
    yearNum = core.year.year;
    const prefix = `${yearNum}-`;
    annualLedger = [];
    for (const r of index.records.values()) if (r.date.startsWith(prefix)) annualLedger.push(r);
  }
  const planVersion = currentPlan(state, yearNum)?.version;
  return [
    ...sha256(
      new TextEncoder().encode(
        canonical({
          snapshot,
          ...(planVersion ? { planVersion } : {}),
          annualLedger,
        }),
      ),
    ),
  ]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
function fields(value: unknown, names: string[], label: string) {
  const v = object(value);
  check(
    Object.keys(v).length === names.length && names.every((n) => Object.hasOwn(v, n)),
    `Invalid ${label} fields.`,
  );
  return v;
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
      ["US-MO-2026.1", "US-MO-2026.2", PROJECTION_RULES.id].includes(v.ruleVersion),
      "Review the installed projection rules before saving.",
    );
    check(
      v.contextVersion === projectionContext(state, v.yearId, undefined, ctx),
      "Projection sources changed. Review the current inputs before saving.",
    );
    const year = ctx
      ? (ctx.latestByKind.get("tax-year")?.get(v.yearId) as unknown as TaxYear)
      : taxRows(state, "tax-year").find((y) => y.id === v.yearId)!;
    const scope = v.ruleVersion === PROJECTION_RULES.id ? projectionHousehold(state, year) : null;
    const checks = scope?.checks ?? PROJECTION_CHECKS;
    check(
      Array.isArray(v.checks) &&
        new Set(v.checks).size === v.checks.length &&
        v.checks.every((c) => typeof c === "string") &&
        validChildIdChecks(
          scope?.rows ?? [],
          v.checks.filter((c) => !checks.some((s) => s.id === c)),
        ),
      "Invalid projection scope confirmations.",
    );
    text(v.notes, "Projection review and source notes", 4000);
    const activities = (
      ctx
        ? ([...(ctx.latestByKind.get("tax-activity")?.values() ?? [])] as unknown as TaxActivity[])
        : taxRows(state, "tax-activity")
    ).filter((a) => a.yearId === v.yearId);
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
) {
  timestamp(createdAt);
  const snapshot = precomputedSnapshot ?? taxPreparationSnapshot(state, yearId, createdAt);
  const year = snapshot.year;
  const review = projectionReviews(state).find((r) => r.yearId === yearId) ?? null;
  const context = projectionContext(state, yearId, snapshot);
  const issues: string[] = [];
  const add = (condition: unknown, message: string) => {
    if (condition) issues.push(message);
  };
  const { plan, rows, checks, hasHomeCandidate } = projectionHousehold(state, year);
  if (plan) {
    add(
      plan.coverage.some((c) => c.kind === "marketplace"),
      "Marketplace coverage needs separate premium tax credit reconciliation.",
    );
    add(
      (rows.length || plan.filers) && Number(plan.filers) !== year.personIds.length,
      "Resolve the household planner filer count.",
    );
  }
  const joint = year.filingStatus === "joint";
  const head = year.filingStatus === "head-of-household";
  const currentChecks =
    review?.ruleVersion === PROJECTION_RULES.id && review.contextVersion === context
      ? review.checks
      : [];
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
    for (const a of snapshot.activities.filter((a) => a.personId === personId)) {
      const activityLines = snapshot.lines.filter((w) => w.activityId === a.id);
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
      const report = { lines: activityLines, income, expense, net: income - expense, needsReview };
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
      add(!a.ownership.trim(), `${a.name}: document individual ownership.`);
      if (a.kind === "business") {
        add(
          !["sole-proprietor", "single-member-llc"].includes(a.classification),
          `${a.name}: only individually owned Schedule C activities are supported.`,
        );
        add(
          report.net < 0n,
          `${a.name}: business losses and loss/QBI limitations require separate treatment.`,
        );
        add(
          report.lines.some((l) => l.status !== "excluded" && l.line === "business-costs"),
          `${a.name}: classify general business expenses before projecting.`,
        );
        profit += report.net;
        if (input?.materiallyParticipates) activeProfit += report.net;
      } else {
        add(
          a.classification !== "direct-property" ||
            a.personalDays !== 0 ||
            a.rentalDays === null ||
            !a.availableDate ||
            !a.location ||
            a.priorDepreciationCents === null ||
            a.suspendedLossCents === null,
          `${a.name}: only reviewed directly owned rentals without personal use are supported; complete property and loss history.`,
        );
        const allowed = BigInt(input?.allowedRentalCents ?? "0"),
          qbi = BigInt(input?.rentalQbiCents ?? "0");
        add(
          qbi < 0n,
          `${a.name}: negative rental QBI and carryforwards require separate treatment.`,
        );
        add(
          qbi > positive(allowed),
          `${a.name}: rental QBI exceeds allowed positive rental income; review separate adjustments.`,
        );
        rental += allowed;
        rentalQbi += qbi;
        if (input?.materiallyParticipates) activeRentalQbi += qbi;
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
    add(
      agi < 0n,
      `${personId}: negative member AGI and spouse allocation need separate treatment.`,
    );
    return {
      personId,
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
  add(
    possibleEic(joint, rows, earned, agi),
    "Potential earned-income credit needs separate federal and Missouri Working Family credit review, including unclaimed children, investment income and Schedule 3-A.",
  );
  const qbiAmount = qbiDeduction(qbi, activeQbi, beforeQbi);
  const taxable = positive(beforeQbi - qbiAmount),
    beforeCredits = federalRateTax(taxable, joint, head);
  // No other credit or Schedule 8812 income add-back is in scope. SE tax
  // and withholding cannot increase the line 13 credit limit.
  const credits = dependentCredits(counts ?? { children: 0, others: 0 }, joint, agi, beforeCredits);
  const creditUsed = credits.used!;
  add(
    credits.possibleAdditional,
    "Possible refundable Additional Child Tax Credit. Review Schedule 8812 Part II and Schedule 3-A before estimating a balance.",
  );
  const federalIncomeTax = beforeCredits - creditUsed;
  const moAgis = members.map((m) => wholeDollars(m.agi) - m.moBusinessSubtraction);
  add(
    moAgis.some((a) => a < 0n),
    "Negative Missouri member income needs separate spouse allocation treatment.",
  );
  const moAgi = moAgis.reduce((a, b) => a + b, 0n);
  const moExemption = head ? 140000n : 0n;
  const firstShare = moAgi > 0n ? ratio(positive(moAgis[0] ?? 0n), 100n, moAgi) : 100n;
  function missouri(incomeTax: bigint) {
    const federalDeduction = missouriFederalDeduction(moAgi, incomeTax, joint);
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
    const moTax = moMembers.reduce((n, m) => n + BigInt(m.taxCents), 0n);
    return { federalDeduction, moTaxable, moMembers, moTax };
  }
  const { federalDeduction, moTaxable, moMembers, moTax } = missouri(federalIncomeTax);
  const moChange = moTax - missouri(beforeCredits).moTax;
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
  const totals = {
    agiCents: agi.toString(),
    standardDeductionCents: standard.toString(),
    selfEmploymentTaxCents: seTax.toString(),
    halfSeDeductionCents: sum((m) => m.se.deduction).toString(),
    qbiCents: qbi.toString(),
    activeQbiCents: activeQbi.toString(),
    qbiDeductionCents: qbiAmount.toString(),
    federalTaxableCents: taxable.toString(),
    federalIncomeTaxBeforeCreditsCents: beforeCredits.toString(),
    dependentCreditCents: creditUsed.toString(),
    federalIncomeTaxCents: federalIncomeTax.toString(),
    federalTaxCents: (federalIncomeTax + seTax).toString(),
    federalPaidCents: paid("federal").toString(),
    federalBalanceCents: (federalIncomeTax + seTax - paid("federal")).toString(),
    missouriAgiCents: moAgi.toString(),
    missouriBusinessSubtractionCents: sum((m) => m.moBusinessSubtraction).toString(),
    missouriFederalDeductionCents: federalDeduction.toString(),
    missouriAdditionalExemptionCents: moExemption.toString(),
    missouriTaxableCents: moTaxable.toString(),
    missouriTaxCents: moTax.toString(),
    missouriPaidCents: paid("missouri").toString(),
    missouriBalanceCents: (moTax - paid("missouri")).toString(),
  };
  return {
    format: "FINTAXPROJ01",
    workspaceId: state.id,
    revision: state.revision,
    schemaVersion: state.schemaVersion,
    createdAt,
    yearId,
    rulePack: PROJECTION_RULES,
    contextFingerprint: context,
    status: issues.length ? "blocked" : "estimate",
    issues,
    scope:
      "Annual federal and Missouri planning only. Not a return, allowed-loss decision, installment/safe-harbor calculation, penalty calculation, filing certification or backup. Positive balance means projected amount remaining; negative means projected overpayment, not a refund promise. No automatic annualization.",
    review: review ? { ...review, operationId: projectionVersion(state, review.id) } : null,
    reviewHistory: state.financeEvents.filter(
      (e) => e.type === "tax-projection-review" && e.value.yearId === yearId,
    ),
    inputs: snapshot,
    reconciliation: reconciliationCoverage(state, year.year),
    // No partial liability or balances escape when any unsupported or unresolved input exists.
    totals: issues.length ? null : totals,
    dependentCredits:
      issues.length || !counts || !(counts.children + counts.others)
        ? null
        : {
            ...counts,
            childMaximumCents: credits.child.toString(),
            otherMaximumCents: credits.other.toString(),
            phaseoutCents: credits.reduction.toString(),
            afterPhaseoutCents: credits.available.toString(),
            unusedCents: credits.remainder!.toString(),
            missouriTaxChangeCents: moChange.toString(),
            combinedReductionCents: (creditUsed - moChange).toString(),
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
          halfSeDeductionCents: m.se.deduction.toString(),
        })),
    missouriMembers: issues.length ? [] : moMembers,
  };
}

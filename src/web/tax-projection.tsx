import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { State } from "../shared/domain.js";
import { taxRows, type TaxYear } from "../shared/tax-finance.js";
import { workspaceData } from "../shared/workspace.js";
import { DeductionResults, HealthReview } from "./projection-deductions.js";
import { trustSummary } from "../shared/trust-rentals.js";
import type { HealthChoice } from "../shared/self-employed-health.js";
import { AnnualCreditReview, CreditResults } from "./annual-credit-review.js";
import { ProjectionComparison } from "./projection-trial.js";
import { decimal, money, parseMoney, parseSignedMoney } from "../shared/money.js";
import { PROJECTION_RULES } from "../shared/tax-projection-rules.js";
import { childIdChoice, type ClaimRow } from "../shared/dependent-credits.js";
import {
  projectionHousehold,
  projectionReviews,
  projectionVersion,
  taxProjection,
  type TaxProjectionReview,
} from "../shared/tax-projection.js";
import { download, Field, type Submission } from "./ui.js";
import { useFinanceSubmit } from "./finance-submit.js";
import { ChildIdentification } from "./child-identification.js";
import { RouteLink } from "./route-link.js";
import { External } from "./plan-fields.js";

type Draft = {
  value: TaxProjectionReview;
  health: HealthChoice[];
  premiums: string[];
  amounts: Record<string, { allowed: string; qbi: string }>;
};

function Claims({
  rows,
  checks,
  change,
}: {
  rows: ClaimRow[];
  checks: string[];
  change?: (checks: string[]) => void;
}) {
  if (!rows.length) return null;
  return (
    <div className="tax-claims">
      <h3>Dependent claims · Household planner</h3>
      <p>
        Uses saved 2026 claims and full-year support. Income comes from annual tax workpapers.
        {change &&
          " Check ID type and timing only. Leave unresolved cases open and omit ID numbers."}
      </p>
      {rows.map((row) => {
        const choice = childIdChoice(checks, row.position);
        return (
          <div className="tax-claim" key={row.person.key}>
            <strong>{row.person.name}</strong>
            {row.problems.length ? (
              <ul>
                {row.problems.map((problem) => (
                  <li key={problem}>{problem}</li>
                ))}
              </ul>
            ) : row.person.claim === "no" ? (
              <span>Unclaimed for child and other dependent credits</span>
            ) : change && row.under17 ? (
              <ChildIdentification row={row} checks={checks} change={change} />
            ) : (
              <span>
                {!row.under17 || choice === "odc"
                  ? "Credit for Other Dependents"
                  : choice === "ctc"
                    ? "Child Tax Credit"
                    : "Under 17 · Confirm ID type in review"}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

function CreditEffect({ result }: { result: ReturnType<typeof taxProjection> }) {
  const effect = result.dependentCredits;
  if (!effect || !result.totals) return null;
  return (
    <div className="tax-claims">
      <h3>Dependent credits · {money(effect.combinedReductionCents)} combined tax reduction</h3>
      <p>
        Includes the Additional Child Tax Credit and any change in Schedule 3-A. Holds EIC,
        Marketplace credit and filing status fixed. A smaller federal deduction can increase
        Missouri tax.
      </p>
      <dl className="tax-totals">
        <div>
          <dt>Child credit · {effect.children} × $2,200</dt>
          <dd>{money(effect.childMaximumCents)}</dd>
        </div>
        <div>
          <dt>Other · {effect.others} × $500</dt>
          <dd>{money(effect.otherMaximumCents)}</dd>
        </div>
        <div>
          <dt>Nonrefundable credit used</dt>
          <dd>{money(result.totals.dependentCreditCents)}</dd>
        </div>
        <div>
          <dt>Missouri tax change</dt>
          <dd>
            {BigInt(effect.missouriTaxChangeCents) > 0n ? "+" : ""}
            {money(effect.missouriTaxChangeCents)}
          </dd>
        </div>
      </dl>
      <p>
        {BigInt(effect.phaseoutCents) > 0n && <>Phaseout · {money(effect.phaseoutCents)}. </>}
        After phaseout · {money(effect.afterPhaseoutCents)}. Unused after both credits ·{" "}
        {money(effect.unusedCents)}.
      </p>
    </div>
  );
}

export function TaxProjectionPanel({
  state,
  year,
  busy,
  submit,
  onEditingChange,
}: {
  state: State;
  year: TaxYear;
  busy: boolean;
  submit: (command: Submission) => Promise<boolean>;
  onEditingChange: (editing: boolean) => void;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState("");
  const [downloadedRevision, setDownloadedRevision] = useState<number | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const entryButton = useRef<HTMLButtonElement>(null);
  const returningFocus = useRef(false);
  const { save, message } = useFinanceSubmit(state, submit);
  const [openedAt] = useState(() => new Date().toISOString());
  const result = useMemo(() => taxProjection(state, year.id, openedAt), [state, year.id, openedAt]);
  const household = useMemo(() => projectionHousehold(state, year), [state, year]);
  const review = useMemo(
    () => projectionReviews(state).find((r) => r.yearId === year.id),
    [state, year.id],
  );
  const activities = useMemo(
    () => taxRows(state, "tax-activity").filter((a) => a.yearId === year.id),
    [state, year.id],
  );
  const people = useMemo(() => workspaceData(state).people, [state]);
  const editing = !!draft;
  useEffect(() => {
    if (editing) returningFocus.current = true;
    else if (returningFocus.current && !busy) {
      entryButton.current?.focus();
      returningFocus.current = false;
    }
  }, [editing, busy]);
  // Lock competing editors and the archive before the draft is visible.
  useLayoutEffect(() => {
    onEditingChange(editing);
    return () => onEditingChange(false);
  }, [editing, onEditingChange]);
  useEffect(() => {
    if (editing) heading.current?.focus();
  }, [editing]);
  const draftId = draft?.value.id;
  const currentDraftVersion = useMemo(
    () => (draftId ? projectionVersion(state, draftId) : null),
    [state, draftId],
  );
  const changedRecord = !!draft && draft.value.beforeVersion !== currentDraftVersion;
  const changedContext = !!draft && draft.value.contextVersion !== result.contextFingerprint;
  function edit() {
    // A corrected K-1 or a change in reporting method can change the basis
    // for both amounts, even when the activity ID and its name stay the same.
    const changed = new Set<string>();
    if (review && review.contextVersion !== result.contextFingerprint) {
      for (let i = state.financeEvents.length - 1; i >= 0; i--) {
        const event = state.financeEvents[i]!;
        if (event.type === "tax-projection-review" && event.value.id === review.id) break;
        if (event.type === "tax-activity") changed.add(String(event.value.id));
        if (event.type === "tax-workpaper") changed.add(String(event.value.activityId));
      }
    }
    const value: TaxProjectionReview = {
      id: review?.id ?? crypto.randomUUID(),
      beforeVersion: review ? projectionVersion(state, review.id) : null,
      yearId: year.id,
      ruleVersion: PROJECTION_RULES.id,
      contextVersion: result.contextFingerprint,
      recordedAt: new Date().toISOString(),
      checks: [],
      activities: activities.map((a) => {
        const prior = review?.activities.find((r) => r.activityId === a.id);
        if (prior && (a.kind !== "rental" || !changed.has(a.id))) return prior;
        return {
          activityId: a.id,
          materiallyParticipates: false,
          allowedRentalCents: null,
          rentalQbiCents: null,
          notes: prior?.notes ?? "",
        };
      }),
      notes: review?.notes ?? "",
    };
    setDraft({
      value,
      health: review?.contextVersion === value.contextVersion ? (review.health ?? []) : [],
      premiums: year.personIds.map((_, i) =>
        review?.moPremiumsCents?.[i] !== undefined && review.contextVersion === value.contextVersion
          ? decimal(review.moPremiumsCents[i]!)
          : "",
      ),
      amounts: Object.fromEntries(
        value.activities.map((a) => [
          a.activityId,
          {
            allowed: a.allowedRentalCents === null ? "" : decimal(a.allowedRentalCents),
            qbi: a.rentalQbiCents === null ? "" : decimal(a.rentalQbiCents),
          },
        ]),
      ),
    });
    setError("");
  }
  return (
    <section
      id="annual-projection"
      tabIndex={-1}
      className="panel tax-projection"
      aria-label="Annual tax projection"
    >
      <div className="planning-heading">
        <div>
          <h2>2026 federal & Missouri projection</h2>
          <p>
            Review the household scope before estimating annual tax from wages, Schedule C profits
            and separately reviewed rental amounts.
          </p>
        </div>
        <button ref={entryButton} className="primary" disabled={busy || editing} onClick={edit}>
          {review ? "Review projection inputs" : "Set up projection review"}
        </button>
      </div>
      <p className="quiet">
        Rule pack {PROJECTION_RULES.id} · reviewed {PROJECTION_RULES.reviewed}. Single, head of
        household or joint, full-year Missouri residents, ages 25–64, standard deduction, ordinary
        income only. No automatic annualization, loss allowance, quarterly payment target or penalty
        calculation.
      </p>
      {year.year === 2026 && !draft && (
        <>
          <Claims
            rows={household.rows}
            checks={
              review?.contextVersion === result.contextFingerprint &&
              review.ruleVersion === PROJECTION_RULES.id
                ? review.checks
                : []
            }
          />
          <div className="planning-actions tax-claim-links">
            <RouteLink route={{ page: "household-plan", year: "2026", planSection: "people" }}>
              Review dependent claims
            </RouteLink>
            <RouteLink route={{ page: "household-plan", year: "2026", planSection: "coverage" }}>
              Review Marketplace coverage
            </RouteLink>
            {household.rows.length > 0 && (
              <RouteLink route={{ page: "household-plan", year: "2026", planSection: "compare" }}>
                Compare credit scenarios
              </RouteLink>
            )}
          </div>
        </>
      )}
      {draft ? (
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            setError("");
            if (busy || changedContext || changedRecord) return;
            try {
              const premiums = draft.premiums.map((s) => s.trim());
              if (premiums.some(Boolean) && !premiums.every(Boolean))
                throw new Error(
                  "Enter reviewed Missouri health premiums for each filer. Use zero for none.",
                );
              const value = {
                ...draft.value,
                ...(draft.health.length ? { health: draft.health } : {}),
                ...(premiums.some(Boolean)
                  ? { moPremiumsCents: premiums.map((s) => parseMoney(s).toString()) }
                  : {}),
                activities: draft.value.activities.map((a) => {
                  const source = activities.find((s) => s.id === a.activityId)!;
                  if (source.kind === "business") return a;
                  const amounts = draft.amounts[a.activityId]!;
                  if (!amounts.allowed.trim() || !amounts.qbi.trim())
                    throw new Error(
                      `${source.name}: enter reviewed allowed rental income and QBI; unknown is not zero.`,
                    );
                  return {
                    ...a,
                    allowedRentalCents: parseSignedMoney(amounts.allowed).toString(),
                    rentalQbiCents: parseSignedMoney(amounts.qbi).toString(),
                  };
                }),
              };
              if (await save("tax-projection-review", value as unknown as Record<string, unknown>))
                setDraft(null);
            } catch (cause) {
              setError(
                cause instanceof Error ? cause.message : "Could not save this projection review.",
              );
            }
          }}
        >
          <h3 ref={heading} tabIndex={-1}>
            Projection scope review
          </h3>
          <p>
            Confirm each statement only after reviewing your sources. Leave an inapplicable or
            uncertain statement unchecked; the result will list the missing scope and withhold
            totals.
          </p>
          {!changedContext && household.rows.length > 0 && (
            <fieldset disabled={busy} className="tax-credit-fields">
              <legend>Credit eligibility</legend>
              <Claims
                rows={household.rows}
                checks={draft.value.checks}
                change={(checks) => setDraft({ ...draft, value: { ...draft.value, checks } })}
              />
              <External to="https://www.irs.gov/pub/irs-pdf/f1040s8.pdf">
                Schedule 8812 · child and other dependent credits
              </External>
            </fieldset>
          )}
          {!changedContext && year.year === 2026 && (
            <fieldset className="tax-credit-fields" disabled={busy}>
              <legend>Annual credits and coverage</legend>
              <AnnualCreditReview
                plan={household.plan}
                rows={household.rows}
                checks={draft.value.checks}
                change={(checks) => setDraft({ ...draft, value: { ...draft.value, checks } })}
                rentals={activities.filter((a) => a.kind === "rental")}
                showEic={result.showEicReview}
                filers={year.personIds.map((id) => people.find((p) => p.id === id)?.name ?? id)}
                premiums={draft.premiums}
                editPremiums={(premiums) => setDraft({ ...draft, premiums })}
              />
            </fieldset>
          )}
          {!changedContext && year.year === 2026 && (
            <HealthReview
              busy={busy}
              plan={household.plan}
              activities={activities}
              choices={draft.health}
              memberName={(id) => people.find((p) => p.id === id)?.name}
              reset={
                !!review?.health?.length && review.contextVersion !== draft.value.contextVersion
              }
              change={(health) =>
                setDraft({
                  ...draft,
                  health,
                  value: {
                    ...draft.value,
                    checks: draft.value.checks.filter(
                      (c) => !["health-scope", "missouri-scope"].includes(c),
                    ),
                  },
                })
              }
            />
          )}
          {year.filingStatus === "head-of-household" && (
            <p>
              Check home costs separately from support. Use rent or mortgage interest, property tax,
              insurance, repairs, utilities and food eaten at home. Exclude mortgage principal. See{" "}
              <External to="https://www.irs.gov/publications/p501">
                Publication 501, Worksheet 1
              </External>
              .
            </p>
          )}
          <fieldset className="tax-projection-checks" disabled={busy}>
            <legend>Household assumptions</legend>
            {household.checks.map((c) => (
              <label key={c.id}>
                <input
                  type="checkbox"
                  checked={draft.value.checks.includes(c.id)}
                  onChange={(event) =>
                    setDraft(
                      (d) =>
                        d && {
                          ...d,
                          value: {
                            ...d.value,
                            checks: event.target.checked
                              ? [...d.value.checks, c.id]
                              : d.value.checks.filter((id) => id !== c.id),
                          },
                        },
                    )
                  }
                />{" "}
                <span>{c.label}</span>
              </label>
            ))}
          </fieldset>
          {draft.value.activities.map((a) => {
            const source = activities.find((s) => s.id === a.activityId);
            if (!source)
              return (
                <p key={a.activityId} role="alert">
                  Activity changed. Cancel and reopen the review.
                </p>
              );
            const update = (patch: Partial<typeof a>) =>
              setDraft(
                (d) =>
                  d && {
                    ...d,
                    value: {
                      ...d.value,
                      activities: d.value.activities.map((r) =>
                        r.activityId === a.activityId ? { ...r, ...patch } : r,
                      ),
                    },
                  },
              );
            return (
              <fieldset className="tax-projection-activity" key={a.activityId} disabled={busy}>
                <legend>
                  {source.name} · {source.kind}
                </legend>
                <label className="tax-person">
                  <input
                    type="checkbox"
                    checked={a.materiallyParticipates}
                    onChange={(e) => update({ materiallyParticipates: e.target.checked })}
                  />
                  Material participation under section 469(h) confirmed · {source.name}
                </label>
                {source.kind === "rental" && (
                  <>
                    {a.allowedRentalCents === null &&
                      review?.activities.some((old) => old.activityId === a.activityId) && (
                        <p className="planning-note">
                          This rental changed since the last review. Recheck the worksheet,
                          participation and source notes. Enter fresh allowed income and QBI.
                        </p>
                      )}
                    {source.trust && (
                      <p>
                        <strong>
                          {people.find((p) => p.id === source.personId)?.name} ·{" "}
                          {trustSummary(
                            source.trust,
                            (id) => people.find((p) => p.id === id)?.name ?? id,
                          )}
                        </strong>
                        .{" "}
                        {source.trust.method === "beneficiary"
                          ? "Use this beneficiary’s reviewed box 7 rental amount only."
                          : "Enter the full property's amounts once, before the owner split."}
                      </p>
                    )}
                    <p>
                      Enter allowed Schedule E income/loss and eligible QBI from a separate reviewed
                      worksheet. These amounts can differ from before-limit workpapers because of
                      depreciation or released/suspended losses. No substantial services, personal
                      use or Schedule C rental treatment is supported. Zero QBI means a reviewed
                      ineligible rental, not an unknown eligibility decision.
                    </p>
                    <div className="tax-form-grid">
                      {(
                        [
                          ["allowed", "Allowed rental income or loss"],
                          ["qbi", "Eligible rental QBI"],
                        ] as const
                      ).map(([key, label]) => (
                        <Field label={`${label} · ${source.name} (USD)`} key={key}>
                          <input
                            inputMode="decimal"
                            value={draft.amounts[a.activityId]?.[key] ?? ""}
                            onChange={(e) =>
                              setDraft(
                                (d) =>
                                  d && {
                                    ...d,
                                    amounts: {
                                      ...d.amounts,
                                      [a.activityId]: {
                                        ...d.amounts[a.activityId]!,
                                        [key]: e.target.value,
                                      },
                                    },
                                  },
                              )
                            }
                          />
                        </Field>
                      ))}
                    </div>
                  </>
                )}
                <Field label={`Treatment and source worksheet · ${source.name}`}>
                  <textarea
                    required
                    maxLength={2000}
                    value={a.notes}
                    onChange={(e) => update({ notes: e.target.value })}
                  />
                </Field>
              </fieldset>
            );
          })}
          <Field
            label="Projection review and source notes"
            hint="Included in exports. Omit names, ID numbers and sensitive support details."
          >
            <textarea
              required
              maxLength={4000}
              value={draft.value.notes}
              onChange={(e) =>
                setDraft((d) => d && { ...d, value: { ...d.value, notes: e.target.value } })
              }
            />
          </Field>
          {changedContext && (
            <p role="alert">
              Sources changed while this review was open. Cancel and reopen it to review current
              inputs; your draft remains here for reference.
            </p>
          )}
          {changedRecord && (
            <p role="alert">
              The saved projection review changed. Cancel and reopen it before saving.
            </p>
          )}
          <div className="planning-actions">
            <button className="primary" disabled={busy || changedContext || changedRecord}>
              Save projection review
            </button>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => {
                setDraft(null);
                setError("");
              }}
            >
              Cancel projection review
            </button>
          </div>
          {error && <p role="alert">{error}</p>}
          {message && <p role="status">{message}</p>}
        </form>
      ) : (
        <>
          {result.totals ? (
            <>
              <p className="planning-note" role="status">
                Annual planning estimate · revision {result.revision}. Positive remaining amount
                means projected tax still to cover; negative means projected overpayment. Payment
                timing and final filing calculations can change the result.
              </p>
              <dl className="tax-totals tax-balances">
                {(
                  [
                    ["federalTaxCents", "Federal tax before refundable credits"],
                    ["refundableCreditsCents", "Federal refundable credits"],
                    ["federalPaidCents", "Federal withholding & payments"],
                    ["federalBalanceCents", "Federal remaining amount"],
                    ["missouriTaxBeforeCreditsCents", "Missouri tax before credits"],
                    ["workingFamilyCreditCents", "Missouri Working Family credit"],
                    ["missouriPaidCents", "Missouri withholding & payments"],
                    ["missouriBalanceCents", "Missouri remaining amount"],
                  ] as const
                ).map(([key, label]) => (
                  <div key={key}>
                    <dt>{label}</dt>
                    <dd>{money(result.totals![key])}</dd>
                  </div>
                ))}
              </dl>
              <ProjectionComparison
                key={year.id + "/" + state.revision}
                state={state}
                base={result}
                household={household}
              />
              <DeductionResults result={result} />
              <CreditResults result={result} />
              <CreditEffect result={result} />
              <details>
                <summary>Calculation and input details</summary>
                <dl className="tax-totals">
                  {(
                    [
                      ["agiCents", "Federal adjusted gross income"],
                      ["standardDeductionCents", "Standard deduction"],
                      ["selfEmploymentTaxCents", "Self-employment tax"],
                      ["halfSeDeductionCents", "Half-SE adjustment"],
                      ["healthDeductionCents", "Self-employed health insurance"],
                      ["qbiDeductionCents", "Qualified business income deduction"],
                      ["federalTaxableCents", "Federal taxable income"],
                      ["federalIncomeTaxBeforeCreditsCents", "Federal tax on taxable income"],
                      ["excessAdvanceCents", "Excess Marketplace advance"],
                      ["dependentCreditCents", "Child and other dependent credits"],
                      ["federalIncomeTaxCents", "Federal income tax after credits"],
                      ["missouriBusinessSubtractionCents", "Missouri business subtraction"],
                      ["missouriPremiumSubtractionCents", "Missouri premium subtraction"],
                      ["missouriTaxCents", "Missouri tax after credits"],
                      ["missouriFederalDeductionCents", "Missouri federal tax deduction"],
                      ["missouriAdditionalExemptionCents", "Missouri additional exemption"],
                    ] as const
                  ).map(([key, label]) => (
                    <div key={key}>
                      <dt>{label}</dt>
                      <dd>{money(result.totals![key])}</dd>
                    </div>
                  ))}
                </dl>
                <p>{PROJECTION_RULES.rounding}</p>
                {result.missouriMembers.map((m) => (
                  <p key={m.personId}>
                    Missouri member {people.find((p) => p.id === m.personId)?.name ?? m.personId}:{" "}
                    {m.percent}% of taxable income · {money(m.taxableCents)} taxable ·{" "}
                    {money(m.taxCents)} tax.
                  </p>
                ))}
              </details>
            </>
          ) : (
            <div className="planning-note">
              <h3>Projection needs review</h3>
              <ul>
                {result.issues.map((issue, i) => (
                  <li key={i}>{issue}</li>
                ))}
              </ul>
              <p>No liability or balance is shown while any scope or source issue is unresolved.</p>
            </div>
          )}
          <p className="quiet">
            Review ledger reconciliation separately:{" "}
            {
              result.reconciliation.filter(
                (r) => r.uncoveredMonths.length || r.outstandingEntryIds.length,
              ).length
            }{" "}
            account(s) have uncovered months or outstanding entries. Complete coverage details and
            entered/excluded source history are in the checkpoint.
          </p>
          <button
            className="secondary"
            disabled={busy}
            onClick={() => {
              const capture = taxProjection(state, year.id, new Date().toISOString());
              download(
                JSON.stringify(capture, null, 2) + "\n",
                `tillpool-tax-projection-${year.year}-r${state.revision}.json`,
                "application/json",
              );
              setDownloadedRevision(state.revision);
            }}
          >
            Download projection checkpoint
          </button>
          <p className="quiet">
            This unencrypted review file includes assumptions, inputs, evidence metadata, source
            history, rule sources, credit confirmations by position, calculated coverage amounts,
            reconciliation gaps and blocked items. It omits planner aliases, support worksheets,
            original document bytes and cannot restore the workspace.
          </p>
          {downloadedRevision !== null && (
            <p role="status">
              Checkpoint downloaded from revision {downloadedRevision}.
              {downloadedRevision !== state.revision
                ? " Records changed; download a new checkpoint for the current revision."
                : ""}
            </p>
          )}
        </>
      )}
      <details>
        <summary>Rule sources and supported cases</summary>
        <p>
          {PROJECTION_RULES.status}. Above-threshold QBI, negative business income/QBI, additional
          Medicare, excess Social Security withholding, shared Marketplace policies, special
          eligibility cases, other credits, income and deductions require separate treatment.
        </p>
        <ul>
          {PROJECTION_RULES.sources.map((s) => (
            <li key={s.url}>
              <a
                href={s.url}
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
              >
                {s.title}
              </a>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

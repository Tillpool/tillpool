import { useMemo, useRef, useState } from "react";
import type { State } from "../shared/domain.js";
import { claimRows, type ClaimRow } from "../shared/dependent-credits.js";
import {
  amount,
  answer,
  blankPlan,
  availableSupport,
  coverageCalendar,
  coverageEstimate,
  retainedMarketplaceAmounts,
  currentPlan,
  dependentReview,
  enrollment,
  getRules,
  householdEstimate,
  incomeTypes,
  newCoverage,
  newDependent,
  newIncome,
  planHistory,
  planRules,
  plans,
  reconciliation,
  relationships,
  stays,
  supportEstimate,
  supportSources,
  validatePlan,
  type Dependent,
  type HouseholdPlan,
  type PlanYear,
  type SupportSources,
} from "../shared/household-plan.js";
import { money, decimal } from "../shared/money.js";
import { buildTaxIndex, taxRows, taxWorkpaperSummary } from "../shared/tax-finance.js";
import { taxWages, taxWageStale } from "../shared/tax-wages.js";
import { workspaceData } from "../shared/workspace.js";
import { useWorkspaceFormDraft } from "./workspace-form-drafts.js";
import { usePlanDraft } from "./finance-submit.js";
import { RouteLink } from "./route-link.js";
import type { Route } from "./routes.js";
import { download, Field, PageTitle, today, type Submission } from "./ui.js";
import { External, fields, Metric, months } from "./plan-fields.js";
import { supportTrial, type SupportChange } from "../shared/household-comparison.js";
import {
  CashComparison,
  HealthNetComparison,
  RelativeChecks,
  SupportChanges,
} from "./household-comparison.js";
import { PremiumScenario } from "./premium-credit.js";
import { CreditComparison, EarnedCreditScenario } from "./credit-comparison.js";
import "./planning.css";
import "./household-plan.css";

type Props = {
  state: State;
  route: Route;
  busy: boolean;
  submit: (command: Submission) => Promise<boolean>;
  navigate: (r: Route) => void;
};
type Patch<T> = (patch: Partial<T>) => void;
type Editor = { p: HouseholdPlan; edit: Patch<HouseholdPlan>; state: State };
const usd = (v: bigint | null) => (v === null ? "—" : money(v));
const pct = (n: number | null) => (n === null ? "—" : n.toFixed(1) + "%");
const rulesLink =
  "https://www.irs.gov/affordable-care-act/individuals-and-families/questions-and-answers-on-the-premium-tax-credit";
function needsClaimReview(rows: ClaimRow[]) {
  return rows.some((r) => r.person.claim === "yes" && r.problems.length > 0);
}
function Summary({ p, rows }: { p: HouseholdPlan; rows: ClaimRow[] }) {
  const result = householdEstimate(p);
  return (
    <div className="hp-metrics" aria-label="Annual planning estimates">
      <Metric
        name="Federal AGI"
        value={usd(result.agi)}
        hint={p.method === "total" ? "Annual estimate" : "From income sources"}
      />
      <Metric name="Marketplace income" value={usd(result.magi)} hint="Household modified AGI" />
      <Metric
        name="Tax family"
        value={result.size === null ? "—" : String(result.size)}
        hint={
          (result.percent === null
            ? "Confirm filers and claims"
            : pct(result.percent) + " of poverty guideline") +
          (result.size !== null && needsClaimReview(rows) ? " · Claims need review" : "")
        }
      />
      <Metric
        name="Affordability limit"
        value={usd(result.limit)}
        hint={String(planRules[p.year].basisPoints / 100) + "% · monthly equivalent"}
      />
    </div>
  );
}
function renew(plan: HouseholdPlan) {
  return plan.people
    .filter((d) => !d.archived)
    .map((d) => ({
      ...newDependent(d.key),
      name: d.name,
      member: d.member,
      relation: d.relation,
    }));
}
function Evidence({ state, p }: { state: State; p: HouseholdPlan }) {
  const { year, peopleById, wages, activities } = useMemo(() => {
    const foundYear = taxRows(state, "tax-year").find((y) => y.year === p.year);
    const peopleById = new Map(workspaceData(state).people.map((m) => [m.id, m.name]));
    if (!foundYear)
      return {
        year: undefined,
        peopleById,
        wages: [] as {
          id: string;
          employer: string;
          personId: string;
          federalWagesCents: bigint | null;
          review: boolean;
        }[],
        activities: [] as {
          id: string;
          name: string;
          kind: string;
          archived: boolean;
          net: bigint;
          needsReview: boolean;
        }[],
      };
    const index = buildTaxIndex(state);
    const wages = taxWages(state)
      .filter((w) => w.yearId === foundYear.id && w.status !== "excluded")
      .map((w) => ({
        id: w.id,
        employer: w.employer,
        personId: w.personId,
        federalWagesCents: w.federalWagesCents,
        review: w.status !== "reviewed" || taxWageStale(state, w),
      }));
    const activities = taxRows(state, "tax-activity")
      .filter((a) => a.yearId === foundYear.id)
      .map((a) => {
        const report = taxWorkpaperSummary(state, a.id, index);
        return {
          id: a.id,
          name: a.name,
          kind: a.kind,
          archived: a.archived,
          net: report.net,
          needsReview: report.needsReview,
        };
      });
    return { year: foundYear, peopleById, wages, activities };
  }, [state, p.year]);
  return (
    <section className="panel hp-evidence">
      <h2>Check against tax preparation</h2>
      {year ? (
        <>
          <p>Compare by source. These figures stay separate from your estimate.</p>
          {wages.map((w) => (
            <div key={w.id} className="hp-line">
              <span>
                {w.employer} · {peopleById.get(w.personId)} · Box 1{w.review ? " · Review" : ""}
              </span>
              <b>{w.federalWagesCents === null ? "—" : money(w.federalWagesCents)}</b>
            </div>
          ))}
          {activities.map((a) => (
            <div key={a.id} className="hp-line">
              <span>
                {a.name} · {a.kind === "rental" ? "Before loss limits" : "Workpaper net"}
                {a.needsReview ? " · Review" : ""}
                {a.archived ? " · Archived" : ""}
              </span>
              <b>{money(a.net)}</b>
            </div>
          ))}
          {p.filers && year.personIds.length !== Number(p.filers) && (
            <p className="hp-warn">Your filer count differs from the tax profile.</p>
          )}
        </>
      ) : (
        <p>No annual tax profile yet. You can plan without one.</p>
      )}
      <RouteLink route={{ page: "taxes", year: String(p.year) }}>Open tax preparation</RouteLink>
    </section>
  );
}
function Income({ p, edit, state }: Editor) {
  const { input, pick } = fields(p, edit);
  const est = householdEstimate(p);
  return (
    <>
      <section className="panel">
        <h2>Annual income</h2>
        <p>
          Enter a full-year estimate or build it from individual sources. Blank amounts stay
          unknown. Enter 0 for none.
        </p>
        <div className="hp-grid">
          {pick(
            "filers",
            "Tax filers",
            { "": "Choose filers", "1": "One filer", "2": "Two filing jointly" },
            "Exclude dependents here.",
          )}
          {pick("method", "Income method", {
            total: "Use estimated AGI",
            sources: "Build from sources",
          })}
          {p.method === "total"
            ? input(
                "agi",
                "Estimated annual AGI",
                "Federal adjusted gross income before standard or itemized deductions.",
              )
            : pick("asOf", "Actuals through", { "": "Choose month", ...months })}
        </div>
        {p.method === "sources" && (
          <>
            <p>
              Use taxable wages, profit after expenses and reviewed rental amounts. Enter losses as
              negatives. Positive adjustments reduce AGI. Include the deductible share of
              self-employment tax where appropriate.
            </p>
            {p.sources.map((s, i) => {
              const row = fields(s, (patch) =>
                edit({ sources: p.sources.map((t) => (s === t ? { ...s, ...patch } : t)) }),
              );
              return (
                <div className="hp-row" key={s.key}>
                  <div className="hp-grid">
                    {row.pick("kind", "Income type", incomeTypes)}
                    {row.input("label", "Source or owner", undefined, "name")}
                    {row.input("actual", "Actual to date")}
                    {row.input("remaining", "Rest of year")}
                  </div>
                  <button
                    className="text-button"
                    aria-label={"Remove income source " + (i + 1)}
                    onClick={() => edit({ sources: p.sources.filter((t) => s !== t) })}
                  >
                    Remove source
                  </button>
                </div>
              );
            })}
            <button
              className="secondary"
              onClick={() => edit({ sources: [...p.sources, newIncome(crypto.randomUUID())] })}
            >
              + Add income source
            </button>
          </>
        )}
        <div className="hp-divider" />
        <h2>Marketplace income</h2>
        <p>
          Start with filer AGI and add excluded foreign income, tax-exempt interest and nontaxable
          Social Security. Leave out Supplemental Security Income (SSI).
        </p>
        <div className="hp-grid">
          {input("additions", "Filer additions", "Enter 0 if none.")}
          <Metric
            name="Dependent income counted"
            value={est.size === null ? "—" : usd(est.dependentIncome)}
            hint="From the Dependents tab"
          />
          <Metric
            name="Poverty guideline"
            value={usd(est.poverty)}
            hint={"For " + p.year + " Marketplace coverage"}
          />
        </div>
        {!est.size && (
          <p className="hp-warn">
            Choose the filer count and a claim scenario for every active person to see household
            estimates.
          </p>
        )}
        <small>
          Use actual reporting rules for each program. These figures do not determine Medicaid
          eligibility or a premium tax credit.
        </small>
      </section>
      <Evidence state={state} p={p} />
    </>
  );
}
type Allocation = { person: string; source: string; amount: string };
type LinkEditor = {
  sources: SupportSources;
  remaining: Map<string, bigint>;
  pending: Allocation | null;
  stage: (next: Allocation | null) => void;
};
function SupportLinks({
  d,
  edit,
  links,
}: {
  d: Dependent;
  edit: Patch<Dependent>;
  links: LinkEditor;
}) {
  const { sources, remaining, pending, stage } = links;
  const amountField = useRef<HTMLInputElement>(null);
  const current = pending?.person === d.key ? pending : null;
  const selected = current?.source ?? "";
  const original = d.costs.find((c) => c.source === selected);
  const maximum = (remaining.get(selected) ?? 0n) + (original ? amount(original.amount)! : 0n);
  const value = amount(current?.amount ?? "");
  const problem = !current
    ? ""
    : !sources.has(selected)
      ? "Transaction unavailable. Cancel and review the source."
      : !value
        ? "Enter a positive amount with up to two decimal places."
        : value > maximum
          ? "Only " + money(maximum) + " is available for this person."
          : "";
  return (
    <>
      <h3>Link recorded costs and reimbursements</h3>
      <p>
        Use the household share of each transaction. Only select income for reimbursements. Links do
        not move money.
      </p>
      {d.costs.map((c) => {
        const src = sources.get(c.source);
        return (
          <div key={c.source} className="hp-line">
            <span>
              {src ? src.date + " · " + src.description : "Unavailable source · Unlink and review"}{" "}
              ·{" "}
              <b>
                {src && src.amount < 0 ? "−" : ""}
                {usd(amount(c.amount))}
              </b>{" "}
              <RouteLink route={{ page: "transactions", record: c.source, activity: "all" }}>
                View source
              </RouteLink>
              {src && (
                <small>
                  {money(remaining.get(c.source)!)} left of{" "}
                  {money(src.amount < 0n ? -src.amount : src.amount)} across all people
                </small>
              )}
            </span>
            <div className="planning-actions">
              {src && (
                <button
                  className="text-button"
                  disabled={!!pending}
                  onClick={() => {
                    stage({ person: d.key, ...c });
                    requestAnimationFrame(() => amountField.current?.select());
                  }}
                >
                  Edit amount
                </button>
              )}
              <button
                className="text-button"
                disabled={!!pending}
                onClick={() => edit({ costs: d.costs.filter((row) => row !== c) })}
              >
                Unlink
              </button>
            </div>
          </div>
        );
      })}
      <div className="hp-grid">
        <Field label="Household transaction">
          <select
            disabled={!!original || (!!pending && !current)}
            value={selected}
            onChange={(e) => {
              const source = e.target.value;
              stage(
                source ? { person: d.key, source, amount: decimal(remaining.get(source)!) } : null,
              );
            }}
          >
            <option value="">Select a transaction</option>
            {[...sources]
              .filter(
                ([key]) =>
                  key === selected ||
                  ((remaining.get(key) ?? 0n) > 0n && !d.costs.some((c) => c.source === key)),
              )
              .map(([key, s]) => (
                <option key={key} value={key}>
                  {s.date} · {s.description} · {s.amount < 0n ? "Reimbursement or refund · " : ""}
                  {original?.source === key
                    ? money(maximum) + " limit"
                    : money(remaining.get(key)!) + " left"}
                </option>
              ))}
          </select>
        </Field>
        <Field
          label="Amount to allocate"
          hint={
            problem || (current ? money(maximum - value!) + " left after this split" : undefined)
          }
        >
          <input
            ref={amountField}
            disabled={!current}
            value={current?.amount ?? ""}
            autoComplete="off"
            inputMode="decimal"
            aria-invalid={!!problem}
            onChange={(e) => current && stage({ ...current, amount: e.target.value })}
          />
        </Field>
        <div className="planning-actions">
          <button
            className="secondary"
            disabled={!current || !!problem}
            onClick={() => {
              if (!current || problem) return;
              const cost = { source: current.source, amount: current.amount };
              edit({
                costs: original
                  ? d.costs.map((row) => (row === original ? cost : row))
                  : [...d.costs, cost],
              });
              stage(null);
            }}
          >
            {original ? "Update amount" : "Link amount"}
          </button>
          {current && (
            <button className="text-button" onClick={() => stage(null)}>
              Cancel split
            </button>
          )}
        </div>
      </div>
    </>
  );
}
function PersonCard({
  d,
  edit,
  state,
  p,
  links,
  remove,
}: {
  d: Dependent;
  edit: Patch<Dependent>;
  state: State;
  p: HouseholdPlan;
  links: LinkEditor;
  remove: () => void;
}) {
  const { input, pick } = fields(d, edit);
  const { sources, pending } = links;
  const [open, setOpen] = useWorkspaceFormDraft(
    "support-open." + p.year + "." + d.key,
    () => false,
  );
  const support = supportEstimate(d, sources);
  const members = workspaceData(state).people;
  const notes = dependentReview(p.year, d, sources);
  const memberOptions = Object.fromEntries(
    members.filter((m) => !m.archived || m.id === d.member).map((m) => [m.id, m.name]),
  );
  return (
    <section className="panel hp-person">
      <div className="planning-heading">
        <h2>
          {d.name || "New dependent"}
          {d.archived ? " · Archived" : ""}
        </h2>
        <div className="planning-actions">
          <button
            className="secondary"
            disabled={pending?.person === d.key}
            onClick={() => edit({ archived: !d.archived })}
          >
            {d.archived ? "Restore" : "Archive"}
          </button>
          {!currentPlan(state, p.year)?.plan.people.some((person) => person.key === d.key) &&
            !p.coverage.some((c) => c.person === d.key) && (
              <button className="text-button" disabled={pending?.person === d.key} onClick={remove}>
                Remove draft
              </button>
            )}
        </div>
      </div>
      <div className="hp-grid">
        {input("name", "Nickname", "Use an alias. No IDs or medical details.", "name")}
        {pick(
          "relation",
          "Relationship",
          relationships,
          "Listed relatives can live elsewhere. Check the IRS list.",
        )}
        {input("age", "Year-end age", undefined, "age")}
        {pick("claim", "Plan to claim this year?", answer, "A scenario, not a determination.")}
        {pick("stay", "Time living together", stays)}
        {pick(
          "member",
          "Workspace link",
          { "": "No linked member", ...memberOptions },
          "Optional. Never creates a new filer.",
        )}
      </div>
      {d.archived ? (
        <p>Excluded from active estimates. Links remain reserved. Restore to edit costs.</p>
      ) : (
        <>
          <details
            className="hp-detail"
            open={open}
            onToggle={(e) => setOpen(e.currentTarget.open)}
          >
            <summary>Annual support worksheet · {pct(support.percent)} provided by you</summary>
            <p>
              Include the entire year, even before a move. Use amounts actually spent. Enter 0
              wherever none applies.
            </p>
            <div className="hp-grid">
              {input(
                "paid",
                "Other support you paid",
                "Food, care, travel and other costs outside the linked amounts.",
              )}
              {input(
                "lodging",
                "Lodging you provided",
                "Fair rental value, including utilities already reflected. Exclude mortgage payments.",
              )}
              {input(
                "reimbursed",
                "Other reimbursements received",
                "Exclude linked refunds and payments.",
              )}
              {input("pending", "Reimbursements pending", "Excluded until received.")}
              {input(
                "own",
                "Their income spent",
                "Include benefits used for support, even if tax exempt.",
              )}
              {input(
                "savings",
                "Their savings spent",
                "Principal used during the year, excluding income counted above.",
              )}
              {input(
                "others",
                "Other support",
                "Other payers, including amounts reimbursed by them.",
              )}
            </div>
            <SupportLinks d={d} edit={edit} links={links} />
            <div className="hp-totals">
              <Metric name="Net cash cost" value={usd(support.net)} />
              <Metric name="Your support" value={usd(support.household)} />
              <Metric name="Total support" value={usd(support.total)} />
              <Metric
                name="You provided"
                value={pct(support.percent)}
                hint={
                  support.majority === null
                    ? "Review amounts"
                    : support.majority
                      ? "More than half"
                      : "Half or less"
                }
              />
            </div>
            {support.missing && (
              <p role="alert">A linked source is void or unavailable. Review the allocations.</p>
            )}
          </details>
          <details className="hp-detail">
            <summary>Tax and filing checks</summary>
            <p>
              Qualifying relative gross income must generally be below{" "}
              {money(BigInt(planRules[p.year].relative) * 100n)}. Savings principal is different
              from interest earned. Review taxable Social Security, pensions and investment income
              separately.
            </p>
            <div className="hp-grid">
              {input("gross", "Their gross income", "For the qualifying-relative test.")}
              {pick(
                "files",
                "Income requires a return?",
                answer,
                "A refund-only voluntary filing does not count.",
              )}
              {d.files === "yes" &&
                input(
                  "magi",
                  "Their Marketplace MAGI",
                  "Include nontaxable Social Security. Exclude SSI.",
                )}
              {pick(
                "general",
                "General requirements met?",
                answer,
                "Check taxpayer, residency, joint return and identification rules.",
              )}
              {pick("otherClaim", "Competing claim or release?")}
              {d.relation !== "child" &&
                pick("qualifyingChild", "Qualifying child of any taxpayer?")}
              {d.relation === "child" && pick("student", "Full-time student for five months?")}
              {pick("disability", "Permanent and total disability?")}
              {pick("care", "Unable to care for themselves?")}
            </div>
          </details>
          <div className="hp-notes">
            <h3>What to check</h3>
            <RelativeChecks year={p.year} person={d} sources={sources} />
            <ul>
              {p.filers === "1" && (
                <li>Review head of household rules separately, including who paid home upkeep.</li>
              )}
              {notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </div>
        </>
      )}
    </section>
  );
}
function People({
  state,
  p,
  edit,
  links,
  editPending,
}: Editor & { links: LinkEditor; editPending: boolean }) {
  const prior = currentPlan(state, p.year - 1)?.plan;
  const [showAll, show] = useState(false);
  const archived = p.people.filter((d) => d.archived);
  return (
    <>
      <div className="hp-intro">
        <div>
          <h2>People you support</h2>
          <p>
            Record children or adults even if someone else claims them. Claims, care and insurance
            have separate tests.
          </p>
        </div>
        <div className="planning-actions">
          {p.year === 2026 && !editPending && (
            <RouteLink route={{ page: "taxes", year: "2026" }}>Open tax projection</RouteLink>
          )}
          {archived.length > 0 && (
            <button className="secondary" onClick={() => show(!showAll)}>
              {showAll ? "Hide archived" : "Show archived (" + archived.length + ")"}
            </button>
          )}
          {prior?.people.some((d) => !d.archived) && !p.people.length && (
            <button className="secondary" onClick={() => edit({ people: renew(prior) })}>
              Copy prior people only
            </button>
          )}
          <button
            className="primary"
            onClick={() => edit({ people: [newDependent(crypto.randomUUID()), ...p.people] })}
          >
            + Add dependent
          </button>
        </div>
      </div>
      {p.people
        .filter((d) => !d.archived || showAll)
        .map((d) => (
          <PersonCard
            key={d.key}
            d={d}
            state={state}
            links={links}
            p={p}
            edit={(patch) =>
              edit({
                people: p.people.map((person) => (person === d ? { ...person, ...patch } : person)),
              })
            }
            remove={() => edit({ people: p.people.filter((t) => d !== t) })}
          />
        ))}
      <section className="panel hp-help">
        <h2>Benefits and records</h2>
        <p>
          Check survivor benefits, savings limits and how shared housing affects SSI before a move.
          Keep proof of payments outside this shared workspace.
        </p>
        <div className="planning-actions">
          <External to="https://www.irs.gov/publications/p501">IRS dependency tests</External>
          <External to="https://www.ssa.gov/survivor/eligibility">Survivor benefits</External>
          <External to="https://www.ssa.gov/ssi/eligibility">SSI</External>
          <External to="https://dor.mo.gov/tax-credits/sct.html">Missouri Shared Care</External>
          <External to="https://dese.mo.gov/childhood/child-care-subsidy/families">
            Child care assistance
          </External>
        </div>
      </section>
    </>
  );
}
function CoveragePage({
  p,
  edit,
  state,
  review,
  planKey,
}: Editor & { review: boolean; planKey: string }) {
  const members = Object.fromEntries(workspaceData(state).people.map((m) => [m.id, m.name]));
  const people = Object.fromEntries(
    p.people.map((d) => [
      d.key,
      (d.name || "Unnamed dependent") + (d.archived ? " (archived)" : ""),
    ]),
  );
  const totals = reconciliation(p);
  const calendar = coverageCalendar(p);
  // Editing a statement amount can complete an existing scenario. Replacing
  // its policy, covered person or coverage months requires fresh decisions.
  const policyKey = JSON.stringify([
    planKey,
    p.coverage.map(({ key, label, kind, person, status, from, through }) => [
      key,
      label,
      kind,
      person,
      status,
      from,
      through,
    ]),
  ]);
  return (
    <>
      <div className="hp-intro">
        <div>
          <h2>Offers and enrollment</h2>
          <p>
            Record each offer for the eligible person, even if declined. Household offers apply to
            every filer. Enter a shared policy once and split periods when premiums or eligibility
            change. For Form 7206, enter the monthly payment after advances and assign the plan to a
            business in Tax preparation.
          </p>
        </div>
        <button
          className="primary"
          onClick={() => edit({ coverage: [newCoverage(crypto.randomUUID()), ...p.coverage] })}
        >
          + Add coverage
        </button>
      </div>
      {calendar.some((m) => m.duplicates.size) && (
        <p className="hp-warn" role="alert">
          The same person has overlapping periods with the same policy label. Check linked household
          members and dependents. Keep one entry per policy or give distinct policies different
          labels.
        </p>
      )}
      {p.coverage.length > 0 && (
        <details className="panel hp-detail">
          <summary>Coverage by month · Enrolled premiums</summary>
          <p>
            Only enrolled premiums count. A dash means a month has no enrollment, a missing payment,
            a duplicate policy or overlapping Marketplace periods.
          </p>
          {calendar.map(({ month, periods, paid, overlap, duplicates }) => (
            <div className="hp-calendar" key={month}>
              <strong>{months[month]}</strong>
              <div>
                {periods.length
                  ? periods.map((c) => (
                      <div key={c.key}>
                        {c.label || plans[c.kind]} ·{" "}
                        {people[c.person] ?? members[c.person] ?? "Household"} ·{" "}
                        {enrollment[c.status]}
                      </div>
                    ))
                  : "No record"}
                {(overlap || duplicates.size > 0) && <b>Check policy allocation</b>}
              </div>
              <b>{usd(paid)}</b>
            </div>
          ))}
        </details>
      )}
      {p.coverage.map((c) => {
        const { input, pick } = fields(c, (patch) =>
          edit({ coverage: p.coverage.map((t) => (c === t ? { ...t, ...patch } : t)) }),
        );
        const result = coverageEstimate(c, p);
        return (
          <section className="panel" key={c.key}>
            <div className="planning-heading">
              <h2>{c.label || "New coverage"}</h2>
              <button
                className="text-button"
                onClick={() => edit({ coverage: p.coverage.filter((t) => t !== c) })}
              >
                Remove coverage
              </button>
            </div>
            <div className="hp-grid">
              {input("label", "Coverage label", "Use a short alias. Omit policy numbers.", "name")}
              {pick("person", "Applies to", { "": "Household / multiple", ...members, ...people })}
              {pick("kind", "Coverage type", plans)}
              {pick("status", "Enrollment", enrollment)}
              {pick("from", "First month", months)}
              {pick("through", "Last month", months)}
              {input("paid", "Paid per month", "Actual household premium after assistance.")}
              <Metric name="Paid for period" value={usd(result.paid)} />
            </div>
            {retainedMarketplaceAmounts(c) && (
              <div className="hp-notes">
                <p className="hp-warn" role="alert">
                  Marketplace amounts remain on this coverage. Select Marketplace to review the
                  policy or clear the amounts if they do not apply. Check the monthly payment
                  separately.
                </p>
                <p>
                  Monthly enrollment {usd(amount(c.premium))} · Benchmark {usd(amount(c.benchmark))}{" "}
                  · Advance {usd(amount(c.advance))} · Reviewed credit {usd(amount(c.allowed))}
                </p>
                <button
                  className="secondary"
                  type="button"
                  onClick={() =>
                    edit({
                      coverage: p.coverage.map((t) =>
                        t === c
                          ? { ...t, premium: "", benchmark: "", advance: "", allowed: "" }
                          : t,
                      ),
                    })
                  }
                >
                  Clear Marketplace amounts
                </button>
              </div>
            )}
            {Number(c.from) > Number(c.through) && (
              <p className="hp-warn">The last month must be on or after the first month.</p>
            )}
            {c.kind === "employer" && (
              <>
                <div className="hp-divider" />
                <h3>Lowest-cost offer</h3>
                <p>
                  Use the employee contribution for the lowest-cost plan meeting minimum value.
                  Family cost includes the employee and all offered family members. Ask HR for both
                  rates.
                </p>
                <div className="hp-grid">
                  {pick("frequency", "Premium frequency", {
                    monthly: "Monthly",
                    semimonthly: "Twice monthly",
                    biweekly: "Every two weeks",
                    weekly: "Weekly",
                    annual: "Annual",
                  })}
                  {input("self", "Employee only")}
                  {input("family", "Whole family")}
                  {pick("minimum", "Meets minimum value?")}
                  {pick("subsidized", "Employer subsidizes this offer?")}
                  {pick("decision", "Marketplace found it unaffordable?")}
                </div>
                <div className="hp-notes">
                  <h3>Annual affordability screen</h3>
                  <div className="hp-line">
                    <span>Employee</span>
                    <b>{result.self}</b>
                  </div>
                  <div className="hp-line">
                    <span>Offered family</span>
                    <b>{result.family}</b>
                  </div>
                  <p>
                    Assumes a full calendar-year plan. Review partial periods, different plan years
                    and competing offers separately. An affordable minimum-value offer can block
                    premium credits even when declined.
                  </p>
                  {c.decision === "yes" && (
                    <p>
                      Keep the Marketplace decision and offer information you supplied. Ask about
                      the affordability safe harbor.
                    </p>
                  )}
                  {c.subsidized !== "no" && (
                    <p>
                      For Form 7206, months eligible for subsidized employer coverage, including
                      through a spouse, generally cannot count toward the self-employed deduction.
                    </p>
                  )}
                </div>
              </>
            )}
            {c.kind === "marketplace" && (
              <>
                <div className="hp-divider" />
                <h3>Monthly premium credit review</h3>
                <p>
                  Use the current Form 1095-A amounts for each month in this period. Replace
                  corrected amounts in place. Enter allowed credit only from a separately reviewed
                  calculation.
                </p>
                <div className="hp-grid">
                  {input("premium", "A · Enrollment premium")}
                  {input("benchmark", "B · Silver benchmark")}
                  {input("advance", "C · Advance credit")}
                  {input("allowed", "Reviewed allowed credit")}
                </div>
                <div className="hp-line">
                  <span>Advance less allowed · period</span>
                  <b>{usd(result.excess)}</b>
                </div>
                {result.review && <p className="hp-warn">{result.review}</p>}
                {(!c.premium || !c.benchmark || !c.advance) && (
                  <small>
                    Check missing columns, applicable benchmark and any shared policy allocation
                    before reconciling.
                  </small>
                )}
              </>
            )}
          </section>
        );
      })}
      <PremiumScenario
        key={policyKey}
        plan={p}
        claimNotice={
          review ? "The tax family includes claims that still need review under Dependents." : null
        }
      />
      <section className="panel hp-help">
        <h2>Marketplace review · manual amounts</h2>
        {totals.review && (
          <p className="hp-warn">Check the flagged coverage before using combined amounts.</p>
        )}
        {totals.count > 0 && (
          <>
            <div className="hp-line">
              <span>Advance credit · enrolled periods</span>
              <b>{usd(totals.advance)}</b>
            </div>
            <div className="hp-line">
              <span>Advance less reviewed credit</span>
              <b>{usd(totals.excess)}</b>
            </div>
            {totals.overlap && (
              <p className="hp-warn">
                Overlapping policies need allocation review. Combined estimates are withheld.
              </p>
            )}
            {!totals.overlap && !totals.review && (
              <p>
                Positive means possible repayment. Negative means possible additional credit. Check
                all months and reconcile on Form 8962.
              </p>
            )}
          </>
        )}
        <p>
          Report income, household and offer changes promptly. For years after 2025, excess advance
          credit has no repayment cap. Check Silver cost sharing and MO HealthNet separately.
        </p>
        <div className="planning-actions">
          <External to={rulesLink}>IRS offer and credit rules</External>
          <External to="https://www.irs.gov/instructions/i7206">Form 7206</External>
          <External to="https://www.healthcare.gov/reporting-changes/">Report a change</External>
          <RouteLink
            route={{ page: "household-plan", year: String(p.year), planSection: "compare" }}
          >
            Compare MO HealthNet limits
          </RouteLink>
          <External to="https://dss.mo.gov/healthcare/apply">Apply for MO HealthNet</External>
          <External to="https://www.medicare.gov/basics/costs/help/medicare-savings-programs">
            Medicare Savings Programs
          </External>
        </div>
      </section>
    </>
  );
}
function Compare({
  p,
  sources,
  rows,
}: {
  p: HouseholdPlan;
  sources: SupportSources;
  rows: ClaimRow[];
}) {
  const [claims, changeClaims] = useState(new Map<string, Dependent["claim"]>());
  const [reset, setReset] = useState(0);
  const [changes, update] = useState(new Map<string, SupportChange>());
  const people = p.people.filter((d) => !d.archived);
  const { plan: alt, cash } = supportTrial(p, claims, changes);
  const changed = claimRows(alt, sources);
  const planReview = needsClaimReview(rows);
  const trialReview = needsClaimReview(changed);
  const claimNotice =
    planReview || trialReview
      ? (planReview && trialReview ? "Both cases" : planReview ? "Plan" : "Trial") +
        " · Tax family estimates include claims that need review. Open the dependent credit comparison for details."
      : null;
  return (
    <section className="panel">
      <div className="planning-heading">
        <h2>Try a change</h2>
        <button
          className="secondary"
          onClick={() => {
            update(new Map());
            changeClaims(new Map());
            setReset(reset + 1);
          }}
        >
          Reset comparison
        </button>
      </div>
      <p>
        The top figures show your plan. Change assumed claims below to see a second estimate.
        Leaving this tab, saving the plan or discarding the draft clears the comparison. Trial
        changes are never saved.
      </p>
      {people.length ? (
        <div className="hp-grid">
          {people.map((d) => (
            <Field key={d.key} label={"Claim " + (d.name || "this person") + "?"}>
              <select
                value={claims.get(d.key) ?? d.claim}
                onChange={(e) =>
                  changeClaims(new Map(claims).set(d.key, e.target.value as Dependent["claim"]))
                }
              >
                {Object.entries(answer).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
          ))}
        </div>
      ) : (
        <p>Add people under Dependents to compare claims.</p>
      )}
      <Summary p={alt} rows={changed} />
      {claimNotice && (
        <p className="hp-warn" role="status">
          {claimNotice}
        </p>
      )}
      <p>
        Missing Marketplace income? Check the filing requirement and modified AGI of each person
        included. A change in household size can affect assistance even when your income stays the
        same.
      </p>
      {people.length > 0 && (
        <SupportChanges
          key={"support-" + reset}
          plan={p}
          trial={alt}
          sources={sources}
          changes={changes}
          update={update}
        />
      )}
      <HealthNetComparison key={"health-" + reset} plan={p} trial={alt} claimNotice={claimNotice} />
      {people.length > 0 && (
        <CreditComparison
          key={reset}
          plan={p}
          trial={alt}
          sources={sources}
          original={rows}
          changed={changed}
        />
      )}
      {p.year === 2026 && people.length > 0 && (
        <PremiumScenario key={"premiums-" + reset} plan={p} trial={alt} claimNotice={claimNotice} />
      )}
      <EarnedCreditScenario key={"eic-" + reset} plan={p} />
      <CashComparison
        key={"cash-" + reset}
        cash={cash}
        hasChanges={[...changes.values()].some((c) => c.scope !== "income")}
      />
    </section>
  );
}
function SavedVersionDetail({ label, value }: { label: string; value: unknown }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="hp-detail" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{label}</summary>
      {open && <pre>{JSON.stringify(value, null, 2)}</pre>}
    </details>
  );
}
function Review({
  p,
  sources,
  state,
}: {
  p: HouseholdPlan;
  sources: SupportSources;
  state: State;
}) {
  const [summaryOpen, setSummaryOpen] = useState(false);
  const body = useMemo(() => {
    if (!summaryOpen) return "";
    const est = householdEstimate(p),
      totals = reconciliation(p);
    return [
      "Household planning estimates · " + p.year + " · Review before filing",
      "Filer AGI " +
        usd(est.agi) +
        " · Marketplace income " +
        usd(est.magi) +
        " · Tax family " +
        (est.size ?? "—"),
      ...p.people
        .filter((d) => !d.archived)
        .flatMap((d, i) => {
          const s = supportEstimate(d, sources);
          return [
            "Person " +
              (i + 1) +
              " · Claim " +
              answer[d.claim] +
              " · Your support " +
              usd(s.household) +
              " of " +
              usd(s.total) +
              " · Net cost " +
              usd(s.net),
            ...dependentReview(p.year, d, sources).map((t) => "  • " + t),
          ];
        }),
      ...p.coverage.map((c, i) => {
        const r = coverageEstimate(c, p);
        return [
          "Coverage " + (i + 1),
          plans[c.kind],
          enrollment[c.status],
          months[c.from] + "–" + months[c.through],
          "Paid " + usd(r.paid),
          ...(c.kind === "employer" ? ["Self " + r.self, "Family " + r.family] : []),
          ...(retainedMarketplaceAmounts(c)
            ? ["Review coverage type and retained Marketplace amounts"]
            : []),
        ].join(" · ");
      }),
      ...(totals.count ? ["Advance less reviewed allowed credit " + usd(totals.excess)] : []),
      ...(totals.review ? [totals.review] : []),
      "Dashes indicate missing information or a separate review. These scenarios do not determine eligibility.",
    ].join("\n");
  }, [summaryOpen, p, sources]);
  const history = useMemo(() => [...planHistory(state, p.year)].reverse(), [state, p.year]);
  return (
    <>
      <details className="panel hp-detail" onToggle={(e) => setSummaryOpen(e.currentTarget.open)}>
        <summary>Preview a summary without names</summary>
        {summaryOpen && (
          <>
            <p>
              Includes sensitive financial figures and review topics from the current plan,
              including unsaved changes. Check the preview before sharing.
            </p>
            <pre>{body}</pre>
            <button
              className="secondary"
              onClick={() => download(body, "planning-review-" + p.year + ".txt", "text/plain")}
            >
              Download this summary
            </button>
          </>
        )}
      </details>
      {history.length > 0 && (
        <details className="panel hp-detail">
          <summary>Saved versions ({history.length})</summary>
          <p>
            Each save keeps a snapshot in the shared household history. These include private
            details and original transaction references.
          </p>
          {history.map(({ version, plan }, i) => (
            <SavedVersionDetail
              key={version}
              label={`Version ${history.length - i} · ${usd(householdEstimate(plan).agi)} AGI · ${plan.people.length} people`}
              value={plan}
            />
          ))}
        </details>
      )}
    </>
  );
}
const sections = [
  ["Income", undefined],
  ["Dependents", "people"],
  ["Coverage", "coverage"],
  ["Compare", "compare"],
] as const;
export function HouseholdPlanner({ state, route, submit, navigate, busy }: Props) {
  const requested = Number(route.year ?? today().slice(0, 4));
  const year: PlanYear = requested === 2027 ? 2027 : 2026;
  const [error, setError] = useState("");
  const [discards, setDiscards] = useState(0);
  const saved = useMemo(() => currentPlan(state, year), [state, year]);
  const { draft, setDraft, save, message } = usePlanDraft("household-plan", state, submit, saved);
  // Pin the plan being split even if this is the first edit. A refresh must
  // never apply an in-progress correction to someone else's newer version.
  const [split, setSplit] = useWorkspaceFormDraft<{
    allocation: Allocation;
    plan: HouseholdPlan;
  } | null>("support-split", () => null);
  const pending = split?.allocation ?? null;
  const sources = useMemo(() => supportSources(state, year), [state, year]);
  const draftYear = draft?.year ?? split?.plan.year;
  function discard() {
    setDiscards((n) => n + 1);
    setDraft(null);
    setSplit(null);
    setError("");
  }
  if (draftYear && draftYear !== requested)
    return (
      <section className="panel">
        <h2>Unsaved changes for {draftYear}</h2>
        <RouteLink
          route={{
            page: "household-plan",
            year: String(draftYear),
            planSection: pending ? "people" : undefined,
          }}
        >
          Return to draft
        </RouteLink>
        <button className="secondary" disabled={busy} onClick={discard}>
          Discard draft
        </button>
      </section>
    );
  if (!getRules(requested))
    return (
      <section className="panel">
        <h2>Planning rules unavailable for {requested}</h2>
        <p>Choose a supported calendar year.</p>
        <div className="planning-actions">
          {Object.keys(planRules).map((y) => (
            <RouteLink key={y} route={{ page: "household-plan", year: y }}>
              {y}
            </RouteLink>
          ))}
        </div>
      </section>
    );
  const p =
    draft ??
    split?.plan ??
    (saved ? { ...saved.plan, beforeVersion: saved.version } : blankPlan(year));
  const stale = p.beforeVersion !== (saved?.version ?? null);
  const edit: Patch<HouseholdPlan> = (patch) => {
    setDraft({ ...p, ...patch });
    setError("");
  };
  async function persist() {
    try {
      validatePlan(state, p);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check the plan fields.");
      return;
    }
    if (await save(p)) {
      setDraft(null);
      setError("");
    }
  }
  const editor = { p, state, edit };
  // Discard restores the same beforeVersion, possibly with different people
  // at the ordinals used by the temporary credit and coverage worksheets.
  const planKey = JSON.stringify([p.beforeVersion, discards]);
  const rows = claimRows(p, sources);
  const links: LinkEditor = {
    sources,
    remaining: availableSupport(p, sources),
    pending,
    stage: (allocation) => setSplit(allocation && { allocation, plan: p }),
  };
  return (
    <div className="planning-page hp">
      <div className="page-heading planning-heading">
        <div>
          <PageTitle page="household-plan">Household planner</PageTitle>
          <p>Federal estimates and Missouri income checks · Calendar year</p>
          <RouteLink route={{ page: "support-forecast" }}>
            Forecast care costs and benefits
          </RouteLink>
          <small>
            Saved history is shared with your workspace. Use aliases and omit identifiers.
          </small>
        </div>
        <Field label="Plan year">
          <select
            value={year}
            disabled={!!draft || !!pending || busy}
            onChange={(e) => navigate({ ...route, year: e.target.value })}
          >
            {Object.keys(planRules).map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
        </Field>
      </div>
      <Summary p={p} rows={rows} />
      <nav className="hp-tabs" aria-label="Household planning">
        {sections.map(([name, section]) => (
          <RouteLink
            key={name}
            navigate={navigate}
            route={{ page: "household-plan", year: String(year), planSection: section }}
            current={route.planSection === section}
          >
            {name}
          </RouteLink>
        ))}
      </nav>
      <fieldset disabled={busy} key={year} className="hp-fields">
        {route.planSection === "people" ? (
          <People {...editor} links={links} editPending={!!draft || !!pending} />
        ) : route.planSection === "coverage" ? (
          <CoveragePage {...editor} planKey={planKey} review={needsClaimReview(rows)} />
        ) : route.planSection === "compare" ? (
          <Compare key={planKey} p={p} sources={sources} rows={rows} />
        ) : (
          <Income {...editor} />
        )}
        <Review p={p} state={state} sources={sources} />
      </fieldset>
      <div className="hp-save">
        <div>
          {stale ? (
            <strong role="alert">
              A newer plan was saved. Review saved versions before discarding your draft.
            </strong>
          ) : pending ? (
            <strong role="status">
              Finish or cancel the split for{" "}
              {p.people.find((d) => d.key === pending.person)?.name || "this person"} before saving.{" "}
              {route.planSection !== "people" && (
                <RouteLink
                  route={{ page: "household-plan", year: String(year), planSection: "people" }}
                >
                  Return to dependents
                </RouteLink>
              )}
            </strong>
          ) : error ? (
            <strong role="alert">{error}</strong>
          ) : (
            <strong role="status">
              {draft
                ? message && message !== "Saved."
                  ? message
                  : "Unsaved · Save before reloading or switching workspaces"
                : saved
                  ? "Saved plan · " + year
                  : "New plan · " + year}
            </strong>
          )}
        </div>
        <div className="planning-actions">
          {(draft || pending) && (
            <button className="text-button" disabled={busy} onClick={discard}>
              Discard draft
            </button>
          )}
          <button
            className="primary"
            disabled={!draft || !!pending || stale || busy}
            onClick={persist}
          >
            Save plan
          </button>
        </div>
      </div>
    </div>
  );
}

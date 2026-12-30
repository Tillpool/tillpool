import { useMemo, useState } from "react";
import { money, parseMoney } from "../shared/domain.js";
import { portfolioData } from "../shared/portfolio.js";
import {
  benefitTotals,
  workspaceData,
  type Benefit,
  type Contribution,
  type Employment,
} from "../shared/workspace.js";
import { PaychecksPanel } from "./paychecks.js";
import { RouteLink } from "./route-link.js";
import type { Route } from "./routes.js";
import { Field, Icon, PageTitle, today } from "./ui.js";
import {
  Add,
  Editor,
  Notice,
  amountField,
  frequencies,
  frequencyLabels,
  notesField,
  options,
  uid,
  useWorkspaceSubmit,
  type PlanningProps,
} from "./planning-ui.js";

type EmploymentProps = PlanningProps & { route: Route; navigate: (route: Route) => void };

export function EmploymentPage(props: EmploymentProps) {
  const { route, navigate, state } = props;
  const data = useMemo(() => workspaceData(state), [state]);
  const paychecks = useMemo(() => portfolioData(state).paychecks, [state]);
  const personId =
    route.person ?? data.people.find((p) => !p.archived)?.id ?? data.people[0]?.id ?? "";
  const selected = data.people.find((p) => p.id === personId);
  const [visitedPeople, setVisitedPeople] = useState([personId]);
  if (selected && !visitedPeople.includes(personId)) setVisitedPeople([...visitedPeople, personId]);
  const currentYear = Number(today().slice(0, 4));
  const year = Number(route.year ?? currentYear);
  const section = route.employmentSection ?? "paychecks";
  const context: Route = {
    page: "employment",
    person: personId || undefined,
    year: String(year),
    employmentSection: route.employmentSection,
  };
  const years = useMemo(
    () =>
      [
        ...new Set([
          year,
          currentYear + 1,
          ...Array.from({ length: 6 }, (_, i) => currentYear - i),
          ...data.benefits.map((b) => b.year),
          ...paychecks.map((p) => Number(p.date.slice(0, 4))),
        ]),
      ].sort((a, b) => b - a),
    [year, currentYear, data.benefits, paychecks],
  );
  return (
    <div className="planning-page employment-page">
      <div className="page-heading">
        <PageTitle page="employment">Employment & benefits</PageTitle>
        <p className="quiet">
          Paychecks, savings and job details for each person in your household.
        </p>
      </div>
      {!data.people.length ? (
        <div className="panel planning-empty">
          <h2>Start with your household</h2>
          <p>Add a person before recording their jobs, paychecks, or benefits.</p>
          <RouteLink className="secondary" route={{ page: "configuration" }} navigate={navigate}>
            <Icon kind="people" /> Manage household people
          </RouteLink>
        </div>
      ) : (
        <>
          <div className="employment-context">
            <Field label="Household person">
              <select
                value={personId}
                disabled={props.busy}
                onChange={(e) => navigate({ ...context, person: e.target.value })}
              >
                {!selected && <option value={personId}>Person unavailable</option>}
                {data.people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.archived ? " (archived)" : ""}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Tracking year">
              <select
                value={year}
                disabled={props.busy}
                onChange={(e) => navigate({ ...context, year: e.target.value })}
              >
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                    {y === currentYear ? " · This year" : ""}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <nav className="employment-nav" aria-label="Employment sections">
            {(
              [
                { id: "paychecks", label: "Paychecks", icon: "income" },
                { id: "benefits", label: "Benefits", icon: "leaf" },
                { id: "jobs", label: "Jobs", icon: "briefcase" },
              ] as const
            ).map((tab) => (
              <RouteLink
                key={tab.id}
                route={{
                  ...context,
                  employmentSection: tab.id === "paychecks" ? undefined : tab.id,
                }}
                navigate={navigate}
                current={section === tab.id}
              >
                <Icon kind={tab.icon} size={18} />
                {tab.label}
              </RouteLink>
            ))}
          </nav>
          {!selected && (
            <p className="panel planning-empty">
              This person is unavailable in this workspace. Choose a household person to continue.
            </p>
          )}
          {/* Keep each person's forms mounted while changing context or sections. */}
          {data.people
            .filter((person) => visitedPeople.includes(person.id))
            .map((person) => (
              <div key={person.id} hidden={person.id !== personId}>
                <EmploymentPerson
                  {...props}
                  data={data}
                  paychecks={paychecks}
                  personId={person.id}
                  year={year}
                  section={section}
                />
              </div>
            ))}
        </>
      )}
    </div>
  );
}

function EmploymentPerson(
  props: EmploymentProps & {
    data: ReturnType<typeof workspaceData>;
    paychecks: ReturnType<typeof portfolioData>["paychecks"];
    personId: string;
    year: number;
    section: "paychecks" | "benefits" | "jobs";
  },
) {
  const { state, busy, data, paychecks, personId, year, section } = props;
  const writer = useWorkspaceSubmit(props);
  const selected = data.people.find((p) => p.id === personId)!;
  const disabled = busy || writer.saving;
  const [job, setJob] = useState<Employment | null>(null);
  const [plan, setPlan] = useState<Benefit | null>(null);
  const [contribution, setContribution] = useState<Contribution | null>(null);
  const openSection = (value: "benefits" | "jobs") =>
    props.navigate({
      page: "employment",
      person: personId,
      year: String(year),
      employmentSection: value,
    });
  return (
    <div className="planning-page">
      <Notice writer={writer} />
      <section className="panel" hidden={section !== "jobs"}>
        <div className="planning-heading">
          <h2 className="section-title">
            <Icon kind="briefcase" size={19} />
            Jobs
          </h2>
          <Add
            disabled={disabled || job !== null}
            onClick={() => {
              writer.reset();
              setJob({
                id: uid(),
                personId,
                employer: "",
                title: "",
                startDate: today(),
                endDate: "",
                annualGross: "0.00",
                frequency: "biweekly",
                notes: "",
              });
            }}
          >
            Add job
          </Add>
        </div>
        <p className="quiet">All employment records for {selected.name}, including ended jobs.</p>
        {job && (
          <Editor
            key={job.id}
            kind="employment"
            initial={job}
            writer={writer}
            busy={busy}
            done={() => setJob(null)}
            title="Employment details"
            fields={[
              { key: "employer", label: "Employer" },
              {
                key: "title",
                label: "Job title",
                optional: true,
                maxLength: 140,
              },
              { key: "startDate", label: "Start date", type: "date" },
              {
                key: "endDate",
                label: "End date",
                type: "date",
                optional: true,
              },
              amountField("annualGross", "Annual gross pay"),
              {
                key: "frequency",
                label: "Pay schedule",
                options: frequencies,
              },
              notesField,
            ]}
          />
        )}
        {!data.employments.some((e) => e.personId === personId) && (
          <p className="planning-empty">No jobs yet. Add an employer and pay schedule here.</p>
        )}
        <ul className="planning-list">
          {data.employments
            .filter((e) => e.personId === personId)
            .map((e) => (
              <li key={e.id}>
                <span>
                  <strong>{e.employer}</strong>
                  <small>
                    {e.title || "Employment"} · {e.startDate} – {e.endDate || "Present"}
                  </small>
                  <small>
                    {money(parseMoney(e.annualGross))} annual gross · {frequencyLabels[e.frequency]}
                  </small>
                </span>
                <button
                  className="secondary small"
                  disabled={disabled || job !== null}
                  onClick={() => {
                    writer.reset();
                    setJob(e);
                  }}
                >
                  Edit job
                  <span className="sr-only"> at {e.employer}</span>
                </button>
              </li>
            ))}
        </ul>
      </section>
      <section className="panel" hidden={section !== "benefits"}>
        <div className="planning-heading">
          <h2 className="section-title">
            <Icon kind="leaf" size={19} />
            Retirement, IRA & HSA plans
          </h2>
          <Add
            disabled={disabled || plan !== null || contribution !== null}
            onClick={() => {
              writer.reset();
              setPlan({
                id: uid(),
                personId,
                employmentId: "",
                name: "",
                kind: "401k",
                year,
                employeeGoal: "0.00",
                combinedLimit: "",
                annualEligiblePay: "0.00",
                matchPercent: "0",
                matchCapPercent: "0",
                notes: "",
              });
            }}
          >
            Add plan
          </Add>
        </div>
        <p className="quiet">
          Track employee savings, employer contributions and progress toward your own goals.
        </p>
        {plan && (
          <Editor
            key={plan.id}
            kind="benefit"
            initial={plan}
            writer={writer}
            busy={busy}
            done={() => setPlan(null)}
            title="Plan & tracking year"
            fields={[
              { key: "name", label: "Account / plan name" },
              {
                key: "kind",
                label: "Plan type",
                options: options(["401k", "403b", "IRA", "HSA", "other"]),
              },
              {
                key: "employmentId",
                label: "Employer (optional)",
                optional: true,
                options: [
                  { value: "", label: "No linked employer" },
                  ...data.employments
                    .filter((e) => e.personId === personId)
                    .map((e) => ({ value: e.id, label: e.employer })),
                ],
              },
              {
                key: "year",
                label: "Tracking year",
                type: "number",
                hint: "After recording contributions, create a new plan to track another year.",
              },
              amountField("employeeGoal", "Employee contribution goal"),
              amountField("combinedLimit", "Your combined limit (optional)", true),
              amountField("annualEligiblePay", "Annual pay eligible for match"),
              {
                key: "matchPercent",
                label: "Employer match rate (%)",
                type: "money",
                hint: "Example: 50 means $0.50 per eligible $1 contributed.",
              },
              {
                key: "matchCapPercent",
                label: "Matched employee contributions up to (% of pay)",
                type: "money",
                hint: "Example: 6 means contributions up to 6% of eligible pay.",
              },
              notesField,
            ]}
          />
        )}
        {contribution && (
          <Editor
            key={contribution.id}
            kind="contribution"
            initial={contribution}
            writer={writer}
            busy={busy}
            done={() => setContribution(null)}
            title={`Contribution · ${data.benefits.find((b) => b.id === contribution.benefitId)?.name ?? "Plan"} · ${data.benefits.find((b) => b.id === contribution.benefitId)?.year ?? ""}`}
            fields={[
              {
                key: "date",
                label: "Contribution date",
                type: "date",
              },
              amountField("employee", "Employee amount"),
              amountField("employer", "Employer amount"),
              notesField,
            ]}
          >
            <p className="quiet">Tracking record only. This does not post a financial entry.</p>
          </Editor>
        )}
        {!data.benefits.some((b) => b.personId === personId && b.year === year) && (
          <p className="planning-empty">No plans for {year}. Add a plan or choose another year.</p>
        )}
        {data.benefits
          .filter((b) => b.personId === personId && b.year === year)
          .map((b) => {
            const totals = benefitTotals(data, b, paychecks),
              combined = totals.employee + totals.employer;
            return (
              <article className="planning-plan" key={b.id}>
                <div className="planning-heading">
                  <h3>
                    {b.name}{" "}
                    <span className="quiet">
                      · {b.kind} · {b.year}
                    </span>
                  </h3>
                  <div className="planning-actions">
                    <button
                      className="secondary small"
                      disabled={disabled || plan !== null || contribution !== null}
                      onClick={() => {
                        writer.reset();
                        setPlan(b);
                      }}
                    >
                      Edit plan
                      <span className="sr-only"> {b.name}</span>
                    </button>
                    <Add
                      disabled={disabled || plan !== null || contribution !== null}
                      onClick={() => {
                        writer.reset();
                        setContribution({
                          id: uid(),
                          benefitId: b.id,
                          date: today().startsWith(String(b.year)) ? today() : `${b.year}-01-01`,
                          employee: "0.00",
                          employer: "0.00",
                          notes: "",
                          voided: false,
                        });
                      }}
                    >
                      Add contribution
                    </Add>
                  </div>
                </div>
                <dl className="planning-totals">
                  <div>
                    <dt>Employee / goal</dt>
                    <dd>
                      {money(totals.employee)} / {money(totals.goal)}
                    </dd>
                  </div>
                  <div>
                    <dt>Employer recorded</dt>
                    <dd>{money(totals.employer)}</dd>
                  </div>
                  <div>
                    <dt>Remaining to employee goal</dt>
                    <dd>
                      {money(totals.goal > totals.employee ? totals.goal - totals.employee : 0n)}
                    </dd>
                  </div>
                </dl>
                <details className="employment-details">
                  <summary>Match estimate & combined limit</summary>
                  <dl className="planning-totals">
                    {" "}
                    <div>
                      <dt>Combined / your limit</dt>
                      <dd>
                        {money(combined)} /{" "}
                        {totals.limit === null ? "Not supplied" : money(totals.limit)}
                      </dd>
                    </div>
                    <div>
                      <dt>Estimated match</dt>
                      <dd>{money(totals.match)}</dd>
                    </div>
                    {totals.limit !== null && (
                      <div>
                        <dt>Remaining under supplied limit</dt>
                        <dd>{money(totals.limit > combined ? totals.limit - combined : 0n)}</dd>
                      </div>
                    )}
                  </dl>
                  <p className="quiet">
                    Goals and combined limits are the amounts you enter. A match estimate is not a
                    promise of employer payment.
                  </p>
                  <p className="quiet">
                    Estimate: min(employee contributions, {b.matchCapPercent}% ×{" "}
                    {money(parseMoney(b.annualEligiblePay))} eligible annual pay) × {b.matchPercent}
                    %. Voided contributions are excluded. Paycheck contributions are included; enter
                    each contribution only once.
                  </p>
                </details>
                {totals.limit !== null && combined > totals.limit && (
                  <p className="planning-note">
                    Recorded combined contributions exceed your supplied limit by{" "}
                    {money(combined - totals.limit)}.
                  </p>
                )}
                {b.notes && <p className="planning-notes">{b.notes}</p>}
                <details className="employment-details">
                  <summary>
                    Manual contribution history (
                    {data.contributions.filter((c) => c.benefitId === b.id).length})
                  </summary>
                  {!data.contributions.some((c) => c.benefitId === b.id) ? (
                    <p className="planning-empty">
                      No separately entered contributions. Contributions from paychecks are included
                      above and can be managed in Paychecks.
                    </p>
                  ) : (
                    <div className="table-scroll">
                      <table className="contributions-table">
                        <caption className="sr-only">Contributions to {b.name}</caption>
                        <thead>
                          <tr>
                            <th>Date</th>
                            <th className="numeric">Employee</th>
                            <th className="numeric">Employer</th>
                            <th>Notes / status</th>
                            <th>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {data.contributions
                            .filter((c) => c.benefitId === b.id)
                            .map((c) => (
                              <tr key={c.id}>
                                <td>{c.date}</td>
                                <td className="numeric">{money(parseMoney(c.employee))}</td>
                                <td className="numeric">{money(parseMoney(c.employer))}</td>
                                <td>
                                  {c.voided ? "Voided" : "Recorded"}
                                  {c.notes && ` · ${c.notes}`}
                                </td>
                                <td>
                                  <div className="planning-actions">
                                    <button
                                      className="secondary small"
                                      disabled={disabled || contribution !== null || c.voided}
                                      onClick={() => {
                                        writer.reset();
                                        setContribution(c);
                                      }}
                                    >
                                      Edit
                                      <span className="sr-only"> contribution on {c.date}</span>
                                    </button>
                                    <button
                                      className="text-button"
                                      disabled={disabled || contribution !== null || c.voided}
                                      onClick={async () => {
                                        if (
                                          (await writer.save("contribution", {
                                            ...c,
                                            voided: true,
                                          })) &&
                                          contribution?.id === c.id
                                        )
                                          setContribution(null);
                                      }}
                                    >
                                      Void
                                      <span className="sr-only"> contribution on {c.date}</span>
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </details>
              </article>
            );
          })}
      </section>

      <div hidden={section !== "paychecks"}>
        <PaychecksPanel
          state={state}
          personId={personId}
          year={year}
          busy={busy}
          submit={props.submit}
          onJobs={() => openSection("jobs")}
          onBenefits={() => openSection("benefits")}
        />
      </div>
    </div>
  );
}

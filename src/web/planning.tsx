import { useToday } from "./use-today.js";
import { RouteLink } from "./route-link.js";
import { PaychecksPanel } from "./paychecks.js";
import { portfolioData } from "../shared/portfolio.js";
import {
  followingOccurrence,
  recurringDebts,
  recurringSchedule,
} from "../shared/planning-finance.js";
import { wealthData } from "../shared/wealth-finance.js";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { decimal, money, parseMoney, type State } from "../shared/domain.js";
import {
  FREQUENCIES,
  workspaceData,
  categoryNames,
  knownPayees,
  benefitTotals,
  type Frequency,
  type WorkspaceCommand,
  type WorkspaceValues,
  type CategoryScope,
  type RecurringPayment,
  type Employment,
  type Benefit,
  type Contribution,
} from "../shared/workspace.js";
import { PageTitle, Field, SuggestedField, Icon, today, type Submission } from "./ui.js";
import { RECURRING_FILTERS, type Route } from "./routes.js";
import { canonical } from "../shared/validation.js";
import { recordVersion } from "./record-version.js";
import "./planning.css";

type Props = {
  state: State;
  busy: boolean;
  submit: (c: Submission) => Promise<boolean>;
};
type Kind = keyof WorkspaceValues;
type Option = { value: string; label: string };
type Input = {
  key: string;
  label: string;
  type?: "date" | "money" | "number" | "textarea";
  optional?: boolean;
  options?: Option[];
  hint?: string;
  maxLength?: number;
  choices?: string[];
};
const options = (values: readonly string[]) => values.map((value) => ({ value, label: value }));
const frequencyLabels: Record<Frequency, string> = {
  weekly: "Weekly",
  biweekly: "Every two weeks",
  semimonthly: "Twice a month (1st and 15th)",
  monthly: "Monthly",
  quarterly: "Every three months",
  yearly: "Yearly",
};
const recurringLabels: Record<RecurringPayment["kind"], string> = {
  subscription: "Subscription",
  insurance: "Insurance",
  utilities: "Utilities",
  income: "Expected income",
  other: "Other bill",
};
const saveLabels: Partial<Record<Kind, string>> = {
  person: "Save person",
  book: "Add business",
  category: "Save category",
  employment: "Save employment details",
  benefit: "Save plan",
  contribution: "Save contribution",
  recurring: "Save recurring item",
};
const frequencies = FREQUENCIES.map((value) => ({ value, label: frequencyLabels[value] }));
const scopes: Record<CategoryScope, string> = {
  "business-expense": "Business expenses",
  "business-income": "Business income",
  "personal-expense": "Personal expenses",
  "household-income": "Household income",
  channel: "Income channels",
};
const uid = () => crypto.randomUUID();

// Keep the complete command on a failed attempt: a retry must have the same identity and payload.
export function useWorkspaceSubmit({ state, submit }: Props) {
  const pending = useRef(new Map<string, WorkspaceCommand>());
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const locked = useRef(false);
  async function save<K extends Kind>(kind: K, value: WorkspaceValues[K]) {
    if (locked.current) return false;
    const key = JSON.stringify({ kind, value });
    const command =
      pending.current.get(key) ??
      ({
        id: uid(),
        expectedRevision: state.revision,
        type: "workspace-change",
        payload: { kind, value },
      } as WorkspaceCommand);
    pending.current.set(key, command);
    locked.current = true;
    setSaving(true);
    setMessage("");
    try {
      const success = await submit({
        ...command,
        expectedRevision: state.revision,
      });
      if (success) {
        pending.current.delete(key);
        setMessage("Saved.");
      } else setMessage("Could not save. Your changes are kept; retry when ready.");
      return success;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save. Retry when ready.");
      return false;
    } finally {
      locked.current = false;
      setSaving(false);
    }
  }
  return {
    save,
    saving,
    message,
    version: (kind: Kind, recordId: string) =>
      recordVersion(state.workspaceChanges, kind, recordId),
    reset: () => {
      pending.current.clear();
      setMessage("");
    },
  };
}
type Writer = ReturnType<typeof useWorkspaceSubmit>;

function Editor<K extends Kind>({
  kind,
  initial,
  fields,
  writer,
  busy,
  done,
  title,
  children,
  onChange,
  stale = false,
  autoFocus = true,
}: {
  kind: K;
  initial: WorkspaceValues[K];
  fields: Input[];
  writer: Writer;
  busy: boolean;
  done: () => void;
  title: string;
  children?: ReactNode;
  onChange?: (value: WorkspaceValues[K]) => void;
  stale?: boolean;
  autoFocus?: boolean;
}) {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!autoFocus) return;
    form.current
      ?.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
        "input, select, textarea",
      )
      ?.focus();
  }, [autoFocus]);
  const [value, setValue] = useState(initial);
  const [originalVersion] = useState(() => writer.version(kind, initial.id));
  const changed = stale || writer.version(kind, initial.id) !== originalVersion;
  return (
    <form
      ref={form}
      className="panel planning-editor"
      onSubmit={async (event) => {
        event.preventDefault();
        if (changed) return;
        if (await writer.save(kind, value)) done();
      }}
    >
      <h3>{title}</h3>
      {changed && (
        <p className="alert error" role="alert">
          This item changed while you were editing. Your draft is still shown. Cancel and reopen the
          item to review its current details.
        </p>
      )}
      <fieldset disabled={busy || writer.saving}>
        <div className="two-col">
          {fields.map((field) => {
            const current = String((value as unknown as Record<string, unknown>)[field.key] ?? "");
            const change = (text: string) => {
              writer.reset();
              const next = {
                ...value,
                [field.key]: field.type === "number" ? Number(text) : text,
              };
              setValue(next);
              onChange?.(next);
            };
            if (field.choices)
              return (
                <SuggestedField
                  key={field.key}
                  label={field.label}
                  value={current}
                  change={change}
                  choices={field.choices}
                  choiceLabel={`Use a saved ${field.label.toLocaleLowerCase()}`}
                  required={!field.optional}
                  maxLength={field.maxLength ?? 300}
                />
              );
            return (
              <Field key={field.key} label={field.label} hint={field.hint}>
                {field.options ? (
                  <select
                    required={!field.optional}
                    value={current}
                    onChange={(e) => change(e.target.value)}
                  >
                    {!field.options.some((o) => o.value === "") && (
                      <option value="">Choose…</option>
                    )}
                    {field.options.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                ) : field.type === "textarea" ? (
                  <textarea
                    rows={3}
                    maxLength={4000}
                    value={current}
                    onChange={(e) => change(e.target.value)}
                  />
                ) : (
                  <input
                    required={!field.optional}
                    type={field.type === "money" ? "text" : (field.type ?? "text")}
                    inputMode={field.type === "money" ? "decimal" : undefined}
                    pattern={field.type === "money" ? "[0-9]+([.][0-9]{1,2})?" : undefined}
                    min={field.type === "number" ? 1900 : undefined}
                    max={field.type === "number" ? 9999 : undefined}
                    maxLength={field.maxLength ?? 300}
                    value={current}
                    onChange={(e) => change(e.target.value)}
                  />
                )}
              </Field>
            );
          })}
        </div>
        {children}
        <div className="form-footer">
          <button
            type="button"
            className="secondary"
            onClick={() => {
              writer.reset();
              done();
            }}
          >
            Cancel
          </button>
          <button className="primary" type="submit" disabled={changed}>
            <Icon kind="check" />
            {writer.saving ? "Saving…" : (saveLabels[kind] ?? "Save changes")}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
function Add({
  children,
  onClick,
  disabled,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled: boolean;
}) {
  return (
    <button type="button" className="secondary" disabled={disabled} onClick={onClick}>
      <Icon kind="plus" size={16} />
      {children}
    </button>
  );
}
function Notice({ writer }: { writer: Writer }) {
  return (
    <p className="planning-message" role="status" aria-live="polite">
      {writer.message}
    </p>
  );
}
const notes: Input = {
  key: "notes",
  label: "Notes",
  type: "textarea",
  optional: true,
};
const amountField = (key: string, label: string, optional = false): Input => ({
  key,
  label,
  type: "money",
  optional,
  hint: "USD · enter dollars and cents",
});

export function ConfigurationPage(props: Props) {
  const { state, busy } = props,
    data = workspaceData(state),
    writer = useWorkspaceSubmit(props);
  const disabled = busy || writer.saving;
  const [person, setPerson] = useState<WorkspaceValues["person"] | null>(null);
  const [category, setCategory] = useState<WorkspaceValues["category"] | null>(null);
  const [book, setBook] = useState<WorkspaceValues["book"] | null>(null);
  const [categoryScope, setCategoryScope] = useState<CategoryScope>(
    state.books.some((b) => b.kind === "business") ? "business-expense" : "personal-expense",
  );
  const [categorySearch, setCategorySearch] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const scopedCategories = data.categories.filter((c) => c.scope === categoryScope);
  const visibleCategories = scopedCategories.filter(
    (c) =>
      (showArchived || !c.archived) &&
      c.name.toLocaleLowerCase().includes(categorySearch.trim().toLocaleLowerCase()),
  );
  return (
    <div className="planning-page">
      <div className="page-heading">
        <PageTitle page="configuration">Workspace</PageTitle>
        <p className="quiet">Organize your household, books, and entry categories.</p>
        <RouteLink route={{ page: "household-plan", planSection: "people" }}>
          Plan support for children and adults
        </RouteLink>
      </div>
      <Notice writer={writer} />
      <section className="panel">
        <div className="planning-heading">
          <h2 className="section-title">
            <Icon kind="people" size={19} />
            Household people
          </h2>
          <Add
            disabled={disabled}
            onClick={() => {
              writer.reset();
              setPerson({ id: uid(), name: "", archived: false });
            }}
          >
            Add person
          </Add>
        </div>
        {person && (
          <Editor
            key={person.id}
            kind="person"
            initial={person}
            fields={[{ key: "name", label: "Person name" }]}
            writer={writer}
            busy={busy}
            done={() => setPerson(null)}
            title="Household person"
          />
        )}
        {!data.people.length && (
          <p className="planning-empty">
            Add household members to organize jobs, benefits, and recurring payments.
          </p>
        )}
        <ul className="planning-list">
          {data.people.map((p) => (
            <li key={p.id}>
              <span>
                <strong>{p.name}</strong>
                {p.archived && <small>Archived</small>}
              </span>
              <div className="planning-actions">
                <button
                  className="secondary small"
                  disabled={disabled}
                  onClick={() => {
                    writer.reset();
                    setPerson(p);
                  }}
                >
                  Rename<span className="sr-only"> {p.name}</span>
                </button>
                <button
                  className="secondary small"
                  disabled={disabled}
                  onClick={() => void writer.save("person", { ...p, archived: !p.archived })}
                >
                  {p.archived ? "Restore" : "Archive"}
                  <span className="sr-only"> {p.name}</span>
                </button>
              </div>
            </li>
          ))}
        </ul>
      </section>
      <section className="panel">
        <div className="planning-heading">
          <h2 className="section-title">
            <Icon kind="briefcase" size={19} />
            Books
          </h2>
          <Add
            disabled={disabled}
            onClick={() => {
              writer.reset();
              setBook({
                id: `business-${uid().slice(0, 8)}`,
                name: "",
                owner: "",
              });
            }}
          >
            Add business
          </Add>
        </div>
        {book && (
          <Editor
            key={book.id}
            kind="book"
            initial={book}
            fields={[
              { key: "name", label: "Business name" },
              { key: "owner", label: "Business owner" },
            ]}
            writer={writer}
            busy={busy}
            done={() => setBook(null)}
            title="Additional business"
          />
        )}
        <ul className="planning-list">
          {state.books.map((b) => (
            <li key={b.id}>
              <span>
                <strong>{b.name}</strong>
                <small>{b.kind === "household" ? "Household" : `Business · ${b.owner}`}</small>
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section className="panel">
        <div className="planning-heading">
          <h2 className="section-title">
            <Icon kind="folder" size={19} />
            Categories & channels
          </h2>
          <Add
            disabled={disabled}
            onClick={() => {
              writer.reset();
              setCategorySearch("");
              setCategory({
                id: uid(),
                name: "",
                scope: categoryScope,
                archived: false,
              });
            }}
          >
            Add category
          </Add>
        </div>
        <p className="quiet">
          Archive a category to hide it from new entries. Existing records retain their category.
        </p>
        {category && (
          <Editor
            key={category.id}
            kind="category"
            initial={category}
            fields={[{ key: "name", label: "Category name", maxLength: 100 }]}
            writer={writer}
            busy={busy}
            done={() => setCategory(null)}
            title={`New category · ${scopes[categoryScope]}`}
          />
        )}

        <div className="category-browser-controls">
          <Field label="Category group">
            <select
              value={categoryScope}
              disabled={disabled || !!category}
              onChange={(e) => {
                setCategoryScope(e.target.value as CategoryScope);
                setCategorySearch("");
              }}
            >
              {(Object.keys(scopes) as CategoryScope[]).map((scope) => (
                <option key={scope} value={scope}>
                  {scopes[scope]} (
                  {data.categories.filter((c) => c.scope === scope && !c.archived).length})
                </option>
              ))}
            </select>
          </Field>
          <Field label="Search categories">
            <input
              type="search"
              value={categorySearch}
              onChange={(e) => setCategorySearch(e.target.value)}
              placeholder="Find a category in this group…"
            />
          </Field>
          <label className="category-archive-toggle">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
            />
            Show archived
          </label>
        </div>
        <p className="quiet" role="status">
          {visibleCategories.length} shown · {scopedCategories.filter((c) => !c.archived).length}{" "}
          active in {scopes[categoryScope].toLowerCase()}
        </p>
        {categorySearch && (
          <button className="text-button" onClick={() => setCategorySearch("")}>
            Clear category search
          </button>
        )}
        <ul className="planning-list category-browser-list">
          {visibleCategories.map((c) => (
            <li key={`${c.scope}:${c.name}`}>
              <span>
                {c.name}
                {c.archived && <small>Archived</small>}
              </span>
              <button
                className="text-button"
                disabled={
                  disabled ||
                  (!c.archived && scopedCategories.filter((r) => !r.archived).length <= 1)
                }
                onClick={() => void writer.save("category", { ...c, archived: !c.archived })}
              >
                {c.archived ? "Restore" : "Archive"}
                <span className="sr-only"> {c.name}</span>
              </button>
            </li>
          ))}
        </ul>
        {!visibleCategories.length && (
          <p className="planning-empty">
            {categorySearch
              ? "No categories match this search."
              : "No categories to show. Add one or include archived categories."}
          </p>
        )}
      </section>
    </div>
  );
}

type EmploymentProps = Props & { route: Route; navigate: (route: Route) => void };

export function EmploymentPage(props: EmploymentProps) {
  const { route, navigate, state } = props;
  const data = workspaceData(state);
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
  const years = [
    ...new Set([
      year,
      currentYear + 1,
      ...Array.from({ length: 6 }, (_, i) => currentYear - i),
      ...data.benefits.map((b) => b.year),
      ...portfolioData(state).paychecks.map((p) => Number(p.date.slice(0, 4))),
    ]),
  ].sort((a, b) => b - a);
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
                <EmploymentPerson {...props} personId={person.id} year={year} section={section} />
              </div>
            ))}
        </>
      )}
    </div>
  );
}

function EmploymentPerson(
  props: EmploymentProps & {
    personId: string;
    year: number;
    section: "paychecks" | "benefits" | "jobs";
  },
) {
  const { state, busy, personId, year, section } = props;
  const data = workspaceData(state),
    writer = useWorkspaceSubmit(props);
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
              notes,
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
              notes,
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
              notes,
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
            const totals = benefitTotals(data, b, portfolioData(state).paychecks),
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

function recurringScope(value: RecurringPayment): CategoryScope {
  return value.kind === "income"
    ? value.bookId === "household"
      ? "household-income"
      : "business-income"
    : value.bookId === "household"
      ? "personal-expense"
      : "business-expense";
}
export function RecurringEditor({
  initial,
  props,
  writer,
  done,
  bookLocked = false,
}: {
  initial: RecurringPayment;
  bookLocked?: boolean;
  props: Props;
  writer: Writer;
  done: () => void;
}) {
  // Changing book/type remounts the dependent fields with a compatible account and category.
  const [draft, setDraft] = useState(initial);
  const bookSelect = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    bookSelect.current?.focus();
  }, []);
  const { state, busy } = props;
  const data = workspaceData(state);
  const [original] = useState(() => data.recurring.find((r) => r.id === initial.id) ?? null);
  const stale =
    canonical(data.recurring.find((r) => r.id === initial.id) ?? null) !== canonical(original);
  const accounts = state.accounts.filter(
    (a) =>
      a.bookId === draft.bookId &&
      a.paymentType &&
      (draft.kind !== "income" || a.paymentType === "bank"),
  );
  const categories = categoryNames(state, recurringScope(draft));
  if (
    initial.category &&
    recurringScope(initial) === recurringScope(draft) &&
    !categories.includes(initial.category)
  )
    categories.push(initial.category);
  function context(bookId: string, kind: RecurringPayment["kind"]) {
    writer.reset();
    const next = { ...draft, bookId, kind };
    setDraft({
      ...next,
      category: categoryNames(state, recurringScope(next))[0] ?? "",
      accountId:
        state.accounts.find(
          (a) =>
            a.bookId === bookId && a.paymentType && (kind !== "income" || a.paymentType === "bank"),
        )?.id ?? "",
    });
  }
  const payees = useMemo(() => knownPayees(state), [state]);
  return (
    <div className="planning-recurring-editor">
      <div className="two-col">
        <Field label="Book">
          <select
            ref={bookSelect}
            value={draft.bookId}
            disabled={busy || writer.saving || bookLocked}
            onChange={(e) => context(e.target.value, draft.kind)}
          >
            {state.books.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Recurring item type">
          <select
            value={draft.kind}
            disabled={busy || writer.saving}
            onChange={(e) => context(draft.bookId, e.target.value as RecurringPayment["kind"])}
          >
            {options(["subscription", "insurance", "utilities", "income", "other"]).map((o) => (
              <option key={o.value} value={o.value}>
                {recurringLabels[o.value as RecurringPayment["kind"]]}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Editor
        key={`${draft.id}:${draft.bookId}:${draft.kind}`}
        kind="recurring"
        initial={draft}
        onChange={setDraft}
        writer={writer}
        busy={busy}
        done={done}
        title="Recurring item"
        stale={stale}
        autoFocus={false}
        fields={[
          { key: "name", label: "Name" },
          {
            key: "payee",
            label: draft.kind === "income" ? "Payer" : "Payee",
            choices: payees,
          },
          amountField("amount", "Amount"),
          { key: "frequency", label: "Frequency", options: frequencies },
          { key: "nextDate", label: "Next date", type: "date" },
          { key: "category", label: "Category", options: options(categories) },
          {
            key: "accountId",
            label: "Payment account",
            options: accounts.map((a) => ({ value: a.id, label: a.name })),
          },
          {
            key: "personId",
            label: "Household person (optional)",
            optional: true,
            options: [
              { value: "", label: "No person selected" },
              ...data.people.map((p) => ({
                value: p.id,
                label: `${p.name}${p.archived ? " (archived)" : ""}`,
              })),
            ],
          },
          {
            key: "status",
            label: "Status",
            options: [
              { value: "active", label: "Active" },
              { value: "paused", label: "Paused" },
              { value: "cancelled", label: "Cancelled" },
            ],
          },
          notes,
        ]}
      >
        {!accounts.length && (
          <p className="planning-note">
            Add a {draft.kind === "income" ? "bank " : "payment "}account in this book before saving
            this recurring item.
          </p>
        )}
        <p className="quiet">
          Saving a recurring item does not record a payment. Prepare and review each entry
          separately.
        </p>
      </Editor>
    </div>
  );
}

export function RecurringPage(
  props: Props & {
    onRecord?: (r: RecurringPayment) => void;
    route: Route;
    navigate: (route: Route) => void;
  },
) {
  const { state, busy, onRecord } = props,
    data = workspaceData(state),
    writer = useWorkspaceSubmit(props);
  const [edit, setEdit] = useState<RecurringPayment | null>(null);
  const schedule = useMemo(() => recurringSchedule(state), [state]);
  const selected = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (!props.route.record) return;
    const frame = requestAnimationFrame(() => {
      selected.current?.focus({ preventScroll: true });
      selected.current?.scrollIntoView({ block: "center" });
    });
    return () => cancelAnimationFrame(frame);
  }, [props.route.record, props.route.book]);
  const debts = useMemo(() => wealthData(state).debts, [state]);
  const [query, setQuery] = useState("");
  const book = props.route.book === "all" ? "" : (props.route.book ?? "");
  const unavailable = !!book && !state.books.some((b) => b.id === book);
  const asOf = useToday();
  const status = RECURRING_FILTERS.find((value) => value === props.route.filter) ?? "all";
  const setBook = (value: string) =>
    props.navigate({ ...props.route, book: value || undefined, record: undefined });
  const setStatus = (value: string) =>
    props.navigate({
      ...props.route,
      filter: RECURRING_FILTERS.find((v) => v === value),
      record: undefined,
    });
  const visible = data.recurring
    .filter(
      (r) =>
        (!book || r.bookId === book) &&
        [r.name, r.payee, r.category, data.people.find((p) => p.id === r.personId)?.name ?? ""]
          .join(" ")
          .toLocaleLowerCase()
          .includes(query.trim().toLocaleLowerCase()),
    )
    .map((r) => {
      const { matched, unmatched, due, advanceOnly } = schedule.review(r, asOf);
      const date = r.status === "active" ? (unmatched ?? r.nextDate) : r.nextDate;
      const loans = state.accounts.some((a) => a.id === r.accountId && a.paymentType === "bank")
        ? recurringDebts(r, debts)
        : [];
      return {
        r,
        matched,
        date,
        due,
        advanceOnly,
        amount: schedule.expected(r, date),
        advanceTo: matched ? unmatched : followingOccurrence(r, r.nextDate),
        loan: loans.length
          ? ({
              page: "wealth",
              wealthSection: "debts",
              record: loans.length === 1 ? loans[0]?.id : undefined,
            } satisfies Route)
          : undefined,
        tracking: {
          page: "recurring-tracking",
          book: r.bookId,
          record: r.id,
          from: r.nextDate.slice(0, 7) + "-01",
        } satisfies Route,
      };
    })
    .filter(
      ({ r, due, advanceOnly }) =>
        status === "all" ||
        (status === "due" ? !!due : status === "advance" ? advanceOnly : r.status === status),
    )
    .sort(
      (a, b) =>
        Number(b.r.status === "active") - Number(a.r.status === "active") ||
        a.date.localeCompare(b.date) ||
        a.r.name.localeCompare(b.r.name),
    );
  const disabled = busy || writer.saving;
  function add() {
    if (edit || unavailable) return;
    writer.reset();
    const bookId = state.books.find((b) => b.id === book)?.id ?? state.books[0]?.id ?? "household";
    setEdit({
      id: uid(),
      bookId,
      personId: "",
      name: "",
      payee: "",
      amount: "",
      frequency: "monthly",
      nextDate: today(),
      category:
        categoryNames(state, bookId === "household" ? "personal-expense" : "business-expense")[0] ??
        "",
      accountId: state.accounts.find((a) => a.bookId === bookId && a.paymentType)?.id ?? "",
      kind: "subscription",
      status: "active",
      notes: "",
    });
  }
  return (
    <div className="planning-page">
      <div className="page-heading planning-heading">
        <div>
          <PageTitle page="recurring">Recurring payments</PageTitle>
          <button
            className="secondary"
            disabled={disabled || edit !== null}
            onClick={() => props.navigate({ page: "recurring-tracking", book: book || undefined })}
          >
            <Icon kind="repeat" />
            Match payments & renewal dates
          </button>
          <p className="quiet">Plan subscriptions, bills, and expected income.</p>
        </div>
        <Add disabled={disabled || edit !== null || unavailable} onClick={add}>
          Add recurring item
        </Add>
      </div>
      <p className="planning-note">
        Record each payment or deposit once. Match it to the due date, then advance the schedule.
        For loan payments, choose Other bill and use the lender or debt name as the payee.
      </p>
      <Notice writer={writer} />
      {props.route.record &&
        !unavailable &&
        !data.recurring.some(
          (r) => r.id === props.route.record && (!book || r.bookId === book),
        ) && (
          <p className="alert" role="alert">
            The linked recurring item is unavailable in this book.
          </p>
        )}
      {unavailable && (
        <p className="alert" role="alert">
          The book in this link is unavailable. Choose a book below before adding a recurring item.
        </p>
      )}
      {edit && (
        <p className="quiet">
          Finish or cancel the current edit before adding or editing another recurring item or
          preparing a payment.
        </p>
      )}
      {edit && (
        <RecurringEditor
          key={edit.id}
          initial={edit}
          props={props}
          writer={writer}
          done={() => setEdit(null)}
        />
      )}
      {!data.recurring.length && !unavailable ? (
        <section className="panel planning-empty">
          <h2>Keep regular bills in one place</h2>
          <p>
            Add a regular bill or expected deposit to keep its details ready for the next
            occurrence.
          </p>
        </section>
      ) : (
        <section className="panel">
          <h2 className="section-title">
            <Icon kind="calendar" size={19} />
            Regular bills & income
          </h2>
          <div className="recurring-filters">
            <Field label="Search recurring items">
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Name, payee, category or person"
              />
            </Field>
            <Field label="Book">
              <select value={book} onChange={(e) => setBook(e.target.value)}>
                <option value="">All books</option>
                {book && !state.books.some((b) => b.id === book) && (
                  <option value={book}>Unavailable book</option>
                )}
                {state.books.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Show recurring items">
              <select value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="all">All items</option>
                <option value="due">Due now</option>
                <option value="advance">Matched schedules to review</option>
                <option value="active">Active</option>
                <option value="paused">Paused</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </Field>
          </div>
          <div className="recurring-results">
            <p role="status">
              {visible.length} of {data.recurring.length}{" "}
              {data.recurring.length === 1 ? "item" : "items"} · Active items first, then next date
            </p>
            {(query || book || status !== "all") && (
              <button
                className="text-button"
                onClick={() => {
                  setQuery("");
                  props.navigate({ page: "recurring" });
                }}
              >
                Clear filters
              </button>
            )}
          </div>
          <ul className="recurring-list" aria-label="Recurring items">
            {visible.map(({ r, matched, loan, tracking, date, due, amount, advanceTo }) => (
              <li
                className="recurring-item"
                key={r.id}
                ref={r.id === props.route.record ? selected : undefined}
                tabIndex={r.id === props.route.record ? -1 : undefined}
              >
                <div className="recurring-item-heading">
                  <h3>{r.name}</h3>
                  <span className={`recurring-status status-${r.status}`}>
                    {r.status === "active"
                      ? "Active"
                      : r.status === "paused"
                        ? "Paused"
                        : "Cancelled"}
                  </span>
                </div>
                <p className="recurring-description">
                  {recurringLabels[r.kind]} · {r.payee} · {r.category}
                  {r.personId && ` · ${data.people.find((p) => p.id === r.personId)?.name ?? ""}`}
                </p>
                <dl className="recurring-details">
                  <div>
                    <dt>{r.kind === "income" ? "Expected income" : "Payment"}</dt>
                    <dd>
                      <span className="recurring-amount">{money(amount)}</span>
                      {amount !== parseMoney(r.amount) && (
                        <small>Template amount {money(parseMoney(r.amount))}</small>
                      )}
                      <small>{frequencyLabels[r.frequency]}</small>
                    </dd>
                  </div>
                  <div>
                    <dt>{matched && date !== r.nextDate ? "Next unmatched" : "Next date"}</dt>
                    <dd>
                      <time dateTime={date}>{date}</time>
                      {due && (
                        <small className="due-label">
                          {due === asOf ? "Due today" : "Scheduled date passed"}
                        </small>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Book & account</dt>
                    <dd>
                      {state.books.find((b) => b.id === r.bookId)?.name}
                      <small>{state.accounts.find((a) => a.id === r.accountId)?.name}</small>
                    </dd>
                  </div>
                </dl>
                {matched ? (
                  <p className="planning-note">
                    Due {r.nextDate} · Matched to {matched.description} · {money(matched.cents)}{" "}
                    recorded {matched.date}.{" "}
                    {r.status === "active" &&
                      advanceTo &&
                      "Advance the next date under Schedule & status."}
                  </p>
                ) : (
                  loan && (
                    <p className="planning-note">
                      For a loan installment, record principal, interest and fees in{" "}
                      <RouteLink route={loan} disabled={disabled || !!edit}>
                        Debts &amp; net worth
                      </RouteLink>
                      . Match that payment here without recording another expense.
                    </p>
                  )
                )}
                {r.notes && <p className="planning-notes recurring-notes">{r.notes}</p>}
                <div className="planning-actions recurring-item-actions">
                  {matched && due && (
                    <button
                      className="primary small"
                      disabled={disabled || !!edit}
                      onClick={() => props.navigate({ ...tracking, from: due.slice(0, 7) + "-01" })}
                    >
                      Match payment for {due}
                      <span className="sr-only"> · {r.name}</span>
                    </button>
                  )}
                  {(r.status === "active" || matched) && (
                    <button
                      className={(matched ? !due : loan) ? "primary small" : "secondary small"}
                      disabled={disabled || edit !== null}
                      onClick={() => props.navigate(tracking)}
                    >
                      {matched ? "Review match" : "Match payment"}
                      <span className="sr-only">
                        {" "}
                        for {r.name} due {r.nextDate}
                      </span>
                    </button>
                  )}
                  {!matched && (
                    <button
                      className={loan ? "secondary small" : "primary small"}
                      disabled={disabled || edit !== null || r.status !== "active" || !onRecord}
                      title={
                        !onRecord ? "Entry preparation is unavailable in this view" : undefined
                      }
                      onClick={() => onRecord?.({ ...r, amount: decimal(amount) })}
                    >
                      <Icon kind={r.kind === "income" ? "income" : "expense"} size={16} />
                      Prepare {r.kind === "income" ? "income" : "expense"}
                      <span className="sr-only"> for {r.name}</span>
                    </button>
                  )}
                  <button
                    className="secondary small"
                    disabled={disabled || edit !== null}
                    onClick={() => {
                      writer.reset();
                      setEdit(r);
                    }}
                  >
                    <Icon kind="edit" size={16} />
                    Edit<span className="sr-only"> {r.name}</span>
                  </button>
                  <details className="recurring-more">
                    <summary>
                      Schedule & status<span className="sr-only"> for {r.name}</span>
                    </summary>
                    {advanceTo ? (
                      <button
                        className="secondary small"
                        disabled={disabled || edit?.id === r.id || r.status !== "active"}
                        title="Advance the schedule without recording a payment"
                        onClick={() =>
                          void writer.save("recurring", {
                            ...r,
                            nextDate: advanceTo,
                          })
                        }
                      >
                        Advance to {advanceTo}
                        <span className="sr-only"> for {r.name}</span>
                      </button>
                    ) : (
                      <p>No later scheduled date is supported. Edit or pause this schedule.</p>
                    )}
                    <button
                      className="text-button"
                      disabled={disabled || edit?.id === r.id || r.status === "cancelled"}
                      onClick={() =>
                        void writer.save("recurring", {
                          ...r,
                          status: r.status === "paused" ? "active" : "paused",
                        })
                      }
                    >
                      {r.status === "paused" ? "Resume" : "Pause"}
                      <span className="sr-only"> {r.name}</span>
                    </button>
                    <button
                      className="text-button"
                      disabled={disabled || edit?.id === r.id || r.status === "cancelled"}
                      onClick={() =>
                        void writer.save("recurring", {
                          ...r,
                          status: "cancelled",
                        })
                      }
                    >
                      Cancel recurring item
                      <span className="sr-only"> {r.name}</span>
                    </button>
                  </details>
                </div>
                {edit?.id === r.id && (
                  <p className="quiet">
                    Finish or cancel editing above before changing this item’s schedule or status.
                  </p>
                )}
              </li>
            ))}
          </ul>
          {!visible.length && (
            <div className="planning-empty">
              <h3>No matching recurring items</h3>
              <p>Try another name, book, or status, or clear the filters to see everything.</p>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

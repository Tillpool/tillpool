import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { State } from "../shared/domain.js";
import type { FinanceCommand } from "../shared/finance-types.js";
import { decimal, money, parseMoney } from "../shared/money.js";
import {
  actualIncome,
  budgetMonths,
  planningRows,
  planningVersion,
  recurringCandidates,
  recurringDueDates,
  recurringExpected,
  recurringMatches,
  spreadAnnual,
  type CategoryBudget,
  type AnnualFunding,
  type IncomeSmoothing,
  type RecurringMetadata,
  type PlanningKind,
  type RecurringLink,
} from "../shared/planning-finance.js";
import { transactionCategories, transactionRecords } from "../shared/transactions.js";
import { canonical } from "../shared/validation.js";
import { categoryNames, workspaceData, type RecurringPayment } from "../shared/workspace.js";
import { wealthData, type DebtPayment } from "../shared/wealth-finance.js";
import { PageTitle, Field, Icon, SuggestedField, today, type Submission } from "./ui.js";
import type { Route } from "./routes.js";
import { RouteLink } from "./route-link.js";
import { budgetRolloverLabels } from "./budget-labels.js";
import "./planning.css";
import "./planning-finance.css";

type Props = {
  state: State;
  busy: boolean;
  submit: (c: Submission) => Promise<boolean>;
  navigate: (r: Route) => void;
  route: Route;
};
type Definition = CategoryBudget | AnnualFunding | IncomeSmoothing | RecurringMetadata;
type EditorState = {
  kind: Exclude<PlanningKind, "recurring-link">;
  value: Definition;
  context?: Route;
};
const editorSection = (kind: EditorState["kind"]): Route["budgetSection"] =>
  kind === "annual-funding" ? "annual" : kind === "income-smoothing" ? "income" : undefined;
const monthNames = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const uid = () => crypto.randomUUID();
function useWriter({ state, submit }: Props) {
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const pending = useRef(new Map<string, FinanceCommand>());
  const lock = useRef(false);
  async function save(kind: PlanningKind, value: object) {
    if (lock.current) return false;
    lock.current = true;
    setSaving(true);
    setMessage("");
    const payload = { kind, value: value as Record<string, unknown> },
      key = canonical(payload);
    const command = pending.current.get(key) ?? {
      id: uid(),
      expectedRevision: state.revision,
      type: "finance-change" as const,
      payload,
    };
    pending.current.set(key, command);
    try {
      const ok = await submit({ ...command, expectedRevision: state.revision });
      if (ok) {
        pending.current.delete(key);
        setMessage("Saved.");
      } else setMessage("Could not save. Your draft is kept; review and retry.");
      return ok;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save. Your draft is kept.");
      return false;
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }
  return { save, message, saving, error: setMessage };
}
export { useWriter as usePlanningSubmit };
type Writer = ReturnType<typeof useWriter>;
function BookSelect({
  state,
  value,
  change,
}: {
  state: State;
  value: string;
  change: (v: string) => void;
}) {
  return (
    <Field label="Book">
      <select value={value} onChange={(e) => change(e.target.value)}>
        {!state.books.some((b) => b.id === value) && (
          <option value={value}>Unavailable book</option>
        )}
        {state.books.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
      </select>
    </Field>
  );
}
function Message({ writer }: { writer: Writer }) {
  return (
    <p role="status" aria-live="polite" className="planning-message">
      {writer.message === "Saved." ? "" : writer.message}
    </p>
  );
}
function version(state: State, editor: EditorState) {
  return canonical([
    planningVersion(state, editor.kind, editor.value.id),
    editor.kind === "recurring-metadata"
      ? workspaceData(state).recurring.find((r) => r.id === editor.value.id)
      : null,
  ]);
}
const editorTitles = {
  "category-budget": "Category budget",
  "annual-funding": "Annual bill plan",
  "income-smoothing": "Income target",
  "recurring-metadata": "Renewal and expected amount",
};
export function DefinitionEditor({
  state,
  editor,
  writer,
  busy,
  done,
  visible = true,
  prefilled = false,
  bookLocked = false,
}: {
  state: State;
  editor: EditorState;
  writer: Writer;
  busy: boolean;
  done: () => void;
  visible?: boolean;
  prefilled?: boolean;
  bookLocked?: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (visible) {
      heading.current?.scrollIntoView({ block: "start" });
      heading.current?.focus({ preventScroll: true });
    }
  }, [visible]);
  const [baseline] = useState(() => version(state, editor));
  const isNew = planningVersion(state, editor.kind, editor.value.id) === null;
  const [value, setValue] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      Object.entries(editor.value)
        .filter(([key]) => key !== "months")
        .map(([key, v]) => [
          key,
          isNew && !prefilled && ["monthlyCents", "annualCents"].includes(key)
            ? ""
            : key.endsWith("Cents") && v !== null
              ? decimal(String(v))
              : v === null
                ? ""
                : String(v),
        ]),
    ),
  );
  const [months, setMonths] = useState(() =>
    "months" in editor.value ? editor.value.months.map(decimal) : [],
  );
  const stale = baseline !== version(state, editor);
  const put = (key: string, v: string) => setValue((old) => ({ ...old, [key]: v }));
  function input(key: string, label: string, type = "text", hint?: string, required = true) {
    return (
      <Field label={label} hint={hint}>
        <input
          type={type}
          value={value[key] ?? ""}
          onChange={(e) => put(key, e.target.value)}
          required={required}
          maxLength={type === "text" ? 140 : undefined}
          inputMode={key.endsWith("Cents") ? "decimal" : undefined}
        />
      </Field>
    );
  }
  function convert(): object {
    const common = { id: editor.value.id, notes: value.notes ?? "" };
    if (editor.kind === "recurring-metadata")
      return {
        ...common,
        renewalDate: value.renewalDate,
        cancelBy: value.cancelBy,
        expectedCents: value.expectedCents ? parseMoney(value.expectedCents).toString() : null,
      };
    const base = { ...common, bookId: value.bookId, archived: value.archived === "true" };
    if (editor.kind === "annual-funding")
      return {
        ...base,
        name: value.name,
        year: Number(value.year),
        annualCents: parseMoney(value.annualCents!).toString(),
        months: months.map((n) => parseMoney(n).toString()),
      };
    const target = {
      ...base,
      startMonth: value.startMonth,
      monthlyCents: parseMoney(value.monthlyCents!).toString(),
    };
    return editor.kind === "category-budget"
      ? { ...target, category: value.category, rollover: value.rollover }
      : { ...target, bufferCents: parseMoney(value.bufferCents!).toString() };
  }
  const budgetBook = state.books.find((b) => b.id === value.bookId);
  const categories = useMemo(
    () =>
      editor.kind !== "category-budget"
        ? []
        : [
            ...new Set([
              ...categoryNames(
                state,
                budgetBook?.kind === "business" ? "business-expense" : "personal-expense",
                true,
              ),
              ...transactionRecords(state).flatMap((r) => transactionCategories(r, value.bookId)),
            ]),
          ],
    [editor.kind, state, budgetBook?.kind, value.bookId],
  );
  let allocation: { total: bigint; difference: bigint } | null = null;
  if (editor.kind === "annual-funding") {
    try {
      const total = months.reduce((n, v) => n + parseMoney(v), 0n);
      allocation = { total, difference: parseMoney(value.annualCents!) - total };
    } catch {
      /* Incomplete amounts stay editable. */
    }
  }
  return (
    <form
      hidden={!visible}
      className="panel planning-editor"
      onSubmit={async (e) => {
        e.preventDefault();
        if (stale) return;
        try {
          if (await writer.save(editor.kind, convert())) done();
        } catch (error) {
          writer.error(error instanceof Error ? error.message : "Review the amounts.");
        }
      }}
    >
      <h2 ref={heading} tabIndex={-1}>
        {editorTitles[editor.kind]}
      </h2>
      {"bookId" in editor.value && (
        <p className="quiet">For {state.books.find((b) => b.id === value.bookId)?.name}</p>
      )}
      {stale && (
        <p className="alert error" role="alert">
          This definition changed while you were editing. Your draft is kept. Cancel and reopen to
          review the saved version.
        </p>
      )}
      <fieldset disabled={busy || writer.saving}>
        <div className="two-col">
          {editor.kind !== "recurring-metadata" && !bookLocked && (
            <BookSelect state={state} value={value.bookId!} change={(v) => put("bookId", v)} />
          )}
          {editor.kind === "category-budget" && (
            <>
              <SuggestedField
                label="Expense category"
                value={value.category ?? ""}
                change={(v) => put("category", v)}
                choices={categories}
                choiceLabel="Choose an expense category"
              />
              {input("startMonth", "Start month", "month")}
              {input("monthlyCents", "Monthly target (USD)")}
              <Field label="Rollover policy">
                <select value={value.rollover} onChange={(e) => put("rollover", e.target.value)}>
                  {Object.entries(budgetRolloverLabels).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </Field>
            </>
          )}
          {editor.kind === "annual-funding" && (
            <>
              {input("name", "Funding purpose")}
              {input("year", "Year", "number")}
              {input("annualCents", "Annual target (USD)")}
              <div className="planning-actions">
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    try {
                      setMonths(
                        spreadAnnual(parseMoney(value.annualCents!).toString()).map(decimal),
                      );
                    } catch (error) {
                      writer.error(
                        error instanceof Error ? error.message : "Review the annual amount.",
                      );
                    }
                  }}
                >
                  Split evenly across the year
                </button>
              </div>
            </>
          )}
          {editor.kind === "income-smoothing" && (
            <>
              {input("startMonth", "Start month", "month")}
              {input("monthlyCents", "Monthly income target (USD)")}
              {input(
                "bufferCents",
                "Desired income buffer (USD)",
                "text",
                "A planning target; this does not reserve or transfer cash.",
              )}
            </>
          )}
          {editor.kind === "recurring-metadata" && (
            <>
              {input("renewalDate", "Renewal date", "date", undefined, false)}
              {input("cancelBy", "Cancel by", "date", undefined, false)}
              {input(
                "expectedCents",
                "Expected amount override (USD)",
                "text",
                "Leave empty to use the template amount. Existing matches keep their original expectation.",
                false,
              )}
            </>
          )}
        </div>
        {editor.kind === "annual-funding" && (
          <>
            <p id="planning-allocation-status" className="planning-allocation" role="status">
              {allocation
                ? allocation.difference === 0n
                  ? `Monthly plan totals ${money(allocation.total)}. It matches the annual target.`
                  : allocation.difference > 0n
                    ? `${money(allocation.difference)} still to distribute. Split evenly or adjust the monthly plan.`
                    : `${money(-allocation.difference)} over the annual target. Adjust the monthly plan or split evenly again.`
                : "Enter a valid annual amount and split evenly, or fill in all twelve months. Use 0 for months with no planned funding."}
            </p>
            <details className="planning-explanation">
              <summary>Customize monthly amounts</summary>
              <p className="quiet">
                Plan when you will set money aside. The twelve months must total the annual target
                exactly.
              </p>
              <div className="funding-months">
                {months.map((n, i) => (
                  <Field key={i} label={`${monthNames[i]} (USD)`}>
                    <input
                      inputMode="decimal"
                      value={n}
                      onChange={(e) =>
                        setMonths((old) => old.map((v, j) => (j === i ? e.target.value : v)))
                      }
                    />
                  </Field>
                ))}
              </div>
            </details>
          </>
        )}
        <Field label="Notes">
          <textarea
            value={value.notes}
            onChange={(e) => put("notes", e.target.value)}
            maxLength={1000}
          />
        </Field>
        {editor.kind !== "recurring-metadata" && (
          <Field label="Plan status">
            <select value={value.archived} onChange={(e) => put("archived", e.target.value)}>
              <option value="false">Active</option>
              <option value="true">Archived</option>
            </select>
          </Field>
        )}
        <div className="form-footer">
          <button
            className="primary"
            aria-describedby={
              editor.kind === "annual-funding" ? "planning-allocation-status" : undefined
            }
            disabled={
              stale ||
              (editor.kind === "annual-funding" && (!allocation || allocation.difference !== 0n))
            }
          >
            Save {editorTitles[editor.kind].toLowerCase()}
          </button>
          <button type="button" className="secondary" onClick={done}>
            Cancel
          </button>
        </div>
      </fieldset>
    </form>
  );
}
function Table({
  headings,
  children,
  payments,
}: {
  headings: string[];
  children: ReactNode;
  payments?: boolean;
}) {
  return (
    <div className={payments ? "table-scroll payment-table" : "table-scroll"}>
      <table className="planning-finance-table">
        <thead>
          <tr>
            {headings.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
function PlanningContext({ state, route, navigate }: Pick<Props, "state" | "route" | "navigate">) {
  const month = route.from?.slice(0, 7) ?? today().slice(0, 7);
  function move(amount: number) {
    const date = new Date(`${month}-01T12:00:00Z`);
    date.setUTCMonth(date.getUTCMonth() + amount);
    navigate({ ...route, from: `${date.toISOString().slice(0, 7)}-01` });
  }
  return (
    <div className="planning-context">
      <BookSelect
        state={state}
        value={route.book ?? "household"}
        change={(book) => navigate({ ...route, book })}
      />
      <Field label={route.page === "recurring-tracking" ? "Due month" : "Month"}>
        <input
          type="month"
          min="1900-01"
          max="9999-12"
          required
          value={month}
          onChange={(e) => {
            if (/^\d{4}-(0[1-9]|1[0-2])$/.test(e.target.value) && e.target.value >= "1900-01")
              navigate({ ...route, from: `${e.target.value}-01` });
          }}
        />
      </Field>
      <div className="planning-month-actions">
        <button
          className="secondary"
          aria-label="Previous month"
          disabled={month === "1900-01"}
          onClick={() => move(-1)}
        >
          <Icon kind="chevron-left" size={18} />
        </button>
        <button
          className="secondary"
          onClick={() => navigate({ ...route, from: `${today().slice(0, 7)}-01` })}
        >
          This month
        </button>
        <button
          className="secondary"
          aria-label="Next month"
          disabled={month === "9999-12"}
          onClick={() => move(1)}
        >
          <Icon kind="chevron-right" size={18} />
        </button>
      </div>
    </div>
  );
}
export function BudgetPage(props: Props) {
  const { state, busy, navigate } = props,
    writer = useWriter(props);
  const book = props.route.book ?? "household";
  const bookValid = state.books.some((b) => b.id === book);
  const month = props.route.from?.slice(0, 7) ?? today().slice(0, 7);
  const section = props.route.budgetSection;
  const context: Route = { page: "budgets", book, from: `${month}-01`, budgetSection: section };
  const [editor, setEditor] = useState<EditorState | null>(null);
  const edit = (value: EditorState) => setEditor({ ...value, context });
  const actionDisabled = busy || writer.saving || !!editor || !bookValid;
  const editorVisible =
    !!editor &&
    editorSection(editor.kind) === section &&
    editor.context?.book === book &&
    editor.context?.from === context.from;
  const [archived, setArchived] = useState(false);
  const budgets = useMemo(
    () =>
      planningRows(state, "category-budget").filter(
        (b) => b.bookId === book && (archived || !b.archived),
      ),
    [state, book, archived],
  );
  const funding = useMemo(
    () =>
      planningRows(state, "annual-funding").filter(
        (f) =>
          f.bookId === book && f.year === Number(month.slice(0, 4)) && (archived || !f.archived),
      ),
    [state, book, month, archived],
  );
  const smoothing = useMemo(
    () =>
      planningRows(state, "income-smoothing").filter(
        (f) => f.bookId === book && (archived || !f.archived),
      ),
    [state, book, archived],
  );
  const records = useMemo(() => transactionRecords(state), [state]);
  const budgetValues = useMemo(
    () => budgetMonths(state, budgets, month, records),
    [state, budgets, month, records],
  );
  const included = budgetValues.filter((v) => v.active && !v.budget.archived);
  const total = (key: "available" | "spent" | "remaining") =>
    included.reduce((n, v) => n + v[key], 0n);
  const over = included.filter((v) => v.remaining < 0n);
  const editButton = (kind: EditorState["kind"], value: Definition) => (
    <button className="secondary" disabled={actionDisabled} onClick={() => edit({ kind, value })}>
      Edit{"archived" in value && value.archived ? " archived plan" : ""}
    </button>
  );
  return (
    <div className="planning-page planning-finance-page">
      <div className="page-heading">
        <PageTitle page="budgets">Budgets & income planning</PageTitle>
        <p>Compare category targets with saved activity in each book.</p>
      </div>
      {!bookValid && (
        <div className="alert planning-book-warning" role="alert">
          <span>The book in this link is unavailable. Choose a book to continue.</span>
          <RouteLink route={{ ...context, book: "household" }} navigate={navigate}>
            Show household plans
          </RouteLink>
        </div>
      )}
      <Message writer={writer} />
      <PlanningContext state={state} route={context} navigate={navigate} />
      <nav className="planning-finance-nav" aria-label="Budget sections">
        {(
          [
            { id: undefined, label: "Category budgets", icon: "budget" },
            { id: "annual", label: "Annual bills", icon: "calendar" },
            { id: "income", label: "Income target", icon: "income" },
          ] as const
        ).map((tab) => (
          <RouteLink
            key={tab.label}
            route={{ ...context, budgetSection: tab.id }}
            navigate={navigate}
            current={section === tab.id}
          >
            <Icon kind={tab.icon} size={18} />
            {tab.label}
          </RouteLink>
        ))}
      </nav>
      {editor && !editorVisible && (
        <p className="planning-draft-notice" role="status">
          Your unfinished {editorTitles[editor.kind].toLowerCase()} is kept for{" "}
          {state.books.find((b) => b.id === editor.context?.book)?.name},{" "}
          {editor.context?.from?.slice(0, 7)}.{" "}
          <RouteLink
            route={{ ...editor.context!, budgetSection: editorSection(editor.kind) }}
            navigate={navigate}
          >
            Return to draft
          </RouteLink>
        </p>
      )}
      {editor && (
        <DefinitionEditor
          key={`${editor.kind}:${editor.value.id}`}
          state={state}
          editor={editor}
          writer={writer}
          busy={busy}
          visible={editorVisible}
          done={() => setEditor(null)}
        />
      )}
      <label className="planning-archive" hidden={!bookValid}>
        <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />
        Include archived plans
      </label>
      <section className="panel" hidden={!bookValid || section !== undefined}>
        <div className="planning-heading">
          <h2>Monthly category budgets</h2>
          <button
            className="primary"
            disabled={actionDisabled}
            onClick={() =>
              edit({
                kind: "category-budget",
                value: {
                  id: uid(),
                  bookId: book,
                  category: "",
                  startMonth: month,
                  monthlyCents: "0",
                  rollover: "none",
                  archived: false,
                  notes: "",
                },
              })
            }
          >
            Add category budget
          </button>
        </div>
        {!!included.length && (
          <>
            <dl className="budget-summary">
              <div>
                <dt>Target + rollover</dt>
                <dd>{money(total("available"))}</dd>
              </div>
              <div>
                <dt>Spent this month</dt>
                <dd>{money(total("spent"))}</dd>
              </div>
              <div>
                <dt>Remaining in budgets</dt>
                <dd className={total("remaining") < 0n ? "planning-negative" : ""}>
                  {money(total("remaining"))}
                </dd>
              </div>
            </dl>
            <p className="quiet">
              Active, started categories only. Available includes rollover; these amounts do not
              reserve cash.
            </p>
            {!!over.length && (
              <p className="planning-negative">
                {over.length} {over.length === 1 ? "category is" : "categories are"} over budget by{" "}
                {money(over.reduce((n, v) => n - v.remaining, 0n))} in total.
              </p>
            )}
          </>
        )}
        <details className="planning-explanation">
          <summary>How spending and rollover work</summary>
          <p>
            Spending uses this book’s share of each expense. Refunds reduce spending when recorded;
            voided sources are excluded. Rollover starts at the plan’s start month. Editing a plan
            recalculates it from that month.
          </p>
        </details>
        {!budgets.length ? (
          <p className="planning-empty">
            No budgets for this book. Add a category and choose how unused funds or overspending
            carry forward.
          </p>
        ) : (
          <Table headings={["Category / policy", "Available", "Spent", "Remaining", "Actions"]}>
            {budgetValues.map((v) => {
              const b = v.budget;
              return (
                <tr key={b.id}>
                  <td>
                    <strong>{b.category}</strong>
                    <small>
                      {b.startMonth} onward · {budgetRolloverLabels[b.rollover]}
                      {b.archived ? " · Archived" : ""}
                      {!v.active ? " · Not started" : ""}
                    </small>
                    {b.notes && (
                      <details className="planning-row-notes">
                        <summary>Notes</summary>
                        <p className="planning-notes">{b.notes}</p>
                      </details>
                    )}
                  </td>
                  <td>
                    {money(v.available)}
                    <small>
                      {money(v.target)} target
                      <br />
                      {money(v.carry)} rollover
                    </small>
                  </td>
                  <td>{money(v.spent)}</td>
                  <td className={v.remaining < 0n ? "planning-negative" : ""}>
                    {money(v.remaining)}
                  </td>
                  <td>
                    <div className="planning-actions">
                      {editButton("category-budget", b)}
                      <button
                        className="secondary"
                        onClick={() =>
                          navigate({
                            page: "transactions",
                            book,
                            category: b.category,
                            type: "expense",
                            activity: "all",
                            from: `${month}-01`,
                            through: monthEnd(month),
                          })
                        }
                      >
                        View activity
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </Table>
        )}
      </section>
      <section className="panel" hidden={!bookValid || section !== "annual"}>
        <div className="planning-heading">
          <h2>Plan for annual bills</h2>
          <button
            className="primary"
            disabled={actionDisabled}
            onClick={() =>
              edit({
                kind: "annual-funding",
                value: {
                  id: uid(),
                  bookId: book,
                  name: "",
                  year: Number(month.slice(0, 4)),
                  annualCents: "0",
                  months: spreadAnnual("0"),
                  archived: false,
                  notes: "",
                },
              })
            }
          >
            Add annual bill plan
          </button>
        </div>
        <p>
          Break a yearly expense into a monthly set-aside plan. These amounts describe your plan;
          they do not track money already saved or paid.
        </p>
        {!funding.length ? (
          <p className="planning-empty">
            No annual bill plans for this book and year. Start with an insurance premium, property
            tax or another yearly expense.
          </p>
        ) : (
          <Table
            headings={[
              "Purpose",
              "Annual target",
              "This month’s funding",
              "Planned through month",
              "Actions",
            ]}
          >
            {funding.map((f) => (
              <tr key={f.id}>
                <td>
                  {f.name}
                  <small>
                    {f.year}
                    {f.archived ? " · Archived" : ""}
                  </small>
                  {f.notes && (
                    <details className="planning-row-notes">
                      <summary>Notes</summary>
                      <p className="planning-notes">{f.notes}</p>
                    </details>
                  )}
                </td>
                <td>{money(f.annualCents)}</td>
                <td>{money(f.months[Number(month.slice(5)) - 1]!)}</td>
                <td>
                  {money(
                    f.months.slice(0, Number(month.slice(5))).reduce((n, v) => n + BigInt(v), 0n),
                  )}
                </td>
                <td>{editButton("annual-funding", f)}</td>
              </tr>
            ))}
          </Table>
        )}
      </section>
      <section className="panel" hidden={!bookValid || section !== "income"}>
        <div className="planning-heading">
          <h2>Plan for variable income</h2>
          <button
            className="primary"
            disabled={actionDisabled || smoothing.some((s) => !s.archived)}
            onClick={() =>
              edit({
                kind: "income-smoothing",
                value: {
                  id: uid(),
                  bookId: book,
                  startMonth: month,
                  monthlyCents: "0",
                  bufferCents: "0",
                  archived: false,
                  notes: "",
                },
              })
            }
          >
            Add income target
          </button>
        </div>
        <p>
          {book === "household"
            ? "Set one monthly target for income received and compare it with recorded household deposits."
            : "Set one monthly gross income target for this book and compare it with recorded income."}{" "}
          Your desired buffer is a goal; it does not show available cash.
        </p>
        {!smoothing.length ? (
          <p className="planning-empty">
            No income target for this book. Set a baseline for irregular business receipts or
            household income.
          </p>
        ) : (
          <Table
            headings={[
              "Start / status",
              "Monthly target",
              book === "household" ? "Actual income received" : "Actual gross income",
              "Actual minus target",
              "Desired buffer",
              "Actions",
            ]}
          >
            {smoothing.map((s) => {
              const actual = actualIncome(state, book, month),
                target = month >= s.startMonth ? BigInt(s.monthlyCents) : 0n;
              return (
                <tr key={s.id}>
                  <td>
                    {s.startMonth}
                    <small>
                      {s.archived ? "Archived" : month < s.startMonth ? "Not started" : "Active"}
                    </small>
                    {s.notes && (
                      <details className="planning-row-notes">
                        <summary>Notes</summary>
                        <p className="planning-notes">{s.notes}</p>
                      </details>
                    )}
                  </td>
                  <td>{money(target)}</td>
                  <td>{money(actual)}</td>
                  <td>{money(actual - target)}</td>
                  <td>{money(s.bufferCents)}</td>
                  <td>{editButton("income-smoothing", s)}</td>
                </tr>
              );
            })}
          </Table>
        )}
      </section>
      <nav className="planning-related" aria-label="Related planning pages" hidden={!bookValid}>
        <RouteLink
          route={{
            page: "transactions",
            book,
            type: section === "income" ? undefined : "expense",
            from: `${month}-01`,
            through: monthEnd(month),
            activity: "all",
          }}
          navigate={navigate}
        >
          View {section === "income" ? "all activity" : "expenses"} for this month
        </RouteLink>
        <RouteLink
          route={{ page: "recurring-tracking", book, from: `${month}-01` }}
          navigate={navigate}
        >
          Track recurring payments
        </RouteLink>
        <RouteLink route={{ page: "forecast" }} navigate={navigate}>
          Cash forecast
        </RouteLink>
      </nav>
    </div>
  );
}
function monthEnd(month: string) {
  const d = new Date(`${month}-01T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1, 0);
  return d.toISOString().slice(0, 10);
}
function Occurrence({
  props,
  writer,
  payments,
  template,
  due,
  link,
  current,
}: {
  props: Props;
  writer: Writer;
  payments: Map<string, DebtPayment>;
  template: RecurringPayment;
  due: string;
  link?: RecurringLink;
  current?: ReturnType<typeof recurringMatches>[number];
}) {
  const { state, busy, navigate } = props;
  const fingerprint = canonical([
    template,
    planningVersion(state, "recurring-metadata", template.id),
    link,
  ]);
  const [selected, setSelected] = useState("");
  const [baseline, setBaseline] = useState(fingerprint);
  const [newId] = useState(uid);
  const candidates = recurringCandidates(state, template, due, link?.id);
  const stale =
    selected !== "" && (baseline !== fingerprint || !candidates.some((c) => c.id === selected));
  const expected = link?.expectedCents ?? recurringExpected(state, template);
  const source = current?.source ?? candidates.find((c) => c.id === selected);
  const payment = source && payments.get(source.id);
  const value = (transactionId: string): RecurringLink => ({
    id: link?.id ?? newId,
    templateId: template.id,
    dueDate: due,
    expectedCents: expected,
    transactionId,
  });
  return (
    <tr className="payment-occurrence">
      <td data-label="Due / status">
        <time>{due}</time>
        <small>
          {current?.source
            ? "Matched"
            : link?.transactionId
              ? "Source voided · unmatched"
              : "Unmatched"}
        </small>
      </td>
      <td data-label="Expected">{money(expected)}</td>
      <td data-label="Actual gross / total">
        {current?.actual !== null && current?.actual !== undefined ? money(current.actual) : "—"}
      </td>
      <td data-label="Difference">
        {current?.difference !== null && current?.difference !== undefined
          ? money(current.difference)
          : "—"}
      </td>
      <td>
        {payment && source && (
          <div className="payment-split">
            <strong>Debt payment · {source.description}</strong>
            <span>
              {source.date} · {money(source.cents)} total
            </span>
            <small>
              {money(parseMoney(payment.principal))} principal ·{" "}
              {money(parseMoney(payment.interest))} interest · {money(parseMoney(payment.fees))}{" "}
              fees
            </small>
          </div>
        )}
        {link?.transactionId && (
          <button
            className="secondary"
            onClick={() =>
              navigate({ page: "transactions", record: link.transactionId, activity: "all" })
            }
          >
            View source transaction
          </button>
        )}
        {current?.source ? (
          <button
            className="secondary"
            disabled={busy || writer.saving}
            onClick={() => writer.save("recurring-link", value(""))}
          >
            Unlink transaction
          </button>
        ) : (
          <>
            {(candidates.length > 0 || selected !== "") && (
              <Field label={`Saved transaction for ${template.name} due ${due}`}>
                <select
                  value={selected}
                  onChange={(e) => {
                    setSelected(e.target.value);
                    setBaseline(fingerprint);
                  }}
                  disabled={busy || writer.saving}
                >
                  <option value="">Choose a candidate</option>
                  {selected && !candidates.some((c) => c.id === selected) && (
                    <option value={selected}>Selected transaction is no longer eligible</option>
                  )}
                  {candidates.map((c) => (
                    <option key={c.id} value={c.id}>
                      {payments.has(c.id) && "Debt payment · "}
                      {c.date} · {c.description} · {money(c.cents)} · {c.id}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {!candidates.length && (
              <small>
                No unallocated candidates. Check the book, type, payee and payment account within
                fourteen days of this date.{" "}
                {template.bookId === "household" &&
                  template.kind === "other" &&
                  "For a loan, the payee must match the lender or debt name. Check the saved split in Debts & net worth."}
              </small>
            )}
            {stale && (
              <p role="alert" className="planning-negative">
                Template, match or source eligibility changed. Review and select a candidate again.
              </p>
            )}
            {(candidates.length > 0 || selected !== "") && (
              <button
                className="primary"
                disabled={busy || writer.saving || !selected || stale}
                onClick={async () => {
                  if (await writer.save("recurring-link", value(selected))) setSelected("");
                }}
              >
                Confirm match
              </button>
            )}
            <RouteLink
              route={{
                page: "transactions",
                book: template.bookId,
                account: template.accountId,
                activity: "all",
                from: "",
                through: "",
              }}
              navigate={navigate}
            >
              Browse account activity
            </RouteLink>
            {link?.transactionId && (
              <button
                className="secondary"
                disabled={busy || writer.saving}
                onClick={() => writer.save("recurring-link", value(""))}
              >
                Clear old link
              </button>
            )}
          </>
        )}
      </td>
    </tr>
  );
}
export function RecurringTrackingPage(props: Props) {
  const selectedSource = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!props.route.record) return;
    const frame = requestAnimationFrame(() => {
      selectedSource.current?.focus({ preventScroll: true });
      selectedSource.current?.scrollIntoView({ block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [props.route.record, props.route.from, props.route.book]);
  const { state, busy, navigate } = props,
    writer = useWriter(props);
  const book = props.route.book ?? "household";
  const bookValid = state.books.some((b) => b.id === book);
  const month = props.route.from?.slice(0, 7) ?? today().slice(0, 7);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const context: Route = { page: "recurring-tracking", book, from: `${month}-01` };
  const editorVisible = editor?.context?.book === book && editor?.context?.from === context.from;
  const templates = workspaceData(state).recurring.filter((t) => t.bookId === book);
  const linked = templates.find((t) => t.id === props.route.record);
  const payments = useMemo(
    () => new Map(wealthData(state).payments.map((p) => [p.id, p])),
    [state],
  );
  const links = planningRows(state, "recurring-link"),
    metadata = planningRows(state, "recurring-metadata"),
    matchesById = useMemo(() => new Map(recurringMatches(state).map((m) => [m.id, m])), [state]);
  return (
    <div className="planning-page planning-finance-page">
      <div className="page-heading">
        <PageTitle page="recurring-tracking">Payment tracking</PageTitle>
        <p>Confirm which saved transactions paid each due occurrence.</p>
      </div>
      {!bookValid && (
        <div className="alert planning-book-warning" role="alert">
          <span>The book in this link is unavailable. Choose a book to continue.</span>
          <RouteLink route={{ ...context, book: "household" }} navigate={navigate}>
            Show household plans
          </RouteLink>
        </div>
      )}
      {bookValid && props.route.record && !linked && (
        <p className="alert" role="alert">
          The linked recurring item is unavailable in this book.
        </p>
      )}
      <Message writer={writer} />
      <div className="panel">
        <div className="planning-heading">
          <h2>Occurrence matching</h2>
          <button
            className="secondary"
            disabled={!bookValid}
            onClick={() => navigate({ page: "recurring", book, record: linked?.id })}
          >
            Manage recurring templates
          </button>
        </div>
        <p>
          Match saved payments to your schedule. Confirming a match does not create another
          transaction.
        </p>
        <details className="planning-explanation">
          <summary>How payment matching works</summary>
          <p>
            Candidates use the same book, payment account and payee, within fourteen days of the due
            date. Amounts can differ. One saved transaction can match one occurrence. Voided sources
            become unmatched.
          </p>
          <p>
            For an Other bill paid from a household bank, a saved debt payment can match by lender
            or debt name. Check the loan and the full bank payment before confirming. The split
            stays in Debts &amp; net worth.
          </p>
          <p>
            Actual amounts show business gross income, household deposits, or full spending
            payments. Business income fees can make the bank deposit smaller. Difference is actual
            minus expected.
          </p>
        </details>
        <PlanningContext
          state={state}
          route={{ page: "recurring-tracking", book, from: `${month}-01` }}
          navigate={navigate}
        />
      </div>
      {editor && !editorVisible && (
        <p className="planning-draft-notice" role="status">
          Your unfinished renewal details are kept.{" "}
          <RouteLink route={editor.context!} navigate={navigate}>
            Return to draft
          </RouteLink>
        </p>
      )}
      {editor && (
        <DefinitionEditor
          key={editor.value.id}
          state={state}
          editor={editor}
          writer={writer}
          busy={busy}
          visible={editorVisible}
          done={() => setEditor(null)}
        />
      )}
      {bookValid && !templates.length && (
        <p className="panel planning-empty">
          No recurring templates in this book. Use Manage recurring templates to add a bill or
          expected income.
        </p>
      )}
      {templates.map((t) => {
        const meta = metadata.find((m) => m.id === t.id);
        const existing = links.filter(
          (l) => l.templateId === t.id && l.dueDate.startsWith(`${month}-`),
        );
        const dates = [
          ...new Set([
            ...(t.status === "active" ? recurringDueDates(t, `${month}-01`, monthEnd(month)) : []),
            ...existing.map((l) => l.dueDate),
          ]),
        ].sort();
        return (
          <section
            className="panel"
            key={t.id}
            ref={props.route.record === t.id ? selectedSource : undefined}
            tabIndex={props.route.record === t.id ? -1 : undefined}
          >
            <div className="planning-heading">
              <h2>{t.name}</h2>
              <button
                className="secondary"
                disabled={busy || writer.saving || !!editor}
                onClick={() =>
                  setEditor({
                    kind: "recurring-metadata",
                    context,
                    value: meta ?? {
                      id: t.id,
                      renewalDate: "",
                      cancelBy: "",
                      expectedCents: null,
                      notes: "",
                    },
                  })
                }
              >
                Edit renewal details
              </button>
            </div>
            <p>
              {t.payee} · {state.accounts.find((a) => a.id === t.accountId)?.name} · {t.status} ·
              Expected {money(recurringExpected(state, t))}
            </p>
            {(meta?.renewalDate || meta?.cancelBy || meta?.notes) && (
              <dl className="recurring-details">
                <div>
                  <dt>Renewal</dt>
                  <dd>{meta?.renewalDate || "Not set"}</dd>
                </div>
                <div>
                  <dt>Cancel by</dt>
                  <dd>
                    {meta?.cancelBy || "Not set"}
                    {meta?.cancelBy && meta.cancelBy <= today() && (
                      <small className="due-label">Cancellation deadline reached</small>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Notes</dt>
                  <dd className="planning-notes">{meta?.notes || "—"}</dd>
                </div>
              </dl>
            )}
            {!dates.length ? (
              <p className="planning-empty">
                No due occurrences in this month.{" "}
                {t.status === "active" && t.nextDate.slice(0, 7) !== month ? (
                  <RouteLink
                    route={{ ...context, record: t.id, from: t.nextDate.slice(0, 7) + "-01" }}
                    navigate={navigate}
                  >
                    Review scheduled date {t.nextDate}
                  </RouteLink>
                ) : (
                  "Paused or cancelled templates show only saved matches."
                )}
              </p>
            ) : (
              <Table
                payments
                headings={[
                  "Due / status",
                  "Expected",
                  "Actual gross / total",
                  "Difference",
                  "Source / matching",
                ]}
              >
                {dates.map((due) => {
                  const link = existing.find((l) => l.dueDate === due);
                  return (
                    <Occurrence
                      key={`${t.id}:${due}`}
                      props={props}
                      writer={writer}
                      payments={payments}
                      template={t}
                      due={due}
                      link={link}
                      current={link ? matchesById.get(link.id) : undefined}
                    />
                  );
                })}
              </Table>
            )}
          </section>
        );
      })}
    </div>
  );
}

import { useToday } from "./use-today.js";
import { RouteLink } from "./route-link.js";
import {
  followingOccurrence,
  recurringDebts,
  recurringSchedule,
} from "../shared/planning-finance.js";
import { wealthData } from "../shared/wealth-finance.js";
import { useEffect, useMemo, useRef, useState } from "react";
import { decimal, money, parseMoney } from "../shared/domain.js";
import {
  workspaceData,
  categoryNames,
  knownPayees,
  type CategoryScope,
  type RecurringPayment,
} from "../shared/workspace.js";
import { PageTitle, Field, Icon, today } from "./ui.js";
import { RECURRING_FILTERS, type Route } from "./routes.js";
import { canonical } from "../shared/validation.js";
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
  type PlanningProps as Props,
  type WorkspaceWriter as Writer,
} from "./planning-ui.js";

export { useWorkspaceSubmit };

const recurringLabels: Record<RecurringPayment["kind"], string> = {
  subscription: "Subscription",
  insurance: "Insurance",
  utilities: "Utilities",
  income: "Expected income",
  other: "Other bill",
};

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
          notesField,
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

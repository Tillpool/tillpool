import { useToday } from "./use-today.js";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { accountBalance, money, type State } from "../shared/domain.js";
import { paymentAccounts } from "../shared/accounts.js";
import { decimal, parseMoney } from "../shared/money.js";
import {
  allocateAmount,
  invoiceBalances,
  ownershipAt,
  portfolioData,
  sharedOutstanding,
  type PortfolioValues,
} from "../shared/portfolio.js";
import { categoryNames, workspaceData } from "../shared/workspace.js";
import { addDays, forecast, type Scenario } from "../shared/forecast.js";
import { CashPlanning } from "./affordability.js";
import { goalProgress } from "../shared/goal-progress.js";
import { GoalProgress } from "./goal-progress.js";
import { InvoiceDocumentTools, InvoiceItemComposer } from "./invoice-document.js";
import { invoiceReceipts, reviewBalances, type InvoiceStatus } from "../shared/receivables.js";
import { PageTitle, Field, SuggestedField, Icon, today } from "./ui.js";
import { INVOICE_FILTERS, type Page, type Route } from "./routes.js";
import { RouteLink } from "./route-link.js";
import {
  PortfolioForm as Form,
  PortfolioInput as Input,
  PortfolioScalar as Scalar,
  usePortfolioSubmit,
  type PortfolioWriter as Writer,
  type PortfolioSubmitProps,
} from "./portfolio-forms.js";
import { LinkReceipt } from "./invoice-payment.js";
import "./planning.css";
import "./portfolio.css";

type PortfolioPageProps = PortfolioSubmitProps & { correct?: (id: string) => void };
const movementLabels: Record<PortfolioValues["owner-movement"]["kind"], string> = {
  contribution: "Owner adds capital",
  distribution: "Owner takes a distribution",
  "loan-in": "Owner lends to the business",
  "loan-out": "Business repays an owner loan",
  reimbursement: "Business reimburses an owner",
  "expense-paid": "Owner pays a business expense",
};
const goalLabels: Record<PortfolioValues["goal"]["kind"], string> = {
  reserve: "Cash reserve",
  tax: "Tax earmark",
  "annual-bill": "Annual bill",
  goal: "Savings goal",
};
const uid = () => crypto.randomUUID();
const active = (s: State, id: string) => !s.voids.some((v) => v.targetId === id);
const bookOptions = (s: State, business = false) =>
  s.books.filter((b) => !business || b.kind === "business").map((b) => [b.id, b.name] as const);
const accountOptions = (s: State, book?: string, bank = true) =>
  paymentAccounts(s, book, bank ? "bank" : undefined).map(
    (a) => [a.id, `${s.books.find((b) => b.id === a.bookId)?.name} · ${a.name}`] as const,
  );
function Frame({
  page,
  title,
  children,
  writer,
}: {
  page: Page;
  title: string;
  children: ReactNode;
  writer: Writer;
}) {
  return (
    <div className="planning-page portfolio-page">
      <div className="page-heading">
        <PageTitle page={page}>{title}</PageTitle>
      </div>
      <p role="status" aria-live="polite" className="planning-message">
        {writer.message}
      </p>
      {children}
    </div>
  );
}
function Filter({
  state,
  value,
  set,
  business = false,
}: {
  state: State;
  value: string;
  set: (v: string) => void;
  business?: boolean;
}) {
  return (
    <Field label="Filter by book">
      <select value={value} onChange={(e) => set(e.target.value)}>
        <option value="">{business ? "All business books" : "All books"}</option>
        {value && !bookOptions(state, business).some(([id]) => id === value) && (
          <option value={value}>Unavailable book</option>
        )}
        {bookOptions(state, business).map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </Field>
  );
}
function History({
  state,
  id,
  correct,
  busy,
}: {
  state: State;
  id: string;
  correct?: (id: string) => void;
  busy: boolean;
}) {
  return active(state, id) ? (
    correct && (
      <button className="text-button" disabled={busy} onClick={() => correct(id)}>
        Void / correct
      </button>
    )
  ) : (
    <strong>Voided</strong>
  );
}
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="panel">
      <h2>{title}</h2>
      {children}
    </section>
  );
}
function Details({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details>
      <summary>
        <Icon kind="plus" size={18} /> {title}
      </summary>
      {children}
    </details>
  );
}

export function OwnershipPage(props: PortfolioPageProps) {
  const { state, busy, correct } = props,
    data = useMemo(() => portfolioData(state), [state]),
    w = usePortfolioSubmit(props);
  const [book, setBook] = useState(state.books.find((b) => b.kind === "business")?.id ?? "");
  const [ownerEdit, setOwnerEdit] = useState<PortfolioValues["owner"] | null>(null);
  const [ownerKey, setOwnerKey] = useState(uid());
  const [movementKey, setMovementKey] = useState(uid()),
    [snapshotKey, setSnapshotKey] = useState(uid());
  const asOf = useToday();
  const snapshot = useMemo(() => ownershipAt(state, book, asOf, data), [state, book, asOf, data]);
  return (
    <Frame page="ownership" title="Ownership" writer={w}>
      <p className="quiet">
        Household access only. Outside co-owners are name records and receive no login or access.
        Ownership and tax labels are supplied by you.
      </p>
      <Filter state={state} value={book} set={setBook} business />
      <Section title="Owners">
        <Details title="Add owner">
          <Form
            key={ownerKey}
            kind="owner"
            initial={{ id: ownerKey, name: "", personId: "", archived: false }}
            writer={w}
            busy={busy}
            done={() => setOwnerKey(uid())}
          >
            {(v, set) => (
              <>
                <Scalar value={v} set={set} field="name" label="Owner name" />
                <Scalar
                  value={v}
                  set={set}
                  field="personId"
                  label="Household person (optional)"
                  optional
                  options={workspaceData(state).people.map((p) => [p.id, p.name])}
                />
              </>
            )}
          </Form>
        </Details>
        <ul className="planning-list">
          {data.owners.map((o) => (
            <li key={o.id}>
              <span>
                {o.name}
                <small>
                  {o.personId
                    ? workspaceData(state).people.find((p) => p.id === o.personId)?.name
                    : "Outside co-owner · name only"}
                  {o.archived ? " · Archived" : ""}
                </small>
              </span>
              <button
                className="text-button"
                disabled={busy || w.saving}
                onClick={() => setOwnerEdit(o)}
              >
                Edit
              </button>
              <button
                className="text-button"
                disabled={busy || w.saving}
                onClick={() => void w.save("owner", { ...o, archived: !o.archived })}
              >
                {o.archived ? "Restore" : "Archive"}
              </button>
            </li>
          ))}
        </ul>
        {ownerEdit && (
          <Form
            key={ownerEdit.id}
            kind="owner"
            initial={ownerEdit}
            writer={w}
            busy={busy}
            done={() => setOwnerEdit(null)}
            cancel={() => setOwnerEdit(null)}
          >
            {(v, set) => (
              <>
                <Scalar value={v} set={set} field="name" label="Owner name" />
                <Scalar
                  value={v}
                  set={set}
                  field="personId"
                  label="Household person"
                  optional
                  options={workspaceData(state).people.map((p) => [p.id, p.name])}
                />
              </>
            )}
          </Form>
        )}
        {!data.owners.length && (
          <p>Add household members or outside co-owner names before recording shares.</p>
        )}
      </Section>
      <Section title="Dated ownership">
        <p>
          {snapshot
            ? `Effective ${snapshot.effectiveDate}`
            : "No ownership snapshot for the selected book today."}
        </p>
        <Details title="Add ownership snapshot">
          <Form
            key={snapshotKey}
            kind="ownership"
            initial={{
              id: snapshotKey,
              bookId: book,
              effectiveDate: today(),
              shares: [],
              taxClassification: "",
              notes: "",
            }}
            writer={w}
            busy={busy}
            done={() => setSnapshotKey(uid())}
          >
            {(v, set) => (
              <>
                <Scalar
                  value={v}
                  set={set}
                  field="bookId"
                  label="Business"
                  options={bookOptions(state, true)}
                />
                <Scalar
                  value={v}
                  set={set}
                  field="effectiveDate"
                  label="Effective date"
                  type="date"
                />
                {data.owners
                  .filter((o) => !o.archived || v.shares.some((s) => s.ownerId === o.id))
                  .map((o) => (
                    <div key={o.id}>
                      <Input
                        label={`${o.name}${o.archived ? " (archived)" : ""} · percent (total 100%)`}
                        value={v.shares.find((s) => s.ownerId === o.id)?.percent ?? ""}
                        optional
                        change={(percent) =>
                          set({
                            ...v,
                            shares: [
                              ...v.shares.filter((s) => s.ownerId !== o.id),
                              ...(percent ? [{ ownerId: o.id, percent }] : []),
                            ],
                          })
                        }
                      />
                      {o.archived && (
                        <button
                          className="secondary small"
                          type="button"
                          onClick={() =>
                            set({ ...v, shares: v.shares.filter((s) => s.ownerId !== o.id) })
                          }
                        >
                          Remove {o.name} from this snapshot
                        </button>
                      )}
                    </div>
                  ))}
                <Scalar
                  value={v}
                  set={set}
                  field="taxClassification"
                  label="Your tax classification label (optional)"
                  optional
                />
                <Scalar value={v} set={set} field="notes" label="Notes" optional />
              </>
            )}
          </Form>
        </Details>
        {data.ownership
          .filter((o) => !book || o.bookId === book)
          .sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate))
          .map((o) => (
            <p key={o.id}>
              {state.books.find((b) => b.id === o.bookId)?.name} · {o.effectiveDate} ·{" "}
              {o.shares
                .map((s) => `${data.owners.find((x) => x.id === s.ownerId)?.name}: ${s.percent}%`)
                .join(", ")}
              <small>
                {o.taxClassification} {o.notes}
              </small>
            </p>
          ))}
      </Section>
      <Section title="Owner movements">
        <p className="quiet">
          Contributions, distributions and loans affect capital or owner debt, not sales.
          Outside-account expenses create an amount owed to the owner.
        </p>
        <Details title="Record owner movement">
          <Form
            key={movementKey}
            kind="owner-movement"
            initial={{
              id: movementKey,
              bookId: book,
              ownerId: "",
              date: today(),
              kind: "contribution",
              amount: "",
              accountId: "",
              householdAccountId: "",
              memo: "",
            }}
            writer={w}
            busy={busy}
            done={() => setMovementKey(uid())}
          >
            {(v, set) => (
              <>
                <Scalar
                  value={v}
                  set={(next) => set({ ...next, accountId: "" })}
                  field="bookId"
                  label="Business"
                  options={bookOptions(state, true)}
                />
                <Scalar
                  value={v}
                  set={(next) =>
                    set({
                      ...next,
                      householdAccountId: data.owners.find((o) => o.id === next.ownerId)?.personId
                        ? next.householdAccountId
                        : "",
                    })
                  }
                  field="ownerId"
                  label="Owner"
                  options={data.owners.filter((o) => !o.archived).map((o) => [o.id, o.name])}
                />
                <Input
                  label="What happened?"
                  value={v.kind}
                  options={[
                    "contribution",
                    "distribution",
                    "loan-in",
                    "loan-out",
                    "reimbursement",
                    "expense-paid",
                  ].map((k) => [k, movementLabels[k as keyof typeof movementLabels]])}
                  change={(kind) =>
                    set({
                      ...v,
                      kind: kind as typeof v.kind,
                      accountId: "",
                      householdAccountId: "",
                    })
                  }
                />
                <Scalar value={v} set={set} field="date" label="Date" type="date" />
                <Scalar value={v} set={set} field="amount" label="Amount (USD)" type="money" />
                {v.kind !== "expense-paid" && (
                  <>
                    <Scalar
                      value={v}
                      set={set}
                      field="accountId"
                      label="Business bank"
                      options={accountOptions(state, v.bookId)}
                    />
                    {data.owners.find((o) => o.id === v.ownerId)?.personId && (
                      <Scalar
                        value={v}
                        set={set}
                        field="householdAccountId"
                        label="Paired household bank (optional)"
                        optional
                        options={accountOptions(state, "household")}
                      />
                    )}
                  </>
                )}
                <Scalar value={v} set={set} field="memo" label="Memo" optional />
                {v.kind === "expense-paid" && (
                  <p className="quiet">
                    Use this when an owner paid outside the accounts you track here. For a payment
                    from a tracked household account, use Shared expenses.
                  </p>
                )}
              </>
            )}
          </Form>
        </Details>
        <div className="table-wrap" tabIndex={0}>
          <table>
            <caption>Owner balances · actual ledger through today</caption>
            <thead>
              <tr>
                <th>Book / owner</th>
                <th>Capital</th>
                <th>Loan owed</th>
                <th>Reimbursement owed</th>
              </tr>
            </thead>
            <tbody>
              {state.books
                .filter((b) => b.kind === "business" && (!book || b.id === book))
                .flatMap((b) =>
                  data.owners.map((o) => (
                    <tr key={`${b.id}:${o.id}`}>
                      <th>
                        {b.name} / {o.name}
                      </th>
                      {["equity", "loan", "due"].map((k) => {
                        const id = `${b.id}.o.${o.id}.${k}`;
                        return (
                          <td key={k}>
                            {money(
                              state.accounts.some((a) => a.id === id)
                                ? accountBalance(state, id, { through: asOf })
                                : 0n,
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  )),
                )}
            </tbody>
          </table>
        </div>
        {data.movements
          .filter((m) => !book || m.bookId === book)
          .map((m) => (
            <p key={m.id}>
              {m.date} · {state.books.find((b) => b.id === m.bookId)?.name} ·{" "}
              {data.owners.find((o) => o.id === m.ownerId)?.name} · {movementLabels[m.kind]} ·{" "}
              {money(parseMoney(m.amount))}{" "}
              <History state={state} id={m.id} correct={correct} busy={busy || w.saving} />
            </p>
          ))}
      </Section>
    </Frame>
  );
}

type Share = { bookId: string; percent: string; category: string };
function Shares({
  state,
  shares,
  set,
}: {
  state: State;
  shares: Share[];
  set: (s: Share[]) => void;
}) {
  return (
    <div className="portfolio-shares">
      {shares.map((s, i) => (
        <div className="portfolio-share" key={i}>
          <Input
            label={`Allocation ${i + 1} book`}
            value={s.bookId}
            options={bookOptions(state)}
            change={(bookId) => set(shares.map((s, j) => (j === i ? { ...s, bookId } : s)))}
          />
          <Input
            label="Percent"
            value={s.percent}
            change={(percent) => set(shares.map((s, j) => (j === i ? { ...s, percent } : s)))}
          />
          <SuggestedField
            label="Category"
            value={s.category}
            choices={
              s.bookId
                ? categoryNames(
                    state,
                    s.bookId === "household" ? "personal-expense" : "business-expense",
                  )
                : []
            }
            choiceLabel={`Use saved category for allocation ${i + 1}`}
            change={(category) => set(shares.map((s, j) => (j === i ? { ...s, category } : s)))}
          />
          <button
            type="button"
            className="text-button"
            onClick={() => set(shares.filter((_, j) => j !== i))}
          >
            Remove allocation {i + 1}
          </button>
        </div>
      ))}
      <button
        type="button"
        className="secondary"
        onClick={() => set([...shares, { bookId: "", percent: "", category: "" }])}
      >
        Add allocation
      </button>
    </div>
  );
}
function ExpenseEditor({
  props,
  w,
  done,
}: {
  props: PortfolioPageProps;
  w: Writer;
  done: () => void;
}) {
  const { state, busy } = props;
  const [value, set] = useState<PortfolioValues["shared-expense"]>({
    id: uid(),
    date: today(),
    payee: "",
    fundingAccountId: "",
    total: "",
    memo: "",
    allocations: [],
  });
  const [mode, setMode] = useState("percent"),
    [shares, setShares] = useState<Share[]>([]),
    [amounts, setAmounts] = useState<{ bookId: string; amount: string; category: string }[]>([]);
  const [error, setError] = useState("");
  const activeTemplates = useMemo(
    () => portfolioData(state).templates.filter((t) => !t.archived),
    [state],
  );
  let preview: typeof amounts = [];
  try {
    preview = mode === "percent" ? allocateAmount(value.total, shares) : amounts;
  } catch {
    /* Incomplete draft; submit explains validation. */
  }
  return (
    <form
      className="portfolio-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setError("");
        try {
          const allocations = mode === "percent" ? allocateAmount(value.total, shares) : amounts;
          if (
            allocations.reduce((n, a) => n + parseMoney(a.amount), 0n) !== parseMoney(value.total)
          )
            throw new Error("Allocated amounts must equal the total.");
          if (await w.save("shared-expense", { ...value, allocations })) done();
        } catch (e) {
          setError(e instanceof Error ? e.message : "Check allocations.");
        }
      }}
    >
      <fieldset disabled={busy || w.saving}>
        <div className="two-col">
          <Scalar value={value} set={set} field="date" label="Expense date" type="date" />
          <Scalar value={value} set={set} field="payee" label="Payee" />
          <Scalar value={value} set={set} field="total" label="Total (USD)" type="money" />
          <Scalar
            value={value}
            set={set}
            field="fundingAccountId"
            label="Payer account"
            options={accountOptions(state, undefined, false)}
          />
        </div>
        <Input
          label="Allocation method"
          value={mode}
          options={[
            ["percent", "Percentage (exact cent allocation)"],
            ["amount", "Dollar amounts"],
          ]}
          change={setMode}
        />
        {mode === "percent" ? (
          <>
            <Input
              label="Use saved percentage template (optional)"
              value=""
              optional
              options={activeTemplates.map((t) => [t.id, t.name])}
              change={(id) => setShares(activeTemplates.find((t) => t.id === id)?.shares ?? [])}
            />
            <Shares state={state} shares={shares} set={setShares} />
          </>
        ) : (
          <>
            {amounts.map((a, i) => (
              <div className="portfolio-share" key={i}>
                <Input
                  label={`Allocation ${i + 1} book`}
                  value={a.bookId}
                  options={bookOptions(state)}
                  change={(bookId) =>
                    setAmounts(amounts.map((a, j) => (i === j ? { ...a, bookId } : a)))
                  }
                />
                <Input
                  label="Amount (USD)"
                  value={a.amount}
                  type="money"
                  change={(amount) =>
                    setAmounts(amounts.map((a, j) => (i === j ? { ...a, amount } : a)))
                  }
                />
                <SuggestedField
                  label="Category"
                  value={a.category}
                  choices={
                    a.bookId
                      ? categoryNames(
                          state,
                          a.bookId === "household" ? "personal-expense" : "business-expense",
                        )
                      : []
                  }
                  choiceLabel={`Use saved category for allocation ${i + 1}`}
                  change={(category) =>
                    setAmounts(amounts.map((a, j) => (i === j ? { ...a, category } : a)))
                  }
                />
                <button
                  className="text-button"
                  type="button"
                  onClick={() => setAmounts(amounts.filter((_, j) => i !== j))}
                >
                  Remove allocation {i + 1}
                </button>
              </div>
            ))}
            <button
              className="secondary"
              type="button"
              onClick={() => setAmounts([...amounts, { bookId: "", amount: "", category: "" }])}
            >
              Add dollar allocation
            </button>
          </>
        )}
        <p className="quiet">
          {preview
            .map(
              (a) =>
                `${state.books.find((b) => b.id === a.bookId)?.name ?? "Choose book"}: ${a.amount}`,
            )
            .join(" · ")}
        </p>
        <Scalar value={value} set={set} field="memo" label="Memo" optional />
        <p role="alert">{error}</p>
        <p className="planning-message" role="status">
          {w.message}
        </p>
        <button className="primary">Save shared expense</button>
      </fieldset>
    </form>
  );
}
export function SharedExpensesPage(props: PortfolioPageProps) {
  const { state, busy, correct } = props,
    data = useMemo(() => portfolioData(state), [state]),
    w = usePortfolioSubmit(props);
  const [book, setBook] = useState(""),
    [key, setKey] = useState(uid()),
    [template, setTemplate] = useState<PortfolioValues["allocation-template"] | null>(null);
  const [payment, setPayment] = useState<PortfolioValues["interbook-payment"] | null>(null);
  return (
    <Frame page="shared" title="Shared expenses" writer={w}>
      <p className="quiet">
        Allocate the full expense once. Repayments move bank cash between the selected books without
        recording another expense.
      </p>
      <Filter state={state} value={book} set={setBook} />
      <Section title="Expenses">
        <Details title="Record shared expense">
          <ExpenseEditor key={key} props={props} w={w} done={() => setKey(uid())} />
        </Details>
        {(() => {
          const visibleExpenses = data.expenses.filter(
            (e) =>
              !book ||
              e.allocations.some((a) => a.bookId === book) ||
              state.accounts.find((a) => a.id === e.fundingAccountId)?.bookId === book,
          );
          if (!visibleExpenses.length)
            return (
              <p>
                {data.expenses.length
                  ? "No shared expenses match the selected book."
                  : "No shared expenses yet. Choose a payer account and allocate the total across household and business books."}
              </p>
            );
          return visibleExpenses.map((e) => (
            <article className="portfolio-record" key={e.id}>
              <h3>
                {e.payee} · {money(parseMoney(e.total))}
              </h3>
              <p>
                {e.date} · Paid by{" "}
                {
                  accountOptions(state, undefined, false).find(
                    ([id]) => id === e.fundingAccountId,
                  )?.[1]
                }{" "}
                <History state={state} id={e.id} correct={correct} busy={busy || w.saving} />
              </p>
              <ul className="planning-list">
                {e.allocations.map((a) => {
                  const outstanding = sharedOutstanding(state, e.id, a.bookId);
                  return (
                    <li key={a.bookId}>
                      <span>
                        {state.books.find((b) => b.id === a.bookId)?.name} · {a.category}
                        <small>
                          Allocated {money(parseMoney(a.amount))} · Outstanding {money(outstanding)}
                        </small>
                      </span>
                      {outstanding > 0n && (
                        <button
                          className="secondary"
                          disabled={busy || w.saving}
                          onClick={() =>
                            setPayment({
                              id: uid(),
                              expenseId: e.id,
                              bookId: a.bookId,
                              date: today(),
                              amount: decimal(outstanding),
                              fromAccountId: "",
                              toAccountId: "",
                              memo: "",
                            })
                          }
                        >
                          Record repayment
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
              {data.payments
                .filter((p) => p.expenseId === e.id)
                .map((p) => (
                  <p key={p.id}>
                    {p.date} · Repayment {state.books.find((b) => b.id === p.bookId)?.name} ·{" "}
                    {money(parseMoney(p.amount))}{" "}
                    <History state={state} id={p.id} correct={correct} busy={busy || w.saving} />
                  </p>
                ))}
            </article>
          ));
        })()}
      </Section>
      {payment && (
        <Section title="Paired bank repayment">
          <Form
            key={payment.id}
            kind="interbook-payment"
            initial={payment}
            writer={w}
            busy={busy}
            done={() => setPayment(null)}
            cancel={() => setPayment(null)}
            cancelLabel="Cancel"
          >
            {(v, set) => (
              <>
                <Scalar value={v} set={set} field="date" label="Repayment date" type="date" />
                <Scalar value={v} set={set} field="amount" label="Amount (USD)" type="money" />
                <Scalar
                  value={v}
                  set={set}
                  field="fromAccountId"
                  label="Beneficiary book bank · from"
                  options={accountOptions(state, v.bookId)}
                />
                <Scalar
                  value={v}
                  set={set}
                  field="toAccountId"
                  label="Original payer book bank · to"
                  options={accountOptions(
                    state,
                    state.accounts.find(
                      (a) =>
                        a.id === data.expenses.find((e) => e.id === v.expenseId)?.fundingAccountId,
                    )?.bookId,
                  )}
                />
                <Scalar value={v} set={set} field="memo" label="Memo" optional />
              </>
            )}
          </Form>
        </Section>
      )}
      <Section title="Percentage templates">
        <button
          className="secondary"
          disabled={busy || w.saving}
          onClick={() => setTemplate({ id: uid(), name: "", shares: [], archived: false })}
        >
          Add template
        </button>
        {template && (
          <Form
            key={template.id}
            kind="allocation-template"
            initial={template}
            writer={w}
            busy={busy}
            done={() => setTemplate(null)}
            cancel={() => setTemplate(null)}
            cancelLabel="Cancel"
          >
            {(v, set) => (
              <>
                <Scalar value={v} set={set} field="name" label="Template name" />
                <Shares state={state} shares={v.shares} set={(shares) => set({ ...v, shares })} />
              </>
            )}
          </Form>
        )}
        <ul className="planning-list">
          {data.templates.map((t) => (
            <li key={t.id}>
              <span>
                {t.name}
                {t.archived ? " · Archived" : ""}
                <small>
                  {t.shares
                    .map((s) => `${state.books.find((b) => b.id === s.bookId)?.name} ${s.percent}%`)
                    .join(" · ")}
                </small>
              </span>
              <button
                className="text-button"
                disabled={busy || w.saving}
                onClick={() => setTemplate(t)}
              >
                Edit
              </button>
              <button
                className="text-button"
                disabled={busy || w.saving}
                onClick={() => void w.save("allocation-template", { ...t, archived: !t.archived })}
              >
                {t.archived ? "Restore" : "Archive"}
              </button>
            </li>
          ))}
        </ul>
      </Section>
    </Frame>
  );
}

const invoiceStatusLabels: Record<InvoiceStatus, string> = {
  open: "Open",
  "part-paid": "Part paid",
  overdue: "Overdue",
  paid: "Paid",
  cancelled: "Cancelled",
};
export function ReceivablesPage(
  props: PortfolioPageProps & { route: Route; navigate: (route: Route) => void },
) {
  const { state, busy, correct } = props,
    data = useMemo(() => portfolioData(state), [state]),
    w = usePortfolioSubmit(props);
  const book = props.route.book === "all" ? "" : (props.route.book ?? "");
  const status = INVOICE_FILTERS.find((value) => value === props.route.filter) ?? "all";
  const setBook = (value: string) => props.navigate({ ...props.route, book: value || undefined });
  const setStatus = (value: string) =>
    props.navigate({ ...props.route, filter: INVOICE_FILTERS.find((v) => v === value) });
  const [documentId, setDocumentId] = useState<string | null>(null),
    [query, setQuery] = useState(""),
    [invoice, setInvoice] = useState<PortfolioValues["invoice"] | null>(null),
    [link, setLink] = useState<PortfolioValues["invoice-payment"] | null>(null),
    [settlementKey, setSettlementKey] = useState(uid());
  const linkTrigger = useRef<HTMLButtonElement | null>(null);
  const balances = useMemo(() => invoiceBalances(state, data), [state, data]);
  const asOf = useToday();
  const review = useMemo(() => reviewBalances(balances, asOf, book), [balances, asOf, book]);
  const visible = review.rows.filter(
    (r) =>
      (!props.route.record || r.invoice.id === props.route.record) &&
      (status === "all" ||
        (status === "unpaid"
          ? r.outstanding > 0n
          : status === "due-soon"
            ? r.dueSoon
            : status === "part-paid"
              ? r.outstanding > 0n && r.outstanding < parseMoney(r.invoice.amount)
              : r.status === status)) &&
      [r.invoice.reference, r.invoice.payer, r.invoice.notes]
        .join(" ")
        .toLocaleLowerCase()
        .includes(query.trim().toLocaleLowerCase()),
  );
  function closeLink() {
    setLink(null);
    linkTrigger.current?.focus({ preventScroll: true });
  }
  const { receiptNames, sources } = useMemo(() => {
    const accounts = new Map(state.accounts.map((a) => [a.id, a.name]));
    const receipts = invoiceReceipts(state, data, balances).map((r) => ({
      ...r,
      name: `${r.date} · ${r.label} · ${r.kind === "income" ? "Income" : "Settlement"} · ${accounts.get(r.accountId) ?? r.accountId} · #${r.id.slice(-8)}`,
    }));
    return {
      receiptNames: new Map(receipts.map((r) => [r.id, r.name])),
      sources: receipts.filter((r) => r.active),
    };
  }, [state, data, balances]);
  return (
    <Frame page="receivables" title="Invoices & settlements" writer={w}>
      <p className="quiet">
        Invoices are expected receipts. Link payments to recorded income or a verified settlement;
        payment links never add a second deposit.
      </p>
      {documentId && (
        <InvoiceDocumentTools
          key={documentId}
          state={state}
          invoiceId={documentId}
          asOf={asOf}
          close={() => setDocumentId(null)}
        />
      )}
      {props.route.record && (
        <section className="panel panel-body invoice-selection">
          <p role={data.invoices.some((i) => i.id === props.route.record) ? "status" : "alert"}>
            {data.invoices.some((i) => i.id === props.route.record)
              ? `Showing selected invoice #${props.route.record}.`
              : "This invoice is unavailable in this workspace."}
          </p>
          <button
            className="text-button"
            onClick={() => props.navigate({ ...props.route, record: undefined })}
          >
            Show all invoices
          </button>
        </section>
      )}
      <section aria-label="Invoice collection overview">
        <div className="collection-toolbar">
          <Filter state={state} value={book} set={setBook} business />
          <p className="collection-scope">
            Current invoice balances in selected business books · After linked receipts
          </p>
        </div>
        <div className="collection-summary" aria-label="Invoice collection summary">
          {[
            {
              label: "Still to collect",
              amount: review.outstanding,
              count: review.unpaidCount,
              filter: "unpaid",
              icon: "invoice" as const,
            },
            {
              label: "Past due",
              amount: review.overdue,
              count: review.overdueCount,
              filter: "overdue",
              icon: "calendar" as const,
            },
            {
              label: "Due within 30 days",
              amount: review.dueSoon,
              count: review.dueSoonCount,
              filter: "due-soon",
              icon: "income" as const,
            },
          ].map((item) => (
            <button
              key={item.filter}
              className={`collection-card ${item.filter === "overdue" && item.count ? "collection-overdue" : ""}`}
              aria-pressed={status === item.filter && !query}
              onClick={() => {
                setStatus(item.filter);
                setQuery("");
              }}
            >
              <span>
                <Icon kind={item.icon} size={18} />
                {item.label}
              </span>
              <strong>{money(item.amount)}</strong>
              <small>
                {item.count} {item.count === 1 ? "invoice" : "invoices"}
                <Icon kind="chevron" size={16} />
              </small>
            </button>
          ))}
        </div>
      </section>
      {link && (
        <LinkReceipt
          navigate={props.navigate}
          key={link.id}
          state={state}
          initial={link}
          sources={sources}
          writer={w}
          busy={busy}
          done={closeLink}
        />
      )}
      <section className="panel">
        <div className="planning-heading">
          <h2>Invoices</h2>
          <button
            className="primary"
            disabled={busy || w.saving}
            onClick={() =>
              setInvoice({
                id: uid(),
                bookId: book,
                reference: "",
                payer: "",
                issuedDate: today(),
                dueDate: today(),
                amount: "",
                status: "open",
                notes: "",
              })
            }
          >
            <Icon kind="plus" size={18} />
            Add invoice
          </button>
        </div>
        {invoice && (
          <Form
            key={invoice.id}
            kind="invoice"
            initial={invoice}
            writer={w}
            busy={busy}
            done={() => setInvoice(null)}
            cancel={() => setInvoice(null)}
          >
            {(v, set) => (
              <>
                <div className="two-col">
                  <Scalar
                    value={v}
                    set={set}
                    field="bookId"
                    label="Business"
                    options={bookOptions(state, true)}
                  />
                  <Scalar value={v} set={set} field="payer" label="Customer" />
                  <Scalar value={v} set={set} field="reference" label="Invoice reference" />
                  <Scalar
                    value={v}
                    set={set}
                    field="amount"
                    label="Invoice amount (USD)"
                    type="money"
                  />
                  <Scalar value={v} set={set} field="issuedDate" label="Issued date" type="date" />
                  <Scalar value={v} set={set} field="dueDate" label="Due date" type="date" />
                  <Scalar
                    value={v}
                    set={set}
                    field="status"
                    label="Status"
                    options={[
                      ["open", "Open"],
                      ["cancelled", "Cancelled"],
                    ]}
                  />
                  <Field label="Notes">
                    <textarea
                      rows={4}
                      maxLength={2000}
                      value={v.notes}
                      onChange={(e) => set({ ...v, notes: e.target.value })}
                    />
                  </Field>
                </div>
                <InvoiceItemComposer apply={(items) => set({ ...v, ...items })} />
              </>
            )}
          </Form>
        )}
        {!data.invoices.length && (
          <p>
            Add an invoice to track expected receipts. Record actual income in the ledger before
            linking a payment here.
          </p>
        )}
        {!!data.invoices.length && (
          <>
            <div className="invoice-filters">
              <Field label="Search invoices">
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Customer, reference or notes"
                />
              </Field>
              <Field label="Invoice status">
                <select value={status} onChange={(e) => setStatus(e.target.value)}>
                  <option value="all">All invoices</option>
                  <option value="unpaid">Unpaid</option>
                  <option value="overdue">Overdue</option>
                  <option value="due-soon">Due within 30 days</option>
                  <option value="part-paid">Part paid</option>
                  <option value="paid">Paid</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </Field>
            </div>
            <div className="recurring-results">
              <p role="status">
                {visible.length} of {review.rows.length} invoices · Unpaid first, then due date
              </p>
              {(query || status !== "all") && (
                <button
                  className="text-button"
                  onClick={() => {
                    setQuery("");
                    setStatus("all");
                  }}
                >
                  Clear invoice filters
                </button>
              )}
            </div>
          </>
        )}
        <div className="table-wrap" tabIndex={0}>
          <table className="invoice-table">
            <thead>
              <tr>
                <th>Invoice / customer</th>
                <th>Due</th>
                <th>Outstanding</th>
                <th>Status / actions</th>
              </tr>
            </thead>
            <tbody>
              {visible.map(({ invoice: i, outstanding, status: invoiceStatus, daysPastDue }) => {
                const history = balances.history(i.id);
                return (
                  <tr key={i.id}>
                    <th scope="row">
                      {i.reference}
                      <small>
                        {i.payer} · {state.books.find((b) => b.id === i.bookId)?.name}
                      </small>
                      {i.notes && <small className="invoice-notes">{i.notes}</small>}
                    </th>
                    <td>
                      {i.dueDate}
                      {daysPastDue > 0 ? (
                        <small className="invoice-past-due">
                          {daysPastDue} {daysPastDue === 1 ? "day" : "days"} past due
                        </small>
                      ) : outstanding > 0n && i.dueDate === asOf ? (
                        <small>Due today</small>
                      ) : null}
                    </td>
                    <td>
                      {money(outstanding)}
                      <small>Original {money(parseMoney(i.amount))}</small>
                      {i.status !== "cancelled" && outstanding < parseMoney(i.amount) && (
                        <small>{money(parseMoney(i.amount) - outstanding)} linked</small>
                      )}
                    </td>
                    <td>
                      <span className={`invoice-status invoice-${invoiceStatus}`}>
                        {invoiceStatusLabels[invoiceStatus]}
                      </span>
                      <div className="planning-actions">
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => setDocumentId(i.id)}
                        >
                          Print / reminder<span className="sr-only"> {i.reference}</span>
                        </button>
                        <button
                          className="text-button"
                          disabled={busy || w.saving}
                          onClick={() => setInvoice(i)}
                        >
                          Edit / cancel
                          <span className="sr-only"> {i.reference}</span>
                        </button>
                        {outstanding > 0n && (
                          <button
                            data-link-invoice={i.id}
                            className="text-button"
                            disabled={busy || w.saving}
                            onClick={(e) => {
                              linkTrigger.current = e.currentTarget;
                              setLink({
                                id: uid(),
                                invoiceId: i.id,
                                transactionId: "",
                                amount: "",
                              });
                            }}
                          >
                            Link recorded payment
                            <span className="sr-only"> {i.reference}</span>
                          </button>
                        )}
                      </div>
                      {history.length > 0 && (
                        <details className="invoice-payment-history">
                          <summary>
                            <Icon kind="chevron" size={14} />
                            Payment history
                            <span className="sr-only"> for {i.reference}</span>
                          </summary>
                          {history.map((p) => (
                            <small key={p.id}>
                              {money(parseMoney(p.amount))} · {receiptNames.get(p.transactionId)}
                              <br />
                              {!active(state, p.id)
                                ? `Link removed · ${state.voids.find((v) => v.targetId === p.id)?.reason}`
                                : active(state, p.transactionId)
                                  ? "Linked actual receipt"
                                  : "Receipt voided · balance reopened"}
                              <RouteLink
                                className="text-button receipt-source-link"
                                route={{
                                  page: "transactions",
                                  record: p.transactionId,
                                  activity: "all",
                                }}
                                navigate={props.navigate}
                              >
                                View recorded receipt
                                <span className="sr-only"> #{p.transactionId}</span>
                              </RouteLink>
                              {correct && active(state, p.id) && (
                                <button
                                  className="text-button"
                                  disabled={busy || w.saving}
                                  onClick={() => correct(p.id)}
                                >
                                  Remove payment link
                                  <span className="sr-only">
                                    {" "}
                                    for {i.reference}, {money(parseMoney(p.amount))}
                                  </span>
                                </button>
                              )}
                            </small>
                          ))}
                        </details>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!!data.invoices.length && !visible.length && (
          <div className="planning-empty">
            <h3>No matching invoices</h3>
            <p>Try a different customer, business book, or status.</p>
          </div>
        )}
      </section>
      <Section title="Processor settlements">
        <Details title="Record verified settlement">
          <p>
            Use the processor statement and bank deposit. Net = gross − refunds − fees − held +
            released. The ledger records each component; changing a financial record requires void
            and replacement.
          </p>
          <Form
            key={settlementKey}
            kind="settlement"
            initial={{
              id: settlementKey,
              bookId: book,
              date: today(),
              payer: "",
              reference: "",
              category: "",
              gross: "",
              refunds: "0",
              fees: "0",
              reserveHeld: "0",
              reserveReleased: "0",
              net: "",
              accountId: "",
              memo: "",
            }}
            writer={w}
            busy={busy}
            done={() => setSettlementKey(uid())}
          >
            {(v, set) => (
              <>
                <div className="two-col">
                  <Scalar
                    value={v}
                    set={(next) =>
                      set(next.bookId !== v.bookId ? { ...next, accountId: "" } : next)
                    }
                    field="bookId"
                    label="Business"
                    options={bookOptions(state, true)}
                  />
                  <Scalar
                    value={v}
                    set={set}
                    field="accountId"
                    label="Deposit bank"
                    options={accountOptions(state, v.bookId)}
                  />
                  <Scalar value={v} set={set} field="date" label="Deposit date" type="date" />
                  <Scalar value={v} set={set} field="payer" label="Processor / payer" />
                  <Scalar value={v} set={set} field="reference" label="Reference" optional />
                  <SuggestedField
                    label="Income category"
                    value={v.category}
                    change={(category) => set({ ...v, category })}
                    choices={categoryNames(state, "business-income")}
                    choiceLabel="Use saved income category"
                  />
                  {(
                    [
                      ["gross", "Gross"],
                      ["refunds", "Refunds"],
                      ["fees", "Fees"],
                      ["reserveHeld", "Reserve held"],
                      ["reserveReleased", "Reserve released"],
                      ["net", "Verified net deposit"],
                    ] as const
                  ).map(([field, label]) => (
                    <Scalar
                      key={field}
                      value={v}
                      set={set}
                      field={field}
                      label={`${label} (USD)`}
                      type="money"
                    />
                  ))}
                  <Scalar value={v} set={set} field="memo" label="Memo" optional />
                </div>
                <label className="portfolio-check">
                  <input type="checkbox" required /> I checked these components against the
                  processor statement and bank deposit.
                </label>
              </>
            )}
          </Form>
        </Details>
        <div className="table-wrap" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th>Settlement</th>
                <th>Gross</th>
                <th>Refunds</th>
                <th>Fees</th>
                <th>Held</th>
                <th>Released</th>
                <th>Net / status</th>
              </tr>
            </thead>
            <tbody>
              {data.settlements
                .filter((s) => !book || s.bookId === book)
                .map((s) => (
                  <tr key={s.id}>
                    <th>
                      {s.payer}
                      <small>
                        {s.date} · {s.reference} ·{" "}
                        {state.books.find((b) => b.id === s.bookId)?.name}
                      </small>
                    </th>
                    {[s.gross, s.refunds, s.fees, s.reserveHeld, s.reserveReleased, s.net].map(
                      (n, i) => (
                        <td key={i}>
                          {money(parseMoney(n))}
                          {i === 5 && (
                            <>
                              <small>Recorded ledger deposit</small>
                              <History
                                state={state}
                                id={s.id}
                                correct={correct}
                                busy={busy || w.saving}
                              />
                            </>
                          )}
                        </td>
                      ),
                    )}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        {!data.settlements.some((s) => !book || s.bookId === book) && (
          <p>
            {data.settlements.length
              ? "No settlements match the selected book."
              : "No settlements recorded. Add one when you have a verified processor payout."}
          </p>
        )}
      </Section>
    </Frame>
  );
}

export function ForecastPage(props: PortfolioPageProps) {
  const { state, busy } = props,
    data = useMemo(() => portfolioData(state), [state]),
    w = usePortfolioSubmit(props);
  const [asOf, setAsOf] = useState(today()),
    [days, setDays] = useState("90"),
    [scenario, setScenario] = useState<Scenario>("base"),
    [book, setBook] = useState(""),
    [exclude, setExclude] = useState<string[]>([]);
  const [goal, setGoal] = useState<PortfolioValues["goal"] | null>(null),
    [manual, setManual] = useState<PortfolioValues["forecast-event"] | null>(null);
  const [periodError, setPeriodError] = useState("");
  function changePeriod(date: string, horizon: string) {
    try {
      addDays(date, Number(horizon));
      setAsOf(date);
      setDays(horizon);
      setPeriodError("");
    } catch {
      setPeriodError("Choose a valid date and horizon ending by December 31, 9999.");
    }
  }
  const goalRows = useMemo(
    () => new Map(goalProgress(state, asOf).map((row) => [row.goal.id, row])),
    [state, asOf],
  );
  const forecastDays = Number(days);
  const result = useMemo(
    () => forecast(state, { asOf, days: forecastDays, scenario, exclude }),
    [state, asOf, forecastDays, scenario, exclude],
  );
  const candidates = useMemo(
    () => forecast(state, { asOf, days: forecastDays, scenario }),
    [state, asOf, forecastDays, scenario],
  );
  const choices = useMemo(
    () => [
      ...new Map(
        [...candidates.events, ...candidates.overdue]
          .filter((e) => e.source !== "recorded")
          .map((e) => [e.id, e]),
      ).values(),
    ],
    [candidates],
  );
  return (
    <Frame page="forecast" title="Cash forecast & goals" writer={w}>
      <RouteLink route={{ page: "support-forecast" }}>
        Compare care, benefits and savings in Support forecast
      </RouteLink>
      <p className="quiet">
        Expected cash, not actual income. Business cash stays separate from household cash;
        consolidated business totals do not make those funds available to the household.
      </p>
      <section className="panel">
        <div className="two-col">
          <Input
            label="As of"
            value={asOf}
            type="date"
            change={(v) => {
              if (v) changePeriod(v, days);
            }}
          />
          <Input
            label="Horizon"
            value={days}
            options={[
              ["30", "30 days"],
              ["90", "90 days"],
              ["365", "365 days"],
            ]}
            change={(v) => {
              if (["30", "90", "365"].includes(v)) changePeriod(asOf, v);
            }}
          />
          <Input
            label="Scenario"
            value={scenario}
            options={[
              ["base", "Base"],
              ["optimistic", "Optimistic (base + optimistic events)"],
              ["conservative", "Conservative (base + conservative events)"],
            ]}
            change={(v) => {
              if (["base", "optimistic", "conservative"].includes(v)) setScenario(v as Scenario);
            }}
          />
          <Filter state={state} value={book} set={setBook} />
        </div>
        {periodError && <p role="alert">{periodError}</p>}
        <p className="forecast-period">
          Forecast period: after {asOf} through {result.end}
        </p>
        <Details title="How this forecast works">
          <p>
            Recorded future bank movements are included once. Credit cards and new card purchases
            are excluded. Add expected card repayments as bank-funded recurring or manual outflows.
          </p>
        </Details>
        <Details title="Review sources and prevent overlapping estimates">
          <p>
            Open invoices use remaining balances after active receipt links. Active bank-funded
            recurring templates and selected scenario events are also included. If an invoice,
            recurring template, manual estimate, or recorded scheduled receipt describes the same
            money, exclude the duplicate estimate here. Inclusion choices apply to this preview
            only. No matching is guessed.
          </p>
          {choices.length === 0 ? (
            <p>
              No estimated sources in this period. Add an invoice, active recurring bank template,
              or manual forecast event.
            </p>
          ) : (
            choices
              .filter((e) => !book || e.bookId === book)
              .map((e) => (
                <label key={e.id} className="portfolio-check">
                  <input
                    type="checkbox"
                    checked={!exclude.includes(e.id)}
                    onChange={(ev) =>
                      setExclude(
                        ev.target.checked
                          ? exclude.filter((id) => id !== e.id)
                          : [...exclude, e.id],
                      )
                    }
                  />
                  <span>
                    {e.name} · {e.source} · {state.books.find((b) => b.id === e.bookId)?.name} ·{" "}
                    {money(e.cents)}
                    {e.source === "recurring" ? " each occurrence" : ""}
                  </span>
                </label>
              ))
          )}
        </Details>
      </section>
      <Section title="Expected bank cash">
        <div className="portfolio-summary">
          {(
            [
              ["Household", result.household],
              ["Businesses combined", result.business],
            ] as const
          ).map(([name, t]) => (
            <div key={name}>
              <h3>{name}</h3>
              <p>
                End cash <strong>{money(t.end)}</strong>
              </p>
              <p>
                Reserved {money(t.reserved)} · Available {money(t.available)}
              </p>
            </div>
          ))}
        </div>
        <div className="table-wrap" tabIndex={0}>
          <table>
            <caption>Per-book forecast · negative values signal a projected shortfall</caption>
            <thead>
              <tr>
                <th>Book</th>
                <th>Starting bank cash</th>
                <th>Low cash / date</th>
                <th>End cash</th>
                <th>Reserved</th>
                <th>End available</th>
                <th>Lowest available</th>
              </tr>
            </thead>
            <tbody>
              {result.books
                .filter((b) => !book || b.bookId === book)
                .map((b) => (
                  <tr key={b.bookId}>
                    <th>{b.name}</th>
                    <td>{money(b.starting)}</td>
                    <td className={b.low < 0n ? "portfolio-negative" : ""}>
                      {money(b.low)}
                      <small>{b.lowDate}</small>
                    </td>
                    <td>{money(b.end)}</td>
                    <td>{money(b.reserved)}</td>
                    <td className={b.available < 0n ? "portfolio-negative" : ""}>
                      {money(b.available)}
                    </td>
                    <td className={b.lowAvailable < 0n ? "portfolio-negative" : ""}>
                      {money(b.lowAvailable)}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        <Details title="Dated cash movements">
          <div className="table-wrap" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Book / source</th>
                  <th>Movement</th>
                  <th>Cash change</th>
                </tr>
              </thead>
              <tbody>
                {result.events
                  .filter((e) => !book || e.bookId === book)
                  .map((e, i) => (
                    <tr key={`${e.id}:${i}`}>
                      <td>{e.date}</td>
                      <td>
                        {state.books.find((b) => b.id === e.bookId)?.name}
                        <small>
                          {e.source === "recorded"
                            ? "Recorded scheduled bank movement"
                            : `Expected · ${e.source}`}
                        </small>
                      </td>
                      <td>{e.name}</td>
                      <td>{money(e.cents)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </Details>
      </Section>
      <CashPlanning
        state={state}
        options={{ asOf, days: Number(days), scenario, exclude }}
        bookFilter={book}
      />
      <Section title="Due as of forecast start · excluded from projected cash">
        <p>
          Resolve these dates or record actual receipts/payments before including them in a future
          period. An overdue recurring template is listed once; future catch-up occurrences are not
          assumed.
        </p>
        <ul className="planning-list">
          {result.overdue
            .filter((e) => !book || e.bookId === book)
            .map((e) => (
              <li key={e.id}>
                <span>
                  {e.name}
                  <small>
                    {e.date} · {state.books.find((b) => b.id === e.bookId)?.name} · {e.source}
                  </small>
                </span>
                {money(e.cents)}
              </li>
            ))}
        </ul>
        {!result.overdue.some((e) => !book || e.bookId === book) && (
          <p>
            {result.overdue.length
              ? "No overdue estimates match the selected book."
              : "No included estimates due on or before the forecast start."}
          </p>
        )}
      </Section>
      <Section title="Cash reserves & goals">
        <p>
          Set aside part of your bank balance for annual bills, taxes, or a savings goal. Earmarking
          money reduces available cash without moving it. Targets stay separate from the amount you
          have reserved. Update each earmark when you spend it. These are current configuration
          amounts, including when the forecast As of date is in the past.
        </p>
        <button
          className="secondary"
          disabled={busy || w.saving}
          onClick={() =>
            setGoal({
              id: uid(),
              bookId: book,
              name: "",
              target: "",
              reserved: "0",
              dueDate: "",
              kind: "goal",
              archived: false,
              notes: "",
            })
          }
        >
          Add reserve or goal
        </button>
        {goal && (
          <Form
            key={goal.id}
            kind="goal"
            initial={goal}
            writer={w}
            busy={busy}
            done={() => setGoal(null)}
            cancel={() => setGoal(null)}
          >
            {(v, set) => (
              <>
                <div className="two-col">
                  <Scalar
                    value={v}
                    set={set}
                    field="bookId"
                    label="Book"
                    options={bookOptions(state)}
                  />
                  <Scalar value={v} set={set} field="name" label="Fund name" />
                  <Scalar
                    value={v}
                    set={set}
                    field="kind"
                    label="Fund type"
                    options={[
                      ["reserve", "Cash reserve"],
                      ["tax", "Tax earmark"],
                      ["annual-bill", "Annual bill"],
                      ["goal", "Goal"],
                    ]}
                  />
                  <Scalar value={v} set={set} field="target" label="Target (USD)" type="money" />
                  <Scalar
                    value={v}
                    set={set}
                    field="reserved"
                    label="Currently earmarked (USD)"
                    type="money"
                  />
                  <Scalar
                    value={v}
                    set={set}
                    field="dueDate"
                    label="Target date (optional)"
                    type="date"
                    optional
                  />
                  <Scalar value={v} set={set} field="notes" label="Notes" optional />
                </div>
              </>
            )}
          </Form>
        )}
        <ul className="planning-list">
          {data.goals
            .filter((g) => !book || g.bookId === book)
            .map((g) => (
              <li key={g.id}>
                <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                  <strong>
                    {g.name}
                    {g.archived ? " · Archived" : ""}
                  </strong>
                  <small>
                    {state.books.find((b) => b.id === g.bookId)?.name} · {goalLabels[g.kind]} ·{" "}
                    {g.dueDate || "No due date"}
                  </small>
                  <GoalProgress state={state} progress={goalRows.get(g.id)!} asOf={asOf} />
                </div>
                <div className="planning-actions">
                  <button
                    className="text-button"
                    disabled={busy || w.saving}
                    onClick={() => setGoal(g)}
                  >
                    Edit earmark / rollover
                  </button>
                  <button
                    className="text-button"
                    disabled={busy || w.saving}
                    onClick={() => void w.save("goal", { ...g, archived: !g.archived })}
                  >
                    {g.archived ? "Restore" : "Archive"}
                  </button>
                </div>
              </li>
            ))}
        </ul>
      </Section>
      <Section title="Manual forecast events">
        <p>
          Use expected receipts and spending that are not represented by another included source.
          Loans and owner movements enter cash forecasts through their recorded ledger bank postings
          only; do not estimate them again here.
        </p>
        <button
          className="secondary"
          disabled={busy || w.saving}
          onClick={() =>
            setManual({
              id: uid(),
              bookId: book,
              name: "",
              date: addDays(asOf, 1),
              amount: "",
              direction: "out",
              scenario: "base",
              active: true,
            })
          }
        >
          Add forecast event
        </button>
        {manual && (
          <Form
            key={manual.id}
            kind="forecast-event"
            initial={manual}
            writer={w}
            busy={busy}
            done={() => setManual(null)}
            cancel={() => setManual(null)}
          >
            {(v, set) => (
              <>
                <div className="two-col">
                  <Scalar
                    value={v}
                    set={set}
                    field="bookId"
                    label="Book"
                    options={bookOptions(state)}
                  />
                  <Scalar value={v} set={set} field="name" label="Expected event" />
                  <Scalar value={v} set={set} field="date" label="Expected date" type="date" />
                  <Scalar value={v} set={set} field="amount" label="Amount (USD)" type="money" />
                  <Scalar
                    value={v}
                    set={set}
                    field="direction"
                    label="Cash direction"
                    options={[
                      ["in", "Incoming"],
                      ["out", "Outgoing"],
                    ]}
                  />
                  <Scalar
                    value={v}
                    set={set}
                    field="scenario"
                    label="Scenario"
                    options={[
                      ["base", "All scenarios (base)"],
                      ["optimistic", "Optimistic only"],
                      ["conservative", "Conservative only"],
                    ]}
                  />
                </div>
              </>
            )}
          </Form>
        )}
        <ul className="planning-list">
          {data.forecastEvents
            .filter((e) => !book || e.bookId === book)
            .map((e) => (
              <li key={e.id}>
                <span>
                  {e.name}
                  <small>
                    {e.date} · {state.books.find((b) => b.id === e.bookId)?.name} · {e.direction} ·{" "}
                    {money(parseMoney(e.amount))} · {e.scenario} ·{" "}
                    {e.active ? "Active" : "Inactive"}
                  </small>
                </span>
                <button
                  className="text-button"
                  disabled={busy || w.saving}
                  onClick={() => setManual(e)}
                >
                  Edit
                </button>
                <button
                  className="text-button"
                  disabled={busy || w.saving}
                  onClick={() => void w.save("forecast-event", { ...e, active: !e.active })}
                >
                  {e.active ? "Deactivate" : "Activate"}
                </button>
              </li>
            ))}
        </ul>
      </Section>
    </Frame>
  );
}

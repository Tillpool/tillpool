import { useMemo, useState } from "react";
import { money, type State } from "../shared/domain.js";
import { decimal, parseMoney } from "../shared/money.js";
import {
  allocateAmount,
  portfolioData,
  sharedOutstanding,
  type PortfolioValues,
} from "../shared/portfolio.js";
import { categoryNames } from "../shared/workspace.js";
import { SuggestedField, today } from "./ui.js";
import {
  PortfolioForm as Form,
  PortfolioInput as Input,
  PortfolioScalar as Scalar,
  usePortfolioSubmit,
  type PortfolioWriter as Writer,
} from "./portfolio-forms.js";
import {
  Details,
  Filter,
  Frame,
  History,
  Section,
  accountOptions,
  bookOptions,
  uid,
  type PortfolioPageProps,
} from "./portfolio-ui.js";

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
                  const outstanding = sharedOutstanding(state, e.id, a.bookId, undefined, data);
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

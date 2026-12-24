import { useEffect, useMemo, useRef, useState } from "react";
import type { State } from "../shared/domain.js";
import { decimal, money, parseMoney } from "../shared/money.js";
import { paymentAccounts } from "../shared/accounts.js";
import {
  advanceOutstanding,
  businessFinanceData,
  businessLoanOutstanding,
  businessReports,
  buildYearEndPackage,
  ownerStatements,
  type BusinessFinanceKind,
  type BusinessLoan,
  type BusinessLoanAdvance,
  type BusinessLoanRepayment,
} from "../shared/business-finance.js";
import { portfolioData } from "../shared/portfolio.js";
import type { FinanceCommand } from "../shared/finance-types.js";
import type { Route } from "./routes.js";
import { RouteLink } from "./route-link.js";
import { PeriodFilter, periodLabel } from "./period-filter.js";
import { presetRange } from "./preferences.js";
import { PageTitle, Field, Icon, download, today, type Submission } from "./ui.js";
import "./business-finance.css";

export interface BusinessFinancePageProps {
  state: State;
  busy: boolean;
  submit: (command: Submission) => Promise<boolean>;
  navigate: (route: Route) => void;
  route: Route;
}
const uid = () => crypto.randomUUID();
const version = (state: State, loanId: string) =>
  [...state.financeEvents]
    .reverse()
    .find((e) => e.type === "business-loan" && e.value.id === loanId)?.id ?? null;
const isActive = (state: State, id: string) => !state.voids.some((v) => v.targetId === id);
function Amount({
  label,
  value,
  change,
  zero = false,
}: {
  label: string;
  value: string;
  change: (v: string) => void;
  zero?: boolean;
}) {
  return (
    <Field label={label} hint={zero ? "Use 0.00 when none." : "USD, at most two decimal places."}>
      <input
        required
        inputMode="decimal"
        pattern="[0-9]+([.][0-9]{1,2})?"
        value={value}
        onChange={(e) => change(e.target.value)}
      />
    </Field>
  );
}
function useBusinessWriter(props: BusinessFinancePageProps) {
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });
  const lock = useRef(false),
    pending = useRef(new Map<string, FinanceCommand>());
  const [saving, setSaving] = useState(false),
    [message, setMessage] = useState("");
  async function save(
    kind: BusinessFinanceKind,
    value: BusinessLoan | BusinessLoanAdvance | BusinessLoanRepayment,
    loanId: string,
    baseline: string | null,
  ) {
    if (lock.current || latest.current.busy) return false;
    if (version(latest.current.state, loanId) !== baseline) {
      setMessage(
        "This loan changed while you were editing. Your draft is kept. Cancel and reopen to review the current loan.",
      );
      return false;
    }
    const key = JSON.stringify({ kind, value });
    const command =
      pending.current.get(key) ??
      ({
        id: kind === "business-loan" ? uid() : value.id,
        expectedRevision: latest.current.state.revision,
        type: "finance-change",
        payload: { kind, value: { ...value } },
      } satisfies FinanceCommand);
    pending.current.set(key, command);
    lock.current = true;
    setSaving(true);
    setMessage("");
    try {
      const ok = await latest.current.submit({
        ...command,
        expectedRevision: latest.current.state.revision,
      });
      if (ok) {
        pending.current.delete(key);
        setMessage("Saved.");
      } else setMessage("Could not save. Your draft is kept; review the error and retry.");
      return ok;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save. Your draft is kept.");
      return false;
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }
  return { save, saving, message };
}
type Writer = ReturnType<typeof useBusinessWriter>;
function LoanEditor({
  state,
  initial,
  writer,
  busy,
  done,
}: {
  state: State;
  initial: BusinessLoan;
  writer: Writer;
  busy: boolean;
  done: () => void;
}) {
  const [draft, setDraft] = useState(initial),
    [baseline] = useState(() => version(state, initial.id));
  const stale = version(state, initial.id) !== baseline,
    history = businessFinanceData(state).advances.some((a) => a.loanId === initial.id);
  const businessOptions = state.books.filter((b) => b.kind === "business");
  const change = <K extends keyof BusinessLoan>(key: K, value: BusinessLoan[K]) =>
    setDraft({ ...draft, [key]: value });
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current?.querySelector<HTMLInputElement | HTMLSelectElement>("input, select")?.focus();
  }, []);
  return (
    <form
      ref={form}
      className="business-editor"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!stale && (await writer.save("business-loan", draft, draft.id, baseline))) done();
      }}
    >
      <h3>{baseline ? "Edit loan definition" : "Define a business loan"}</h3>
      {stale && (
        <p className="alert error" role="alert">
          This loan changed. Your draft is kept; cancel and reopen it to review the current version.
        </p>
      )}
      <fieldset disabled={busy || writer.saving}>
        <Field label="Loan name">
          <input
            required
            maxLength={140}
            value={draft.name}
            onChange={(e) => change("name", e.target.value)}
          />
        </Field>
        <div className="business-fields">
          <Field label="Lender business">
            <select
              required
              disabled={history}
              value={draft.lenderBookId}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  lenderBookId: e.target.value,
                  lenderAccountId: "",
                  ...(e.target.value === draft.borrowerBookId
                    ? { borrowerBookId: "", borrowerAccountId: "" }
                    : {}),
                })
              }
            >
              <option value="">Choose lender…</option>
              {businessOptions.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Borrower business">
            <select
              required
              disabled={history}
              value={draft.borrowerBookId}
              onChange={(e) =>
                setDraft({ ...draft, borrowerBookId: e.target.value, borrowerAccountId: "" })
              }
            >
              <option value="">Choose borrower…</option>
              {businessOptions
                .filter((b) => b.id !== draft.lenderBookId)
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
            </select>
          </Field>
          <Field label="Lender bank account">
            <select
              required
              disabled={history || !draft.lenderBookId}
              value={draft.lenderAccountId}
              onChange={(e) => change("lenderAccountId", e.target.value)}
            >
              <option value="">Choose bank…</option>
              {(draft.lenderBookId ? paymentAccounts(state, draft.lenderBookId, "bank") : []).map(
                (a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ),
              )}
            </select>
          </Field>
          <Field label="Borrower bank account">
            <select
              required
              disabled={history || !draft.borrowerBookId}
              value={draft.borrowerAccountId}
              onChange={(e) => change("borrowerAccountId", e.target.value)}
            >
              <option value="">Choose bank…</option>
              {(draft.borrowerBookId
                ? paymentAccounts(state, draft.borrowerBookId, "bank")
                : []
              ).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Start date">
            <input
              required
              disabled={history}
              type="date"
              min={state.openingDate}
              value={draft.startDate}
              onChange={(e) => change("startDate", e.target.value)}
            />
          </Field>
          <Field label="Status">
            <select
              value={draft.archived ? "archived" : "active"}
              onChange={(e) => change("archived", e.target.value === "archived")}
            >
              <option value="active">Active</option>
              <option value="archived">Archived — repayments remain available</option>
            </select>
          </Field>
        </div>
        {history && (
          <p className="muted">
            Books, bank accounts and start date are fixed after the first advance.
          </p>
        )}
        <Field label="Notes">
          <textarea
            maxLength={2000}
            value={draft.notes}
            onChange={(e) => change("notes", e.target.value)}
          />
        </Field>
        <div className="business-actions">
          <button type="button" className="secondary" onClick={done}>
            Cancel editing
          </button>
          <button type="submit" className="primary" disabled={stale}>
            {writer.saving ? "Saving…" : "Save loan definition"}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
function MovementEditor({
  state,
  loan,
  repayment,
  writer,
  busy,
  done,
}: {
  state: State;
  loan: BusinessLoan;
  repayment: boolean;
  writer: Writer;
  busy: boolean;
  done: () => void;
}) {
  const [baseline] = useState(() => version(state, loan.id));
  const [draft, setDraft] = useState<BusinessLoanRepayment>(() => ({
    id: uid(),
    loanId: loan.id,
    advanceId: "",
    date: today() < loan.startDate ? loan.startDate : today(),
    principal: "",
    interest: "0.00",
    total: "",
    lenderAccountId: loan.lenderAccountId,
    borrowerAccountId: loan.borrowerAccountId,
    memo: "",
  }));
  const stale = version(state, loan.id) !== baseline;
  const advances = businessFinanceData(state).advances.filter(
    (a) => a.loanId === loan.id && isActive(state, a.id),
  );
  const advance = advances.find((a) => a.id === draft.advanceId);
  const accountName = (id: string) => state.accounts.find((a) => a.id === id)?.name ?? id;
  const bookName = (id: string) => state.books.find((b) => b.id === id)?.name ?? id;
  let sum = "Enter principal and interest";
  if (repayment)
    try {
      sum = `Principal + interest: ${money(parseMoney(draft.principal) + parseMoney(draft.interest))}`;
    } catch {
      /* Keep incomplete fields editable. */
    }
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current?.querySelector<HTMLInputElement | HTMLSelectElement>("input, select")?.focus();
  }, []);
  return (
    <form
      ref={form}
      className="business-editor"
      onSubmit={async (event) => {
        event.preventDefault();
        if (stale) return;
        const { advanceId: _advance, interest: _interest, total: _total, ...advanceValue } = draft;
        if (
          await writer.save(
            repayment ? "business-loan-repayment" : "business-loan-advance",
            repayment ? draft : advanceValue,
            loan.id,
            baseline,
          )
        )
          done();
      }}
    >
      <h3>
        {repayment ? "Record repayment" : "Record advance"} · {loan.name}
      </h3>
      <p>
        {repayment ? bookName(loan.borrowerBookId) : bookName(loan.lenderBookId)} →{" "}
        {repayment ? bookName(loan.lenderBookId) : bookName(loan.borrowerBookId)}
      </p>
      <p className="muted">
        Lender: {accountName(loan.lenderAccountId)} · Borrower:{" "}
        {accountName(loan.borrowerAccountId)}. This records a real bank movement in both books.
      </p>
      {stale && (
        <p className="alert error" role="alert">
          The loan definition changed. Your draft is kept. Cancel and reopen it before saving.
        </p>
      )}
      <fieldset disabled={busy || writer.saving}>
        {repayment && (
          <Field
            label="Advance being repaid"
            hint={
              advance
                ? `${money(advanceOutstanding(state, advance.id))} principal remaining.`
                : "Select the specific advance this payment repays."
            }
          >
            <select
              required
              value={draft.advanceId}
              onChange={(e) => {
                const selected = advances.find((a) => a.id === e.target.value);
                setDraft({
                  ...draft,
                  advanceId: e.target.value,
                  date: selected && draft.date < selected.date ? selected.date : draft.date,
                });
              }}
            >
              <option value="">Choose advance…</option>
              {advances.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.date} · {money(a.principal === "" ? 0n : parseMoney(a.principal))} · {a.id}
                </option>
              ))}
            </select>
          </Field>
        )}
        <div className="business-fields">
          <Field label="Movement date">
            <input
              required
              type="date"
              min={advance?.date ?? loan.startDate}
              value={draft.date}
              onChange={(e) => setDraft({ ...draft, date: e.target.value })}
            />
          </Field>
          <Amount
            label={repayment ? "Principal repaid" : "Principal advanced"}
            zero={repayment}
            value={draft.principal}
            change={(principal) => setDraft({ ...draft, principal })}
          />
          {repayment && (
            <>
              <Amount
                label="Explicit interest paid"
                zero
                value={draft.interest}
                change={(interest) => setDraft({ ...draft, interest })}
              />
              <Amount
                label="Total bank payment"
                value={draft.total}
                change={(total) => setDraft({ ...draft, total })}
              />
            </>
          )}
        </div>
        {repayment && advance && (
          <div className="business-actions">
            <button
              className="secondary small"
              type="button"
              onClick={() =>
                setDraft({ ...draft, principal: decimal(advanceOutstanding(state, advance.id)) })
              }
            >
              Use remaining principal · {money(advanceOutstanding(state, advance.id))}
            </button>
          </div>
        )}
        {repayment && (
          <p className="muted">
            {sum}. Enter the actual total bank payment to confirm the split. Interest is posted as
            lender income and borrower expense.
          </p>
        )}
        <Field label="Memo">
          <input
            maxLength={200}
            value={draft.memo}
            onChange={(e) => setDraft({ ...draft, memo: e.target.value })}
          />
        </Field>
        <div className="business-actions">
          <button type="button" className="secondary" onClick={done}>
            Cancel movement
          </button>
          <button className="primary" type="submit" disabled={stale}>
            {writer.saving
              ? "Saving…"
              : repayment
                ? "Record repayment in both books"
                : "Record advance in both books"}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
export function BusinessReportsPage(props: BusinessFinancePageProps) {
  const { state, busy, navigate, route } = props;
  const writer = useBusinessWriter(props);
  const [loanDraft, setLoanDraft] = useState<BusinessLoan | null>(null);
  const [movement, setMovement] = useState<{ loan: BusinessLoan; repayment: boolean } | null>(null);
  const businesses = state.books.filter((b) => b.kind === "business");
  const book = route.book ?? "all";
  const bookValid = book === "all" || businesses.some((b) => b.id === book);
  const section = route.businessSection ?? "performance";
  const range = useMemo(
    () =>
      route.from !== undefined || route.through !== undefined
        ? { from: route.from || undefined, through: route.through || undefined }
        : presetRange("Year to date", today()),
    [route.from, route.through],
  );
  const context: Route = {
    page: "business-reports",
    book,
    from: range.from ?? "",
    through: range.through ?? "",
    businessSection: route.businessSection,
  };
  const allReports = useMemo(() => businessReports(state, range), [state, range]);
  const reports = useMemo(
    () => allReports.filter((r) => book === "all" || r.bookId === book),
    [allReports, book],
  );
  const allStatements = useMemo(() => ownerStatements(state, range), [state, range]);
  const statements = useMemo(
    () => allStatements.filter((r) => book === "all" || r.bookId === book),
    [allStatements, book],
  );
  const portfolio = portfolioData(state),
    data = businessFinanceData(state);
  const loans = data.loans.filter(
    (l) => book === "all" || l.lenderBookId === book || l.borrowerBookId === book,
  );
  const bookName = (id: string) => state.books.find((b) => b.id === id)?.name ?? id;
  const total = (key: "incomeCents" | "expenseCents" | "netCents") =>
    reports.reduce((n, r) => n + BigInt(r[key]), 0n);
  const editing = !!loanDraft || !!movement;
  const actionsDisabled = busy || writer.saving || editing;
  return (
    <div className="business-finance-page business-reports-page">
      <div className="page-heading business-heading">
        <div>
          <PageTitle page="business-reports">Business reports</PageTitle>
          <p className="quiet">Performance, owner activity and loans across your businesses.</p>
        </div>
        <RouteLink
          className="secondary"
          disabled={!bookValid}
          route={{
            page: "year-end",
            book,
            from: `${(range.from ?? range.through ?? today()).slice(0, 4)}-01-01`,
          }}
          navigate={navigate}
        >
          <Icon kind="folder" size={18} />
          Year-end package
        </RouteLink>
      </div>
      <div className="business-report-filters">
        <Field label="Business">
          <select
            value={book}
            disabled={busy}
            onChange={(e) => navigate({ ...context, book: e.target.value })}
          >
            <option value="all">All businesses</option>
            {!bookValid && <option value={book}>Business unavailable</option>}
            {businesses.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </Field>
        <div hidden={section === "loans"} className="business-period">
          <PeriodFilter
            key={`${range.from ?? ""}/${range.through ?? ""}`}
            range={range}
            setRange={(r) => navigate({ ...context, from: r.from ?? "", through: r.through ?? "" })}
          />
        </div>
      </div>
      <nav className="business-report-nav" aria-label="Business report sections">
        {(
          [
            { id: "performance", label: "Performance", icon: "chart" },
            { id: "owners", label: "Owners", icon: "ownership" },
            { id: "loans", label: "Loans", icon: "transfer" },
          ] as const
        ).map((tab) => (
          <RouteLink
            key={tab.id}
            route={{ ...context, businessSection: tab.id === "performance" ? undefined : tab.id }}
            navigate={navigate}
            current={section === tab.id}
          >
            <Icon kind={tab.icon} size={18} />
            {tab.label}
          </RouteLink>
        ))}
      </nav>
      {!bookValid && (
        <div className="panel business-empty">
          <p>
            This business is unavailable in this workspace. Choose another business to continue.
          </p>
          <RouteLink className="secondary" route={{ ...context, book: "all" }} navigate={navigate}>
            Show all businesses
          </RouteLink>
        </div>
      )}
      <section
        className="panel"
        aria-labelledby="business-performance"
        hidden={section !== "performance" || !bookValid}
      >
        <div className="business-heading">
          <h2 id="business-performance">Income & expenses</h2>
          <span className="business-period-label">{periodLabel(range)} · USD</span>
        </div>
        {!businesses.length ? (
          <div className="business-empty">
            <p>Add a business book to begin reporting.</p>
            <RouteLink className="secondary" route={{ page: "configuration" }} navigate={navigate}>
              Manage businesses
            </RouteLink>
          </div>
        ) : (
          <>
            <dl className="business-report-totals">
              <div>
                <dt>Income</dt>
                <dd>{money(total("incomeCents"))}</dd>
              </div>
              <div>
                <dt>Expenses</dt>
                <dd>{money(total("expenseCents"))}</dd>
              </div>
              <div>
                <dt>Net income</dt>
                <dd>{money(total("netCents"))}</dd>
              </div>
            </dl>
            <div className="table-wrap">
              <table className="business-performance-table">
                <caption className="sr-only">
                  Business performance for {periodLabel(range)}. Loan principal is excluded from
                  income and expenses.
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Business</th>
                    <th scope="col">Income</th>
                    <th scope="col">Expenses</th>
                    <th scope="col">Net</th>
                    <th scope="col">Activity</th>
                  </tr>
                </thead>
                <tbody>
                  {reports.map((r) => (
                    <tr key={r.bookId}>
                      <th scope="row">
                        {bookName(r.bookId)}
                        {r.missingOwnership.length > 0 && (
                          <small className="business-ownership-warning">
                            Ownership needs review
                          </small>
                        )}
                      </th>
                      <td>{money(r.incomeCents)}</td>
                      <td>{money(r.expenseCents)}</td>
                      <td>{money(r.netCents)}</td>
                      <td>
                        <RouteLink
                          route={{
                            page: "transactions",
                            book: r.bookId,
                            from: context.from,
                            through: context.through,
                            activity: "all",
                          }}
                          navigate={navigate}
                        >
                          View activity<span className="sr-only"> for {bookName(r.bookId)}</span>
                        </RouteLink>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="quiet">
              Totals come from the ledger. Owner capital and loan principal do not count as income
              or expenses.
            </p>
            <details className="business-household-estimates">
              <summary>Household ownership estimates</summary>
              <p className="muted">
                Dated ownership determines the household share of each entry. These estimates
                include only owners linked to household people; they describe ownership share,
                rather than cash distributions.
              </p>
              <div className="table-wrap">
                <table>
                  <caption className="sr-only">
                    Household estimates for {periodLabel(range)}
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Business</th>
                      <th scope="col">Household income</th>
                      <th scope="col">Household expenses</th>
                      <th scope="col">Household net</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reports.map((r) => (
                      <tr key={r.bookId}>
                        <th scope="row">
                          {bookName(r.bookId)}
                          {r.missingOwnership.length > 0 && (
                            <small>
                              Missing ownership:{" "}
                              {[...new Set(r.missingOwnership.map((m) => m.date))].join(", ")}.
                              Unallocated income {money(r.unallocatedIncomeCents)}, expenses{" "}
                              {money(r.unallocatedExpenseCents)}.
                            </small>
                          )}
                        </th>
                        <td>{money(r.householdIncomeCents)}</td>
                        <td>{money(r.householdExpenseCents)}</td>
                        <td>{money(r.householdNetCents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <RouteLink route={{ page: "ownership" }} navigate={navigate}>
                Manage ownership
              </RouteLink>
            </details>
          </>
        )}
      </section>
      <section
        className="panel"
        aria-labelledby="owner-statements"
        hidden={section !== "owners" || !bookValid}
      >
        <div className="business-heading">
          <h2 id="owner-statements">Owner statements</h2>
          <RouteLink className="secondary" route={{ page: "ownership" }} navigate={navigate}>
            <Icon kind="ownership" size={18} />
            Manage ownership
          </RouteLink>
        </div>
        <p className="muted">
          Period cash activity is separate from income. Amounts owed include history before the
          period. Outside owners are records in the ownership register, not household people.
        </p>
        {!statements.length ? (
          <p className="business-empty">
            No owner history in this period. Add dated ownership and record owner activity on the
            Ownership page.
          </p>
        ) : (
          <div className="table-wrap">
            <table>
              <caption>
                Contributions, draws, owner loans and owner-paid expenses. Unassigned household
                reimbursements remain in the ledger.
              </caption>
              <thead>
                <tr>
                  <th scope="col">Business / owner</th>
                  <th scope="col">Contributions</th>
                  <th scope="col">Draws</th>
                  <th scope="col">Loans received / repaid</th>
                  <th scope="col">Owner expenses / reimbursed</th>
                  <th scope="col">Loan owed at end</th>
                  <th scope="col">Reimbursement owed at end</th>
                </tr>
              </thead>
              <tbody>
                {statements.map((s) => (
                  <tr key={`${s.bookId}/${s.ownerId}`}>
                    <th scope="row">
                      {bookName(s.bookId)} ·{" "}
                      {portfolio.owners.find((o) => o.id === s.ownerId)?.name ?? s.ownerId}
                      <small>{s.personId ? "Household person" : "Outside owner record"}</small>
                    </th>
                    <td>{money(s.contributionCents)}</td>
                    <td>{money(s.drawCents)}</td>
                    <td>
                      {money(s.loanInCents)} / {money(s.loanRepaidCents)}
                      <small>Opening owed {money(s.openingLoanCents)}</small>
                    </td>
                    <td>
                      {money(s.expensePaidCents)} / {money(s.reimbursementCents)}
                      <small>Opening owed {money(s.openingReimbursementCents)}</small>
                    </td>
                    <td>{money(s.outstandingLoanCents)}</td>
                    <td>{money(s.outstandingReimbursementCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section
        className="panel"
        aria-labelledby="business-loans"
        hidden={section !== "loans" || !bookValid}
      >
        <div className="business-heading">
          <h2 id="business-loans">Loans between businesses</h2>
          <button
            className="primary"
            disabled={
              actionsDisabled || state.books.filter((b) => b.kind === "business").length < 2
            }
            onClick={() =>
              setLoanDraft({
                id: uid(),
                name: "",
                lenderBookId: book === "all" ? "" : book,
                borrowerBookId: "",
                lenderAccountId:
                  book === "all" ? "" : (paymentAccounts(state, book, "bank")[0]?.id ?? ""),
                borrowerAccountId: "",
                startDate: today(),
                archived: false,
                notes: "",
              })
            }
          >
            <Icon kind="plus" size={18} />
            Define loan
          </button>
        </div>
        <p className="muted">
          Track advances and repayments between two business bank accounts. Loan balances and
          history cover all dates.
        </p>
        <p role="status" aria-live="polite">
          {writer.message}
        </p>
        {loanDraft && (
          <LoanEditor
            key={loanDraft.id}
            state={state}
            initial={loanDraft}
            writer={writer}
            busy={busy}
            done={() => setLoanDraft(null)}
          />
        )}
        {movement && (
          <MovementEditor
            key={`${movement.loan.id}-${movement.repayment}`}
            state={state}
            loan={movement.loan}
            repayment={movement.repayment}
            writer={writer}
            busy={busy}
            done={() => setMovement(null)}
          />
        )}
        {!loans.length && (
          <p className="business-empty">
            No loans for this selection. Choose another business or define a loan between two
            business books.
          </p>
        )}
        {loans.map((loan) => (
          <article className="business-loan" key={loan.id}>
            <div className="business-heading">
              <div>
                <h3>
                  {loan.name}
                  {loan.archived ? " · Archived" : ""}
                </h3>
                <p>
                  {bookName(loan.lenderBookId)} → {bookName(loan.borrowerBookId)}
                </p>
                <p>
                  <strong>{money(businessLoanOutstanding(state, loan.id))}</strong> principal
                  outstanding across all dates
                </p>
              </div>
              <div className="business-actions">
                <button
                  className="secondary"
                  disabled={actionsDisabled}
                  onClick={() => setLoanDraft(loan)}
                >
                  Edit definition
                </button>
                <button
                  className="secondary"
                  disabled={actionsDisabled || loan.archived}
                  onClick={() => setMovement({ loan, repayment: false })}
                >
                  Record advance
                </button>
                <button
                  className="secondary"
                  disabled={
                    actionsDisabled ||
                    !data.advances.some((a) => a.loanId === loan.id && isActive(state, a.id))
                  }
                  onClick={() => setMovement({ loan, repayment: true })}
                >
                  Record repayment
                </button>
              </div>
            </div>
            <details>
              <summary>Advances & repayments</summary>
              <div className="table-wrap">
                <table>
                  <caption>
                    Amounts and remaining principal are across all dates. Open a record in
                    Transactions to inspect or correct it.
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Date</th>
                      <th scope="col">Movement</th>
                      <th scope="col">Principal</th>
                      <th scope="col">Interest</th>
                      <th scope="col">Total</th>
                      <th scope="col">Status / remaining principal</th>
                      <th scope="col">Record</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      ...data.advances
                        .filter((a) => a.loanId === loan.id)
                        .map((a) => ({
                          ...a,
                          kind: "Advance",
                          interest: "0.00",
                          total: a.principal,
                          remaining: advanceOutstanding(state, a.id),
                        })),
                      ...data.repayments
                        .filter((r) => r.loanId === loan.id)
                        .map((r) => ({ ...r, kind: "Repayment", remaining: null })),
                    ]
                      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
                      .map((m) => (
                        <tr key={m.id}>
                          <td>{m.date}</td>
                          <td>
                            {m.kind}
                            {"advanceId" in m && <small>Advance {String(m.advanceId)}</small>}
                          </td>
                          <td>{money(parseMoney(m.principal))}</td>
                          <td>{money(parseMoney(m.interest))}</td>
                          <td>{money(parseMoney(m.total))}</td>
                          <td>
                            {!isActive(state, m.id)
                              ? "Voided"
                              : m.remaining === null
                                ? "Active"
                                : money(m.remaining)}
                          </td>
                          <td>
                            <RouteLink
                              className="secondary"
                              route={{ page: "transactions", record: m.id, activity: "all" }}
                              navigate={navigate}
                            >
                              Open record
                            </RouteLink>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </details>
          </article>
        ))}
      </section>
    </div>
  );
}
export function YearEndPage({ state, busy, navigate, route }: BusinessFinancePageProps) {
  const routeYear = route.from ? String(Number(route.from.slice(0, 4))) : today().slice(0, 4),
    routeBook = route.book ?? "all";
  const [selection, setSelection] = useState({
    routeYear,
    routeBook,
    year: routeYear,
    book: routeBook,
  });
  const year = selection.routeYear === routeYear ? selection.year : routeYear;
  const book = selection.routeBook === routeBook ? selection.book : routeBook;
  const setYear = (value: string) => setSelection({ routeYear, routeBook, year: value, book });
  const setBook = (value: string) => setSelection({ routeYear, routeBook, year, book: value });
  const [working, setWorking] = useState(false),
    [message, setMessage] = useState("");
  const unavailable = book !== "all" && !state.books.some((b) => b.id === book);
  const lock = useRef(false),
    [result, setResult] = useState<{
      revision: number;
      year: number;
      book: string;
      count: number;
      review: Awaited<ReturnType<typeof buildYearEndPackage>>["review"];
    } | null>(null);
  return (
    <div className="business-finance-page">
      <div className="page-heading">
        <PageTitle page="year-end">Year-end accountant package</PageTitle>
      </div>
      <section className="panel">
        <h2>Prepare a reviewable year</h2>
        <p>
          A standalone TAR archive contains full transaction and ledger CSVs, business and owner
          reports, dated ownership allocations, evidence references, reconciliation coverage, review
          items and a checksum manifest.
        </p>
        <p className="muted">
          Document bytes stay in their original storage. Links require the original signed-in
          workspace or local document folder. The package describes the current workspace revision
          and includes a README explaining its limits. It does not prepare a tax return.
        </p>
        <form
          className="business-editor"
          onSubmit={async (event) => {
            event.preventDefault();
            if (lock.current || busy || unavailable) return;
            lock.current = true;
            setWorking(true);
            setMessage("");
            try {
              const selectedYear = Number(year),
                revision = state.revision,
                archive = await buildYearEndPackage(
                  state,
                  selectedYear,
                  book,
                  window.location.href,
                );
              download(archive.archive, archive.filename, "application/x-tar");
              setResult({
                revision,
                year: selectedYear,
                book,
                count: archive.files.length,
                review: archive.review,
              });
              setMessage(`Downloaded ${selectedYear} package from revision ${revision}.`);
            } catch (error) {
              setMessage(
                error instanceof Error
                  ? error.message
                  : "Could not build the package. Your selections are kept.",
              );
            } finally {
              lock.current = false;
              setWorking(false);
            }
          }}
        >
          <fieldset disabled={busy || working}>
            <div className="business-fields">
              <Field label="Calendar year">
                <input
                  required
                  type="number"
                  min="1"
                  max="9999"
                  step="1"
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                  onBlur={() => {
                    if (/^\d{1,4}$/.test(year) && Number(year) >= 1)
                      navigate({
                        page: "year-end",
                        book,
                        from: `${year.padStart(4, "0")}-01-01`,
                      });
                  }}
                />
              </Field>
              <Field label="Books">
                <select
                  value={book}
                  onChange={(e) => {
                    setBook(e.target.value);
                    navigate({
                      page: "year-end",
                      book: e.target.value,
                      from:
                        /^\d{1,4}$/.test(year) && Number(year) >= 1
                          ? `${year.padStart(4, "0")}-01-01`
                          : undefined,
                    });
                  }}
                >
                  <option value="all">Household & all businesses</option>
                  {unavailable && <option value={book}>Unavailable book</option>}
                  {state.books.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            {unavailable && (
              <p className="alert" role="alert">
                The book in this link is unavailable. Choose a book or all books before downloading
                the package.
              </p>
            )}
            <button type="submit" className="primary" disabled={unavailable}>
              <Icon kind="download" size={18} />
              {working ? "Building package…" : "Download accountant archive"}
            </button>
          </fieldset>
        </form>
        <p role="status" aria-live="polite">
          {message}
        </p>
        <ul className="business-package-list">
          <li>Summary, complete in-period records including voids, and every ledger posting</li>
          <li>
            Whole-business and household estimates, dated ownership, owner activity and balances
          </li>
          <li>
            Loan definitions and principal outstanding, with cross-book records in Transactions
          </li>
          <li>
            Evidence manifest: record/source IDs, filenames, recorded checksums, current status and
            links
          </li>
          <li>
            Reconciliation coverage, unresolved items, package checksums and README limitations
          </li>
        </ul>
      </section>
      {result && (
        <section className="panel">
          <div className="business-heading">
            <h2>{result.year} review items</h2>
            <button className="secondary" onClick={() => navigate({ page: "reconcile" })}>
              Open reconciliation
            </button>
          </div>
          <p>
            {result.count} files · revision {result.revision} ·{" "}
            {result.book === "all"
              ? "all books"
              : state.books.find((b) => b.id === result.book)?.name}
            .{" "}
            {result.revision !== state.revision
              ? "The workspace has changed since this download. Download again for current records."
              : "Review these items with the accountant."}
          </p>
          {!result.review.length ? (
            <p>
              No unresolved items found by the package checks. This is not a completeness
              certification.
            </p>
          ) : (
            <div className="table-wrap">
              <table>
                <caption>
                  The full list is also in unresolved-review.csv inside the archive.
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Review</th>
                    <th scope="col">Book / source</th>
                    <th scope="col">Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {result.review.map((r, index) => (
                    <tr key={`${r.kind}-${r.sourceId}-${index}`}>
                      <th scope="row">{r.kind}</th>
                      <td>
                        {state.books.find((b) => b.id === r.bookId)?.name ?? r.bookId}
                        <small>{r.sourceId}</small>
                      </td>
                      <td>{r.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

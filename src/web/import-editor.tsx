import { categoryNames, workspaceData } from "../shared/workspace.js";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  decimal,
  money,
  parseMoney,
  purchaseOutstanding,
  type BookId,
  type State,
  type TransferType,
} from "../shared/domain.js";
import { type HouseholdIncomeCategory, type PersonalExpenseCategory } from "../shared/household.js";
import {
  candidateEntries,
  queuedMatchDecisions,
  type ImportBatch,
  type ImportReviewAction,
  type ImportPosting,
} from "../shared/imports.js";
import { importRuleSuggestions } from "../shared/import-settings.js";
import type { CsvRow } from "../shared/csv.js";
import { paymentAccounts } from "../shared/accounts.js";
import { Field, entryTypeLabel } from "./ui.js";
import { accountLabel } from "./transfers.js";

export function ImportEditor({
  state,
  batch,
  row,
  busy,
  canReviewNext,
  prepared,
  conflict,
  queued,
  cancel,
}: {
  state: State;
  batch: ImportBatch;
  row: CsvRow;
  busy: boolean;
  canReviewNext: boolean;
  conflict: boolean;
  queued: readonly ImportReviewAction[];
  prepared: (a: ImportReviewAction, reviewNext: boolean) => void;
  cancel: () => void;
}) {
  const panel = useRef<HTMLFormElement>(null);
  useEffect(() => {
    panel.current?.scrollIntoView({ block: "start" });
    panel.current?.focus({ preventScroll: true });
  }, []);
  const account = state.accounts.find((a) => a.id === batch.accountId)!;
  const hasBusiness = state.books.some((b) => b.kind === "business");
  const candidates = useMemo(
    () => candidateEntries(state, batch, row, queuedMatchDecisions(state, batch, row, queued)),
    [state, batch, row, queued],
  );
  const [choice, setChoice] = useState(
      conflict || row.error ? "skip" : candidates.length ? "match" : "",
    ),
    [entryId, setEntryId] = useState(candidates.find((e) => e.date <= row.date)?.id ?? ""),
    [reason, setReason] = useState("");
  const selectedCandidate = candidates.find((e) => e.id === entryId);
  const futureMatch =
    choice === "match" && !!selectedCandidate && selectedCandidate.date > row.date;
  const [book, setBook] = useState<BookId>(
    account.bookId === "household"
      ? (state.books.find((b) => b.kind === "business")?.id ?? "")
      : account.bookId,
  );
  const [category, setCategory] = useState<string>(
      () => categoryNames(state, "business-expense")[0]!,
    ),
    [incomeCategory, setIncomeCategory] = useState<string>(
      () => categoryNames(state, "business-income")[0]!,
    ),
    [householdCategory, setHouseholdCategory] = useState<HouseholdIncomeCategory>(
      () => categoryNames(state, "household-income")[0]!,
    ),
    [personalCategory, setPersonalCategory] = useState<PersonalExpenseCategory>(
      () => categoryNames(state, "personal-expense")[0]!,
    );
  const [recipient, setRecipient] = useState<BookId | "">(""),
    [percent, setPercent] = useState("100"),
    [fees, setFees] = useState("0.00"),
    [channel, setChannel] = useState<string>(() => categoryNames(state, "channel")[0]!),
    [memo, setMemo] = useState(""),
    [otherAccount, setOtherAccount] = useState(""),
    [purchaseId, setPurchaseId] = useState("");
  const [payee, setPayee] = useState(row.description);
  const manual = useRef(new Set<string>());
  const targetBook = choice === "purchase" ? book : account.bookId;
  const suggestions = useMemo(
    () => importRuleSuggestions(state, batch, row, choice, targetBook),
    [state, batch, row, choice, targetBook],
  );
  const [ruleMessage, setRuleMessage] = useState("");
  const [error, setError] = useState("");
  const n = BigInt(row.cents),
    positive = n > 0n,
    amount = decimal(n < 0n ? -n : n);
  const outgoing = account.paymentType === "card" ? positive : !positive;
  const options =
    conflict || row.error
      ? [
          {
            value: "skip",
            label: conflict
              ? "Skip this duplicate or conflicting source row"
              : "Skip this invalid source row",
          },
        ]
      : [
          { value: "match", label: "Link an existing movement" },
          ...(row.error
            ? []
            : [
                ...(outgoing
                  ? [
                      {
                        value: account.bookId === "household" ? "personal-expense" : "purchase",
                        label:
                          account.bookId === "household" ? "Personal expense" : "Business expense",
                      },
                      ...(account.bookId === "household" && hasBusiness
                        ? [{ value: "purchase", label: "Business expense paid by household" }]
                        : []),
                    ]
                  : account.paymentType === "bank"
                    ? [
                        {
                          value: account.bookId === "household" ? "household-income" : "income",
                          label:
                            account.bookId === "household" ? "Household income" : "Business income",
                        },
                      ]
                    : []),
                ...(account.paymentType === "bank"
                  ? [{ value: "bank-transfer", label: "Between bank accounts" }]
                  : []),
                ...((account.paymentType === "bank" && !positive) ||
                (account.paymentType === "card" && !positive)
                  ? [{ value: "card-payment", label: "Credit card payment" }]
                  : []),
                ...(hasBusiness &&
                ((account.bookId === "household" && !positive && account.paymentType === "bank") ||
                  (account.bookId !== "household" && positive && account.paymentType === "bank"))
                  ? [{ value: "owner-funding", label: "Owner funding" }]
                  : []),
                ...(hasBusiness &&
                ((account.bookId === "household" && positive && account.paymentType === "bank") ||
                  (account.bookId !== "household" && !positive && account.paymentType === "bank"))
                  ? [{ value: "owner-withdrawal", label: "Business withdrawal" }]
                  : []),
                ...((account.bookId === "household" && !outgoing) ||
                (account.bookId !== "household" && account.paymentType === "bank" && !positive)
                  ? [{ value: "repayment", label: "Reimburse an owner-paid expense" }]
                  : []),
              ]),
          { value: "skip", label: "Skip this source row" },
        ];
  const transfer = ["bank-transfer", "card-payment", "owner-funding", "owner-withdrawal"].includes(
    choice,
  );
  let otherChoices = paymentAccounts(state).filter((a) => a.id !== account.id);
  if (choice === "bank-transfer")
    otherChoices = otherChoices.filter(
      (a) => a.bookId === account.bookId && a.paymentType === "bank",
    );
  if (choice === "card-payment")
    otherChoices = otherChoices.filter(
      (a) =>
        a.bookId === account.bookId &&
        a.paymentType === (account.paymentType === "card" ? "bank" : "card"),
    );
  if (choice === "owner-funding" || choice === "owner-withdrawal")
    otherChoices = otherChoices.filter(
      (a) =>
        a.paymentType === "bank" &&
        (account.bookId === "household" ? a.bookId !== "household" : a.bookId === "household"),
    );
  const purchaseChoices = useMemo(
    () =>
      state.purchases.filter(
        (p) =>
          purchaseOutstanding(state, p) > 0n &&
          (account.bookId === "household" || p.bookId === account.bookId),
      ),
    [state, account.bookId],
  );
  if (choice === "repayment") {
    const p = purchaseChoices.find((p) => p.id === purchaseId);
    otherChoices = otherChoices.filter((a) =>
      account.bookId === "household"
        ? a.bookId === p?.bookId && a.paymentType === "bank"
        : a.bookId === "household",
    );
  }
  function action(): ImportReviewAction {
    if (choice === "skip") return { rowIndex: row.index, action: "skip", reason };
    if (choice === "match") {
      if (!selectedCandidate) throw new Error("Choose an available matching movement.");
      if (futureMatch)
        throw new Error("Correct the record date or choose another movement before linking.");
      return { rowIndex: row.index, action: "match", entryId };
    }
    const common = { date: row.date, memo };
    let posting: ImportPosting;
    if (choice === "purchase") {
      const target = account.bookId === "household" ? book : account.bookId;
      if (!state.books.some((b) => b.kind === "business" && b.id === target))
        throw new Error("Choose a business.");
      posting = {
        type: "purchase",
        payload: {
          ...common,
          bookId: target,
          payee,
          category: category as string,
          total: amount,
          businessPercent: percent,
          fundingAccountId: account.id,
        },
      };
    } else if (choice === "personal-expense")
      posting = {
        type: "personal-expense",
        payload: {
          ...common,
          payee,
          amount,
          category: personalCategory,
          fundingAccountId: account.id,
        },
      };
    else if (choice === "household-income")
      posting = {
        type: "household-income",
        payload: {
          ...common,
          payer: payee,
          amount,
          category: householdCategory,
          recipient: recipient as BookId,
          reference: row.sourceId,
          destinationAccountId: account.id,
        },
      };
    else if (choice === "income") {
      posting = {
        type: "income",
        payload: {
          ...common,
          bookId: account.bookId,
          payer: payee,
          category: incomeCategory as string,
          channel,
          reference: row.sourceId,
          gross: "",
          fees,
          destinationAccountId: account.id,
        },
      };
    } else if (choice === "repayment")
      posting = {
        type: "repayment",
        payload: {
          purchaseId,
          date: row.date,
          amount,
          sourceAccountId: account.bookId === "household" ? otherAccount : account.id,
          destinationAccountId: account.bookId === "household" ? account.id : otherAccount,
        },
      };
    else {
      const other = state.accounts.find((a) => a.id === otherAccount);
      if (!other) throw new Error("Choose the other account.");
      const bookId =
        account.bookId === "household" && choice.startsWith("owner-")
          ? other.bookId
          : account.bookId;
      const from =
        choice === "card-payment"
          ? account.paymentType === "bank"
            ? account.id
            : other.id
          : positive
            ? other.id
            : account.id;
      posting = {
        type: "transfer",
        payload: {
          ...common,
          bookId,
          type: choice as TransferType,
          amount,
          fromAccountId: from,
          toAccountId: from === account.id ? other.id : account.id,
        },
      };
    }
    return { rowIndex: row.index, action: "post", posting, additionalReason: reason };
  }
  return (
    <form
      ref={panel}
      tabIndex={-1}
      aria-label={`Review row ${row.index + 1}`}
      className="panel import-editor"
      onSubmit={(e) => {
        e.preventDefault();
        setError("");
        try {
          const a = action();
          if (a.action === "post" && a.posting.type === "income")
            a.posting.payload.gross = decimal((n < 0n ? -n : n) + parseMoney(fees));
          prepared(a, (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "next");
        } catch (err) {
          setError(err instanceof Error ? err.message : "Check the review.");
        }
      }}
    >
      <fieldset disabled={busy}>
        <h2>Review row {row.index + 1}</h2>
        <p>
          {row.date || "Invalid date"} · {row.description || "Missing description"} ·{" "}
          {money(row.cents)} account movement
        </p>
        {row.error && <p className="inline-error">{row.error}</p>}
        <Field label="Row action">
          <select
            required
            value={choice}
            onChange={(e) => {
              setChoice(e.target.value);
              setOtherAccount("");
              setError("");
            }}
          >
            <option value="" disabled>
              Choose how to handle this row
            </option>
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </Field>
        <p className="quiet">
          Refunds and returned payments are not supported by this importer yet; keep those rows
          pending.
        </p>
        {choice === "match" && (
          <>
            <Field
              label="Existing movement"
              hint="Exact amount, within seven days. The record date must be on or before this statement row."
            >
              <select required value={entryId} onChange={(e) => setEntryId(e.target.value)}>
                <option value="">Choose a movement</option>
                {candidates.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.date} · {e.memo} · {entryTypeLabel(state, e)}
                    {e.date > row.date ? " · Later record date — correction required" : ""}
                  </option>
                ))}
              </select>
            </Field>
            {candidates.some((e) => e.date > row.date) && (
              <p className={futureMatch ? "inline-error" : "quiet"}>
                Later-dated movements cannot be linked: they can fall outside the statement and
                prevent reconciliation. Correct the record date in the ledger or choose another
                movement, then review this row again. Linking never changes the record date.
              </p>
            )}
            {!candidates.length && (
              <p className="quiet">
                No unlinked matching movements. Classify the row or leave it for later.
              </p>
            )}
          </>
        )}
        {suggestions.length > 0 && (
          <section aria-label="Bank row rule suggestions">
            <h3>Review rule suggestions</h3>
            <p className="quiet">
              For {accountLabel(state, account.id)} ·{" "}
              {state.books.find((b) => b.id === targetBook)?.name}. Manually edited payee and
              category values are kept. Date and amount always come from the statement.
            </p>
            {suggestions.map(({ rule, categoryAvailable }) => (
              <div key={rule.id}>
                <p>
                  Contains “{rule.match}” · {rule.payee || "Keep source payee"} ·{" "}
                  {rule.category || "No category suggestion"}
                  {rule.category &&
                    !categoryAvailable &&
                    " (category unavailable for this transaction type)"}
                </p>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    if (rule.payee && !manual.current.has("payee")) setPayee(rule.payee);
                    if (categoryAvailable && !manual.current.has(choice)) {
                      if (choice === "purchase") setCategory(rule.category);
                      if (choice === "personal-expense") setPersonalCategory(rule.category);
                      if (choice === "income") setIncomeCategory(rule.category);
                      if (choice === "household-income") {
                        if (rule.category !== householdCategory) setRecipient("");
                        setHouseholdCategory(rule.category);
                      }
                    }
                    setRuleMessage(
                      "Suggestion applied to unedited fields. Check the form, then add this row to review.",
                    );
                  }}
                >
                  Apply suggestion<span className="sr-only"> for {rule.match}</span>
                </button>
              </div>
            ))}
            {ruleMessage && <p role="status">{ruleMessage}</p>}
          </section>
        )}
        {["purchase", "personal-expense", "income", "household-income"].includes(choice) && (
          <Field label="Payee / payer">
            <input
              required
              maxLength={140}
              value={payee}
              onChange={(e) => {
                manual.current.add("payee");
                setPayee(e.target.value);
              }}
            />
          </Field>
        )}
        {choice === "purchase" && (
          <>
            <Field label="Business">
              <select required value={book} onChange={(e) => setBook(e.target.value as BookId)}>
                <option value="" disabled>
                  Choose a business
                </option>
                {state.books
                  .filter(
                    (b) =>
                      b.kind === "business" &&
                      (account.bookId === "household" || b.id === account.bookId),
                  )
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Expense category">
              <select
                value={category}
                onChange={(e) => {
                  manual.current.add(choice);
                  setCategory(e.target.value);
                }}
              >
                {categoryNames(state, "business-expense").map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </Field>
            <Field label="Business use (%)">
              <input
                required
                value={percent}
                inputMode="decimal"
                onChange={(e) => setPercent(e.target.value)}
              />
            </Field>
          </>
        )}
        {choice === "personal-expense" && (
          <Field label="Personal category">
            <select
              value={personalCategory}
              onChange={(e) => {
                manual.current.add(choice);
                setPersonalCategory(e.target.value as PersonalExpenseCategory);
              }}
            >
              {categoryNames(state, "personal-expense").map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
        )}
        {choice === "household-income" && (
          <>
            <Field label="Household income category">
              <select
                value={householdCategory}
                onChange={(e) => {
                  manual.current.add(choice);
                  setHouseholdCategory(e.target.value as HouseholdIncomeCategory);
                  setRecipient("");
                }}
              >
                {categoryNames(state, "household-income").map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </Field>
            <Field label="Received by">
              <select
                required
                value={recipient}
                onChange={(e) => setRecipient(e.target.value as BookId)}
              >
                <option value="">Choose recipient</option>
                {householdCategory !== "Take-home pay" && (
                  <option value="household">Household</option>
                )}
                {workspaceData(state)
                  .people.filter((p) => !p.archived || p.id === recipient)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </Field>
            <p className="quiet">
              Use the take-home deposit here. Gross wages and withholding are separate future
              inputs.
            </p>
          </>
        )}
        {choice === "income" && (
          <>
            <Field label="Income category">
              <select
                value={incomeCategory}
                onChange={(e) => {
                  manual.current.add(choice);
                  setIncomeCategory(e.target.value);
                }}
              >
                {categoryNames(state, "business-income").map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </Field>
            <Field label="Income channel">
              <select
                value={channel}
                onChange={(e) => setChannel(e.target.value as typeof channel)}
              >
                {categoryNames(state, "channel").map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </Field>
            <Field
              label="Fees withheld (USD)"
              hint="Gross income equals this net deposit plus these fees. Other payout adjustments need separate review."
            >
              <input
                value={fees}
                inputMode="decimal"
                required
                onChange={(e) => setFees(e.target.value)}
              />
            </Field>
          </>
        )}
        {choice === "repayment" && (
          <Field label="Owner-paid expense">
            <select
              required
              value={purchaseId}
              onChange={(e) => {
                setPurchaseId(e.target.value);
                setOtherAccount("");
              }}
            >
              <option value="">Choose expense</option>
              {purchaseChoices.map((p) => (
                <option key={p.id} value={p.id}>
                  {state.books.find((b) => b.id === p.bookId)?.name} · {p.payee} ·{" "}
                  {money(purchaseOutstanding(state, p))} owed
                </option>
              ))}
            </select>
          </Field>
        )}
        {(transfer || choice === "repayment") && (
          <Field label="Other account">
            <select required value={otherAccount} onChange={(e) => setOtherAccount(e.target.value)}>
              <option value="">Choose account</option>
              {otherChoices.map((a) => (
                <option key={a.id} value={a.id}>
                  {accountLabel(state, a.id)}
                </option>
              ))}
            </select>
          </Field>
        )}
        {!!choice && choice !== "match" && choice !== "skip" && (
          <Field label="Purpose / note">
            <textarea
              value={memo}
              maxLength={500}
              rows={2}
              onChange={(e) => setMemo(e.target.value)}
            />
          </Field>
        )}
        {(choice === "skip" || (!!choice && choice !== "match" && candidates.length > 0)) && (
          <Field
            label={choice === "skip" ? "Skip reason" : "Reason this is an additional transaction"}
            hint={
              choice === "skip"
                ? "Keeps the source row without a posting."
                : `${candidates.length} possible existing movements were found. Link one unless this is additional activity.`
            }
          >
            <textarea
              required
              value={reason}
              maxLength={500}
              rows={2}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
        )}
        {choice === "skip" && (
          <div
            className="quick-choices import-reasons"
            role="group"
            aria-label="Common skip reasons"
          >
            {[
              "Not a financial transaction",
              "Already recorded elsewhere",
              "Unsupported refund or returned payment",
            ].map((value) => (
              <button
                type="button"
                key={value}
                aria-pressed={reason === value}
                onClick={() => setReason(value)}
              >
                {value}
              </button>
            ))}
          </div>
        )}
        {error && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}
        <div className="form-footer">
          <button type="button" className="text-button" onClick={cancel}>
            Cancel row review
          </button>
          <button className="primary" disabled={futureMatch}>
            Add to review
          </button>
          {canReviewNext && (
            <button className="secondary" value="next" disabled={futureMatch}>
              Add and review next
            </button>
          )}
        </div>
      </fieldset>
    </form>
  );
}

import { intakeDraft } from "../shared/secretary.js";
import type { DocumentProposal } from "../shared/document-review.js";
import {
  categoryNames,
  workspaceData,
  knownPayees,
  type RecurringPayment,
  type IntakeItem,
} from "../shared/workspace.js";
import { ImportEvidence } from "./import-evidence.js";
import { type HouseholdIncomeCategory } from "../shared/household.js";
import { useRef, useState, type FormEvent } from "react";
import {
  MAX_RECEIPT_BYTES,
  money,
  parseMoney,
  voidFor,
  type BookId,
  type Command,
  type Income,
  type IncomeCategory,
  type State,
} from "../shared/domain.js";
import { fromBase64, makeReceipt } from "../shared/backup.js";
import { PageTitle, download, Field, SuggestedField, Icon, today, type Submission } from "./ui.js";
import { CorrectionDetails } from "./corrections.js";
import { paymentAccounts } from "../shared/accounts.js";
import { accountLabel } from "./transfers.js";

import { entryTemplate, merchantSuggestion, type EntryTemplate } from "../shared/everyday-entry.js";
import { useEntryDraft, EntryDraftNotice } from "./entry-draft.js";
import { RouteLink } from "./route-link.js";
import type { Route } from "./routes.js";
import "./entry.css";

export function IncomeForm({
  draftScope,
  repeat,
  correction,
  browse,
  initialBook,
  onBookChange,
  preset,
  source,
  reviewed,
  state,
  busy,
  submit,
  done,
}: {
  draftScope?: string;
  repeat?: EntryTemplate;
  correction?: boolean;
  browse?: (route: Route) => void;
  initialBook: BookId;
  onBookChange: (book: string) => void;
  preset?: RecurringPayment;
  source?: IntakeItem;
  reviewed?: DocumentProposal;
  state: State;
  busy: boolean;
  submit: (command: Submission) => Promise<boolean>;
  done: () => void;
}) {
  const prepared = reviewed ?? (source ? intakeDraft(source, state) : undefined);
  const entryDraft = useEntryDraft(
    draftScope,
    `entry-income${repeat ? `:${repeat.id}:${correction ? "correct" : "repeat"}` : ""}`,
    {
      bookId: initialBook,
      payer: prepared?.payee ?? preset?.payee ?? "",
      category:
        prepared?.category ??
        preset?.category ??
        categoryNames(
          state,
          initialBook === "household" ? "household-income" : "business-income",
        )[0]!,
      channel:
        prepared?.fees !== undefined && categoryNames(state, "channel").includes("Other")
          ? "Other"
          : categoryNames(state, "channel")[0]!,
      reference: "",
      memo: prepared?.memo ?? preset?.notes.slice(0, 500) ?? source?.text.slice(0, 500) ?? "",
      gross: prepared?.amount ?? preset?.amount ?? "",
      fees: prepared?.fees ?? "0.00",
      destinationAccountId: preset?.accountId ?? `${initialBook}.bank`,
      recipient: prepared?.personId ?? preset?.personId ?? source?.personId ?? "",
      ...(repeat?.fields ?? {}),
      date: correction && repeat ? repeat.date : (prepared?.date ?? preset?.nextDate ?? today()),
    },
  );
  const draft = entryDraft.fields;
  const [file, setFile] = useState<File | null>(null),
    [fileError, setFileError] = useState("");
  const pending = useRef<Command | null>(null);
  const evidenceInput = useRef<HTMLInputElement>(null);
  const household = draft.bookId === "household";
  function change(key: keyof typeof draft, value: string) {
    if (key === "bookId") onBookChange(value);
    pending.current = null;
    const nextCategory =
      key === "bookId"
        ? categoryNames(state, value === "household" ? "household-income" : "business-income")[0]!
        : key === "category"
          ? value
          : draft.category;
    entryDraft.change({
      ...draft,
      [key]: value,
      ...(nextCategory === "Take-home pay" &&
      (key === "category" || (key === "bookId" && value === "household")) &&
      draft.recipient === "household"
        ? { recipient: "" as const }
        : {}),
      ...(key === "bookId"
        ? {
            destinationAccountId: `${value}.bank`,
            category: nextCategory,
            fees: "0.00",
          }
        : {}),
    });
  }
  let gross: bigint | null = null,
    fees: bigint | null = null,
    net: bigint | null = null;
  try {
    gross = parseMoney(draft.gross);
    fees = household ? 0n : parseMoney(draft.fees);
    if (gross > fees) net = gross - fees;
  } catch {
    /* Incomplete draft. */
  }
  async function post(e: FormEvent) {
    e.preventDefault();
    setFileError("");
    let command: Command;
    try {
      if (file && file.size > MAX_RECEIPT_BYTES)
        throw new Error("Evidence must be no larger than 2 MB.");
      if (!pending.current) {
        const requestId = await entryDraft.prepare();
        const common = {
          date: draft.date,
          payer: draft.payer,
          memo: draft.memo,
          reference: draft.reference,
          destinationAccountId: draft.destinationAccountId,
          ...(file ? { receipt: await makeReceipt(file, crypto.randomUUID()) } : {}),
        };
        pending.current = household
          ? {
              id: requestId,
              expectedRevision: state.revision,
              type: "household-income",
              payload: {
                ...common,
                amount: draft.gross,
                category: draft.category as HouseholdIncomeCategory,
                recipient: draft.recipient as BookId,
              },
            }
          : {
              id: requestId,
              expectedRevision: state.revision,
              type: "income",
              payload: {
                ...common,
                bookId: draft.bookId,
                gross: draft.gross,
                fees: draft.fees,
                category: draft.category as IncomeCategory,
                channel: draft.channel,
              },
            };
      }
      command = { ...pending.current, expectedRevision: state.revision };
    } catch (error) {
      setFileError(error instanceof Error ? error.message : "Unable to read evidence.");
      return;
    }
    const ok = await submit(command);
    if (ok) {
      await entryDraft.clear();
      done();
    }
  }
  const suggestion = merchantSuggestion(state, "income", draft.bookId, draft.payer);
  const alreadySaved = !!entryDraft.requestId && !!entryTemplate(state, entryDraft.requestId);
  const resume = () => {
    const restored = entryDraft.resume();
    setFile(null);
    setFileError("");
    if (evidenceInput.current) evidenceInput.current.value = "";
    onBookChange(restored.bookId);
    pending.current = null;
  };
  const discard = () => {
    void entryDraft.discard().then((ok) => {
      if (ok) {
        pending.current = null;
        setFile(null);
        setFileError("");
        if (evidenceInput.current) evidenceInput.current.value = "";
        onBookChange(initialBook);
      }
    });
  };
  const duplicateReference =
    draft.reference.trim() &&
    (household
      ? state.householdTransactions.some(
          (i) =>
            i.type === "income" &&
            !voidFor(state, i.id) &&
            i.payer === draft.payer &&
            i.recipient === draft.recipient &&
            i.reference.trim() === draft.reference.trim(),
        )
      : state.incomes.some(
          (i) =>
            !voidFor(state, i.id) &&
            i.bookId === draft.bookId &&
            i.channel === draft.channel &&
            i.reference.trim() === draft.reference.trim(),
        ));
  return (
    <>
      <div className="page-heading">
        <PageTitle page="income">Record income</PageTitle>
      </div>
      {repeat && (
        <p className="alert">
          {correction ? "Prepare the corrected entry" : "Record another like this"}:{" "}
          {repeat.description}. Review the amount, date and account before saving.
        </p>
      )}
      {alreadySaved ? (
        <section className="entry-draft-status" role="status">
          <p>This entry is already saved. Review its record before creating another.</p>
          <RouteLink
            route={{ page: "transactions", record: entryDraft.requestId, activity: "all" }}
            navigate={browse}
          >
            View saved entry
          </RouteLink>
          <button type="button" className="text-button" onClick={discard}>
            Dismiss saved draft
          </button>
          {entryDraft.saved.warning && (
            <div role="alert">
              <p>{entryDraft.saved.warning}</p>
              {entryDraft.saved.conflict ? (
                <div className="heading-actions">
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => void entryDraft.saved.resolveConflict(true)}
                  >
                    Keep this tab's draft
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() =>
                      void entryDraft.loadSaved().then((ok) => {
                        if (ok) {
                          pending.current = null;
                          setFile(null);
                          setFileError("");
                          if (evidenceInput.current) evidenceInput.current.value = "";
                        }
                      })
                    }
                  >
                    Load saved draft
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => void entryDraft.saved.retry()}
                >
                  Retry saving draft
                </button>
              )}
            </div>
          )}
        </section>
      ) : (
        <EntryDraftNotice
          draft={entryDraft}
          resume={resume}
          discard={discard}
          busy={busy}
          loadSaved={() => {
            void entryDraft.loadSaved().then((ok) => {
              if (ok) {
                pending.current = null;
                setFile(null);
                setFileError("");
                if (evidenceInput.current) evidenceInput.current.value = "";
              }
            });
          }}
        />
      )}
      {(preset || source) && (
        <div className="alert">
          {preset
            ? `Prepared from recurring income: ${preset.name}. Review and save the income you actually received.`
            : `Prepared from inbox: ${source!.title}. Review the details before saving; original documents remain in the inbox.`}
        </div>
      )}
      <div className="form-layout">
        <form className="panel" onSubmit={(e) => void post(e)}>
          <fieldset disabled={busy || entryDraft.disabled || alreadySaved}>
            <div className="panel-heading">
              <div>
                <h2>Received payment</h2>
                <p>
                  {household
                    ? "Record the amount received into a household bank account."
                    : "Record a payment received into this business's bank account."}
                </p>
              </div>
            </div>
            <div className="two-col">
              <Field
                label={household ? "Amount deposited (USD)" : "Gross income (USD)"}
                hint={
                  household
                    ? "For take-home pay, use the actual deposit after payroll deductions."
                    : "Income attributable to this payment, before the fees below."
                }
              >
                <input
                  inputMode="decimal"
                  value={draft.gross}
                  onChange={(e) => change("gross", e.target.value)}
                  placeholder="100.00"
                  required
                />
              </Field>
              <SuggestedField
                label={household ? "Employer or payer" : "Payer or platform"}
                value={draft.payer}
                change={(value) => change("payer", value)}
                choices={knownPayees(state)}
                choiceLabel="Use a saved payer"
              />
              <Field label="Deposit into">
                <select
                  value={draft.destinationAccountId}
                  onChange={(e) => change("destinationAccountId", e.target.value)}
                >
                  {paymentAccounts(state, draft.bookId, "bank").map((a) => (
                    <option key={a.id} value={a.id}>
                      {accountLabel(state, a.id)}
                    </option>
                  ))}
                </select>
              </Field>
              {suggestion && (
                <div className="entry-suggestion">
                  <p>
                    Previous choice: {suggestion.category} ·{" "}
                    {accountLabel(state, suggestion.accountId)}
                  </p>
                  <button
                    type="button"
                    className="secondary small"
                    onClick={() => {
                      pending.current = null;
                      entryDraft.change({
                        ...draft,
                        category: suggestion.category,
                        destinationAccountId: suggestion.accountId,
                        ...(suggestion.category === "Take-home pay" &&
                        draft.recipient === "household"
                          ? { recipient: "" }
                          : {}),
                      });
                    }}
                  >
                    Use previous category and account
                  </button>
                </div>
              )}

              <Field label="Book">
                <select
                  disabled={!!repeat}
                  value={draft.bookId}
                  onChange={(e) => change("bookId", e.target.value)}
                >
                  {state.books.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Date received">
                <input
                  type="date"
                  value={draft.date}
                  onChange={(e) => change("date", e.target.value)}
                  required
                />
              </Field>
              <Field label="Income category">
                <select
                  required
                  value={draft.category}
                  onChange={(e) => change("category", e.target.value)}
                >
                  <option value="">Choose a category</option>
                  {categoryNames(state, household ? "household-income" : "business-income").map(
                    (c) => (
                      <option key={c}>{c}</option>
                    ),
                  )}
                </select>
              </Field>
              {household ? (
                <Field label="Received by">
                  <select
                    value={draft.recipient}
                    onChange={(e) => change("recipient", e.target.value)}
                    required
                  >
                    <option value="">Select recipient</option>
                    {draft.category !== "Take-home pay" && (
                      <option value="household">Household</option>
                    )}
                    {workspaceData(state)
                      .people.filter((p) => !p.archived || p.id === draft.recipient)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                  </select>
                </Field>
              ) : (
                <Field label="Channel">
                  <select
                    required
                    value={
                      categoryNames(state, "channel").includes(draft.channel) ? draft.channel : ""
                    }
                    onChange={(e) => change("channel", e.target.value)}
                  >
                    <option value="">Choose an active income channel</option>
                    {categoryNames(state, "channel").map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </Field>
              )}
              {!household && (
                <Field
                  label="Fees withheld (USD)"
                  hint="Only fees deducted from this payment. Do not also record them as an expense."
                >
                  <input
                    inputMode="decimal"
                    value={draft.fees}
                    onChange={(e) => change("fees", e.target.value)}
                    required
                  />
                </Field>
              )}
            </div>
            {!household && draft.channel === "Steam" && (
              <p className="income-guidance">
                Use the partner revenue-share payment from your statement. Consumer sales and
                Valve's share are different amounts.
              </p>
            )}
            {!household && ["Etsy", "Shopify"].includes(draft.channel) && (
              <p className="income-guidance">
                A payout may include refunds, taxes, or reserves. This form supports gross income
                minus directly withheld fees only; reconcile other components before entering it.
              </p>
            )}
            {!household && draft.channel === "Client invoice" && (
              <p className="quiet">
                For a partially paid invoice, enter only the payment received.
              </p>
            )}
            {duplicateReference && (
              <p className="income-guidance">
                This reference already appears in these income records. Save only if this is an
                additional payment; partial payments can share a reference.
              </p>
            )}
            {household && (
              <p className="income-guidance">
                These deposits track household cash flow. Gross wages, payroll deductions, and tax
                withholding are separate inputs and are not recorded here.
              </p>
            )}
            <details className="entry-extra">
              <summary>Reference, note and evidence (optional)</summary>
              <Field label="Payment reference (optional)">
                <input
                  value={draft.reference}
                  onChange={(e) => change("reference", e.target.value)}
                  maxLength={100}
                  placeholder="Invoice, statement, or payout ID"
                />
              </Field>
              <Field label="Income note (optional)">
                <textarea
                  value={draft.memo}
                  onChange={(e) => change("memo", e.target.value)}
                  maxLength={500}
                  rows={2}
                />
              </Field>
              <Field
                label="Income evidence (optional)"
                hint="One payment receipt or statement, up to 2 MB."
              >
                <input
                  type="file"
                  ref={evidenceInput}
                  onChange={(e) => {
                    pending.current = null;
                    setFileError("");
                    setFile(e.target.files?.[0] ?? null);
                    entryDraft.change(draft, !!e.target.files?.[0]);
                  }}
                />
              </Field>
              {file && (
                <button
                  type="button"
                  className="secondary evidence-remove"
                  onClick={() => {
                    setFile(null);
                    entryDraft.change(draft, false);
                    setFileError("");
                    pending.current = null;
                    if (evidenceInput.current) evidenceInput.current.value = "";
                  }}
                >
                  <Icon kind="close" size={16} /> Remove evidence
                </button>
              )}
            </details>
            {fileError && (
              <p className="inline-error" role="alert">
                {fileError}
              </p>
            )}
            <p className="quiet">
              Use Record a transfer for owner funding, business withdrawals, and moves between your
              own accounts. Use expense details for household repayments.
            </p>
            <div className="form-footer">
              <button className="text-button" type="button" onClick={done} disabled={busy}>
                Cancel
              </button>
              <button className="primary" disabled={busy}>
                {busy ? "Saving…" : "Save income"}
                <Icon kind="check" />
              </button>
            </div>
          </fieldset>
        </form>
        <aside className="allocation panel">
          <h2>{household ? "Household deposit" : "Deposit breakdown"}</h2>
          {!household && (
            <>
              <div className="allocation-row">
                <span>Gross income</span>
                <strong>{gross === null ? "—" : money(gross)}</strong>
              </div>
              <div className="allocation-row">
                <span>Fees withheld</span>
                <strong>{fees === null ? "—" : money(fees)}</strong>
              </div>
              <hr />
            </>
          )}
          <div className="allocation-row">
            <span>Net deposit</span>
            <strong>{net === null ? "—" : money(net)}</strong>
          </div>
          <p>{accountLabel(state, draft.destinationAccountId)}</p>
          <p>
            {household
              ? "The deposit increases household income and this bank account. Business totals stay unchanged."
              : "Fees count as an operating expense. The net deposit changes checking once."}
          </p>
        </aside>
      </div>
    </>
  );
}

export function IncomeRow({
  income,
  state,
  correct,
}: {
  income: Income;
  state: State;
  correct: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const voided = voidFor(state, income.id);
  const business = state.books.find((b) => b.id === income.bookId);
  return (
    <>
      <tr className={`${expanded ? "expanded" : ""} ${voided ? "voided" : ""}`}>
        <td className="date-cell">{income.date}</td>
        <th scope="row">
          <button
            className="payee-button"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {income.payer}
            <span aria-hidden="true">{expanded ? "−" : "+"}</span>
          </button>
          <small>
            <span className={`book-indicator ${income.bookId}`} />
            {business?.name} · {income.category}
            {voided && " · Voided"}
          </small>
        </th>
        <td className="source-cell">
          {state.accounts.find((a) => a.id === income.destinationAccountId)?.name}
          <small>{income.channel}</small>
        </td>
        <td className="income-amount">{money(income.grossCents)}</td>
        <td>
          {money(income.feesCents)}
          <small>withheld fees</small>
        </td>
        <td>—</td>
        <td />
      </tr>
      {expanded && (
        <tr className="detail-row">
          <td colSpan={7}>
            <div className="transaction-detail">
              <div>
                <h3>Income details</h3>
                <p>
                  Gross {money(income.grossCents)} · Fees {money(income.feesCents)} · Net deposit{" "}
                  {money(income.netCents)}
                </p>
                {income.reference && <p>Reference: {income.reference}</p>}
                {income.memo && <p>{income.memo}</p>}
                <CorrectionDetails state={state} targetId={income.id} correct={correct} />
                <ImportEvidence state={state} targetId={income.id} />
                {income.receiptIds.length === 0 && <p>No evidence attached.</p>}
                {income.receiptIds.map((id) => {
                  const r = state.receipts.find((r) => r.id === id);
                  return (
                    r && (
                      <button
                        className="secondary small"
                        key={id}
                        onClick={() =>
                          download(fromBase64(r.data), r.name, "application/octet-stream")
                        }
                      >
                        Download evidence · {r.name}
                      </button>
                    )
                  );
                })}
              </div>
              <div className="entry-list">
                {state.entries
                  .filter((e) => e.linkId === income.id || e.linkId === voided?.id)
                  .map((e) => (
                    <div className="entry" key={e.id}>
                      <strong>
                        {business?.name} · {e.date} · {e.kind}
                      </strong>
                      {e.postings.map((p, i) => (
                        <div key={i}>
                          <span>{state.accounts.find((a) => a.id === p.accountId)?.name}</span>
                          <span>
                            {p.side} {money(p.cents)}
                          </span>
                        </div>
                      ))}
                    </div>
                  ))}
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

import { intakeDraft } from "../shared/secretary.js";
import type { DocumentProposal } from "../shared/document-review.js";
import {
  categoryNames,
  knownPayees,
  type RecurringPayment,
  type IntakeItem,
} from "../shared/workspace.js";
import type { PersonalExpenseCategory } from "../shared/household.js";
import { useMemo, useRef, useState, type FormEvent } from "react";
import {
  MAX_RECEIPT_BYTES,
  money,
  parseMoney,
  type BookId,
  type Category,
  type Command,
  type State,
} from "../shared/domain.js";
import { makeReceipt } from "../shared/backup.js";
import { PageTitle, Icon, Field, SuggestedField, today, type Submission } from "./ui.js";
import { paymentAccounts } from "../shared/accounts.js";
import { accountLabel } from "./transfers.js";
import { entryTemplate, merchantSuggestion, type EntryTemplate } from "../shared/everyday-entry.js";
import { useEntryDraft, EntryDraftNotice } from "./entry-draft.js";
import { RouteLink } from "./route-link.js";
import type { Route } from "./routes.js";
import "./entry.css";

export function ExpenseForm({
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
  submit: (cmd: Submission) => Promise<boolean>;
  done: () => void;
}) {
  const prepared = useMemo(
    () => reviewed ?? (source ? intakeDraft(source, state) : undefined),
    [reviewed, source, state],
  );
  // Discarding a form left open past midnight should restore the new date.
  const currentDate = today();
  const initialDraft = useMemo(
    () => ({
      bookId: initialBook,
      payee: prepared?.payee ?? preset?.payee ?? "",
      total: prepared?.amount ?? preset?.amount ?? "",
      businessPercent: "100",
      category:
        prepared?.category ??
        preset?.category ??
        categoryNames(
          state,
          initialBook === "household" ? "personal-expense" : "business-expense",
        )[0]!,
      fundingAccountId:
        preset?.accountId ?? paymentAccounts(state, initialBook, "bank")[0]?.id ?? "household.bank",
      memo: prepared?.memo ?? preset?.notes.slice(0, 500) ?? source?.text.slice(0, 500) ?? "",
      ...(repeat?.fields ?? {}),
      date:
        correction && repeat ? repeat.date : (prepared?.date ?? preset?.nextDate ?? currentDate),
    }),
    [initialBook, prepared, preset, state, source, repeat, correction, currentDate],
  );
  const entryDraft = useEntryDraft(
    draftScope,
    `entry-expense${repeat ? `:${repeat.id}:${correction ? "correct" : "repeat"}` : ""}`,
    initialDraft,
  );
  const draft = entryDraft.fields;
  const [file, setFile] = useState<File | null>(null),
    [fileError, setFileError] = useState("");
  const receiptInput = useRef<HTMLInputElement>(null);
  const pending = useRef<Command | null>(null);
  const household = draft.bookId === "household";
  const change = (key: keyof typeof draft, value: string) => {
    if (key === "bookId") onBookChange(value);
    pending.current = null;
    entryDraft.change({
      ...draft,
      [key]: value,
      ...(key === "bookId"
        ? {
            category: categoryNames(
              state,
              value === "household" ? "personal-expense" : "business-expense",
            )[0]!,
          }
        : {}),
      ...(key === "bookId" &&
      state.accounts.find((a) => a.id === draft.fundingAccountId)?.bookId !== "household"
        ? { fundingAccountId: `${value}.bank` }
        : {}),
    });
  };
  let business = 0n,
    personal = 0n;
  try {
    const total = parseMoney(draft.total),
      basis = household ? 0n : parseMoney(draft.businessPercent);
    if (basis <= 10000n) {
      business = (total * basis + 5000n) / 10000n;
      personal = total - business;
    }
  } catch {
    /* Draft incomplete. */
  }
  async function post(e: FormEvent) {
    e.preventDefault();
    setFileError("");
    let command: Command;
    try {
      if (file && file.size > MAX_RECEIPT_BYTES)
        throw new Error("Receipt must be no larger than 2 MB.");
      if (!pending.current) {
        const requestId = await entryDraft.prepare();
        const common = {
          date: draft.date,
          payee: draft.payee,
          memo: draft.memo,
          fundingAccountId: draft.fundingAccountId,
          ...(file ? { receipt: await makeReceipt(file, crypto.randomUUID()) } : {}),
        };
        pending.current = household
          ? {
              id: requestId,
              expectedRevision: state.revision,
              type: "personal-expense",
              payload: {
                ...common,
                amount: draft.total,
                category: draft.category as PersonalExpenseCategory,
              },
            }
          : {
              id: requestId,
              expectedRevision: state.revision,
              type: "purchase",
              payload: {
                ...common,
                bookId: draft.bookId,
                total: draft.total,
                businessPercent: draft.businessPercent,
                category: draft.category as Category,
              },
            };
      }
      command = { ...pending.current, expectedRevision: state.revision };
    } catch (error) {
      setFileError(error instanceof Error ? error.message : "Unable to read receipt.");
      return;
    }
    const ok = await submit(command);
    if (ok) {
      await entryDraft.clear();
      done();
    }
  }
  const payees = useMemo(() => knownPayees(state), [state]);
  const fundingAccounts = useMemo(
    () =>
      paymentAccounts(state).filter((a) => a.bookId === "household" || a.bookId === draft.bookId),
    [state, draft.bookId],
  );
  const categories = useMemo(
    () => categoryNames(state, household ? "personal-expense" : "business-expense"),
    [state, household],
  );
  const suggestion = useMemo(
    () => merchantSuggestion(state, "expense", draft.bookId, draft.payee),
    [state, draft.bookId, draft.payee],
  );
  const alreadySaved = !!entryDraft.requestId && !!entryTemplate(state, entryDraft.requestId);
  const resume = () => {
    const restored = entryDraft.resume();
    setFile(null);
    setFileError("");
    if (receiptInput.current) receiptInput.current.value = "";
    onBookChange(restored.bookId);
    pending.current = null;
  };
  const discard = () => {
    void entryDraft.discard().then((ok) => {
      if (ok) {
        pending.current = null;
        setFile(null);
        setFileError("");
        if (receiptInput.current) receiptInput.current.value = "";
        onBookChange(initialBook);
      }
    });
  };
  const businessBook = state.books.find((b) => b.id === draft.bookId);
  return (
    <>
      <div className="page-heading">
        <PageTitle page="expense">Record an expense</PageTitle>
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
                          if (receiptInput.current) receiptInput.current.value = "";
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
                if (receiptInput.current) receiptInput.current.value = "";
              }
            });
          }}
        />
      )}
      {(preset || source) && (
        <div className="alert">
          {preset
            ? `Prepared from recurring payment: ${preset.name}. Review and save the payment you actually made.`
            : `Prepared from inbox: ${source!.title}. Review the details before saving; original documents remain in the inbox.`}
        </div>
      )}
      <div className="form-layout">
        <form className="panel" onSubmit={(e) => void post(e)}>
          <fieldset disabled={busy || entryDraft.disabled || alreadySaved}>
            <div className="panel-heading">
              <div>
                <h2 className="section-title">
                  <Icon kind="expense" size={19} />
                  The purchase
                </h2>
                <p>
                  {household
                    ? "Record spending paid from a household bank account or card."
                    : "For ordinary operating costs. Inventory and long-lived assets come later."}
                </p>
              </div>
            </div>
            <div className="two-col">
              <Field label="Total amount (USD)">
                <input
                  inputMode="decimal"
                  value={draft.total}
                  onChange={(e) => change("total", e.target.value)}
                  placeholder="80.00"
                  required
                />
              </Field>
              <SuggestedField
                label="Payee"
                value={draft.payee}
                change={(value) => change("payee", value)}
                choices={payees}
                choiceLabel="Use a saved payee"
                placeholder="Who did you pay?"
              />
              <Field label="Paid from">
                <select
                  value={draft.fundingAccountId}
                  onChange={(e) => change("fundingAccountId", e.target.value)}
                >
                  {fundingAccounts.map((a) => (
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
                        fundingAccountId: suggestion.accountId,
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
              <Field label="Date">
                <input
                  type="date"
                  value={draft.date}
                  onChange={(e) => change("date", e.target.value)}
                  required
                />
              </Field>
              <Field label="Category">
                <select
                  required
                  value={draft.category}
                  onChange={(e) => change("category", e.target.value)}
                >
                  <option value="">Choose a category</option>
                  {categories.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
              {!household && (
                <Field label="Business use (%)" hint="The remainder is personal spending.">
                  <input
                    inputMode="decimal"
                    value={draft.businessPercent}
                    onChange={(e) => change("businessPercent", e.target.value)}
                    required
                  />
                </Field>
              )}
            </div>
            <details className="entry-extra">
              <summary>Note and receipt (optional)</summary>
              <Field label={household ? "Expense note (optional)" : "Business purpose (optional)"}>
                <textarea
                  value={draft.memo}
                  onChange={(e) => change("memo", e.target.value)}
                  maxLength={500}
                  rows={2}
                  placeholder={household ? "Optional note" : "Describe the business use"}
                />
              </Field>
              <Field
                label="Receipt (optional)"
                hint="One file up to 2 MB is included in ledger backups. Use Document inbox for multiple or larger files, then link the saved entry."
              >
                <input
                  type="file"
                  ref={receiptInput}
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
                    if (receiptInput.current) receiptInput.current.value = "";
                  }}
                >
                  <Icon kind="close" size={16} /> Remove receipt
                </button>
              )}
            </details>
            {fileError && (
              <p className="inline-error" role="alert">
                {fileError}
              </p>
            )}
            <div className="form-footer">
              <button type="button" className="text-button" onClick={done} disabled={busy}>
                Cancel
              </button>
              <button className="primary" disabled={busy}>
                {busy ? "Saving…" : "Save expense"}
                <Icon kind="check" />
              </button>
            </div>
          </fieldset>
        </form>
        <aside className="allocation panel">
          <h2>{household ? "Personal spending" : "Allocation"}</h2>
          {!household && (
            <div className="allocation-row">
              <span>{businessBook?.name}</span>
              <strong>{money(business)}</strong>
            </div>
          )}
          <div className="allocation-row">
            <span>{household ? "Amount" : "Personal share"}</span>
            <strong>{money(personal)}</strong>
          </div>
          <hr />
          <p>
            {household
              ? "This purchase changes household spending and the selected bank/card balance. It creates no business expense or reimbursement."
              : draft.fundingAccountId.startsWith("household.")
                ? "Your business will owe the household its share. Record a repayment when the money moves back."
                : "The business pays its own share. Any personal portion is recorded as owner personal use."}
          </p>
          {!household && (
            <div className="quiet">
              Allocation rounds to the nearest cent. Every entry balances.
            </div>
          )}
          {household && (
            <p className="quiet">
              Use Record a transfer for credit card payments or moves between your own accounts.
            </p>
          )}
        </aside>
      </div>
    </>
  );
}

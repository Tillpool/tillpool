import { useRef, useState } from "react";
import type { State } from "../shared/domain.js";
import type { IntakeItem } from "../shared/workspace.js";
import { personName } from "../shared/workspace.js";
import { paymentAccounts } from "../shared/accounts.js";
import { revisionTargets } from "../shared/document-transactions.js";
import { Field } from "./ui.js";
import { useSecretary } from "./secretary-context.js";

export const emptyInstructions = (): NonNullable<IntakeItem["instructions"]> => ({
  text: "",
  revisionMode: "suggest",
  targetIds: [],
});
export const hasInstructions = (value?: IntakeItem["instructions"]) =>
  !!(
    value &&
    (value.text.trim() ||
      value.targetIds.length > 0 ||
      value.expenseAccountId ||
      value.incomeAccountId)
  );
export function SecretaryInstructions({
  state,
  value,
  onChange,
  disabled,
  bookId = "household",
  personId = "",
}: {
  state: State;
  value: NonNullable<IntakeItem["instructions"]>;
  onChange: (value: NonNullable<IntakeItem["instructions"]>) => void;
  disabled: boolean;
  bookId?: string;
  personId?: string;
}) {
  const [search, setSearch] = useState("");
  const container = useRef<HTMLDetailsElement>(null);
  const { enabled } = useSecretary();
  const targets = revisionTargets(state);
  if (!enabled) return null;
  const requiresText =
    value.revisionMode === "apply" || !!value.expenseAccountId || !!value.incomeAccountId;
  return (
    <details ref={container} className="secretary-instructions">
      <summary>
        Secretary instructions & permissions
        {hasInstructions(value) ? " · configured" : ""}
      </summary>
      <p>
        Write your directions here, separately from pasted document text. These instructions take
        priority over document content.
      </p>
      <Field
        label="Instructions for this item"
        hint="For example: Record each listed payment or income receipt using the accounts selected below, or prepare one draft per transaction."
      >
        <textarea
          rows={3}
          maxLength={10000}
          value={value.text}
          disabled={disabled}
          required={requiresText}
          onInvalid={() => {
            if (container.current) container.current.open = true;
          }}
          onChange={(e) => onChange({ ...value, text: e.target.value })}
        />
      </Field>
      <SecretaryFilingPermissions
        state={state}
        value={value}
        onChange={onChange}
        disabled={disabled}
        bookId={bookId}
        personId={personId}
      />
      <details>
        <summary>Correct existing transactions (optional)</summary>
        <Field label="Find an existing transaction (optional)">
          <input
            type="search"
            value={search}
            disabled={disabled}
            placeholder="Payee, date, or amount"
            onChange={(e) => setSearch(e.target.value)}
          />
        </Field>
        <Field
          label="Allow the Secretary to consider this transaction"
          hint="Only selected records are shared with the agent for possible revision."
        >
          <select
            value=""
            disabled={disabled || value.targetIds.length >= 20}
            onChange={(e) => {
              if (e.target.value)
                onChange({ ...value, targetIds: [...value.targetIds, e.target.value] });
            }}
          >
            <option value="">Select a transaction…</option>
            {targets
              .filter(
                (t) =>
                  !value.targetIds.includes(t.id) &&
                  [t.payee, t.date, t.amount, state.books.find((b) => b.id === t.bookId)?.name]
                    .join(" ")
                    .toLowerCase()
                    .includes(search.toLowerCase()),
              )
              .slice(0, 100)
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.date} · {t.payee} · ${t.amount} ·{" "}
                  {state.books.find((b) => b.id === t.bookId)?.name}
                </option>
              ))}
          </select>
        </Field>
        {!!value.targetIds.length && (
          <ul className="instruction-targets">
            {value.targetIds.map((targetId) => {
              const t = targets.find((t) => t.id === targetId);
              return (
                <li key={targetId}>
                  <span>
                    {t
                      ? `${t.date} · ${t.payee} · $${t.amount}`
                      : "Previously selected record (no longer active)"}
                  </span>
                  <button
                    type="button"
                    className="text-button"
                    disabled={disabled}
                    aria-label={`Remove revision target ${t?.payee ?? targetId}`}
                    onClick={() => {
                      const targetIds = value.targetIds.filter((id) => id !== targetId);
                      onChange({
                        ...value,
                        targetIds,
                        ...(!targetIds.length ? { revisionMode: "suggest" } : {}),
                      });
                    }}
                  >
                    Remove
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <fieldset
          className="secretary-correction-permissions"
          disabled={disabled || !value.targetIds.length}
        >
          <legend>Corrections to selected transactions</legend>
          <label>
            <input
              type="radio"
              name="item-correction-permission"
              checked={value.revisionMode === "suggest"}
              onChange={() => onChange({ ...value, revisionMode: "suggest" })}
            />{" "}
            Prepare for my review
          </label>
          <label>
            <input
              type="radio"
              name="item-correction-permission"
              checked={value.revisionMode === "apply"}
              onChange={() => onChange({ ...value, revisionMode: "apply" })}
            />{" "}
            Apply verified corrections
          </label>
        </fieldset>
        <p className="quiet">
          Revisions can correct payee, date, amount, category, and memo. Account routes, fees,
          business allocation, and recipients are preserved. Originals and correction history remain
          available. Reconciled, repaid, or invoice/paycheck-linked records require manual
          attention.
        </p>
      </details>
      <p className="quiet">
        These permissions do not allow tools, permanent deletion, or changes to other records.
      </p>
    </details>
  );
}

export function SecretaryFilingPermissions({
  state,
  value,
  onChange,
  disabled,
  bookId = "household",
  personId = "",
}: {
  state: State;
  value: NonNullable<IntakeItem["instructions"]>;
  onChange: (value: NonNullable<IntakeItem["instructions"]>) => void;
  disabled: boolean;
  bookId?: string;
  personId?: string;
}) {
  return (
    <div className="secretary-filing-permissions">
      <Field
        label="New expenses"
        hint="Paste up to 20 purchase groups with payee, date and amounts. Tax calculations need actual order subtotals and tax, with clear grouping. No existing transaction is required."
      >
        <select
          aria-label="New expenses"
          disabled={disabled}
          value={value.expenseAccountId || ""}
          onChange={(e) =>
            onChange({
              ...value,
              expenseAccountId: e.target.value,
              ...(!e.target.value ? { expenseApproval: "manual" } : {}),
            })
          }
        >
          <option value="">Prepare for my review</option>
          {paymentAccounts(state)
            .filter((a) => a.bookId === "household" || a.bookId === (bookId || "household"))
            .map((a) => (
              <option key={a.id} value={a.id}>
                File verified expenses · {a.name}
              </option>
            ))}
        </select>
      </Field>
      {value.expenseAccountId && (
        <Field
          label="Expense approval"
          hint="Agent approval uses a separate reviewer to check each proposed expense and calculation against your instructions. Denied entries remain drafts."
        >
          <select
            value={value.expenseApproval || "manual"}
            disabled={disabled}
            onChange={(e) =>
              onChange({ ...value, expenseApproval: e.target.value as "manual" | "auto" })
            }
          >
            <option value="manual">Use my filing permission</option>
            <option value="auto">Auto-approve with an independent agent</option>
          </select>
        </Field>
      )}
      <details className="secretary-filing-help">
        <summary>Expense filing details</summary>
        <p className="quiet">
          Filing saves expenses to the item's book using the selected payment account. If no book is
          selected, it uses Household. Business expenses are recorded as 100% business use. Use
          review for split allocations or mixed payment accounts. Written instructions are required;
          unclear or duplicate entries stay for review.
        </p>
      </details>
      <Field
        label="New income"
        hint="Paste up to 20 total payments/receipts with payer, ISO date and received amount. Income permission is separate from expense permission."
      >
        <select
          aria-label="New income"
          disabled={disabled}
          value={value.incomeAccountId || ""}
          onChange={(e) =>
            onChange({
              ...value,
              incomeAccountId: e.target.value,
              ...(!e.target.value ? { incomeApproval: "manual", incomeFeesAllowed: false } : {}),
            })
          }
        >
          <option value="">Prepare for my review</option>
          {paymentAccounts(state, bookId || "household", "bank").map((a) => (
            <option key={a.id} value={a.id}>
              {value.incomeFeesAllowed ? "File receipts" : "File receipts without fees"} · {a.name}
            </option>
          ))}
        </select>
      </Field>
      {value.incomeAccountId && bookId && bookId !== "household" && (
        <label>
          <input
            type="checkbox"
            checked={value.incomeFeesAllowed === true}
            disabled={disabled}
            onChange={(e) => onChange({ ...value, incomeFeesAllowed: e.target.checked })}
          />{" "}
          Allow source-backed processing fees
          <small className="quiet">
            {" "}
            Gross receipts, fees and net deposit must be stated and reconcile exactly. This does not
            cover payroll withholding or invoice payments.
          </small>
        </label>
      )}
      {value.incomeAccountId && (
        <Field
          label="Income approval"
          hint="A separate reviewer checks income sources and your instructions. Denied entries remain drafts."
        >
          <select
            value={value.incomeApproval || "manual"}
            disabled={disabled}
            onChange={(e) =>
              onChange({ ...value, incomeApproval: e.target.value as "manual" | "auto" })
            }
          >
            <option value="manual">Use my filing permission</option>
            <option value="auto">Auto-approve with an independent agent</option>
          </select>
        </Field>
      )}
      <details className="secretary-filing-help">
        <summary>Income filing details</summary>
        <p className="quiet">
          Income uses a bank account in the item's book. Household receipts belong to{" "}
          {personName(state, personId || "household")}; select a person when adding the item for
          take-home pay. Business receipts use channel Other. Without fee permission, gross equals
          the received amount and processing fees are zero. Invoice payments, detailed paychecks,
          transfers, loans and refunds require manual review.
        </p>
      </details>
    </div>
  );
}

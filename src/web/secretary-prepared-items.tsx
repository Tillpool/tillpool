import { useRef, useState } from "react";
import { executeSecretaryPreparations } from "../shared/secretary-execution.js";
import { SecretaryPreparationDetails } from "./secretary-preparation-details.js";
import type { Submission } from "./ui.js";
import { money, parseMoney, parseSignedMoney, type State } from "../shared/domain.js";
import type { SecretaryMessage } from "../shared/secretary-messages.js";
import {
  secretaryPreparationResult,
  secretaryPreparationPage,
  type SecretaryPreparation,
  type SecretaryPreparationResult,
} from "../shared/secretary-preparations.js";
import { RouteLink } from "./route-link.js";
import { budgetRolloverLabels } from "./budget-labels.js";

export function secretaryPreparationFeedback(
  prepared: SecretaryPreparation,
  result: SecretaryPreparationResult,
) {
  const amount =
    prepared.kind === "statement-skip" && prepared.payload.amount === ""
      ? "Amount unavailable"
      : money(parseSignedMoney(prepared.payload.amount));
  const original =
    prepared.kind === "budget"
      ? `${prepared.payload.category} · ${amount} per month from ${prepared.payload.startMonth} · ${prepared.payload.archived ? "archived" : "active"}`
      : prepared.kind === "invoice-payment"
        ? `${amount} · allocated from an existing receipt`
        : prepared.kind === "recurring" || prepared.kind === "recurring-edit"
          ? `${amount} · ${prepared.payload.frequency} from ${prepared.payload.nextDate}`
          : `${amount} · ${prepared.payload.date || "Date unavailable"}`;
  switch (result.status) {
    case "bookkeeping-saved":
      return { label: "Saved · inspect current details", summary: result.summary, original };
    case "paycheck-saved":
      return {
        label: result.paycheck.voided ? "Paycheck voided" : "Paycheck recorded",
        summary: `Gross ${money(parseMoney(result.paycheck.gross))} · net ${money(parseMoney(result.paycheck.net))} · ${result.paycheck.date} · no deposit added`,
        original,
      };
    case "budget-saved":
      return {
        label: result.budget.archived ? "Budget archived" : "Budget active",
        summary: `${result.budget.category} · ${money(BigInt(result.budget.monthlyCents))} per month from ${result.budget.startMonth} · ${budgetRolloverLabels[result.budget.rollover]}`,
        original,
      };
    case "recorded":
    case "voided":
      return {
        label: result.status === "voided" ? "Voided" : "Recorded",
        summary: `${money(result.transfer.cents)} · ${result.transfer.date}`,
        original,
      };
    case "returned":
    case "return-voided":
      return {
        label: result.status === "returned" ? "Return recorded" : "Return voided",
        summary: `${money(parseMoney(result.refund.amount))} · ${result.refund.date} · ${result.refund.reason}`,
        original,
      };
    case "repaid":
    case "repayment-voided":
      return {
        label: result.status === "repaid" ? "Repayment recorded" : "Repayment voided",
        summary: `${money(parseMoney(result.amount))} · ${result.date}`,
        original,
      };
    case "linked":
    case "unlinked":
      return {
        label: result.status === "linked" ? "Payment linked" : "Payment link voided",
        summary: `${money(parseMoney(result.amount))} · existing receipt ${result.transactionId} · invoice ${result.invoiceStatus}`,
        original,
      };
    case "stale":
      return { label: "Needs refreshed details", summary: result.reason, original };
    case "planned":
      return {
        label: `Schedule ${result.recurring.status}`,
        summary: `${result.recurring.name} · ${money(parseMoney(result.recurring.amount))} · ${result.recurring.frequency} from ${result.recurring.nextDate}`,
        original,
      };
    case "unavailable":
      return {
        label: "Saved operation needs inspection",
        summary: "Open the saved result to inspect its history before doing more work.",
        original,
      };
    case "outside-scope":
      return {
        label: "Outside this task's scope",
        summary: "Current record details are not included in this task.",
        original,
      };
    case "pending":
      return { label: "Needs your review", summary: original, original };
  }
}

export function SecretaryPreparedItems({
  state,
  message,
  busy = false,
  submit,
}: {
  state: State;
  message: SecretaryMessage;
  busy?: boolean;
  submit?: (command: Submission) => Promise<boolean>;
}) {
  const [checked, setChecked] = useState<number[]>([]),
    [review, setReview] = useState(false),
    [saving, setSaving] = useState(false),
    [notice, setNotice] = useState("");
  const lock = useRef(false);
  if (!message.preparations?.length) return null;
  const ready = message.preparations.flatMap((p, index) =>
    p.kind !== "statement-close" &&
    secretaryPreparationResult(state, message.id, index, p).status === "pending"
      ? [index]
      : [],
  );
  const selection = checked.filter((i) => ready.includes(i));
  async function execute() {
    if (!submit || lock.current || busy || !selection.length) return;
    lock.current = true;
    setSaving(true);
    setNotice("");
    try {
      const result = await executeSecretaryPreparations(
        state,
        message.id,
        selection,
        new Date().toISOString(),
        submit,
      );
      setNotice(
        `${result.saved.length} saved; ${result.skipped.length} already completed. ${result.blocked.map((b) => `${message.preparations![b.index]!.title}: ${b.reason}`).join(" ")}${result.stopped ? " Saving stopped. Refresh records before retrying; saved items will not be repeated." : ""}`,
      );
      setChecked((current) =>
        current.filter((i) => !result.saved.includes(i) && !result.skipped.includes(i)),
      );
      setReview(false);
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }
  const items = message.preparations.map((prepared, index) => {
    const result = secretaryPreparationResult(state, message.id, index, prepared);
    const feedback = secretaryPreparationFeedback(prepared, result),
      saved = !["pending", "stale", "outside-scope"].includes(result.status);
    return (
      <div className="secretary-prepared-form" key={index}>
        <div>
          {submit && ready.includes(index) && (
            <label className="secretary-batch-choice">
              <input
                type="checkbox"
                aria-label={`Select ${prepared.title}`}
                checked={selection.includes(index)}
                disabled={busy || saving}
                onChange={(e) => {
                  setReview(false);
                  setChecked((current) =>
                    e.target.checked ? [...current, index] : current.filter((i) => i !== index),
                  );
                }}
              />{" "}
              Include in batch
            </label>
          )}
          <span className="secretary-form-status">{feedback.label}</span>
          <strong>{prepared.title}</strong>
          <p>{feedback.summary}</p>
          {!saved && (
            <details>
              <summary>Proposed details</summary>
              <SecretaryPreparationDetails state={state} prepared={prepared} />
            </details>
          )}
          {saved && (
            <details>
              <summary>Original prepared details</summary>
              <p>{feedback.original}</p>
            </details>
          )}
        </div>
        <RouteLink
          className="secondary text-button"
          route={{
            page: secretaryPreparationPage(prepared),
            secretaryMessage: message.id,
            secretaryDraft: String(index),
          }}
        >
          {saved
            ? "View saved result"
            : result.status === "stale"
              ? "Review changed details"
              : "Review prepared form"}
        </RouteLink>
      </div>
    );
  });
  return (
    <section className="secretary-prepared-forms" aria-label="Prepared forms">
      <h3>Prepared forms & current results</h3>
      <p className="quiet">
        Results below reflect your saved records. Unsaved forms need your review and an explicit
        save.
      </p>
      {submit && (
        <div className="secretary-actions">
          <button
            className="secondary"
            disabled={busy || saving || !ready.length}
            onClick={() => {
              setChecked(ready);
              setReview(false);
            }}
          >
            Select ready items
          </button>
          <button
            className="primary"
            disabled={busy || saving || !selection.length}
            onClick={() => setReview(true)}
          >
            Review selected items ({selection.length})
          </button>
        </div>
      )}
      {review && (
        <section className="secretary-batch-review" aria-label="Review batch">
          <h3>Approve {selection.length} selected items</h3>
          <p>
            Saving records these details in Tillpool. Payments must already have occurred. Each item
            uses the normal accounting checks. Blocked items remain for follow-up; completed items
            will not be repeated.
          </p>
          {selection.map((i) => (
            <article key={i}>
              <h4>{message.preparations![i]!.title}</h4>
              <SecretaryPreparationDetails state={state} prepared={message.preparations![i]!} />
            </article>
          ))}
          <div className="button-row">
            <button className="secondary" disabled={saving} onClick={() => setReview(false)}>
              Cancel batch review
            </button>
            <button
              className="primary"
              disabled={busy || saving || !selection.length}
              onClick={() => void execute()}
            >
              {saving ? "Saving selected items…" : "Approve & save selected items"}
            </button>
          </div>
        </section>
      )}
      {notice && <p role="status">{notice}</p>}
      {items.slice(0, 4)}
      {items.length > 4 && (
        <details>
          <summary>{items.length - 4} more prepared items</summary>
          {items.slice(4)}
        </details>
      )}
    </section>
  );
}

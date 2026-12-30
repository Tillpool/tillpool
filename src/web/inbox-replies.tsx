import { useRef, useState } from "react";
import { documentDrafts } from "../shared/document-transactions.js";
import { inboxReplyKey, type InboxReplyRequest } from "../shared/inbox-replies.js";
import { secretaryCanProcess } from "../shared/secretary.js";
import type { IntakeItem } from "../shared/workspace.js";
import { useSecretary } from "./secretary-context.js";
import { Field } from "./ui.js";
import "./planning.css";

export function InboxReplies({
  item,
  local,
  disabled,
  view = "all",
}: {
  item: IntakeItem;
  local: boolean;
  disabled: boolean;
  view?: "all" | "compose" | "history";
}) {
  const { enabled, status, busy, action } = useSecretary();
  const key = inboxReplyKey(item);
  const drafts = documentDrafts(item).filter((d) => !d.transactionId);
  const [value, setValue] = useState({
    text: "",
    draftId: drafts.length === 1 ? drafts[0]!.id : "",
    source: key,
  });
  const [open, setOpen] = useState(false);
  const [replyError, setReplyError] = useState("");
  const [replyMessage, setReplyMessage] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [hasPending, setHasPending] = useState(false);
  const pending = useRef<InboxReplyRequest | undefined>(undefined);
  const canReply = enabled && !local && item.status === "new" && secretaryCanProcess(item);
  const stale = value.source !== key;
  const working = status?.activeItemId === item.id;
  const questions = value.draftId
    ? drafts.find((d) => d.id === value.draftId)?.proposal.questions
    : item.preparation?.questions;
  if (!canReply && !item.replies?.length) return null;
  const scopeLabel = (draftId: string) =>
    draftId
      ? documentDrafts(item).find((d) => d.id === draftId)?.proposal.payee ||
        "Earlier transaction draft"
      : "Whole document";
  function edit(next: Partial<typeof value>) {
    pending.current = undefined;
    setHasPending(false);
    setAttempted(false);
    setReplyError("");
    setReplyMessage("");
    setValue((v) => ({ ...v, ...(!v.text.trim() ? { source: key } : {}), ...next }));
  }
  async function submit() {
    if (!value.text.trim() || disabled || busy || working || (stale && !pending.current)) return;
    pending.current ??= {
      id: crypto.randomUUID(),
      itemId: item.id,
      source: value.source,
      draftId: value.draftId,
      text: value.text.trim(),
    };
    setHasPending(true);
    setAttempted(true);
    setReplyError("");
    setReplyMessage("");
    const saved = await action("reply", pending.current, "", {
      onError: (msg) => setReplyError(msg),
    });
    if (saved) {
      pending.current = undefined;
      setHasPending(false);
      setReplyMessage("Reply saved. The item is queued for the next enabled Secretary session.");
      setValue((v) => ({ ...v, text: "" }));
    }
  }
  return (
    <div className="inbox-replies">
      {view !== "compose" && !!item.replies?.length && (
        <details className="inbox-reply-history">
          <summary>Household replies ({item.replies.length})</summary>
          <ol>
            {item.replies.map((reply) => (
              <li key={reply.id}>
                <strong>{scopeLabel(reply.draftId)}</strong>{" "}
                <small>· {new Date(reply.recordedAt).toLocaleString()}</small>
                {!!reply.questions.length && (
                  <ul>
                    {reply.questions.map((question, i) => (
                      <li key={i}>{question}</li>
                    ))}
                  </ul>
                )}
                <p className="intake-text">{reply.text}</p>
              </li>
            ))}
          </ol>
        </details>
      )}
      {view !== "history" && canReply && (
        <details
          className="inbox-reply-panel"
          open={open}
          onToggle={(e) => setOpen(e.currentTarget.open)}
        >
          <summary>Reply to the Secretary</summary>
          <p>
            Answer questions or add confirmed transaction details. Your reply stays with this item
            and can support dates, amounts and other source facts.
          </p>
          <form
            aria-label={`Reply to the Secretary about ${item.title}`}
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <Field label="Reply applies to">
              <select
                value={value.draftId}
                disabled={disabled || busy}
                onChange={(e) => edit({ draftId: e.target.value })}
              >
                <option value="">Whole document</option>
                {drafts.map((d, i) => (
                  <option key={d.id} value={d.id}>
                    {i + 1}. {d.proposal.payee || "Transaction draft"}
                    {d.proposal.date ? ` · ${d.proposal.date}` : ""}
                    {d.proposal.amount ? ` · $${d.proposal.amount}` : ""}
                  </option>
                ))}
              </select>
            </Field>
            {!!questions?.length && (
              <ul className="inbox-reply-questions">
                {questions.map((question, i) => (
                  <li key={i}>{question}</li>
                ))}
              </ul>
            )}
            <Field
              label="Your reply"
              hint="Name the payment or receipt and include confirmed dates (YYYY-MM-DD), amounts or tax details when needed."
            >
              <textarea
                value={value.text}
                rows={4}
                maxLength={2000}
                required
                disabled={disabled || busy}
                onChange={(e) => edit({ text: e.target.value })}
              />
            </Field>
            {stale && !!value.text && (
              <div className="planning-note" role="status">
                <p>
                  The item changed while you were writing. Your reply is still here. Check the
                  current questions before using it.
                </p>
                <button
                  type="button"
                  className="secondary small"
                  disabled={disabled || busy}
                  onClick={() => {
                    pending.current = undefined;
                    setHasPending(false);
                    setAttempted(false);
                    setReplyError("");
                    setReplyMessage("");
                    setValue((v) => ({
                      ...v,
                      source: key,
                      draftId: drafts.some((d) => d.id === v.draftId) ? v.draftId : "",
                    }));
                  }}
                >
                  Use current questions
                </button>
              </div>
            )}
            {working && (
              <p className="quiet">
                The Secretary is working on this item. You can save your reply when this pass
                finishes.
              </p>
            )}
            {replyError && (
              <p className="alert error" role="alert">
                {replyError}
              </p>
            )}
            {replyMessage && <p role="status">{replyMessage}</p>}
            <div className="inbox-actions">
              <button
                className="primary"
                disabled={
                  disabled || busy || working || !value.text.trim() || (stale && !hasPending)
                }
              >
                {attempted && busy ? "Saving reply…" : "Save reply & queue"}
              </button>
              <span className="quiet">Uses the existing permissions and schedule.</span>
            </div>
          </form>
        </details>
      )}
    </div>
  );
}

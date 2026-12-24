import {
  emptySecretaryAnswers,
  parseSecretaryAnswers,
  secretaryQuestionReply,
} from "../shared/secretary-questions.js";
import { SecretaryPreparedItems } from "./secretary-prepared-items.js";
import { SecretaryConversation } from "./secretary-conversation.js";
import { SecretaryReferences } from "./secretary-references.js";
import {
  secretaryThreads,
  secretaryThread,
  secretaryThreadMatches,
  type SecretaryThread,
} from "../shared/secretary-threads.js";
import { secretaryMessageReplyState } from "../shared/secretary-attention.js";
import { useSecretaryDraft } from "./use-secretary-draft.js";
import { emptySecretaryReply, parseSecretaryReply } from "./secretary-draft-store.js";
import { SecretaryDraftFeedback } from "./secretary-draft-feedback.js";
import { useSecretary } from "./secretary-context.js";
import { useEffect, useMemo, useRef, useState } from "react";
import type { State } from "../shared/domain.js";
import type { SecretaryMessage } from "../shared/secretary-messages.js";
import { workspaceData } from "../shared/workspace.js";
import { Field, type Submission } from "./ui.js";
import type { PreparedSecretaryFollowUp } from "./secretary-tasks.js";
import "./secretary.css";

export function SecretaryMessages({
  state,
  messageId,
  onMessageChange,
  busy,
  submit,
  enabled,
  onOpen,
  onFollowUp,
}: {
  state: State;
  messageId?: string;
  onMessageChange?: (id?: string) => void;
  busy: boolean;
  submit: (command: Submission) => Promise<boolean>;
  enabled: boolean;
  onOpen: (id: string) => void;
  onFollowUp: (value: PreparedSecretaryFollowUp) => void;
}) {
  const data = useMemo(() => workspaceData(state), [state]);
  const messages = data.secretaryMessages;
  const { draftScope } = useSecretary();
  const [filter, setFilter] = useState(messageId ? "all" : "open"),
    [search, setSearch] = useState(""),
    [grouped, setGrouped] = useState(true),
    [checked, setChecked] = useState<string[]>([]),
    [reviewing, setReviewing] = useState(false),
    [reviewNotice, setReviewNotice] = useState(""),
    [selectedId, setSelectedId] = useState("");
  const [error, setError] = useState("");
  const threads = useMemo(() => secretaryThreads(state), [state]);
  const rows = useMemo(
    () =>
      grouped ? threads : [...messages].reverse().map((m) => secretaryThread(state, [m], data)),
    [grouped, threads, state, messages, data],
  );
  function matchesFilter(thread: SecretaryThread) {
    if (filter === "attention")
      return thread.questions.length > 0 || thread.pendingForms.length > 0;
    if (filter === "questions") return thread.questions.length > 0;
    if (filter === "forms") return thread.pendingForms.length > 0;
    if (filter === "open") return !thread.done;
    if (filter === "done") return thread.done;
    if (filter === "unread") return thread.unread > 0;
    return true;
  }
  const visible = rows.filter((row) => matchesFilter(row) && secretaryThreadMatches(row, search));
  const selected = messageId
    ? messages.find((m) => m.id === messageId)
    : (visible.flatMap((row) => row.messages).find((m) => m.id === selectedId) ??
      visible[0]?.latest);
  const selectedRow =
    selected && rows.find((row) => row.messages.some((m) => m.id === selected.id));
  if (selectedRow && !visible.includes(selectedRow)) visible.unshift(selectedRow);
  const selectedThread =
    selected && threads.find((thread) => thread.messages.some((m) => m.id === selected.id));
  const selectedPanel = useRef<HTMLElement>(null);
  const selectedMessageId = selected?.id;
  useEffect(() => {
    if (!selectedPanel.current || (!messageId && !selectedId) || !selectedMessageId) return;
    const frame = requestAnimationFrame(() => {
      selectedPanel.current?.focus({ preventScroll: true });
      selectedPanel.current?.scrollIntoView({ block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [messageId, selectedId, selectedMessageId]);
  const selectedRows = visible.filter((row) => checked.includes(row.id));
  const selectedMessages = selectedRows.flatMap((row) => row.messages);
  const batchTooLarge = selectedMessages.length > 50;
  const locked = busy || reviewing;
  function selectMessage(id: string) {
    if (!onMessageChange) setSelectedId(id);
    onMessageChange?.(id);
    setError("");
  }
  async function reviewSelected(status: "read" | "done") {
    if (locked || !selectedMessages.length || batchTooLarge) return;
    setReviewing(true);
    setError("");
    setReviewNotice("");
    let revision = state.revision,
      saved = 0;
    try {
      for (const message of selectedMessages.filter((m) => m.status !== status)) {
        const ok = await submit({
          id: crypto.randomUUID(),
          expectedRevision: revision,
          type: "workspace-change",
          payload: { kind: "secretary-message", value: { ...message, status } },
        });
        if (!ok) {
          setError(
            `${saved} message ${saved === 1 ? "status" : "statuses"} saved before the batch stopped. The remaining selection is kept; refresh or retry after reviewing the error.`,
          );
          return;
        }
        revision++;
        saved++;
      }
      const completedRowIds = new Set(selectedRows.map((row) => row.id));
      setChecked((current) => current.filter((id) => !completedRowIds.has(id)));
      setReviewNotice(
        `${saved} message ${saved === 1 ? "status" : "statuses"} saved. Financial records are unchanged.`,
      );
    } finally {
      setReviewing(false);
    }
  }
  const draft = useSecretaryDraft(
    selected ? draftScope : undefined,
    `reply:${selected?.id ?? "none"}`,
    emptySecretaryReply,
    parseSecretaryReply,
  );
  const reply = draft.value;
  const answers = useSecretaryDraft(
    selected?.questions?.length ? draftScope : undefined,
    `answers:${selected?.id ?? "none"}`,
    emptySecretaryAnswers,
    parseSecretaryAnswers,
  );
  const followUpInstructions = secretaryQuestionReply(
    selected?.questions ?? [],
    answers.value,
    reply,
  );
  const replyReady = draft.ready && (!selected?.questions?.length || answers.ready);
  const replyTooLong = followUpInstructions.length > 10000;
  function replyLabel(message: SecretaryMessage) {
    return {
      done: "Done",
      "followed-up": "Followed up",
      "needs-reply": "Needs your input",
      update: "Update",
    }[secretaryMessageReplyState(state, message, data)];
  }
  async function changeStatus(message: SecretaryMessage, status: SecretaryMessage["status"]) {
    setError("");
    const ok = await submit({
      id: crypto.randomUUID(),
      expectedRevision: state.revision,
      type: "workspace-change",
      payload: { kind: "secretary-message", value: { ...message, status } },
    });
    if (!ok)
      setError(
        "The message status could not be saved. Your message and reply are still here; try again.",
      );
  }
  return (
    <section className="panel secretary-messages" aria-label="Secretary messages">
      <p className="quiet secretary-work-summary">
        {threads.length} {threads.length === 1 ? "conversation" : "conversations"} ·{" "}
        {threads.filter((t) => t.questions.length).length} need your input ·{" "}
        {threads.reduce((sum, t) => sum + t.pendingForms.length, 0)}{" "}
        {threads.reduce((sum, t) => sum + t.pendingForms.length, 0) === 1 ? "form" : "forms"} to
        review
      </p>
      <div className="secretary-message-toolbar">
        <Field label="Message layout">
          <select
            value={grouped ? "conversations" : "messages"}
            onChange={(e) => {
              setGrouped(e.target.value === "conversations");
              setChecked([]);
            }}
          >
            <option value="conversations">Conversations</option>
            <option value="messages">Individual messages</option>
          </select>
        </Field>
        <Field label="Show messages">
          <select
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setChecked([]);
              setSelectedId("");
              onMessageChange?.(undefined);
            }}
          >
            <option value="attention">
              Needs attention (
              {rows.filter((r) => r.questions.length || r.pendingForms.length).length})
            </option>
            <option value="questions">
              Needs your input ({rows.filter((r) => r.questions.length).length})
            </option>
            <option value="forms">
              Forms to review ({rows.filter((r) => r.pendingForms.length).length})
            </option>
            <option value="open">Open ({rows.filter((r) => !r.done).length})</option>
            <option value="unread">Unread ({rows.filter((r) => r.unread).length})</option>
            <option value="done">Done</option>
            <option value="all">All messages</option>
          </select>
        </Field>
        <Field label="Find a message">
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setChecked([]);
              setSelectedId("");
              onMessageChange?.(undefined);
            }}
            placeholder="Search messages and instructions"
          />
        </Field>
      </div>
      {visible.length > 0 && (
        <div className="secretary-message-batch">
          <button
            className="text-button"
            disabled={locked}
            onClick={() => {
              const ids = visible.map((row) => row.id);
              setChecked(ids.every((id) => checked.includes(id)) ? [] : ids);
            }}
          >
            {visible.every((row) => checked.includes(row.id))
              ? "Clear selection"
              : "Select visible"}
          </button>
          {checked.length > 0 && (
            <>
              <span>
                {checked.length} selected · {selectedMessages.length} messages
              </span>
              <button
                className="secondary"
                disabled={locked || batchTooLarge}
                onClick={() => void reviewSelected("read")}
              >
                Mark selected read
              </button>
              <button
                className="secondary"
                disabled={locked || batchTooLarge}
                onClick={() => void reviewSelected("done")}
              >
                Mark selected done
              </button>
            </>
          )}
          {batchTooLarge && <span role="status">Select up to 50 messages per batch.</span>}
        </div>
      )}
      {reviewNotice && (
        <p className="quiet" role="status">
          {reviewNotice}
        </p>
      )}
      {messageId && !selected ? (
        <div role="alert">
          <h2>Message unavailable</h2>
          <p>This message is not retained in this workspace.</p>
          <button className="secondary" onClick={() => onMessageChange?.(undefined)}>
            Show messages
          </button>
        </div>
      ) : !messages.length ? (
        <div className="secretary-message-empty">
          <h2>No messages yet</h2>
          <p>
            The Secretary will leave task results, questions and next steps here. Messages stay with
            your saved workspace.
          </p>
        </div>
      ) : !visible.length ? (
        <p role="status">No messages match this view.</p>
      ) : (
        <div className="secretary-message-layout">
          <div className="secretary-message-list" aria-label="Messages">
            {visible.map((row) => {
              const m = row.latest;
              const active = row.messages.some((message) => message.id === selected?.id);
              const label = row.questions.length
                ? "Needs your input"
                : row.pendingForms.length
                  ? "Forms to review"
                  : row.done
                    ? "Done"
                    : replyLabel(m);
              return (
                <div className="secretary-thread-row" key={row.id}>
                  <input
                    type="checkbox"
                    aria-label={`Select ${m.title}`}
                    checked={checked.includes(row.id)}
                    disabled={locked}
                    onChange={(e) =>
                      setChecked((ids) =>
                        e.target.checked ? [...ids, row.id] : ids.filter((id) => id !== row.id),
                      )
                    }
                  />
                  <button
                    className={active ? "selected" : ""}
                    aria-pressed={active}
                    onClick={() => selectMessage(m.id)}
                  >
                    <span>
                      {row.unread > 0 ? "Unread · " : ""}
                      {label}
                    </span>
                    <strong>{m.title}</strong>
                    <small>
                      {new Date(m.createdAt).toLocaleString()}
                      {grouped
                        ? ` · ${row.messages.length} ${row.messages.length === 1 ? "message" : "messages"}`
                        : ""}
                    </small>
                  </button>
                </div>
              );
            })}
          </div>
          {selected && (
            <article
              ref={selectedPanel}
              tabIndex={-1}
              className="secretary-message-detail"
              aria-label="Selected message"
              key={selected.id}
            >
              <p className="eyebrow">{replyLabel(selected)}</p>
              <h2>{selected.title}</h2>
              <p className="quiet secretary-message-time">
                Message saved {new Date(selected.createdAt).toLocaleString()}
              </p>
              <p className="secretary-message-body">{selected.body}</p>
              <SecretaryReferences
                state={state}
                links={selected.links}
                items={data.inbox}
                onOpen={onOpen}
              />
              {selectedThread &&
                selectedThread.questions.some((message) => message.id !== selected.id) && (
                  <aside
                    className="secretary-earlier-work"
                    aria-label="Other questions in this conversation"
                  >
                    <h3>Other questions awaiting your input</h3>
                    {selectedThread.questions
                      .filter((message) => message.id !== selected.id)
                      .map((message) => (
                        <button
                          key={message.id}
                          className="text-button"
                          onClick={() => selectMessage(message.id)}
                        >
                          {message.title}
                        </button>
                      ))}
                  </aside>
                )}
              {selectedThread &&
                selectedThread.pendingForms.some((form) => form.message.id !== selected.id) && (
                  <aside
                    className="secretary-earlier-work"
                    aria-label="Other forms in this conversation"
                  >
                    <h3>Other forms awaiting review</h3>
                    {selectedThread.pendingForms
                      .filter((form) => form.message.id !== selected.id)
                      .map((form) => (
                        <button
                          key={`${form.message.id}:${form.index}`}
                          className="text-button"
                          onClick={() => selectMessage(form.message.id)}
                        >
                          {form.title}
                        </button>
                      ))}
                  </aside>
                )}
              <SecretaryPreparedItems
                state={state}
                message={selected}
                busy={locked}
                submit={submit}
              />
              <SecretaryConversation messages={messages} selected={selected} />
              <div className="button-row">
                {selected.status === "unread" && (
                  <button
                    disabled={locked}
                    className="text-button"
                    onClick={() => void changeStatus(selected, "read")}
                  >
                    Mark read
                  </button>
                )}
                <button
                  disabled={locked}
                  className="secondary"
                  onClick={() =>
                    void changeStatus(selected, selected.status === "done" ? "unread" : "done")
                  }
                >
                  {selected.status === "done" ? "Reopen" : "Mark done"}
                </button>
              </div>
              <details>
                <summary>Original request & source</summary>
                <p className="secretary-message-body">
                  {selected.origin.instructions || "Inbox processing"}
                </p>
                <p className="quiet">
                  {selected.origin.queueId
                    ? "Queued or scheduled review"
                    : selected.origin.kind === "task"
                      ? "Task"
                      : "Inbox"}{" "}
                  · {new Date(selected.createdAt).toLocaleString()}
                </p>
                {selected.origin.recordScope && (
                  <p className="quiet secretary-original-scope">
                    Requested record limits: {selected.origin.recordScope.from || "Any start date"}{" "}
                    through {selected.origin.recordScope.to || "any end date"}.
                    {selected.origin.recordScope.selection
                      ? ` Selected ${selected.origin.recordScope.selection.transactions.length} transactions, ${selected.origin.recordScope.selection.inbox.length} inbox items and ${selected.origin.recordScope.selection.media.length} media files.`
                      : " All matching records within these dates."}
                  </p>
                )}
                {selected.origin.itemId &&
                  !selected.links.some(
                    (l) => l.kind === "inbox" && l.targetId === selected.origin.itemId,
                  ) && (
                    <button className="text-button" onClick={() => onOpen(selected.origin.itemId!)}>
                      Open source item
                    </button>
                  )}
              </details>
              {enabled && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!replyReady || !followUpInstructions.trim() || replyTooLong) return;
                    onFollowUp({
                      id: crypto.randomUUID(),
                      message: selected,
                      instructions: followUpInstructions,
                    });
                  }}
                >
                  {!!selected.questions?.length && (
                    <fieldset
                      className="secretary-answer-fields"
                      disabled={!answers.ready || locked}
                    >
                      <legend>Details the Secretary needs</legend>
                      <div className="secretary-question-grid">
                        {selected.questions.map((question) => (
                          <Field
                            key={question.id}
                            label={question.label}
                            hint={question.hint || undefined}
                          >
                            {question.type === "choice" ? (
                              <select
                                value={answers.value[question.id] ?? ""}
                                onChange={(e) =>
                                  void answers.update((current) => ({
                                    ...current,
                                    [question.id]: e.target.value,
                                  }))
                                }
                              >
                                <option value="">Choose an answer</option>
                                {question.options.map((option) => (
                                  <option key={option}>{option}</option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type={question.type === "date" ? "date" : "text"}
                                inputMode={question.type === "amount" ? "decimal" : undefined}
                                maxLength={2000}
                                value={answers.value[question.id] ?? ""}
                                onChange={(e) =>
                                  void answers.update((current) => ({
                                    ...current,
                                    [question.id]: e.target.value,
                                  }))
                                }
                              />
                            )}
                          </Field>
                        ))}
                      </div>
                      <SecretaryDraftFeedback
                        draft={answers}
                        active={Object.values(answers.value).some(Boolean)}
                      />
                      {Object.values(answers.value).some(Boolean) && (
                        <button
                          className="text-button"
                          type="button"
                          onClick={() => void answers.update({})}
                        >
                          Discard answer drafts
                        </button>
                      )}
                    </fieldset>
                  )}
                  <Field
                    label="Follow-up instructions"
                    hint={
                      selected.origin.itemId
                        ? "For entry-specific answers, open the inbox item and reply to its questions. You can prepare a separate task here."
                        : "Prepare a new task using this conversation as context. Review its scope and permissions before running."
                    }
                  >
                    <textarea
                      rows={3}
                      maxLength={10000}
                      required={!followUpInstructions.trim()}
                      disabled={!draft.ready || locked}
                      value={reply}
                      onChange={(e) => {
                        void draft.update(e.target.value);
                      }}
                    />
                  </Field>
                  <SecretaryDraftFeedback draft={draft} active={!!reply} />
                  {replyTooLong && (
                    <p role="alert">
                      Keep answers and follow-up instructions within 10,000 characters. Your drafts
                      are retained.
                    </p>
                  )}
                  <button
                    className="secondary"
                    disabled={locked || !replyReady || !followUpInstructions.trim() || replyTooLong}
                  >
                    Prepare follow-up task
                  </button>
                  {!!reply && (
                    <button
                      type="button"
                      className="text-button"
                      disabled={!draft.ready}
                      onClick={() => {
                        void draft.update("");
                      }}
                    >
                      Discard reply draft
                    </button>
                  )}
                </form>
              )}
            </article>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

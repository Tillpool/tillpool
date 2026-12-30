import {
  secretaryMessageReplyState,
  secretaryMessageHasPendingForms,
} from "../shared/secretary-attention.js";
import { useSecretaryDraft } from "./use-secretary-draft.js";
import {
  emptySecretaryTaskDraft,
  parseSecretaryTaskDraft,
  secretaryDeliveryTiming,
  type SecretaryDeliveryDraft,
} from "./secretary-draft-store.js";
import { SecretaryDraftFeedback } from "./secretary-draft-feedback.js";
import { SecretaryScope } from "./secretary-scope.js";
import { SecretaryDelivery } from "./secretary-delivery.js";
import { SecretaryQueue } from "./secretary-queue.js";
import {
  validateSecretaryQueuedRequest,
  type SecretaryTaskTiming,
} from "../shared/secretary-queue.js";
import { secretaryCorrespondence } from "../shared/secretary-conversations.js";
import { SecretaryFilingPermissions, emptyInstructions } from "./secretary-instructions.js";
import type { SecretaryMessage } from "../shared/secretary-messages.js";
import { workspaceData } from "../shared/workspace.js";
import { useEffect, useMemo, useRef, useState } from "react";
import type { State } from "../shared/domain.js";
import type {
  SecretaryTaskRequest,
  SecretaryTaskReport,
  SecretaryTaskAction,
} from "../shared/secretary-tasks.js";
import { Field, Icon, download } from "./ui.js";
import { secretaryApi, useSecretary } from "./secretary-context.js";
import { RouteLink } from "./route-link.js";
import { TaxReviewReport } from "./tax-secretary.js";
import { SecretaryFeedback } from "./secretary-controls.js";

import {
  SECRETARY_PERMISSIONS,
  permissionLabels,
  taskPermissions,
  withTaskPermissions,
  type PermissionGeneration,
  type PermissionAgentResult,
} from "../shared/secretary-permissions.js";
import "./planning.css";
const emptyTask = (): SecretaryTaskRequest => ({
  instructions: "",
  bookId: "",
  matchText: "",
  allowTrash: false,
  allowVoid: false,
  allowMedia: false,
  allowMediaRetire: false,
  allowMediaDelete: false,
});
export interface PreparedSecretaryFollowUp {
  id: string;
  message: SecretaryMessage;
  instructions: string;
}
const emptyReports: SecretaryTaskReport[] = [];
export type SecretaryView = "inbox" | "task" | "reports";
function needsPermissions(report: SecretaryTaskReport) {
  return (
    !!report.permissions?.followUp &&
    ["requested", "denied", "limit"].includes(report.permissions.followUp.status)
  );
}
function reportMessage(
  report: SecretaryTaskReport,
  messagesById: ReadonlyMap<string, SecretaryMessage>,
) {
  return report.messageId ? messagesById.get(report.messageId) : undefined;
}
function pendingReply(
  report: SecretaryTaskReport,
  state: State,
  messagesById: ReadonlyMap<string, SecretaryMessage>,
) {
  const message = reportMessage(report, messagesById);
  return message
    ? secretaryMessageReplyState(state, message) === "needs-reply"
    : report.message?.needsReply;
}
function pendingPreparedForms(
  report: SecretaryTaskReport,
  state: State,
  messagesById: ReadonlyMap<string, SecretaryMessage>,
) {
  const message = reportMessage(report, messagesById);
  if (message) return secretaryMessageHasPendingForms(state, message);
  const preparations = report.message?.preparations ?? [];
  return preparations.length > 0;
}
function needsAttention(
  report: SecretaryTaskReport,
  state: State,
  messagesById: ReadonlyMap<string, SecretaryMessage>,
) {
  if (report.outcome === "running") return false;
  return (
    pendingReply(report, state, messagesById) ||
    !!report.feedbackError ||
    report.outcome === "failed" ||
    report.outcome === "interrupted" ||
    report.actions.some((action) => ["blocked", "proposed", "applying"].includes(action.result)) ||
    report.previousActions?.some((action) => action.result === "applying") ||
    report.findings?.some((finding) => finding.priority !== "observation") ||
    needsPermissions(report) ||
    pendingPreparedForms(report, state, messagesById)
  );
}
function outcomeLabel(
  report: SecretaryTaskReport,
  state: State,
  messagesById: ReadonlyMap<string, SecretaryMessage>,
) {
  if (report.outcome === "running") return "Working";
  if (report.outcome === "interrupted") return "Interrupted";
  if (report.outcome === "failed") return "Needs attention";
  if (
    pendingReply(report, state, messagesById) ||
    !!report.feedbackError ||
    report.actions.some((a) => a.result === "blocked" || a.result === "applying") ||
    report.previousActions?.some((a) => a.result === "applying") ||
    report.findings?.some((finding) => finding.priority !== "observation") ||
    needsPermissions(report)
  )
    return "Needs review";
  return pendingPreparedForms(report, state, messagesById)
    ? "Forms to review"
    : report.actions.some((a) => a.result === "proposed")
      ? "Proposals to review"
      : "Finished";
}
const actionLabels = {
  void: "Void",
  trash: "Trash",
  optimize: "Optimize",
  ocr: "Read text (OCR)",
  retire: "Move original to Media trash",
  "discard-media": "Move original to Media trash",
  "delete-media": "Permanently delete original",
};
function TaskSourceLink({
  action,
  targetId,
  onOpen,
}: Pick<SecretaryTaskAction, "action" | "targetId"> & { onOpen: (id: string) => void }) {
  return action === "trash" ? (
    <button className="text-button" onClick={() => onOpen(targetId)}>
      Open inbox item
    </button>
  ) : action === "void" ? (
    <RouteLink route={{ page: "transactions", record: targetId, activity: "all" }}>
      View transaction
    </RouteLink>
  ) : (
    <RouteLink route={{ page: "media" }}>View media</RouteLink>
  );
}
export function SecretaryTasks({
  state,
  onOpen,
  view,
  onView,
  followUp,
}: {
  state: State;
  onOpen: (id: string) => void;
  followUp?: PreparedSecretaryFollowUp;
  view: SecretaryView;
  onView: (view: SecretaryView) => void;
}) {
  const { status, busy, action, clearFeedback, draftScope } = useSecretary();
  const draft = useSecretaryDraft(
    draftScope,
    "task",
    emptySecretaryTaskDraft,
    parseSecretaryTaskDraft,
  );
  const { request, choice } = draft.value;
  const [deliveryError, setDeliveryError] = useState("");
  const submittingRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  function setRequest(request: SecretaryTaskRequest, runNow = false) {
    setDeliveryError("");
    const next = { ...request };
    delete next.requestId;
    void draft.update((current) => ({
      ...current,
      request: next,
      requestId: undefined,
      submittedTiming: undefined,
      submitted: false,
      ...(runNow || request.entries || request.followUpOf ? { delivery: undefined } : {}),
    }));
  }
  function setDelivery(delivery: SecretaryDeliveryDraft | undefined) {
    setDeliveryError("");
    void draft.update((current) => ({
      ...current,
      delivery,
      submitted: false,
      requestId: undefined,
      submittedTiming: undefined,
      ...(delivery
        ? {
            request: withTaskPermissions({ ...current.request, permissionMode: "manual" }, []),
            choice: "review",
          }
        : {}),
    }));
  }
  function setChoice(choice: typeof draft.value.choice) {
    void draft.update((current) => ({ ...current, choice }));
  }
  const acceptedFollowUp = useRef("");
  const [generating, setGenerating] = useState(false);
  const [suggestion, setSuggestion] = useState("");
  useEffect(() => {
    if (!draft.ready || !followUp || acceptedFollowUp.current === followUp.id) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      acceptedFollowUp.current = followUp.id;
      if (
        request.instructions.trim() &&
        !draft.value.submitted &&
        !window.confirm("Replace your unfinished task with this follow-up?")
      )
        return;
      void draft.update({
        ...emptySecretaryTaskDraft(),
        request: {
          ...emptyTask(),
          instructions: followUp.instructions,
          bookId: followUp.message.origin.bookId,
          matchText: followUp.message.origin.matchText,
          ...(followUp.message.origin.recordScope
            ? { recordScope: followUp.message.origin.recordScope }
            : {}),
          replyTo: followUp.message.id,
        },
      });
      setSuggestion("");
      onView("task");
    });
    return () => {
      cancelled = true;
    };
  }, [followUp, onView, request, draft]);
  const [reportFilter, setReportFilter] = useState("all");
  const suggestSeq = useRef(0);
  async function suggest() {
    const seq = ++suggestSeq.current;
    const base = request;
    setGenerating(true);
    setSuggestion("");
    try {
      const result = await secretaryApi<PermissionAgentResult<PermissionGeneration>>(
        "permissions",
        base,
      );
      if (suggestSeq.current !== seq) return;
      setRequest(
        withTaskPermissions({ ...base, permissionMode: "manual" }, result.decision.permissions),
      );
      setChoice("manual");
      setSuggestion(
        `${result.decision.summary} · ${result.runner}. Review these choices before running.`,
      );
    } catch (error) {
      if (suggestSeq.current === seq) setSuggestion((error as Error).message);
    } finally {
      if (suggestSeq.current === seq) setGenerating(false);
    }
  }
  function editTask(change: Partial<SecretaryTaskRequest>) {
    suggestSeq.current++;
    setGenerating(false);
    setSuggestion("");
    const next = { ...request, ...change, followUpOf: undefined };
    if (!("previewRevision" in change)) delete next.previewRevision;
    setRequest(next);
  }
  function adviceExample(instructions: string) {
    const next = withTaskPermissions({ ...request, instructions, permissionMode: "manual" }, []);
    delete next.previewRevision;
    setChoice("review");
    editTask(next);
  }
  const composer = useRef<HTMLElement>(null);
  const reportPanel = useRef<HTMLElement>(null);
  const awaitingReport = useRef<Set<string> | undefined>(undefined);
  const reports = status?.instructionReports ?? emptyReports;
  const messagesById = useMemo(
    () => new Map(workspaceData(state).secretaryMessages.map((m) => [m.id, m])),
    [state],
  );
  const attentionReports = useMemo(
    () => reports.filter((r) => needsAttention(r, state, messagesById)),
    [reports, state, messagesById],
  );
  const visibleReports = reportFilter === "attention" ? attentionReports : reports;
  useEffect(() => {
    const previous = awaitingReport.current;
    const newest = previous && reports.find((report) => !previous.has(report.id));
    const panel = reportPanel.current;
    if (!newest || !panel) return;
    setReportFilter("all");
    onView("reports");
    requestAnimationFrame(() => {
      const detail = [
        ...panel.querySelectorAll<HTMLDetailsElement>("details[data-task-report]"),
      ].find((node) => node.dataset.taskReport === newest.id);
      if (detail) detail.open = true;
      detail?.scrollIntoView({ block: "start" });
      detail?.querySelector("summary")?.focus({ preventScroll: true });
    });
    awaitingReport.current = undefined;
  }, [reports, onView]);
  let conversationCount = 0,
    conversationError = "";
  if (request.replyTo && !request.entries) {
    try {
      conversationCount = secretaryCorrespondence(
        state,
        request.replyTo,
        state.books.filter((b) => !request.bookId || b.id === request.bookId).map((b) => b.id),
      ).messages.length;
    } catch (error) {
      conversationError =
        error instanceof Error ? error.message : "The conversation is unavailable.";
    }
  }
  const running = !!status?.activeTaskId || !!status?.activeItemId;
  const queued = !!draft.value.delivery;
  const queuePermissionError =
    queued && (taskPermissions(request).length > 0 || request.permissionMode === "auto");
  return (
    <div className="secretary-instruction-tasks">
      <section
        id="secretary-view-task"
        hidden={view !== "task"}
        className="secretary-task-composer"
        ref={composer}
        aria-label="Give the Secretary a task"
      >
        <p>
          Ask about your records, get feedback on a decision, review activity, or prepare a
          transaction list. Results and questions are saved in Messages. Tasks run independently of
          the inbox schedule.
        </p>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (
              submittingRef.current ||
              busy ||
              generating ||
              conversationError ||
              !draft.ready ||
              (request.previewRevision !== undefined &&
                request.previewRevision !== state.revision &&
                !draft.value.requestId)
            )
              return;
            let timing: SecretaryTaskTiming | undefined;
            try {
              if (draft.value.delivery) {
                validateSecretaryQueuedRequest(request);
                timing =
                  draft.value.requestId && draft.value.submittedTiming
                    ? draft.value.submittedTiming
                    : secretaryDeliveryTiming(draft.value.delivery);
              }
              setDeliveryError("");
            } catch (error) {
              setDeliveryError((error as Error).message);
              return;
            }
            submittingRef.current = true;
            setSubmitting(true);
            try {
              const requestId = draft.value.requestId ?? crypto.randomUUID();
              if (
                !(await draft.update((current) => ({
                  ...current,
                  requestId,
                  submittedTiming: timing,
                })))
              )
                return;
              awaitingReport.current = timing
                ? undefined
                : new Set(reports.map((report) => report.id));
              const started = await action(
                timing ? "queue" : "instructions",
                timing ? { id: requestId, request, timing } : { ...request, requestId },
                timing
                  ? "Review saved. Manage it in Queue & scheduled reviews under Task reports."
                  : "Task submitted. Follow its progress in Task reports.",
              );
              if (!started) awaitingReport.current = undefined;
              else {
                await draft.update((current) =>
                  current.request === request ? { ...current, submitted: true } : current,
                );
                if (timing) onView("reports");
              }
            } finally {
              submittingRef.current = false;
              setSubmitting(false);
            }
          }}
        >
          <fieldset
            className="secretary-task-fields"
            disabled={busy || submitting || generating || !draft.ready}
          >
            <div className="secretary-task-brief">
              <h3>Instructions & scope</h3>
              <Field label="Task type">
                <select
                  value={request.entries ? "entries" : "review"}
                  onChange={(e) => {
                    setChoice("review");
                    setSuggestion("");
                    setRequest({
                      ...emptyTask(),
                      instructions: request.instructions,
                      ...(request.replyTo ? { replyTo: request.replyTo } : {}),
                      ...(e.target.value === "entries"
                        ? { bookId: request.bookId || "household", entries: { personId: "" } }
                        : {}),
                    });
                  }}
                >
                  <option value="review">Ask a question, review records or plan a task</option>
                  <option value="entries">Enter transactions</option>
                </select>
              </Field>
              {request.replyTo && (
                <div className="planning-note">
                  <p>
                    {request.entries
                      ? "This transaction task saves only the current instructions as a new inbox source. To continue an earlier list, open its inbox item and use its reply controls."
                      : conversationError ||
                        `Following a conversation with ${conversationCount} saved ${conversationCount === 1 ? "message" : "messages"}. The original request, clarifications and current form results will be included. Review this task and choose fresh permissions before running it.`}
                  </p>
                  <button
                    className="text-button"
                    type="button"
                    onClick={() => {
                      editTask({
                        ...emptyTask(),
                        instructions: request.instructions,
                        bookId: request.bookId,
                        matchText: request.matchText,
                        replyTo: undefined,
                      });
                      setChoice("review");
                    }}
                  >
                    Start a separate task
                  </button>
                </div>
              )}
              {request.entries && (
                <p className="quiet">
                  Paste expenses, income, or both with dates, names and amounts (up to 20 entries).
                  Your exact instructions become a saved inbox source. Missing facts remain
                  questions.
                </p>
              )}
              <Field
                label="Task instructions"
                hint="Ask a question or describe what to inspect. Include your goals, dates and any missing context."
              >
                <textarea
                  rows={4}
                  required
                  maxLength={10000}
                  value={request.instructions}
                  onChange={(e) => editTask({ instructions: e.target.value })}
                />
              </Field>
              {!request.entries && (
                <details className="secretary-task-examples">
                  <summary>Task examples</summary>
                  {[
                    [
                      "spending question",
                      "Explain my recorded income, expenses and bank movements in the selected scope. Which expense categories account for the most spending in each book? Use the calculated ledger and category summaries, explain refunds, fees and transfers, and link relevant records. State any date or record limits and incomplete periods. Make no changes or prepared forms.",
                    ],
                    [
                      "decision feedback",
                      "Help me think through a spending decision using the selected records. Explain what the records establish and what remains uncertain. Ask for the proposed amount, timing, funding account, obligations and goals if missing. Distinguish bank movement from current available cash and budgets from actual payments. Give options and tradeoffs rather than assuming I can afford it. Make no changes or prepared forms.",
                    ],
                    [
                      "priorities advice",
                      "Review the selected records and plans and suggest up to three useful next steps. Explain the evidence, why each step matters and what I need to check. Separate facts from possible problems, label assumptions and ask specific questions when the answer would change your advice. Keep plans separate from recorded payments. Make no changes or prepared forms.",
                    ],
                  ].map(([name, instructions]) => (
                    <button
                      className="text-button"
                      type="button"
                      key={name}
                      onClick={() => adviceExample(instructions!)}
                    >
                      Use {name} example
                    </button>
                  ))}
                  <p className="quiet">
                    Question and advice examples select Review only and clear change permissions.
                  </p>
                  <button
                    className="text-button"
                    type="button"
                    onClick={() =>
                      editTask({
                        instructions:
                          "Summarize the selected income and expenses. Identify entries needing attention, possible duplicates, and missing information. Leave me a message with specific next steps; make no changes.",
                      })
                    }
                  >
                    Use monthly review example
                  </button>
                  <button
                    className="text-button"
                    type="button"
                    onClick={() =>
                      editTask({
                        instructions:
                          "Help me set up or update a recurring bill. Check existing plans to avoid duplicates. Ask for missing details, then prepare a form for my review. Saving a plan should not record a payment.",
                      })
                    }
                  >
                    Use recurring bill help example
                  </button>
                  <button
                    className="text-button"
                    type="button"
                    onClick={() =>
                      editTask({
                        instructions:
                          "Help me record money returned for a selected expense or income. Ask which original transaction, date, amount and account to use if unclear, then prepare a return form for my review. Do not change or void the original transaction.",
                      })
                    }
                  >
                    Use refund help example
                  </button>
                  {[
                    [
                      "budget",
                      "Help me create or update a monthly category budget. Check existing budgets before creating one. Ask for the book, category, monthly amount, start month and rollover policy if missing, then prepare a form for my review. Do not move money.",
                    ],
                    [
                      "payroll",
                      "Help me record a pay stub. Ask for missing employment, pay date, gross, withholding, deductions, net and plan contributions. Explain discrepancies and guide me to Paychecks. Check whether a matching income receipt is already recorded so I do not add another deposit.",
                    ],
                    [
                      "reconciliation",
                      "Help me reconcile a bank or card statement. Ask for the account, statement closing date and closing balance. Review selected records for missing or duplicate entries, explain what remains uncertain, and guide me to reconciliation for my verification.",
                    ],
                  ].map(([name, instructions]) => (
                    <button
                      className="text-button"
                      type="button"
                      key={name}
                      onClick={() => editTask({ instructions })}
                    >
                      Use {name} help example
                    </button>
                  ))}
                  <p className="quiet">Choose an example, then edit it for your household.</p>
                  <button
                    className="text-button"
                    type="button"
                    onClick={() =>
                      editTask({
                        instructions:
                          "Find items explicitly marked as test, dummy or sample data in their Secretary instructions. Void their linked test transactions and move those inbox items to Trash. Keep real purchases, medical tests and anything unclear.",
                      })
                    }
                  >
                    Use test-data cleanup example
                  </button>
                  <button
                    className="text-button"
                    type="button"
                    onClick={() =>
                      editTask({
                        instructions:
                          "Inspect old receipt photos using their dates, notes and saved reading text. Optimize suitable images and videos, keep Permanent originals, and leave all originals for my review. Explain anything unclear or needing OCR correction.",
                      })
                    }
                  >
                    Use media-maintenance example
                  </button>
                </details>
              )}
              {!request.entries && !request.followUpOf && (
                <SecretaryDelivery value={draft.value.delivery} onChange={setDelivery} />
              )}
              <div className="secretary-task-scope">
                <Field label="Book scope">
                  <select
                    value={request.bookId}
                    onChange={(e) =>
                      editTask({
                        bookId: e.target.value,
                        ...(request.recordScope
                          ? {
                              recordScope: {
                                from: request.recordScope.from,
                                to: request.recordScope.to,
                              },
                            }
                          : {}),
                        ...(request.entries ? { entries: { personId: "" } } : {}),
                      })
                    }
                  >
                    {!request.entries && <option value="">All books</option>}
                    {state.books.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </Field>
                {!request.entries && (
                  <Field
                    label="Only records matching text (optional)"
                    hint="Matches notes, instructions, names, references and linked transactions."
                  >
                    <input
                      value={request.matchText}
                      maxLength={200}
                      onChange={(e) =>
                        editTask({
                          matchText: e.target.value,
                          ...(request.recordScope
                            ? {
                                recordScope: {
                                  from: request.recordScope.from,
                                  to: request.recordScope.to,
                                },
                              }
                            : {}),
                        })
                      }
                      placeholder="For example: test"
                    />
                  </Field>
                )}
                {!request.entries && (
                  <SecretaryScope state={state} request={request} onChange={editTask} />
                )}
                {request.entries && (
                  <Field label="Income recipient">
                    <select
                      value={request.entries.personId}
                      onChange={(e) =>
                        editTask({
                          entries: {
                            ...request.entries!,
                            personId: e.target.value,
                            incomeAccountId: "",
                            incomeFeesAllowed: false,
                          },
                        })
                      }
                    >
                      <option value="">Household</option>
                      {workspaceData(state).people.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
              </div>
            </div>
            <div className="secretary-task-access">
              {request.entries ? (
                <SecretaryFilingPermissions
                  state={state}
                  value={{ ...emptyInstructions(), ...request.entries }}
                  onChange={(v) =>
                    editTask({
                      entries: {
                        personId: request.entries!.personId,
                        expenseAccountId: v.expenseAccountId,
                        expenseApproval: v.expenseApproval,
                        incomeAccountId: v.incomeAccountId,
                        incomeApproval: v.incomeApproval,
                        incomeFeesAllowed: v.incomeFeesAllowed,
                      },
                    })
                  }
                  disabled={busy || generating}
                  bookId={request.bookId}
                  personId={request.entries.personId}
                />
              ) : (
                <>
                  <fieldset className="secretary-permission-modes">
                    <legend>Permissions</legend>
                    {(
                      [
                        ["review", "Review only", "Report findings and proposed actions."],
                        ["manual", "Choose permissions", "Allow selected kinds of changes."],
                        [
                          "auto",
                          "Auto-approve",
                          "An independent agent checks access and each proposed action.",
                        ],
                      ] as const
                    ).map(([mode, title, hint]) => (
                      <label key={mode}>
                        <input
                          type="radio"
                          name="task-permission-mode"
                          checked={choice === mode}
                          onChange={() => {
                            setChoice(mode);
                            setSuggestion("");
                            setRequest({
                              ...withTaskPermissions(
                                request,
                                mode === "manual" ? taskPermissions(request) : [],
                              ),
                              permissionMode: mode === "auto" ? "auto" : "manual",
                            });
                          }}
                        />
                        <span>
                          <strong>{title}</strong>
                          <small>{hint}</small>
                        </span>
                      </label>
                    ))}
                  </fieldset>
                  {choice === "manual" && (
                    <div className="secretary-permission-options">
                      <div className="secretary-permission-presets">
                        <button
                          type="button"
                          className="secondary"
                          onClick={() => setRequest(withTaskPermissions(request, ["trash"]))}
                        >
                          Inbox cleanup
                        </button>
                        <button
                          type="button"
                          className="secondary"
                          onClick={() =>
                            setRequest(withTaskPermissions(request, ["process-media"]))
                          }
                        >
                          Media care
                        </button>
                        <button
                          type="button"
                          className="secondary"
                          onClick={() =>
                            setRequest(withTaskPermissions(request, ["trash", "void"]))
                          }
                        >
                          Financial cleanup
                        </button>
                      </div>
                      <div className="secretary-task-permissions">
                        {SECRETARY_PERMISSIONS.map((permission) => (
                          <label key={permission}>
                            <input
                              type="checkbox"
                              checked={taskPermissions(request).includes(permission)}
                              onChange={(e) =>
                                setRequest(
                                  withTaskPermissions(
                                    request,
                                    e.target.checked
                                      ? [...taskPermissions(request), permission]
                                      : taskPermissions(request).filter((p) => p !== permission),
                                  ),
                                )
                              }
                            />
                            <span>{permissionLabels[permission]}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}
                  {choice === "auto" && (
                    <div className="secretary-auto-permissions">
                      <p>
                        Starting permissions are derived from your instructions. A separate approval
                        call reviews the actual targets and actions. If more access is justified,
                        the Secretary can continue within this scope, up to three runs. Grants end
                        with this task.
                      </p>
                      <label>
                        <input
                          type="checkbox"
                          checked={!!request.allowMediaDelete}
                          onChange={(e) =>
                            setRequest({ ...request, allowMediaDelete: e.target.checked })
                          }
                        />{" "}
                        Include permanent file deletion when explicitly requested
                      </label>
                      <p className="quiet">
                        Approvals and permission suggestions use GPT-6.1 Sol by default. Change
                        either model in Settings → AI & Secretary → Document analysis.
                      </p>
                    </div>
                  )}
                  {choice !== "auto" && (
                    <button
                      type="button"
                      className="text-button"
                      disabled={
                        running || queued || !request.instructions.trim() || !!conversationError
                      }
                      onClick={() => void suggest()}
                    >
                      <Icon kind="secretary" size={16} />{" "}
                      {generating
                        ? "Suggesting permissions…"
                        : "Suggest permissions from instructions"}
                    </button>
                  )}
                  {suggestion && (
                    <p className="secretary-permission-feedback" role="status">
                      {suggestion}
                    </p>
                  )}
                </>
              )}
            </div>
            <div className="secretary-task-submit">
              {request.followUpOf && (
                <p className="quiet">
                  This follow-up keeps the earlier scope and results. Completed or interrupted
                  actions will not repeat. Review its requested access, then run when ready.
                </p>
              )}
              <p className="quiet">
                Unpermitted actions remain proposals. Records and original evidence retain their
                existing protection.
              </p>
              {running && !queued && (
                <p role="status" className="planning-note">
                  The Secretary is working. You can prepare these instructions while it finishes.
                </p>
              )}
              {queuePermissionError && (
                <p role="alert">
                  Queued reviews need Review only. Choose Run now to use filing or cleanup
                  permissions.
                </p>
              )}
              {deliveryError && <p role="alert">{deliveryError}</p>}
              {draft.value.submittedTiming?.kind === "once" && (
                <p className="quiet">
                  Saved one-time submission:{" "}
                  {new Date(draft.value.submittedTiming.at).toLocaleString()}. An unchanged retry
                  keeps this exact time; editing the task or delivery creates a new submission.
                </p>
              )}
              <button
                className="primary"
                disabled={
                  (running && !queued) ||
                  queuePermissionError ||
                  !request.instructions.trim() ||
                  !!conversationError ||
                  (request.previewRevision !== undefined &&
                    request.previewRevision !== state.revision &&
                    !draft.value.requestId)
                }
              >
                <Icon kind="secretary" />
                {queued
                  ? draft.value.delivery?.mode === "available"
                    ? "Queue review"
                    : draft.value.delivery?.mode === "repeat"
                      ? "Schedule repeating review"
                      : "Schedule review"
                  : running
                    ? "Waiting for current work"
                    : request.entries
                      ? request.entries.expenseAccountId || request.entries.incomeAccountId
                        ? "Prepare and file permitted entries"
                        : "Prepare transaction list"
                      : request.followUpOf
                        ? "Run follow-up"
                        : choice === "auto"
                          ? "Run with agent approvals"
                          : taskPermissions(request).length
                            ? "Run with chosen permissions"
                            : "Review without changes"}
              </button>
            </div>
          </fieldset>
        </form>
        <SecretaryDraftFeedback
          draft={draft}
          active={!!request.instructions}
          disabled={submitting || busy}
        />
        {draft.value.submitted && (
          <p className="quiet">
            This task was submitted. Edit the instructions to start different work.
          </p>
        )}
        {!!request.instructions && (
          <button
            type="button"
            className="text-button"
            disabled={!draft.ready || busy || submitting || generating}
            onClick={() => {
              if (submittingRef.current || generating) return;
              suggestSeq.current++;
              void draft.update(emptySecretaryTaskDraft());
              setSuggestion("");
            }}
          >
            Discard task draft
          </button>
        )}
        {view === "task" && (
          <div className="secretary-task-feedback">
            <SecretaryFeedback />
          </div>
        )}
      </section>
      <section
        id="secretary-view-reports"
        hidden={view !== "reports"}
        className="secretary-task-reports"
        ref={reportPanel}
        aria-label="Task reports"
      >
        <SecretaryQueue />
        <div className="secretary-report-toolbar">
          <Field label="Show task reports">
            <select value={reportFilter} onChange={(e) => setReportFilter(e.target.value)}>
              <option value="all">All reports ({reports.length})</option>
              <option value="attention">Needs attention ({attentionReports.length})</option>
            </select>
          </Field>
          <p className="quiet" role="status">
            {visibleReports.length} of {reports.length} reports
          </p>
        </div>
        {!reports.length && (
          <p className="quiet">
            No task reports yet. Choose Give a task to ask the Secretary to inspect your records.
          </p>
        )}
        {!!reports.length && !visibleReports.length && (
          <p className="quiet">No task reports need attention.</p>
        )}
        {visibleReports.map((r) => (
          <details key={r.id} data-task-report={r.id} aria-busy={r.outcome === "running"}>
            <summary>
              <span className="secretary-task-report-heading">
                <strong className="secretary-task-report-title">{r.request.instructions}</strong>
                <span>
                  {r.request.taxReview ? `Tax review · ${r.request.taxReview.year} · ` : ""}
                  {outcomeLabel(r, state, messagesById)} · {new Date(r.startedAt).toLocaleString()}
                </span>
                <small>
                  {r.request.entries ? (
                    r.entryCounts ? (
                      `${r.entryCounts.filed} filed · ${r.entryCounts.remaining} remaining`
                    ) : r.entryItemId ? (
                      "List saved · preparation in progress"
                    ) : r.outcome === "failed" ? (
                      "List could not be saved"
                    ) : (
                      "Preparing transaction list"
                    )
                  ) : (
                    <>
                      {r.actions.filter((a) => a.result === "applied").length} applied ·{" "}
                      {r.actions.filter((a) => a.result === "proposed").length} proposed ·{" "}
                      {r.actions.filter(
                        (a) =>
                          a.result === "blocked" ||
                          (a.result === "applying" && r.outcome !== "running"),
                      ).length +
                        (r.previousActions?.filter((a) => a.result === "applying").length ??
                          0)}{" "}
                      need review · {r.actions.filter((a) => a.result === "denied").length} declined
                      {r.outcome === "running" && r.actions.some((a) => a.result === "applying")
                        ? ` · ${r.actions.filter((a) => a.result === "applying").length} in progress`
                        : ""}
                      {r.previousActions?.some((a) => a.result === "applying")
                        ? " · Check earlier work"
                        : ""}
                    </>
                  )}
                </small>
              </span>
            </summary>
            {r.request.taxReview ? (
              <TaxReviewReport state={state} report={r} />
            ) : (
              <p role={r.outcome === "running" ? "status" : undefined}>{r.summary}</p>
            )}
            {r.entryItemId && (
              <button className="secondary" onClick={() => onOpen(r.entryItemId!)}>
                Open transaction list
              </button>
            )}
            {r.messageId && (
              <RouteLink
                route={{
                  page: "inbox",
                  inboxTab: "messages",
                  secretaryMessage: r.messageId,
                }}
              >
                Read saved message
              </RouteLink>
            )}
            {r.feedbackWarning && <p className="planning-note">{r.feedbackWarning}</p>}
            {r.feedbackError && (
              <p role="alert">
                The task finished, but its message could not be saved: {r.feedbackError}
              </p>
            )}
            {!r.request.taxReview && (
              <>
                <blockquote>{r.request.instructions}</blockquote>
                <p className="quiet">
                  Inspected {r.coverage.inbox} inbox {r.coverage.inbox === 1 ? "item" : "items"} and{" "}
                  {r.coverage.transactions} active{" "}
                  {r.coverage.transactions === 1 ? "transaction" : "transactions"} and{" "}
                  {r.coverage.media ?? 0} media {r.coverage.media === 1 ? "file" : "files"}.{" "}
                  {r.runner ? `Agent: ${r.runner}. ` : ""}
                  {r.modelSelection?.explanation}
                </p>
                {!!r.previousActions?.length && (
                  <details>
                    <summary>Earlier work ({r.previousActions.length})</summary>
                    <p className="quiet">
                      Completed actions are kept as history and will not repeat. An interrupted
                      action may already have completed; inspect its record before starting a new
                      task. Unfinished proposals use this follow-up's current permissions.
                    </p>
                    <ol>
                      {r.previousActions.map((a) => (
                        <li key={`${a.action}:${a.targetId}`}>
                          <strong>
                            {actionLabels[a.action]}: {a.label ?? a.targetId} ·{" "}
                            {a.result === "applying" ? "Check history" : a.result}
                          </strong>
                          {a.detail && <p>{a.detail}</p>}
                          <TaskSourceLink action={a.action} targetId={a.targetId} onOpen={onOpen} />
                        </li>
                      ))}
                    </ol>
                  </details>
                )}
                {!r.request.entries && (
                  <details className="secretary-permission-audit">
                    <summary>
                      Permissions & approvals ·{" "}
                      {r.request.permissionMode === "auto" ? "Automatic" : "Manual"}
                      {r.permissions?.rounds
                        ? ` · ${r.permissions.rounds} ${r.permissions.rounds === 1 ? "run" : "runs"}`
                        : ""}
                    </summary>
                    <p>
                      {(r.permissions?.grants ?? taskPermissions(r.request))
                        .map((p) => permissionLabels[p])
                        .join(" · ") || "Review only"}
                    </p>
                    <p className="quiet">
                      {r.request.bookId
                        ? (state.books.find((b) => b.id === r.request.bookId)?.name ??
                          r.request.bookId)
                        : "All books"}
                      {r.request.matchText ? ` · Match: ${r.request.matchText}` : ""}
                      {r.request.followUpOf ? ` · Follows task ${r.request.followUpOf}` : ""}
                    </p>
                    {r.permissions?.generation && (
                      <p>
                        <strong>Starting access:</strong> {r.permissions.generation.summary}{" "}
                        <small>Agent: {r.permissions.generation.runner}</small>
                      </p>
                    )}
                    {r.permissions?.reviews.map((review) => (
                      <details key={review.round}>
                        <summary>
                          Run {review.round} approval ·{" "}
                          {review.decisions.filter((d) => d.approved).length} allowed ·{" "}
                          {review.decisions.filter((d) => !d.approved).length} declined
                        </summary>
                        <p>{review.summary}</p>
                        <small>{review.runner}</small>
                        <p>
                          <strong>Allowed permissions for this run:</strong>{" "}
                          {review.permissions.map((p) => permissionLabels[p]).join(" · ") ||
                            "Review only"}
                        </p>
                        {!!review.requestedPermissions?.length && (
                          <p>
                            Requested:{" "}
                            {review.requestedPermissions
                              .map((p) => permissionLabels[p])
                              .join(" · ")}
                            {review.followUpReason ? ` — ${review.followUpReason}` : ""}
                          </p>
                        )}
                        <ul>
                          {review.decisions.map((decision) => (
                            <li key={`${decision.action}:${decision.targetId}`}>
                              <strong>
                                {decision.approved ? "Allowed" : "Declined"}: {decision.action} ·{" "}
                                {r.actions.find((a) => a.targetId === decision.targetId)?.label ??
                                  decision.targetId}
                              </strong>
                              <p>{decision.reason}</p>
                            </li>
                          ))}
                        </ul>
                      </details>
                    ))}
                  </details>
                )}
                {r.permissions?.followUp && (
                  <div className="secretary-follow-up">
                    <strong>Additional access · {r.permissions.followUp.status}</strong>
                    <p>{r.permissions.followUp.reason}</p>
                    <p className="quiet">
                      {r.permissions.followUp.permissions
                        .map((p) => permissionLabels[p])
                        .join(" · ")}
                    </p>
                    {r.permissions.followUp.detail && <p>{r.permissions.followUp.detail}</p>}
                    {r.outcome !== "running" &&
                      ["requested", "denied", "limit"].includes(r.permissions.followUp.status) && (
                        <button
                          className="secondary"
                          disabled={busy || running || generating}
                          onClick={() => {
                            clearFeedback();
                            setRequest(
                              withTaskPermissions(
                                {
                                  ...r.request,
                                  previewRevision: undefined,
                                  permissionMode: "manual",
                                  followUpOf: r.id,
                                },
                                [
                                  ...new Set([
                                    ...(r.permissions?.grants ?? taskPermissions(r.request)),
                                    ...r.permissions!.followUp!.permissions,
                                  ]),
                                ],
                              ),
                            );
                            setChoice("manual");
                            setSuggestion(
                              "Review the requested permissions before starting the follow-up.",
                            );
                            onView("task");
                            requestAnimationFrame(() => {
                              composer.current?.scrollIntoView({ block: "start" });
                              composer.current
                                ?.querySelector<HTMLInputElement>(
                                  ".secretary-permission-modes input:checked",
                                )
                                ?.focus({ preventScroll: true });
                            });
                          }}
                        >
                          Review follow-up permissions
                        </button>
                      )}
                  </div>
                )}
                <ol>
                  {r.actions.map((a) => (
                    <li key={`${a.action}:${a.targetId}`}>
                      <strong>
                        {actionLabels[a.action]}: {a.label} ·{" "}
                        {a.result === "applying"
                          ? r.outcome === "running"
                            ? "Applying…"
                            : "Check history"
                          : a.result}
                      </strong>
                      <p>
                        {a.reason}
                        <br />
                        {a.detail}
                      </p>
                      <TaskSourceLink action={a.action} targetId={a.targetId} onOpen={onOpen} />
                      {a.commandId && <small>Audit command: {a.commandId}</small>}
                    </li>
                  ))}
                </ol>
                <div className="secretary-actions">
                  {r.request.followUpOf && reports.some((p) => p.id === r.request.followUpOf) && (
                    <button
                      className="text-button"
                      onClick={() => {
                        setReportFilter("all");
                        requestAnimationFrame(() => {
                          const parent = [
                            ...(reportPanel.current?.querySelectorAll<HTMLDetailsElement>(
                              "details[data-task-report]",
                            ) ?? []),
                          ].find((node) => node.dataset.taskReport === r.request.followUpOf);
                          if (parent) {
                            parent.open = true;
                            parent.scrollIntoView({ block: "start" });
                            parent.querySelector("summary")?.focus({ preventScroll: true });
                          }
                        });
                      }}
                    >
                      Open previous task report
                    </button>
                  )}
                  {!r.request.taxReview && (
                    <button
                      className="text-button"
                      disabled={busy || running || generating}
                      onClick={() => {
                        clearFeedback();
                        setRequest(
                          {
                            ...r.request,
                            previewRevision: undefined,
                            ...(r.request.entries
                              ? { entries: { personId: r.request.entries.personId } }
                              : {}),
                            permissionMode: "manual",
                            followUpOf: undefined,
                            allowTrash: false,
                            allowVoid: false,
                            allowMedia: false,
                            allowMediaRetire: false,
                            allowMediaDelete: false,
                          },
                          true,
                        );
                        setChoice("review");
                        setSuggestion("");
                        onView("task");
                        requestAnimationFrame(() => {
                          composer.current?.scrollIntoView({ block: "start" });
                          composer.current
                            ?.querySelector("textarea")
                            ?.focus({ preventScroll: true });
                        });
                      }}
                    >
                      Use instructions again
                    </button>
                  )}
                  <button
                    className="text-button"
                    onClick={() =>
                      download(JSON.stringify(r, null, 2), `secretary-task-${r.id}.json`)
                    }
                  >
                    Download task report
                  </button>
                </div>
              </>
            )}
          </details>
        ))}
      </section>
    </div>
  );
}

import { RouteLink } from "./route-link.js";
import { useEffect, useRef, useState } from "react";
import { secretaryCanProcess, type SecretaryReport } from "../shared/secretary.js";
import { workspaceData } from "../shared/workspace.js";
import type { State } from "../shared/domain.js";
import { Field, Icon } from "./ui.js";
import "./secretary.css";
import { secretaryApi, useSecretary } from "./secretary-context.js";
import {
  SecretaryTasks,
  type PreparedSecretaryFollowUp,
  type SecretaryView,
} from "./secretary-tasks.js";
import {
  SecretaryRunControls,
  SecretarySchedule,
  SecretaryFeedback,
} from "./secretary-controls.js";
export { queueSecretaryItem } from "./secretary-context.js";
function downloadJson(value: unknown, name: string) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const outcomes = {
  running: "Processing",
  prepared: "Draft prepared",
  filed: "Filed",
  revised: "Revisions applied",
  skipped: "Needs review",
  trashed: "Moved to trash",
  failed: "Failed",
  interrupted: "Interrupted",
};
const methods: Record<SecretaryReport["method"], string> = {
  notes: "Inbox note",
  reader: "Document reading",
  template: "Processing template",
  agent: "Host agent",
};
export function SecretaryPanel({
  state,
  onOpen,
  followUp,
}: {
  state: State;
  onOpen: (id: string) => void;
  followUp?: PreparedSecretaryFollowUp;
}) {
  const { enabled, status, busy: actionBusy, action, clearFeedback } = useSecretary();
  const [inspecting, setBusy] = useState(false),
    [error, setError] = useState(""),
    [report, setReport] = useState<SecretaryReport>(),
    [reportLimit, setReportLimit] = useState(5);
  const busy = actionBusy || inspecting;
  const [view, setView] = useState<SecretaryView>("inbox");
  const reportPanel = useRef<HTMLElement>(null);
  const reportTrigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (report) {
      reportPanel.current?.scrollIntoView({ block: "start" });
      reportPanel.current?.focus({ preventScroll: true });
    }
  }, [report]);
  if (!enabled) return null;
  return (
    <section
      className="panel secretary-panel"
      aria-labelledby={report ? undefined : "secretary-title"}
      aria-label={report ? "Inbox processing report" : undefined}
    >
      <div hidden={!!report}>
        <div className="secretary-heading">
          <div className="secretary-identity">
            <Icon kind="secretary" size={26} />
            <div>
              <h2 id="secretary-title">
                {view === "inbox"
                  ? "Process the inbox"
                  : view === "task"
                    ? "Give the Secretary a task"
                    : "Task reports"}
              </h2>
              <p>
                {view === "inbox"
                  ? "Start a session now or let your schedule handle it."
                  : view === "task"
                    ? "Describe the work and choose which changes to allow."
                    : "Review findings, completed work and requested permissions."}
              </p>
            </div>
          </div>
          <span
            className={`secretary-badge ${status?.activeItemId || status?.activeTaskId ? "working" : ""}`}
          >
            {status?.activeItemId || status?.activeTaskId
              ? "Working"
              : status?.paused
                ? "Paused"
                : status?.session
                  ? "Session active"
                  : "Ready"}
          </span>
        </div>
        <div className="secretary-views" role="group" aria-label="Secretary views">
          {(
            [
              ["inbox", "Process inbox"],
              ["task", "Give a task"],
              ["reports", `Task reports (${status?.instructionReports?.length ?? 0})`],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={view === value}
              aria-controls={`secretary-view-${value}`}
              onClick={() => {
                clearFeedback();
                setError("");
                setView(value);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {view !== "task" && <SecretaryFeedback />}
        <div id="secretary-view-inbox" hidden={view !== "inbox"}>
          <div className="secretary-session-layout">
            <div className="secretary-session-main">
              <p className="secretary-status" role="status">
                {status?.phase} · {status?.pending} eligible to process
              </p>
              <SecretaryRunControls />
            </div>
            <div className="secretary-session-options">
              <SecretarySchedule />
              <details className="secretary-how-it-works">
                <summary>How processing works</summary>
                <p className="quiet">
                  Uses notes, OCR, and document templates before asking your{" "}
                  <RouteLink route={{ page: "settings", settingsSection: "automation" }}>
                    configured host agent
                  </RouteLink>
                  . New entries stay for review unless this item permits filing. Authorized expenses
                  and corrections retain their history.
                </p>
              </details>
            </div>
          </div>
          {error && (
            <p role="alert" className="alert error">
              {error}
            </p>
          )}
          <div className="secretary-history">
            <details open className="secretary-processing-reports">
              <summary>
                Processing report <span>{status?.reports.length ?? 0} recent items</span>
              </summary>
              <details className="secretary-report-help">
                <summary>About reports and retries</summary>
                <p className="quiet">
                  Skipped or unclear items are left for review. They are retried only when their
                  source changes or you queue them again. The latest 100 attempts are listed; up to
                  500 detailed reports are retained on the server.
                </p>
              </details>
              {!status?.reports.length ? (
                <p>No items processed yet.</p>
              ) : (
                <>
                  <button
                    className="text-button"
                    onClick={() => downloadJson(status.reports, "tillpool-secretary-report.json")}
                  >
                    Download report
                  </button>
                  <div className="secretary-report-list">
                    {status.reports.slice(0, reportLimit).map((r) => (
                      <article key={r.id}>
                        <div>
                          <strong>{r.title}</strong>
                          <span className={`secretary-outcome ${r.outcome}`}>
                            {outcomes[r.outcome]}
                          </span>
                          <p>{r.summary}</p>
                          <small>
                            {new Date(r.startedAt).toLocaleString()} · {methods[r.method]}
                            {r.runner ? ` · ${r.runner}` : ""}
                            {r.finishedAt
                              ? ` · ${Math.max(0, Math.round((Date.parse(r.finishedAt) - Date.parse(r.startedAt)) / 1000))}s`
                              : ""}
                          </small>
                        </div>
                        <div className="secretary-actions">
                          <button
                            className="text-button"
                            disabled={busy}
                            onClick={(e) => {
                              reportTrigger.current = e.currentTarget;
                              setError("");
                              setBusy(true);
                              void secretaryApi<SecretaryReport>(`reports/${r.id}`)
                                .then(setReport)
                                .catch((e) => setError((e as Error).message))
                                .finally(() => setBusy(false));
                            }}
                          >
                            Inspect report
                          </button>
                          <button className="text-button" onClick={() => onOpen(r.itemId)}>
                            Open item
                          </button>
                          {r.outcome !== "running" &&
                            workspaceData(state).inbox.some(
                              (i) =>
                                i.id === r.itemId && i.status === "new" && secretaryCanProcess(i),
                            ) && (
                              <button
                                className="text-button"
                                disabled={busy}
                                onClick={() =>
                                  void action(
                                    "retry",
                                    { itemId: r.itemId },
                                    "Item queued for the next enabled session.",
                                  )
                                }
                              >
                                Queue again
                              </button>
                            )}
                        </div>
                      </article>
                    ))}
                  </div>
                  {status.reports.length > reportLimit && (
                    <button className="secondary" onClick={() => setReportLimit(reportLimit + 10)}>
                      Show more reports ({status.reports.length - reportLimit} remaining)
                    </button>
                  )}
                </>
              )}
            </details>
            <details>
              <summary>
                Processing templates <span>{status?.templates.length ?? 0} saved</span>
              </summary>
              <p className="quiet">
                Literal anchors identify a document layout. Field selectors read new values from
                matching lines. Learned templates must reproduce the original evidence before being
                saved. Disable or remove a template to stop using it for new items.
              </p>
              {!!status?.templates.length && (
                <button
                  className="text-button"
                  onClick={() =>
                    downloadJson(status.templates, "tillpool-secretary-templates.json")
                  }
                >
                  Download templates
                </button>
              )}
              <Field
                label="Import templates"
                hint="Restore a downloaded template JSON file. Books and categories must exist in this household."
              >
                <input
                  type="file"
                  accept="application/json,.json"
                  disabled={busy || !status}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (!file) return;
                    if (file.size > 512000) {
                      setError("Template files must be at most 500 KB.");
                      return;
                    }
                    void file
                      .text()
                      .then((text) => JSON.parse(text) as unknown)
                      .then((templates) =>
                        action(
                          "import-templates",
                          { templates },
                          "Templates imported. Duplicate definitions were kept once.",
                        ),
                      )
                      .catch(() => setError("Could not read the template JSON file."));
                  }}
                />
              </Field>
              {!status?.templates.length ? (
                <p>
                  No templates yet. The agent can propose a template while processing a supported
                  document layout.
                </p>
              ) : (
                status.templates.map((t) => (
                  <article className="secretary-template" key={t.id}>
                    <div className="heading-row">
                      <strong>{t.name}</strong>
                      <span>{t.enabled ? "Enabled" : "Disabled"}</span>
                    </div>
                    <p className="quiet">
                      {state.books.find((b) => b.id === t.bookId)?.name ?? t.bookId} · {t.category}
                    </p>
                    <div className="secretary-actions">
                      <button
                        className="secondary small"
                        disabled={busy}
                        onClick={() =>
                          void action(
                            "templates",
                            { template: { ...t, enabled: !t.enabled } },
                            "Template updated.",
                          )
                        }
                      >
                        {t.enabled ? "Disable" : "Enable"} template
                      </button>
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() =>
                          void action("templates", { id: t.id, remove: true }, "Template removed.")
                        }
                      >
                        Remove template
                      </button>
                    </div>
                    <details>
                      <summary>Inspect template data</summary>
                      <pre>{JSON.stringify(t, null, 2)}</pre>
                    </details>
                  </article>
                ))
              )}
            </details>
          </div>
        </div>
      </div>
      {report && (
        <section
          ref={reportPanel}
          tabIndex={-1}
          className="secretary-report-detail"
          aria-label="Secretary report details"
        >
          <div className="heading-row">
            <h3>{report.title}</h3>
            <button
              className="secondary small"
              onClick={() => {
                setReport(undefined);
                requestAnimationFrame(() => {
                  reportTrigger.current?.focus({ preventScroll: true });
                  reportTrigger.current?.scrollIntoView({ block: "nearest" });
                });
              }}
            >
              Close report
            </button>
          </div>
          <p>
            <strong>{outcomes[report.outcome]}</strong> · {methods[report.method]}
          </p>
          <p>{report.summary}</p>
          {report.messageId && (
            <RouteLink
              route={{
                page: "inbox",
                inboxTab: "messages",
                secretaryMessage: report.messageId,
              }}
            >
              Read saved message
            </RouteLink>
          )}
          {report.feedbackWarning && <p className="planning-note">{report.feedbackWarning}</p>}
          {report.feedbackError && (
            <p role="alert">Feedback could not be saved: {report.feedbackError}</p>
          )}
          {report.admission && (
            <p className="quiet">
              Start estimate: {Math.ceil(report.admission.estimatedMs / 1000)}s.{" "}
              {report.admission.sampleCount
                ? `Based on ${report.admission.sampleCount} similar recent ${report.admission.sampleCount === 1 ? "job" : "jobs"}, with a safety margin.`
                : "Initial estimate for this workload, with a safety margin."}{" "}
              A running item can finish after its session ends.
            </p>
          )}
          {report.runner && (
            <p>
              <strong>Agent:</strong> {report.runner}
            </p>
          )}
          {report.modelSelection && (
            <p className="quiet">
              {
                {
                  review: "Manual review",
                  secretary: "AI Secretary",
                  "long-document": "Long documents",
                  "permission-generation": "Permission suggestions",
                  approval: "Action approvals",
                }[report.modelSelection.useCase]
              }{" "}
              · {report.modelSelection.sourceCharacters.toLocaleString()} source characters.{" "}
              {report.modelSelection.explanation}
            </p>
          )}
          {!!report.warnings.length && (
            <ul>
              {report.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          )}
          {report.filingApproval && (
            <section>
              <h3>Independent expense approval</h3>
              <p>{report.filingApproval.decision.summary}</p>
              <p className="quiet">{report.filingApproval.runner}</p>
              <ul>
                {report.filingApproval.decision.decisions.map((d) => (
                  <li key={d.draftId}>
                    {d.draftId} · {d.approved ? "Approved" : "Needs review"}: {d.reason}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!!report.drafts?.length && (
            <section>
              <h3>Transaction drafts ({report.drafts.length})</h3>
              <ol>
                {report.drafts.map((d, i) => {
                  const entry = report.entries?.find((e) => e.draftId === d.draftId);
                  return (
                    <li key={d.draftId ?? i}>
                      {d.kind === "income" ? "Income" : "Expense"} ·{" "}
                      {d.payee || "Counterparty needed"} · {d.date || "Date needed"} ·{" "}
                      {d.fees !== undefined && (
                        <span>
                          Fees ${d.fees || "?"} · Net deposit ${d.net || "?"} ·{" "}
                        </span>
                      )}
                      {d.amount
                        ? `${d.fees !== undefined ? "Gross " : ""}$${d.amount}`
                        : "Amount needed"}{" "}
                      · {d.category || "Category needed"}
                      {d.revision ? " · Revision" : ""}
                      {entry && (
                        <p>
                          <strong>
                            {entry.result === "filed"
                              ? "Saved"
                              : entry.result === "needs-review"
                                ? "Needs review"
                                : "Prepared"}
                          </strong>{" "}
                          · {entry.reason}
                        </p>
                      )}
                      {!!d.questions?.length && (
                        <ul>
                          {d.questions.map((q, n) => (
                            <li key={n}>{q}</li>
                          ))}
                        </ul>
                      )}
                      {d.reviewedCandidates
                        .filter((c) => c.calculation)
                        .map((c) => (
                          <div key={c.id}>
                            <strong>Amount calculation</strong>
                            <p>{c.calculation!.explanation}</p>
                            <p>
                              {c.calculation!.operation}:{" "}
                              {c.calculation!.inputs.map((i) => `$${i.value}`).join(", ")} → $
                              {c.value}
                            </p>
                            <ul>
                              {c.calculation!.inputs.map((input, n) => (
                                <li key={n}>
                                  {input.source.sourceName} · page {input.source.page}, line{" "}
                                  {input.source.line}
                                  <pre>{input.source.snippet}</pre>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ))}
                    </li>
                  );
                })}
              </ol>
            </section>
          )}
          {!!report.revisions?.length && (
            <section>
              <h3>Applied corrections</h3>
              {report.revisions.map((revision) => (
                <div key={revision.transactionId}>
                  <p>
                    {revision.before.payee} · {revision.before.date} · Original retained
                  </p>
                  <dl className="revision-comparison">
                    {(["payee", "date", "amount", "category", "memo"] as const)
                      .filter((field) => revision.before[field] !== revision.after[field])
                      .map((field) => (
                        <div key={field}>
                          <dt>{field}</dt>
                          <dd>
                            <del>{revision.before[field] || "Empty"}</del> →{" "}
                            <strong>{revision.after[field] || "Empty"}</strong>
                          </dd>
                        </div>
                      ))}
                  </dl>
                </div>
              ))}
            </section>
          )}
          {report.review?.sources.map((source) => (
            <details key={source.sourceId}>
              <summary>
                {source.sourceName} · {source.method}
              </summary>
              <pre>{source.text || "No readable text"}</pre>
            </details>
          ))}
          <button
            className="text-button"
            onClick={() => downloadJson(report, `secretary-report-${report.id}.json`)}
          >
            Download detailed report
          </button>
        </section>
      )}
      <div hidden={!!report}>
        <SecretaryTasks
          followUp={followUp}
          state={state}
          onOpen={onOpen}
          view={view}
          onView={setView}
        />
      </div>
    </section>
  );
}

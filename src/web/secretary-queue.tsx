import {
  oneTimeReviewRunning,
  type SecretaryQueuedTask,
  type SecretaryTaskTiming,
} from "../shared/secretary-queue.js";
import { RouteLink } from "./route-link.js";
import { useSecretary } from "./secretary-context.js";

export function timingLabel(timing: SecretaryTaskTiming) {
  const timeZone = timing.timeZone ?? "UTC";
  if (timing.kind === "available") return `Once, when available · ${timeZone}`;
  if (timing.kind === "once")
    return `Once, ${new Date(timing.at).toLocaleString(undefined, { timeZone })} · ${timeZone}`;
  const day =
    timing.frequency === "weekly"
      ? ` on ${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][timing.day]}`
      : timing.frequency === "monthly"
        ? ` on day ${timing.day} (or month's end)`
        : "";
  return `${timing.frequency[0]!.toUpperCase()}${timing.frequency.slice(1)}${day} at ${timing.time} · ${timing.timeZone} · starting ${timing.startDate}`;
}
function statusLabel(job: SecretaryQueuedTask) {
  if (job.lastRun?.outcome === "running")
    return job.state === "active" ? "Working" : `Working · ${job.state} after this review`;
  if (job.state === "active")
    return job.lastRun?.outcome === "failed" || job.lastRun?.outcome === "interrupted"
      ? `Scheduled · last review ${job.lastRun.outcome}`
      : "Scheduled";
  if (job.state === "completed")
    return job.lastRun?.outcome === "failed"
      ? "Needs attention"
      : job.lastRun?.outcome === "interrupted"
        ? "Interrupted"
        : "Finished";
  return job.state === "paused" ? "Paused" : "Cancelled";
}
export function SecretaryQueue() {
  const { status, busy, action } = useSecretary();
  const jobs = status?.queuedTasks ?? [],
    pending = jobs.filter((job) => ["active", "paused"].includes(job.state));
  async function change(job: SecretaryQueuedTask, command: "pause" | "resume" | "cancel") {
    await action(
      "queue-action",
      { id: job.id, revision: job.revision, action: command },
      command === "cancel"
        ? "Review cancelled. Current work will finish; no future occurrence will start."
        : command === "pause"
          ? "Review paused. Current work will finish."
          : "Review resumed.",
    );
  }
  return (
    <details className="secretary-queue" open={jobs.length > 0 || undefined}>
      <summary>Queue & scheduled reviews · {pending.length} open</summary>
      <p className="quiet">
        Review-only tasks run independently of the inbox schedule. Global pause and disabling the
        Secretary stop new admissions. Current work finishes. Repeating reviews skip missed days.
        Settings and queue history stay on this service; saved result messages travel with workspace
        exports.
      </p>
      {!jobs.length ? (
        <p>No queued reviews yet. Use Give a task → Queue or schedule a review.</p>
      ) : (
        <div className="secretary-queue-list">
          {jobs.map((job) => (
            <details key={job.id} className="secretary-queue-item">
              <summary>
                <strong>{statusLabel(job)}</strong> · {job.request.instructions.slice(0, 120)}
              </summary>
              <p>{timingLabel(job.timing)}</p>
              <p className="secretary-message-body">{job.request.instructions}</p>
              <p className="quiet">
                Review only · {job.request.bookId || "All books"}
                {job.request.matchText ? ` · matching “${job.request.matchText}”` : ""}
                {job.request.recordScope
                  ? ` · dates ${job.request.recordScope.from || "any start"} through ${job.request.recordScope.to || "any end"}`
                  : ""}
                {job.request.recordScope?.selection
                  ? ` · ${Object.values(job.request.recordScope.selection).reduce((total, ids) => total + ids.length, 0)} selected records`
                  : ""}
              </p>
              {job.lastRun && (
                <div className="secretary-queue-result">
                  <strong>Last review: {job.lastRun.outcome}</strong>
                  <p>{job.lastRun.summary}</p>
                  <small>
                    Started {new Date(job.lastRun.startedAt).toLocaleString()}
                    {job.lastRun.finishedAt
                      ? ` · Finished ${new Date(job.lastRun.finishedAt).toLocaleString()}`
                      : ""}
                  </small>
                  {job.lastRun.feedbackError && (
                    <p role="alert">Feedback could not be saved: {job.lastRun.feedbackError}</p>
                  )}
                  {job.lastRun.messageId && (
                    <p>
                      <RouteLink
                        route={{
                          page: "inbox",
                          inboxTab: "messages",
                          secretaryMessage: job.lastRun.messageId,
                        }}
                      >
                        Open review message
                      </RouteLink>
                    </p>
                  )}
                </div>
              )}
              {oneTimeReviewRunning(job) ? (
                <p className="quiet">
                  This one-time review has started and will finish automatically.
                </p>
              ) : (
                ["active", "paused"].includes(job.state) && (
                  <div className="button-row">
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      onClick={() => void change(job, job.state === "paused" ? "resume" : "pause")}
                    >
                      {job.state === "paused" ? "Resume review" : "Pause review"}
                    </button>
                    <button
                      type="button"
                      className="text-button"
                      disabled={busy}
                      onClick={() => void change(job, "cancel")}
                    >
                      Cancel review
                    </button>
                  </div>
                )
              )}
            </details>
          ))}
        </div>
      )}
      {!!jobs.length && (
        <p className="quiet">
          All active/paused reviews and the latest 20 finished/cancelled reviews are shown. Use Task
          reports or Messages for retained results.
        </p>
      )}
    </details>
  );
}

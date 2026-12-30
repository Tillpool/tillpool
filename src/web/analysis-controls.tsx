import { useEffect, useRef, useState } from "react";
import type { AgentStatus, AnalysisJob } from "../shared/analysis.js";
import { useSecretary } from "./secretary-context.js";
import "./document-review.css";
export async function analysisApi<T>(
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(`/api/analysis/${path}`, {
    credentials: "same-origin",
    cache: "no-store",
    signal,
    ...(body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Tillpool-Request": "1" },
          body: JSON.stringify(body),
        }),
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || "Analysis request failed. Try again.");
  return value as T;
}
const active = (job: AnalysisJob) => job.status === "running" || job.status === "queued";
export function AnalysisControls({
  itemId,
  hasDocuments,
  busy,
  onResult,
  onBusy,
}: {
  itemId: string;
  hasDocuments: boolean;
  busy: boolean;
  onResult: (job: AnalysisJob) => void;
  onBusy: (busy: boolean) => void;
}) {
  const { enabled: secretaryEnabled } = useSecretary();
  const [jobs, setJobs] = useState<AnalysisJob[]>([]),
    [job, setJob] = useState<AnalysisJob>(),
    [agent, setAgent] = useState<AgentStatus>(),
    [error, setError] = useState(""),
    [requesting, setRequesting] = useState(false),
    [extractionId, setExtractionId] = useState(""),
    [restoring, setRestoring] = useState(true),
    [restoredAt, setRestoredAt] = useState("");
  const callbacks = useRef({ onResult, onBusy });
  useEffect(() => {
    callbacks.current = { onResult, onBusy };
  }, [onResult, onBusy]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      analysisApi<AgentStatus>("settings", undefined, controller.signal),
      analysisApi<AnalysisJob[]>(
        `jobs?itemId=${encodeURIComponent(itemId)}`,
        undefined,
        controller.signal,
      ),
    ])
      .then(async ([settings, history]) => {
        if (controller.signal.aborted) return;
        setAgent(settings);
        setJobs(history);
        setExtractionId(
          history.find((j) => j.mode === "extract" && j.status === "completed")?.id ?? "",
        );
        const current = history.find(active);
        if (current) setJob(current);
        else {
          const saved = history.find((j) => j.status === "completed");
          if (saved) {
            const result = await analysisApi<AnalysisJob>(
              `jobs/${saved.id}`,
              undefined,
              controller.signal,
            );
            if (controller.signal.aborted) return;
            setJob(history[0]?.status === "completed" ? result : history[0]);
            setRestoredAt(result.finishedAt ?? result.createdAt);
            callbacks.current.onResult(result);
          }
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError((e as Error).message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setRestoring(false);
      });
    return () => controller.abort();
  }, [itemId]);
  const running = !!job && active(job);
  const jobId = job?.id;
  useEffect(() => {
    callbacks.current.onBusy(running || requesting || restoring);
    return () => callbacks.current.onBusy(false);
  }, [running, requesting, restoring]);
  useEffect(() => {
    if (!jobId || !running) return;
    const id = jobId,
      controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const next = await analysisApi<AnalysisJob>(`jobs/${id}`, undefined, controller.signal);
        if (controller.signal.aborted) return;
        setJob(next);
        setJobs((all) => [next, ...all.filter((j) => j.id !== id)]);
        if (active(next)) timer = setTimeout(() => void poll(), 1000);
        else if (next.status === "completed") {
          if (next.mode === "extract") setExtractionId(next.id);
          callbacks.current.onResult(next);
          setRestoredAt("");
        }
      } catch (e) {
        if (!controller.signal.aborted) {
          const message = (e as Error).message;
          setError(message);
          if (/expired|unavailable|earlier source/i.test(message)) setJob(undefined);
          else timer = setTimeout(() => void poll(), 3000);
        }
      }
    }
    timer = setTimeout(() => void poll(), 500);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [jobId, running]);
  async function start(mode: "extract" | "agent") {
    setRequesting(true);
    setError("");
    try {
      const next = await analysisApi<AnalysisJob>("jobs", {
        itemId,
        mode,
        ...(mode === "agent" && extractionId ? { extractionId } : {}),
      });
      if (!mounted.current) return;
      setJob(next);
      setRestoredAt("");
      setJobs((all) => [next, ...all]);
      if (next.status === "completed") {
        if (next.mode === "extract") setExtractionId(next.id);
        callbacks.current.onResult(next);
      }
    } catch (e) {
      if (mounted.current) setError((e as Error).message);
    } finally {
      if (mounted.current) setRequesting(false);
    }
  }
  async function open(id: string) {
    setRequesting(true);
    setError("");
    try {
      const next = await analysisApi<AnalysisJob>(`jobs/${id}`);
      if (!mounted.current) return;
      setJob(next);
      if (next.mode === "extract") setExtractionId(next.id);
      setRestoredAt(next.finishedAt ?? next.createdAt);
      callbacks.current.onResult(next);
    } catch (e) {
      if (mounted.current) setError((e as Error).message);
    } finally {
      if (mounted.current) setRequesting(false);
    }
  }
  return (
    <div className="analysis-controls">
      <div className="analysis-actions">
        <button
          className="secondary"
          type="button"
          disabled={busy || running || requesting || restoring}
          onClick={() => void start("extract")}
        >
          Read documents
        </button>
        <button
          className="secondary"
          type="button"
          disabled={
            busy ||
            running ||
            requesting ||
            restoring ||
            !agent ||
            agent.settings.runner === "disabled" ||
            (hasDocuments && !extractionId)
          }
          onClick={() => void start("agent")}
        >
          Ask host agent
        </button>
        {running && (
          <button
            className="text-button"
            type="button"
            disabled={requesting}
            onClick={() => {
              setRequesting(true);
              void analysisApi<AnalysisJob>(`jobs/${job.id}/cancel`, {})
                .then((next) => {
                  if (mounted.current) {
                    setJob(next);
                    setJobs((all) => [next, ...all.filter((j) => j.id !== next.id)]);
                  }
                })
                .catch((e) => {
                  if (mounted.current) setError((e as Error).message);
                })
                .finally(() => {
                  if (mounted.current) setRequesting(false);
                });
            }}
          >
            Cancel analysis
          </button>
        )}
      </div>
      <p className="quiet">
        Document reading runs on this server.{" "}
        {agent?.settings.runner && agent.settings.runner !== "disabled"
          ? `Agent: ${agent.settings.runner}. Models follow the manual review or long-document policy in Settings. Asking sends the displayed source text and notes to that runner's provider, which may be local or remote.`
          : "Optional agent suggestions can be enabled in Settings → AI & Secretary."}{" "}
        {hasDocuments &&
          !extractionId &&
          "Read documents or open a completed reading result before asking the agent."}
      </p>
      {restoredAt && (
        <p className="quiet">
          Showing saved findings from {new Date(restoredAt).toLocaleString()}. Opening them does not
          start new analysis.
        </p>
      )}
      <div role="status" aria-live="polite">
        {restoring && <p>Opening saved analysis…</p>}
        {job && (
          <>
            <strong>{job.stage}</strong>
            {job.staleSource && (
              <p>
                The source changed after this analysis started. Earlier findings cannot be opened.
                {running
                  ? " Cancel this job, then read the current item again."
                  : " Read the current item again."}
              </p>
            )}
            {job.runner && <p>{job.runner}</p>}
            {job.modelSelection && (
              <p className="quiet">
                {job.modelSelection.explanation} (
                {
                  {
                    review: "manual review",
                    secretary: secretaryEnabled ? "AI Secretary" : "document processing",
                    "long-document": "long documents",
                    "permission-generation": "permission suggestions",
                    approval: "action approvals",
                  }[job.modelSelection.useCase]
                }
                , {job.modelSelection.sourceCharacters.toLocaleString()} source characters)
              </p>
            )}
            {running && job.page
              ? ` · page ${job.page} of ${job.pages}${job.progress ? ` · ${Math.round(job.progress * 100)}%` : ""}`
              : ""}
            {job.error && <p>{job.error}</p>}
          </>
        )}
      </div>
      {running && (
        <progress
          aria-label="Analysis progress"
          {...(job.progress === undefined ? {} : { value: job.progress, max: 1 })}
        />
      )}
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      {!!jobs.length && (
        <details>
          <summary>Recent analysis ({jobs.length})</summary>
          <ul className="analysis-history">
            {jobs.map((j) => (
              <li key={j.id}>
                <div>
                  <strong>{j.mode === "agent" ? "Agent suggestions" : "Document reading"}</strong>
                  <small>
                    {new Date(j.createdAt).toLocaleString()} · {j.status}
                    {j.runner ? ` · ${j.runner}` : ""}
                  </small>
                  {j.error && <small>{j.error}</small>}
                </div>
                {j.status === "completed" && (
                  <button
                    className="secondary small"
                    type="button"
                    disabled={busy || running || requesting || restoring}
                    onClick={() => void open(j.id)}
                  >
                    Open results
                  </button>
                )}
              </li>
            ))}
          </ul>
          <p className="quiet">
            The server keeps up to 30 recent jobs for seven days. Analysis results can be recreated
            and are not included in financial backups.
          </p>
        </details>
      )}
    </div>
  );
}

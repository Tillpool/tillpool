import { useEffect, useMemo, useRef, useState } from "react";
import type { Workspace } from "../shared/domain.js";
import {
  mediaEntries,
  mediaPolicy,
  mediaCanRetire,
  type MediaEntry,
  type MediaOperation,
  type MediaStatus,
  type MediaJob,
} from "../shared/media.js";
import { PageTitle, Field, Icon, download, type Submission } from "./ui.js";
import { DocumentStorage, fileSize } from "./documents.js";
import { RouteLink } from "./route-link.js";
import { AuthenticationError } from "./storage.js";
import { useWorkspaceFormDraft } from "./workspace-form-drafts.js";
import "./media.css";

export async function mediaApi<T>(path: string, value?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/media/${path}`, {
    credentials: "same-origin",
    cache: "no-store",
    signal,
    ...(value === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Tillpool-Request": "1" },
          body: JSON.stringify(value),
        }),
  });
  if (response.status === 401) throw new AuthenticationError("Unlock the service to manage media.");
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "Media request failed.");
  return result as T;
}
const mediaTimestamp = () => new Date().toISOString();
const statusLabel = (e: MediaEntry) =>
  e.record.deletedAt
    ? "Original deleted"
    : e.record.permanent
      ? "Permanent"
      : e.record.retiredAt
        ? "In Media trash"
        : e.record.replacement
          ? "Replacement ready"
          : e.record.reviewedAt
            ? "Text reviewed"
            : e.record.ocr
              ? "Text needs review"
              : "Original";
export function MediaPage({
  workspace,
  documents,
  submit,
  refresh,
}: {
  workspace: Workspace;
  documents: DocumentStorage;
  submit: (c: Submission) => Promise<boolean>;
  refresh: () => Promise<void>;
}) {
  const { state, slotId } = workspace;
  const [statusState, setStatusState] = useState<{ status: MediaStatus; key: string }>();
  const status = statusState?.status;
  const applyStatus = (result: MediaStatus) => {
    const key = JSON.stringify(result);
    setStatusState((previous) => (previous?.key === key ? previous : { status: result, key }));
  };
  const [error, setError] = useState("");
  const [reviewError, setReviewError] = useState("");
  const [connectionError, setConnectionError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState("library"),
    [query, setQuery] = useState(""),
    [book, setBook] = useState(""),
    [kind, setKind] = useState(""),
    [sort, setSort] = useState("largest"),
    [filter, setFilter] = useState("all"),
    [selected, setSelected] = useState<string[]>([]),
    [limit, setLimit] = useState(50);
  const [discardJunk, setDiscardJunk] = useState(false);
  const [quality, setQuality] = useState(80),
    [dimension, setDimension] = useState(2048),
    [retentionDraft, setRetentionDraft] = useState<{ base: number; value: string }>(),
    [age, setAge] = useState(""),
    [confirm, setConfirm] = useState<MediaOperation>();
  const [reviews, setReviews] = useWorkspaceFormDraft<{
    activeId: string;
    drafts: Record<string, { entry: MediaEntry; text: string }>;
  }>("media-text-reviews", () => ({ activeId: "", drafts: {} }));
  const review = reviews.drafts[reviews.activeId]?.entry;
  const text = reviews.drafts[reviews.activeId]?.text ?? "";
  const [acknowledged, setAcknowledged] = useState(false);
  function setText(value: string) {
    setReviews((previous) => {
      const draft = previous.drafts[previous.activeId];
      return draft
        ? {
            ...previous,
            drafts: { ...previous.drafts, [previous.activeId]: { ...draft, text: value } },
          }
        : previous;
    });
  }
  function closeReview() {
    setReviews((previous) => ({ ...previous, activeId: "" }));
  }
  const current = useRef({ revision: state.revision, refresh });
  useEffect(() => {
    current.current = { revision: state.revision, refresh };
  }, [state.revision, refresh]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (documents.local) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      if (controller.signal.aborted || document.visibilityState === "hidden") return;
      timer = setTimeout(() => void poll(), 3000);
    };
    async function poll() {
      if (document.visibilityState === "hidden") return;
      try {
        const result = await mediaApi<MediaStatus>("status", undefined, controller.signal);
        if (controller.signal.aborted) return;
        if (result.slotId !== slotId) {
          await current.current.refresh();
          return;
        }
        applyStatus(result);
        setConnectionError("");
        if (result.workspaceRevision !== current.current.revision) await current.current.refresh();
      } catch (e) {
        if (!controller.signal.aborted) setConnectionError((e as Error).message);
      } finally {
        schedule();
      }
    }
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        clearTimeout(timer);
        timer = undefined;
      } else {
        void poll();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [slotId, documents.local]);
  const entries = useMemo(
    () =>
      status && status.workspaceRevision >= state.revision ? status.entries : mediaEntries(state),
    [status, state],
  );
  const policy = useMemo(() => status?.policy ?? mediaPolicy(state), [status, state]);
  const days =
    retentionDraft?.base === policy.autoDeleteDays
      ? retentionDraft.value
      : String(policy.autoDeleteDays);
  const setDays = (value: string) => setRetentionDraft({ base: policy.autoDeleteDays, value });
  const [filterTime] = useState(() => Date.now());
  const rows = useMemo(() => {
    const q = query.toLowerCase();
    const cutoff = age ? filterTime - Number(age) * 86400000 : 0;
    return entries
      .filter(
        (e) =>
          (view === "trash"
            ? !!e.record.retiredAt && !e.record.deletedAt
            : view === "deleted"
              ? !!e.record.deletedAt
              : !e.record.retiredAt && !e.record.deletedAt) &&
          (!q ||
            [e.document.name, ...e.titles, e.record.reason].join(" ").toLowerCase().includes(q)) &&
          (!book || e.bookIds.includes(book)) &&
          (!kind || e.document.type.startsWith(kind)) &&
          (!age || Date.parse(e.recordedAt) < cutoff) &&
          (filter === "all" ||
            (filter === "permanent" && e.record.permanent) ||
            (filter === "unprotected" && !e.record.permanent) ||
            (filter === "replacement" && !!e.record.replacement) ||
            (filter === "ocr" && !!e.record.ocr && !e.record.reviewedAt) ||
            (filter === "reviewed" && !!e.record.reviewedAt)),
      )
      .sort((a, b) =>
        sort === "name"
          ? a.document.name.localeCompare(b.document.name)
          : sort === "oldest"
            ? a.recordedAt.localeCompare(b.recordedAt)
            : b.document.size - a.document.size,
      );
  }, [entries, view, query, book, kind, age, filterTime, filter, sort]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const chosen = useMemo(
    () => rows.filter((e) => selectedSet.has(e.document.id)),
    [rows, selectedSet],
  );
  const entryStats = useMemo(() => {
    let originalBytes = 0,
      replacementCount = 0,
      replacementBytes = 0,
      trashBytes = 0,
      physicalBytes = 0;
    for (const e of entries) {
      if (!e.record.deletedAt) {
        originalBytes += e.document.size;
        physicalBytes += e.document.size;
        if (e.record.retiredAt) trashBytes += e.document.size;
      }
      if (e.record.replacement) {
        replacementCount++;
        replacementBytes += e.record.replacement.size;
        physicalBytes += e.record.replacement.size;
      }
    }
    return { originalBytes, replacementCount, replacementBytes, trashBytes, physicalBytes };
  }, [entries]);
  const running = status?.jobs.find((j) => j.status === "queued" || j.status === "running");
  const blocked = busy || !!running;
  const reviewId = review?.document.id ?? "";
  const latestReview = entries.find((e) => e.document.id === reviewId);
  const reviewStale = !!review && latestReview?.version !== review.version;
  function openReview(entry: MediaEntry, replace = false) {
    setReviews((previous) => ({
      activeId: entry.document.id,
      drafts: {
        ...previous.drafts,
        [entry.document.id]:
          !replace && previous.drafts[entry.document.id]
            ? previous.drafts[entry.document.id]!
            : {
                entry,
                text: entry.record.correctedText ?? entry.record.ocr?.text ?? "",
              },
      },
    }));
    setAcknowledged(false);
    setReviewError("");
  }
  useEffect(() => {
    if (reviewId)
      requestAnimationFrame(() =>
        document.getElementById("media-review-title")?.scrollIntoView({ block: "start" }),
      );
  }, [reviewId]);
  const usage = status?.usage;
  const requestRevision =
    status && status.workspaceRevision >= state.revision
      ? status.workspaceRevision
      : state.revision;
  async function perform(
    operation: MediaOperation,
    ids = chosen.map((e) => e.document.id),
    confirmed = false,
  ) {
    if (!ids.length) return;
    const submittedReview = reviews.drafts[reviewId];
    setBusy(true);
    setError("");
    setReviewError("");
    setNotice("");
    try {
      if (operation === "review" && (!review || reviewStale))
        throw new Error("The reading changed. Reopen the current text review before approving it.");
      if (documents.local) {
        if (ids.length !== 1)
          throw new Error("Select one document at a time for local protection and reading.");
        const entry = entries.find((e) => e.document.id === ids[0])!;
        const value = {
          ...entry.record,
          updatedAt: mediaTimestamp(),
          reason: "User media maintenance",
        };
        if (operation === "protect") {
          value.permanent = true;
          delete value.retiredAt;
          delete value.discardedAsJunk;
        } else if (operation === "unprotect") value.permanent = false;
        else if (operation === "ocr") {
          const { analyzeLocalDocument } = await import("./extraction.js");
          value.ocr = await analyzeLocalDocument(
            entry.document,
            await documents.read(entry.document),
          );
          value.correctedText = value.ocr.text;
          delete value.reviewedAt;
        } else if (operation === "review") {
          value.correctedText = text;
          value.reviewedAt = mediaTimestamp();
        } else if (operation === "restore") delete value.retiredAt;
        else
          throw new Error(
            "Optimization and permanent cleanup run on the self-hosted service. This browser retains its originals.",
          );
        if (
          !(await submit({
            id: crypto.randomUUID(),
            expectedRevision: state.revision,
            type: "workspace-change",
            payload: { kind: "media", value },
          }))
        )
          return;
        setNotice("Document updated.");
      } else {
        const started = await mediaApi<MediaJob>("jobs", {
          operation,
          ids,
          slotId,
          expectedRevision: requestRevision,
          quality,
          maxDimension: dimension,
          confirm: confirmed,
          discardAsJunk: operation === "retire" && discardJunk,
          correctedText: operation === "review" ? text : undefined,
          reviewVersion: operation === "review" ? review?.version : undefined,
        });
        let latest = await mediaApi<MediaStatus>("status");
        applyStatus(latest);
        if (operation === "review") {
          for (let attempt = 0; ; attempt++) {
            if (!mounted.current) return;
            const job = latest.jobs.find((j) => j.id === started.id);
            if (!job || latest.slotId !== slotId)
              throw new Error("The workspace changed. Reviewed text could not be confirmed saved.");
            if (job.status !== "queued" && job.status !== "running") {
              const result = job.results.find((r) => r.id === ids[0]);
              if (result?.outcome !== "applied")
                throw new Error(
                  result?.detail ??
                    "Text review was interrupted. Your correction is kept here for retry.",
                );
              break;
            }
            if (attempt >= 40)
              throw new Error(
                "Text review is still running. Your correction is kept here; check Activity before retrying.",
              );
            await new Promise((resolve) => setTimeout(resolve, 250));
            latest = await mediaApi<MediaStatus>("status");
            if (mounted.current) applyStatus(latest);
          }
          setNotice("Reviewed text saved.");
        } else setNotice("Media job started. Results appear in Activity below.");
        if (latest.slotId !== slotId || latest.workspaceRevision !== current.current.revision)
          await current.current.refresh();
      }
      setSelected([]);
      setConfirm(undefined);
      if (operation === "review")
        setReviews((previous) => {
          if (previous.drafts[reviewId] !== submittedReview) return previous;
          const drafts = { ...previous.drafts };
          delete drafts[reviewId];
          return { activeId: previous.activeId === reviewId ? "" : previous.activeId, drafts };
        });
    } catch (e) {
      if (operation === "review") setReviewError((e as Error).message);
      else setError((e as Error).message);
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  const selectedBytes = chosen.reduce((n, e) => n + e.document.size, 0);
  return (
    <>
      <div className="page-heading heading-row">
        <div>
          <PageTitle page="media">Storage & media</PageTitle>
          <p className="page-subtitle">
            See what is saved. Keep readable evidence while reclaiming space.
          </p>
        </div>
        <button
          className="secondary"
          disabled={blocked}
          onClick={() =>
            void (async () => {
              setError("");
              try {
                if (!documents.local) applyStatus(await mediaApi<MediaStatus>("status"));
                await refresh();
              } catch (e) {
                setError((e as Error).message);
              }
            })()
          }
        >
          <Icon kind="refresh" />
          Refresh usage
        </button>
      </div>
      {(error || connectionError) && (
        <div className="alert error" role="alert">
          {error || connectionError}
        </div>
      )}
      {notice && (
        <div className="alert success" role="status">
          {notice}
        </div>
      )}
      <section className="media-metrics" aria-label="Storage usage">
        <div>
          <small>Original documents</small>
          <strong>{entries.length}</strong>
          <span>{fileSize(usage?.originalBytes ?? entryStats.originalBytes)} retained</span>
        </div>
        <div>
          <small>Optimized replacements</small>
          <strong>{entryStats.replacementCount}</strong>
          <span>{fileSize(usage?.replacementBytes ?? entryStats.replacementBytes)} retained</span>
        </div>
        <div>
          <small>Awaiting deletion</small>
          <strong>{fileSize(usage?.trashBytes ?? entryStats.trashBytes)}</strong>
          <span>Still stored in Media trash</span>
        </div>
        <div>
          <small>
            {documents.local || !usage ? "Catalogued document bytes" : "Measured managed storage"}
          </small>
          <strong>{fileSize(usage?.physicalBytes ?? entryStats.physicalBytes)}</strong>
          <span>
            {usage?.availableBytes !== undefined
              ? `${fileSize(usage.availableBytes)} available on volume`
              : "Document sizes from saved references"}
          </span>
        </div>
      </section>
      <details className="panel media-details">
        <summary>Usage breakdown & measurement</summary>
        <p>
          Counts refer to unique document IDs in this household, including historical originals.
          Several inbox items or transactions can reference the same file.
        </p>
        {usage ? (
          <>
            <ul>
              {usage.byType.map((g) => (
                <li key={g.type}>
                  {g.type}: {g.count} originals · {fileSize(g.bytes)}
                </li>
              ))}
              <li>
                Saved OCR / corrected text: {fileSize(usage.textBytes)} (also contained in records)
              </li>
              <li>Records and analysis databases: {fileSize(usage.databaseBytes)}</li>
              <li>
                Other document-store bytes, including unfinished/unreferenced uploads:{" "}
                {fileSize(usage.otherManagedBytes)}
              </li>
              <li>Space reclaimed in retained job reports: {fileSize(usage.reclaimedBytes)}</li>
            </ul>
            <p className="quiet">
              Measured {new Date(usage.measuredAt).toLocaleString()}. Storage totals include files
              used by other saved workspaces. Backups, app assets, previous storage directories and
              unrelated volume files are excluded. Available space belongs to the whole volume. OCR
              page totals, processing volume and provider token usage are not included.
            </p>
            {!!usage.missingFiles && (
              <p role="alert">
                {usage.missingFiles} retained originals or replacements are missing. Reconnect or
                restore their document storage before cleanup.
              </p>
            )}
          </>
        ) : (
          <p className="quiet">
            Catalog totals use saved document references; they do not measure all browser storage,
            free disk space, caches or independent backups.
          </p>
        )}
      </details>
      <section className="panel media-retention">
        <div>
          <h2>Automatic deletion</h2>
          <p>Only retired originals are eligible. Permanent documents stay protected.</p>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setConfirm(undefined);
            setError("");
            setNotice("");
            void (async () => {
              setBusy(true);
              try {
                applyStatus(
                  await mediaApi<MediaStatus>("policy", {
                    slotId,
                    expectedRevision: requestRevision,
                    autoDeleteDays: Number(days),
                  }),
                );
                await refresh();
                setNotice("Media retention saved.");
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            })();
          }}
        >
          <Field label="Delete originals after">
            <select
              value={days}
              onChange={(e) => setDays(e.target.value)}
              disabled={documents.local || blocked}
            >
              {[0, 7, 30, 90, 365].map((n) => (
                <option key={n} value={n}>
                  {n ? `${n} days in Media trash` : "Never (keep until I approve)"}
                </option>
              ))}
              {![0, 7, 30, 90, 365].includes(policy.autoDeleteDays) && (
                <option value={policy.autoDeleteDays}>
                  {policy.autoDeleteDays} days in Media trash
                </option>
              )}
            </select>
          </Field>
          <button
            className="secondary"
            disabled={
              documents.local ||
              blocked ||
              (Number(days) === policy.autoDeleteDays &&
                (policy.autoDeleteDays === 0 || !!status?.policyActive))
            }
          >
            Save retention
          </button>
        </form>
        <p className="quiet">
          {Number(days) > 0
            ? `${entries.filter((e) => e.record.retiredAt && !e.record.deletedAt && !e.record.permanent).length} retired originals (${fileSize(usage?.trashBytes ?? 0)}) will follow this age policy. Older eligible originals may be deleted on the next check. `
            : "Auto-delete is off by default. "}
          {policy.autoDeleteDays > 0 && status && !status.policyActive && (
            <strong>
              Automatic deletion is paused for this workspace. Save retention to confirm it on this
              server.{" "}
            </strong>
          )}
          Permanent deletion leaves audit records and retained replacements/text. Independent
          backups are kept separately.
        </p>
      </section>
      <section className="panel media-library">
        <div className="media-tabs" role="group" aria-label="Media view">
          {[
            ["library", "Library"],
            ["trash", "Media trash"],
            ["deleted", "Deletion history"],
          ].map(([id, label]) => (
            <button
              key={id}
              className="secondary"
              aria-pressed={view === id}
              onClick={() => {
                setView(id!);
                setSelected([]);
                setLimit(50);
                setConfirm(undefined);
              }}
            >
              {label}{" "}
              <span>
                {
                  entries.filter((e) =>
                    id === "trash"
                      ? e.record.retiredAt && !e.record.deletedAt
                      : id === "deleted"
                        ? e.record.deletedAt
                        : !e.record.retiredAt && !e.record.deletedAt,
                  ).length
                }
              </span>
            </button>
          ))}
        </div>
        <div className="media-filters">
          <Field label="Search documents">
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setLimit(50);
              }}
              placeholder="Filename, inbox title or reason"
            />
          </Field>
          <Field label="Book">
            <select value={book} onChange={(e) => setBook(e.target.value)}>
              <option value="">All books</option>
              {state.books.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Type">
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="">All types</option>
              <option value="image/">Images</option>
              <option value="video/">Video</option>
              <option value="application/pdf">PDF</option>
              <option value="text/">Text</option>
            </select>
          </Field>
          <Field label="Show">
            <select value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="all">All documents</option>
              <option value="permanent">Permanent</option>
              <option value="unprotected">Unprotected</option>
              <option value="replacement">Replacement ready</option>
              <option value="ocr">Text needs review</option>
              <option value="reviewed">Text reviewed</option>
            </select>
          </Field>
          <Field label="Age">
            <select value={age} onChange={(e) => setAge(e.target.value)}>
              <option value="">Any age</option>
              {[30, 90, 365].map((n) => (
                <option key={n} value={n}>
                  Older than {n} days
                </option>
              ))}
            </select>
          </Field>
          <Field label="Sort">
            <select value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="largest">Largest first</option>
              <option value="oldest">Oldest first</option>
              <option value="name">Filename A–Z</option>
            </select>
          </Field>
        </div>
        <div className="media-selection">
          <label>
            <input
              type="checkbox"
              checked={rows.length > 0 && chosen.length === rows.length}
              disabled={blocked || rows.length > 100}
              onChange={(e) => setSelected(e.target.checked ? rows.map((e) => e.document.id) : [])}
            />
            Select matching documents {rows.length > 100 ? "(narrow to 100 or fewer)" : ""}
          </label>
          <span>
            {chosen.length} selected · {fileSize(selectedBytes)}
          </span>
          <button
            className="text-button"
            onClick={() => {
              setSelected([]);
              setQuery("");
              setBook("");
              setKind("");
              setFilter("all");
              setAge("");
            }}
          >
            Clear filters & selection
          </button>
        </div>
        {view !== "deleted" && (
          <div className="media-bulk">
            <button
              className="secondary"
              disabled={blocked || !chosen.length || (documents.local && chosen.length > 1)}
              onClick={() => void perform("protect")}
            >
              <Icon kind="shield" />
              Mark Permanent
            </button>
            <button
              className="secondary"
              disabled={blocked || !chosen.length || (documents.local && chosen.length > 1)}
              onClick={() => setConfirm("unprotect")}
            >
              Remove protection
            </button>
            {view === "trash" ? (
              <>
                <button
                  className="secondary"
                  disabled={blocked || !chosen.length || (documents.local && chosen.length > 1)}
                  onClick={() => void perform("restore")}
                >
                  Restore originals
                </button>
                <button
                  className="secondary danger"
                  disabled={documents.local || blocked || !chosen.length}
                  onClick={() => setConfirm("delete")}
                >
                  <Icon kind="trash" />
                  Delete selected originals…
                </button>
              </>
            ) : (
              <>
                <button
                  className="secondary"
                  disabled={blocked || !chosen.length || (documents.local && chosen.length > 1)}
                  onClick={() => void perform("ocr")}
                >
                  <Icon kind="scan" />
                  Read / OCR
                </button>
                <button
                  className="secondary"
                  disabled={documents.local || blocked || !chosen.length}
                  onClick={() => setConfirm("optimize")}
                >
                  <Icon kind="resize" />
                  Optimize…
                </button>
                <button
                  className="secondary"
                  disabled={documents.local || blocked || !chosen.length}
                  onClick={() => setConfirm("retire")}
                >
                  Move originals to Media trash…
                </button>
              </>
            )}
            {documents.local && chosen.length > 1 && (
              <p className="quiet">
                Select one document at a time for local protection and reading.
              </p>
            )}
          </div>
        )}
        {confirm && (
          <div className="media-confirm" role="region" aria-label="Review media operation">
            <h3>
              {confirm === "delete"
                ? "Permanently delete these originals?"
                : confirm === "retire"
                  ? "Retire reviewed originals?"
                  : confirm === "unprotect"
                    ? "Remove Permanent protection?"
                    : "Create smaller replacements"}
            </h3>
            <p>
              {chosen.length} selected · {fileSize(selectedBytes)} original bytes.
            </p>
            {confirm === "optimize" ? (
              <>
                <div className="media-preset">
                  <Field label="Preset">
                    <select
                      value={
                        dimension === 2048 && quality === 80
                          ? "readable"
                          : dimension === 1280 && quality === 65
                            ? "small"
                            : dimension === 4096 && quality === 90
                              ? "detail"
                              : "custom"
                      }
                      onChange={(e) => {
                        if (e.target.value === "readable") {
                          setDimension(2048);
                          setQuality(80);
                        } else if (e.target.value === "small") {
                          setDimension(1280);
                          setQuality(65);
                        } else if (e.target.value === "detail") {
                          setDimension(4096);
                          setQuality(90);
                        }
                      }}
                    >
                      <option value="readable">Readable documents</option>
                      <option value="small">Small copies</option>
                      <option value="detail">More detail</option>
                      <option value="custom" disabled>
                        Custom settings
                      </option>
                    </select>
                  </Field>
                  <Field label="Maximum dimension">
                    <select
                      value={dimension}
                      onChange={(e) => setDimension(Number(e.target.value))}
                    >
                      {[640, 1280, 1920, 2048, 4096].map((n) => (
                        <option value={n} key={n}>
                          {n} pixels
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label={`Image quality: ${quality}%`}>
                    <input
                      type="range"
                      min={30}
                      max={95}
                      value={quality}
                      onChange={(e) => setQuality(Number(e.target.value))}
                    />
                  </Field>
                </div>
                <p>
                  PNG/JPEG becomes JPEG with a white background; transparency and source metadata
                  are not retained. Video becomes H.264/AAC MP4 when host ffmpeg is usable.
                  Originals stay available for comparison. {status?.capabilities.videoMessage}
                </p>
              </>
            ) : (
              <p>
                {confirm === "delete"
                  ? "This removes original bytes permanently. Verified replacements or reviewed complete text remain. Compare them below before proceeding. Backups and exports are separate copies."
                  : confirm === "retire"
                    ? "Confirm you have compared the retained replacement or corrected text with each original. Originals stay available in Media trash until deletion is approved or the age policy applies."
                    : "These originals will become eligible for future cleanup. No bytes are deleted by removing protection."}
              </p>
            )}
            {confirm === "retire" && (
              <label className="media-check">
                <input
                  type="checkbox"
                  checked={discardJunk}
                  onChange={(e) => setDiscardJunk(e.target.checked)}
                />
                Discard as junk without a replacement (only items already in inbox Trash with no
                active linked transactions)
              </label>
            )}
            <div className="media-actions">
              <button
                className={confirm === "delete" ? "secondary danger" : "primary"}
                disabled={blocked || !chosen.length}
                onClick={() => void perform(confirm, undefined, true)}
              >
                {confirm === "delete"
                  ? "Permanently delete originals"
                  : confirm === "optimize"
                    ? "Create replacements"
                    : confirm === "retire"
                      ? "Confirm review & move to Media trash"
                      : "Remove protection"}
              </button>
              <button className="secondary" onClick={() => setConfirm(undefined)}>
                Cancel
              </button>
            </div>
          </div>
        )}
        {running && (
          <div className="media-progress" role="status">
            <div>
              <strong>
                {running.operation} · {running.results.length} / {running.ids.length}
              </strong>
              <p>{running.current ?? "Starting…"}</p>
            </div>
            <button
              className="secondary"
              onClick={() =>
                void mediaApi(`jobs/${running.id}/cancel`, {})
                  .then(() => setNotice("Cancellation requested; completed work is retained."))
                  .catch((e) => setError(e.message))
              }
            >
              Cancel job
            </button>
          </div>
        )}
        <p className="quiet">
          {rows.length} matching documents.{" "}
          {documents.local
            ? "This browser supports protection and OCR review; optimization and permanent cleanup use the service host."
            : "Permanent originals are excluded from optimization and cleanup. Reading / OCR runs on this service host."}
        </p>
        <div className="media-rows">
          {rows.slice(0, limit).map((entry) => (
            <details className="media-row" key={entry.document.id}>
              <summary>
                <input
                  type="checkbox"
                  aria-label={`Select ${entry.document.name}`}
                  checked={selectedSet.has(entry.document.id)}
                  disabled={
                    blocked || (chosen.length >= 100 && !selectedSet.has(entry.document.id))
                  }
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) =>
                    setSelected(
                      e.target.checked
                        ? [...selected, entry.document.id]
                        : selected.filter((id) => id !== entry.document.id),
                    )
                  }
                />
                <span className="media-name">
                  <strong>{entry.document.name}</strong>
                  <small>{entry.titles.join(" · ") || "Historical document"}</small>
                </span>
                <span className="media-row-size">
                  {fileSize(entry.document.size)}
                  <small>
                    {entry.record.replacement
                      ? `${fileSize(entry.record.replacement.size)} replacement`
                      : entry.document.type || "File"}
                  </small>
                </span>
                <span className="pill">
                  {entry.record.permanent && <Icon kind="shield" size={14} />} {statusLabel(entry)}
                </span>
              </summary>
              <div className="media-row-body">
                <div className="media-actions">
                  {!entry.record.deletedAt && (
                    <button
                      className="secondary"
                      onClick={() =>
                        void documents.download(entry.document).catch((e) => setError(e.message))
                      }
                    >
                      Download original
                    </button>
                  )}
                  {entry.record.deletedAt && entry.originalPresent && (
                    <button
                      className="secondary danger"
                      disabled={blocked}
                      onClick={() => void perform("delete", [entry.document.id], true)}
                    >
                      Finish approved deletion
                    </button>
                  )}
                  {entry.record.replacement && (
                    <button
                      className="secondary"
                      onClick={() =>
                        void documents
                          .download(entry.record.replacement!)
                          .catch((e) => setError(e.message))
                      }
                    >
                      Download replacement
                    </button>
                  )}
                  {entry.itemIds.map((id) => (
                    <RouteLink key={id} route={{ page: "inbox", item: id }} className="text-button">
                      Open inbox item
                    </RouteLink>
                  ))}
                  {entry.record.ocr && (
                    <button
                      className="secondary"
                      disabled={blocked || !!entry.record.deletedAt}
                      onClick={() => {
                        openReview(entry);
                      }}
                    >
                      Review & correct text
                    </button>
                  )}
                </div>
                <MediaComparison
                  key={`${entry.document.id}:${entry.record.replacement?.id ?? ""}:${!!entry.record.deletedAt}`}
                  entry={entry}
                  documents={documents}
                />
                {entry.record.replacement && (
                  <p>
                    Replacement saves{" "}
                    {fileSize(entry.document.size - entry.record.replacement.size)} after the
                    original is deleted. Keeping both uses more space until then.
                  </p>
                )}
                {entry.record.retiredAt && (
                  <p>
                    Retired {new Date(entry.record.retiredAt).toLocaleString()}.{" "}
                    {policy.autoDeleteDays
                      ? `Eligible after ${new Date(Date.parse(entry.record.retiredAt) + policy.autoDeleteDays * 86400000).toLocaleString()}, subject to retention checks.`
                      : "Automatic deletion: Never."}
                  </p>
                )}
                {entry.record.deletedAt && (
                  <p>
                    Original deletion approved {new Date(entry.record.deletedAt).toLocaleString()}.
                    Original SHA-256: <code>{entry.document.sha256}</code>
                  </p>
                )}
                {entry.record.ocr && (
                  <details className="media-text">
                    <summary>
                      {entry.record.reviewedAt ? "Reviewed text" : "Extracted text — needs review"}
                    </summary>
                    {entry.record.ocr.warnings.map((w, i) => (
                      <p className="quiet" key={i}>
                        {w}
                      </p>
                    ))}
                    <pre>{entry.record.correctedText ?? entry.record.ocr.text}</pre>
                    <button
                      className="secondary"
                      onClick={() =>
                        download(
                          entry.record.correctedText ?? entry.record.ocr!.text,
                          `${entry.document.name}.txt`,
                        )
                      }
                    >
                      Download text
                    </button>
                  </details>
                )}
                {!entry.record.retiredAt &&
                  !entry.record.deletedAt &&
                  !mediaCanRetire(entry.record) && (
                    <p className="quiet">
                      {entry.record.permanent
                        ? "Permanent protection keeps this original out of cleanup."
                        : entry.record.ocr?.warnings.some(
                              (w) => !/^Page \d+: OCR can misread/.test(w),
                            )
                          ? "Reading warnings prevent text-only retirement. Keep the original or prepare and compare a replacement."
                          : "Before retirement, prepare and compare a replacement or review complete OCR text."}
                    </p>
                  )}
                <small>{entry.record.reason}</small>
              </div>
            </details>
          ))}
        </div>
        {!rows.length && (
          <div className="empty">
            {view === "trash"
              ? "No originals awaiting deletion. Replacements and reviewed OCR can be prepared in Library."
              : view === "deleted"
                ? "No originals have been permanently deleted."
                : "No documents match these filters. Add files in Document inbox."}
          </div>
        )}
        {rows.length > limit && (
          <button className="secondary" onClick={() => setLimit(limit + 50)}>
            Show 50 more
          </button>
        )}
      </section>
      {review && (
        <section className="panel media-review" aria-labelledby="media-review-title">
          <h2 id="media-review-title">Review text: {review.document.name}</h2>
          {reviewStale && (
            <div className="alert error" role="alert">
              <p>
                This document changed while the review was open. Your draft is kept below, but
                approval is paused.
              </p>
              {latestReview?.record.ocr && !latestReview.record.deletedAt && (
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => openReview(latestReview, true)}
                >
                  Reload current reading (replace this draft)
                </button>
              )}
            </div>
          )}
          <p>
            Compare against the original, correct names, amounts and dates, and keep form-feed page
            separators where present. Reading omissions must be resolved before text-only
            retirement.
          </p>
          <div className="media-actions">
            <button
              className="secondary"
              onClick={() =>
                void documents.download(review.document).catch((e) => setReviewError(e.message))
              }
            >
              Download original to compare
            </button>
          </div>
          <MediaComparison
            key={`${review.document.id}:${review.record.replacement?.id ?? ""}`}
            entry={review}
            documents={documents}
          />
          <details>
            <summary>Original extracted text</summary>
            <pre>{review.record.ocr?.text}</pre>
          </details>
          {review.record.ocr?.warnings.map((w, i) => (
            <p className="quiet" key={i}>
              {w}
            </p>
          ))}
          <Field label="Corrected text">
            <textarea
              disabled={busy}
              rows={12}
              maxLength={100000}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setAcknowledged(false);
              }}
            />
          </Field>
          <p className="quiet">
            Unfinished corrections stay here when you switch tools, review another document or close
            this review in the same open app. Compare the original again when you return. Save
            reviewed text before reloading, closing the app, explicitly locking or changing
            workspaces.
          </p>
          <label className="media-check">
            <input
              type="checkbox"
              checked={acknowledged}
              disabled={reviewStale || busy}
              onChange={(e) => setAcknowledged(e.target.checked)}
            />
            I compared this text with the original and corrected it.
          </label>
          {reviewError && (
            <p className="alert error" role="alert">
              {reviewError}
            </p>
          )}
          <div className="media-actions">
            <button
              className="primary"
              disabled={blocked || reviewStale || !acknowledged || !text.trim()}
              onClick={() => void perform("review", [reviewId], true)}
            >
              Save reviewed text
            </button>
            <button
              className="secondary"
              disabled={busy || reviewStale}
              onClick={() => {
                setText(review.record.correctedText ?? review.record.ocr?.text ?? "");
                setAcknowledged(false);
                setReviewError("");
              }}
            >
              Reset corrections
            </button>
            <button className="secondary" disabled={busy} onClick={closeReview}>
              Close review
            </button>
          </div>
        </section>
      )}
      {!!status?.jobs.length && (
        <section className="panel media-activity">
          <h2>Activity</h2>
          {status.jobs.map((job) => (
            <details key={job.id}>
              <summary>
                <strong>{job.operation}</strong> · {job.status} ·{" "}
                {job.results.filter((r) => r.outcome === "applied").length} applied /{" "}
                {job.ids.length} · {job.results.filter((r) => r.outcome === "failed").length} need
                attention · {job.results.filter((r) => r.outcome === "skipped").length} skipped ·{" "}
                {new Date(job.startedAt).toLocaleString()}
              </summary>
              <ul>
                {job.results.map((r) => (
                  <li key={r.id}>
                    <strong>
                      {r.name} · {r.outcome}
                    </strong>
                    <p>
                      {r.detail}
                      {r.reclaimedBytes ? ` Reclaimed ${fileSize(r.reclaimedBytes)}.` : ""}
                    </p>
                  </li>
                ))}
              </ul>
              <button
                className="text-button"
                onClick={() => download(JSON.stringify(job, null, 2), `media-job-${job.id}.json`)}
              >
                Download report
              </button>
            </details>
          ))}
        </section>
      )}
    </>
  );
}
function MediaComparison({ entry, documents }: { entry: MediaEntry; documents: DocumentStorage }) {
  const [previews, setPreviews] = useState<{ name: string; url: string; type: string }[]>([]),
    [loading, setLoading] = useState(false),
    [error, setError] = useState("");
  const previewUrls = useRef<string[]>([]);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    const urls = previewUrls.current;
    return () => {
      mounted.current = false;
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, []);
  const refs = [
    ...(!entry.record.deletedAt ? [entry.document] : []),
    ...(entry.record.replacement ? [entry.record.replacement] : []),
  ];
  return (
    <div className="media-comparison">
      {!previews.length && (
        <button
          className="secondary"
          disabled={
            loading || !refs.some((d) => d.type.startsWith("image/") || d.type.startsWith("video/"))
          }
          onClick={() =>
            void (async () => {
              setLoading(true);
              setError("");
              const urls: typeof previews = [];
              try {
                for (const ref of refs) {
                  if (ref.size > 50 * 1024 * 1024) continue;
                  if (!ref.type.startsWith("image/") && !ref.type.startsWith("video/")) continue;
                  const bytes = await documents.read(ref);
                  if (!mounted.current) return;
                  const url = URL.createObjectURL(new Blob([bytes], { type: ref.type }));
                  previewUrls.current.push(url);
                  urls.push({
                    name: ref.name,
                    url,
                    type: ref.type,
                  });
                }
                setPreviews(urls);
                if (!urls.length)
                  setError(
                    "Inline previews are limited to 50 MB. Download larger originals for comparison.",
                  );
              } catch (e) {
                for (const p of urls) URL.revokeObjectURL(p.url);
                if (mounted.current) setError((e as Error).message);
              } finally {
                if (mounted.current) setLoading(false);
              }
            })()
          }
        >
          {loading ? "Loading comparison…" : "Compare original & replacement"}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      {previews.map((p) => (
        <figure key={p.url}>
          {p.type.startsWith("video/") ? (
            <video controls src={p.url} />
          ) : (
            <img src={p.url} alt={p.name} />
          )}
          <figcaption>{p.name}</figcaption>
        </figure>
      ))}
    </div>
  );
}

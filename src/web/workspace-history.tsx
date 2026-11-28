import { useEffect, useRef, useState } from "react";
import { verifyReceipts } from "../shared/backup.js";
import type { Workspace } from "../shared/domain.js";
import { retainedMediaDocuments } from "../shared/media.js";
import type { Storage } from "../shared/storage.js";
import { check } from "../shared/validation.js";
import type { WorkspaceCopy } from "../shared/workspace-history.js";
import { Icon } from "./ui.js";
import "./workspace-history.css";

type Preview = { copy: Workspace; expectedSlot: string | null; expectedRevision: number | null };
export function WorkspaceHistoryPanel({
  workspace,
  storage,
  local,
  busy,
  run,
  restored,
}: {
  workspace: Workspace | null;
  storage: Storage;
  local: boolean;
  busy: boolean;
  run: <T>(action: () => Promise<T>, success?: string) => Promise<T | undefined>;
  restored: (workspace: Workspace) => void;
}) {
  const [copies, setCopies] = useState<WorkspaceCopy[] | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [limit, setLimit] = useState(10);
  const [approved, setApproved] = useState(false);
  const [verifyFiles, setVerifyFiles] = useState(!local);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const locked = useRef(false),
    mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const disabled = busy || working;
  const stale =
    preview &&
    ((workspace?.slotId ?? null) !== preview.expectedSlot ||
      (workspace?.state.revision ?? null) !== preview.expectedRevision);
  async function perform(action: () => Promise<void>, success?: string) {
    if (locked.current || busy) return;
    locked.current = true;
    setWorking(true);
    setError("");
    try {
      await run(async () => {
        try {
          await action();
        } catch (cause) {
          if (mounted.current)
            setError(cause instanceof Error ? cause.message : "Recovery failed. Try again.");
          throw cause;
        }
      }, success);
    } finally {
      locked.current = false;
      if (mounted.current) setWorking(false);
    }
  }
  async function inspect(slotId: string) {
    await perform(async () => {
      setPreview(null);
      setApproved(false);
      setVerifyFiles(!local);
      const expectedSlot = workspace?.slotId ?? null,
        expectedRevision = workspace?.state.revision ?? null;
      const current = await storage.load();
      check(
        (current?.slotId ?? null) === expectedSlot &&
          (current?.state.revision ?? null) === expectedRevision,
        "Active records changed. Refresh records, then preview the retained copy again.",
      );
      const copy = await storage.readWorkspaceCopy!(slotId);
      check(copy.slotId === slotId, "The selected retained copy changed. Refresh the list.");
      await verifyReceipts(copy.state);
      if (mounted.current) setPreview({ copy, expectedSlot, expectedRevision });
    });
  }
  if (!storage.workspaceHistory || !storage.readWorkspaceCopy) return null;
  return (
    <details className="panel workspace-history">
      <summary>Retained workspaces</summary>
      <p>
        Restoring a backup keeps the previous records here. Preview a retained copy before
        switching. Each restoration keeps both copies and creates a new active workspace.
      </p>
      <p className="quiet">
        These copies share this installation. Keep encrypted backups on another device.
      </p>
      <button
        className="secondary"
        disabled={disabled}
        onClick={() =>
          void perform(async () => {
            setPreview(null);
            setApproved(false);
            const rows = await storage.workspaceHistory!();
            if (mounted.current) {
              setCopies(
                [...rows].sort(
                  (a, b) =>
                    Number(!a.summary) - Number(!b.summary) ||
                    (a.summary?.name ?? "").localeCompare(b.summary?.name ?? "") ||
                    (b.summary?.revision ?? 0) - (a.summary?.revision ?? 0) ||
                    a.slotId.localeCompare(b.slotId),
                ),
              );
              setLimit(10);
            }
          })
        }
      >
        <Icon kind="refresh" size={18} />
        {copies ? "Refresh retained copies" : "Show retained copies"}
      </button>
      {copies && !copies.length && (
        <p className="workspace-history-empty" role="status">
          No earlier workspaces are retained. A backup restore will keep your current records here.
        </p>
      )}
      {copies && copies.length > 0 && (
        <ul className="workspace-history-list">
          {copies.slice(0, limit).map((copy) => (
            <li key={copy.slotId}>
              <div>
                <strong>{copy.summary?.name ?? "Unreadable retained copy"}</strong>
                {copy.summary && (
                  <p>
                    Revision {copy.summary.revision} · {copy.summary.entries} ledger entries ·{" "}
                    {copy.summary.businesses} businesses
                  </p>
                )}
                <small>Copy ID: {copy.slotId}</small>
                {!copy.summary && <p>This copy could not be inspected. It remains stored.</p>}
              </div>
              <button
                className="secondary"
                aria-label={`Preview ${copy.summary?.name ?? "unreadable copy"}, revision ${copy.summary?.revision ?? "unknown"}, copy ${copy.slotId}`}
                disabled={disabled || !copy.summary}
                onClick={() => void inspect(copy.slotId)}
              >
                Preview copy
              </button>
            </li>
          ))}
        </ul>
      )}
      {copies && copies.length > limit && (
        <button className="secondary" disabled={disabled} onClick={() => setLimit(limit + 10)}>
          Show {Math.min(10, copies.length - limit)} more{" "}
          {copies.length - limit === 1 ? "copy" : "copies"}
        </button>
      )}
      {preview && (
        <section className="workspace-history-preview" aria-label="Retained workspace preview">
          <h2>Review the switch</h2>
          <div className="workspace-history-comparison">
            <div>
              <h3>Active workspace</h3>
              <strong>{workspace?.state.name ?? "No active workspace"}</strong>
              {workspace && (
                <p>
                  Revision {workspace.state.revision} · {workspace.state.entries.length} ledger
                  entries
                </p>
              )}
            </div>
            <div>
              <h3>Selected retained copy</h3>
              <strong>{preview.copy.state.name}</strong>
              <p>
                Revision {preview.copy.state.revision} · {preview.copy.state.entries.length} ledger
                entries
              </p>
              <small>Copy ID: {preview.copy.slotId}</small>
            </div>
          </div>
          <p>{preview.copy.state.books.map((b) => b.name).join(" · ")}</p>
          <p>
            {preview.copy.state.receipts.length} embedded receipts checked ·{" "}
            {retainedMediaDocuments(preview.copy.state).length} retained external file references
          </p>
          <p>
            Restoring switches the active records and does not merge changes. External files stay in
            their current storage. These copies contain workspace records. Service configuration and
            background job history are stored separately.
          </p>
          {!local ? (
            <label className="workspace-history-choice">
              <input
                type="checkbox"
                checked={verifyFiles}
                disabled={disabled}
                onChange={(event) => setVerifyFiles(event.target.checked)}
              />
              Verify stored files before restoring
            </label>
          ) : (
            <p className="quiet">
              This view restores records and file links. Use a complete recovery bundle to verify
              and recover original files.
            </p>
          )}
          {!local && !verifyFiles && (
            <p className="quiet">
              Records can be restored with missing external files. Their links remain available for
              later recovery.
            </p>
          )}
          <label className="workspace-history-choice">
            <input
              type="checkbox"
              checked={approved}
              disabled={disabled || !!stale}
              onChange={(event) => setApproved(event.target.checked)}
            />
            Use this retained copy in place of my current records
          </label>
          {stale && (
            <p className="alert" role="alert">
              Active records changed after this preview. Preview the copy again before restoring.
            </p>
          )}
          <div className="settings-actions">
            <button
              className="primary"
              disabled={disabled || !approved || !!stale}
              onClick={() => {
                if (!approved || stale) return;
                void perform(async () => {
                  const result = await storage.restore(
                    preview.copy.state,
                    preview.expectedSlot,
                    preview.expectedRevision,
                    { verifyDocuments: !local && verifyFiles },
                  );
                  restored(result);
                  if (mounted.current) {
                    setPreview(null);
                    setCopies(null);
                    setApproved(false);
                  }
                }, "Retained records restored. The previous workspace is still retained.");
              }}
            >
              <Icon kind="backup" size={18} />
              Restore these records
            </button>
            {stale && (
              <button
                className="secondary"
                disabled={disabled}
                onClick={() => void inspect(preview.copy.slotId)}
              >
                Preview this copy again
              </button>
            )}
            <button
              className="secondary"
              disabled={disabled}
              onClick={() => {
                setPreview(null);
                setApproved(false);
              }}
            >
              Cancel preview
            </button>
          </div>
        </section>
      )}
      {working && (
        <p role="status" className="quiet">
          {preview ? "Checking and restoring records…" : "Reading retained records…"}
        </p>
      )}
      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
    </details>
  );
}

import { backupFreshness } from "../shared/backup-freshness.js";
import { useEffect, useRef, useState } from "react";
import { sha256 } from "@noble/hashes/sha2.js";
import type { Workspace } from "../shared/domain.js";
import type { Storage } from "../shared/storage.js";
import { canonical, check } from "../shared/validation.js";
import {
  exportRecovery,
  prepareRecovery,
  recoveryDocuments,
  type PreparedRecovery,
  type RecoverySink,
  type RecoverySource,
} from "../shared/recovery.js";
import type { DocumentRef } from "../shared/workspace.js";
import { DocumentStorage, fileSize } from "./documents.js";
import { Field } from "./ui.js";
import { TransferPreview } from "./transfer-preview.js";

export const browserRecoveryHash = () => {
  const hash = sha256.create();
  return {
    update: (bytes: Uint8Array) => hash.update(bytes),
    digest: () => hash.digest(),
  };
};
export async function* blobRecoverySource(blob: Blob): AsyncGenerator<Uint8Array> {
  const reader = blob.stream().getReader();
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) return;
      yield next.value;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
export function documentRecoverySource(documents: DocumentStorage): RecoverySource {
  return async (doc) => {
    if (documents.local) return blobRecoverySource(await documents.read(doc));
    const response = await fetch(`/api/documents/${encodeURIComponent(doc.id)}`, {
      credentials: "same-origin",
      cache: "no-store",
    });
    check(response.ok && response.body, `Original unavailable: ${doc.name}`);
    const body = response.body;
    return (async function* () {
      const reader = body.getReader();
      try {
        for (;;) {
          const next = await reader.read();
          if (next.done) return;
          yield next.value;
        }
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
    })();
  };
}
interface DiskWriter {
  write(bytes: Uint8Array<ArrayBuffer>): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}
interface SavePickerWindow {
  tillpoolDesktop?: { createFile(name: string): Promise<DiskWriter> };
  showSaveFilePicker?: (options: {
    suggestedName: string;
  }) => Promise<{ createWritable(): Promise<DiskWriter> }>;
}
const FALLBACK_BYTES = 32 * 1024 * 1024;
/** Invoke directly during a click, before awaiting encryption, to preserve picker activation. */
export async function saveRecoveryFile(
  source: AsyncIterable<Uint8Array<ArrayBuffer>>,
  suggestedName: string,
  estimatedBytes: number,
) {
  const host = window as unknown as SavePickerWindow;
  const picker = host.showSaveFilePicker;
  if (host.tillpoolDesktop || picker) {
    const writer = host.tillpoolDesktop
      ? await host.tillpoolDesktop.createFile(suggestedName)
      : await (await picker!.call(window, { suggestedName })).createWritable();
    try {
      for await (const chunk of source) await writer.write(chunk);
      await writer.close();
    } catch (error) {
      await writer.abort().catch(() => {});
      throw error;
    }
    return;
  }
  check(
    estimatedBytes <= FALLBACK_BYTES,
    "This browser can download files up to 32 MB. Use a browser with streaming file save for larger exports.",
  );
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for await (const chunk of source) {
    size += chunk.length;
    check(
      size <= FALLBACK_BYTES,
      "Export exceeds this browser's 32 MB download limit. Use a browser with streaming file save.",
    );
    parts.push(chunk);
  }
  const url = URL.createObjectURL(new Blob(parts, { type: "application/octet-stream" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = suggestedName;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
/**
 * Disk-backed browser staging. publish must enforce immutable ID/metadata collisions and
 * write a File to the chosen DocumentStorage without activating the ledger. The parent
 * supplies this hook because existing DocumentStorage.save is an ordinary upload API.
 */
export async function createBrowserRecoverySink(
  publish: (file: File, document: DocumentRef) => Promise<DocumentRef>,
): Promise<RecoverySink> {
  const name = `tillpool-recovery-${crypto.randomUUID()}`;
  let staging:
    | Promise<{ root: FileSystemDirectoryHandle; directory: FileSystemDirectoryHandle }>
    | undefined;
  async function directory() {
    check(!removed, "Recovery staging is closed. Verify the bundle again.");
    staging ??= (async () => {
      check(
        navigator.storage?.getDirectory,
        "Streaming restore requires browser private file storage or a service staging adapter.",
      );
      const root = await navigator.storage.getDirectory();
      return { root, directory: await root.getDirectoryHandle(name, { create: true }) };
    })();
    return (await staging).directory;
  }
  const staged: { doc: DocumentRef; fileName: string }[] = [];
  const open = new Set<FileSystemWritableFileStream>();
  let removed = false;
  async function cleanup() {
    for (const writer of open) await writer.abort().catch(() => {});
    open.clear();
    if (!removed) {
      const target = await staging?.catch(() => undefined);
      if (target) await target.root.removeEntry(name, { recursive: true });
      removed = true;
    }
  }
  let sequence = 0;
  return {
    async begin(doc) {
      const fileName = `${sequence++}.blob`;
      const writer = await (
        await (await directory()).getFileHandle(fileName, { create: true })
      ).createWritable();
      open.add(writer);
      return {
        async write(bytes) {
          await writer.write(new Uint8Array(bytes));
        },
        async finish() {
          await writer.close();
          open.delete(writer);
          staged.push({ doc, fileName });
        },
      };
    },
    async commit() {
      for (const { doc, fileName } of staged) {
        const original = await (await (await directory()).getFileHandle(fileName)).getFile();
        const actual = await publish(new File([original], doc.name, { type: doc.type }), doc);
        check(
          canonical(actual) === canonical(doc),
          "Document destination changed during restore. Retry with current storage settings.",
        );
      }
      await cleanup();
    },
    abort: cleanup,
  };
}
export interface RecoveryScheduleStatus {
  enabled: boolean;
  intervalHours: number;
  retention: number;
  directory: string;
  hasPassphrase: boolean;
  running: boolean;
  lastSuccessfulAt: string | null;
  lastError: string | null;
  nextBackupAt: string | null;
}
export interface RecoveryScheduleClient {
  status(): Promise<RecoveryScheduleStatus>;
  configure(settings: {
    enabled: boolean;
    intervalHours: number;
    retention: number;
    directory: string;
    passphrase?: string;
  }): Promise<RecoveryScheduleStatus>;
  backupNow(): Promise<unknown>;
}
type Run = <T>(action: () => Promise<T>, success?: string) => Promise<T | undefined>;
export interface RecoveryPanelProps {
  workspace: Workspace | null;
  storage: Storage;
  documents: DocumentStorage;
  busy: boolean;
  run: Run;
  restored: (workspace: Workspace) => void;
  /** Must return a new isolated sink per preview. Use service staging routes in service mode. */
  createSink: (location: DocumentRef["location"]) => Promise<RecoverySink>;
  source?: RecoverySource;
  schedule?: RecoveryScheduleClient;
}
export function RecoveryPanel({
  workspace,
  storage,
  documents,
  busy,
  run,
  restored,
  createSink,
  source,
  schedule,
}: RecoveryPanelProps) {
  const [password, setPassword] = useState("");
  const [restorePassword, setRestorePassword] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [working, setWorking] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<{
    recovery: PreparedRecovery;
    slot: string | null;
    revision: number | null;
  } | null>(null);
  const staged = useRef<PreparedRecovery | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      void staged.current?.discard();
      staged.current = null;
    };
  }, []);
  async function perform(action: () => Promise<void>, success: string) {
    setWorking(true);
    setError("");
    setProgress("");
    try {
      await run(async () => {
        try {
          await action();
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : "Recovery failed.");
          throw cause;
        }
      }, success);
    } finally {
      if (mounted.current) setWorking(false);
    }
  }
  async function discard() {
    const old = staged.current;
    staged.current = null;
    setPreview(null);
    await old?.discard();
  }
  const disabled = busy || working;
  const stale =
    preview &&
    ((workspace?.slotId ?? null) !== preview.slot ||
      (workspace?.state.revision ?? null) !== preview.revision);
  return (
    <>
      <div className="page-heading">
        <h2>Complete recovery</h2>
        <p>
          One encrypted .tillrec file for backups and transfers between editions, with your ledger,
          retained documents and saved replacements.
        </p>
      </div>
      <div className="backup-grid">
        <section className="panel" id="save-complete-copy" tabIndex={-1}>
          <h2>Save a complete recovery bundle</h2>
          <p>
            Keep a copy separate from this device and keep the passphrase somewhere safe. A
            forgotten passphrase cannot be recovered.
          </p>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!workspace) return;
              const state = workspace.state;
              void perform(async () => {
                const ledgerSize = new TextEncoder().encode(JSON.stringify(state)).length;
                const estimated =
                  ledgerSize +
                  Math.ceil(ledgerSize / (1024 * 1024)) * 25 +
                  recoveryDocuments(state).reduce(
                    (sum, doc) =>
                      sum +
                      new TextEncoder().encode(doc.id).length +
                      25 +
                      doc.size +
                      Math.ceil(doc.size / (1024 * 1024)) * 25,
                    0,
                  ) +
                  4096;
                await saveRecoveryFile(
                  exportRecovery(state, password, source ?? documentRecoverySource(documents), {
                    hash: browserRecoveryHash,
                    progress: setProgress,
                  }),
                  `tillpool-${new Date().toISOString().slice(0, 10)}-r${state.revision}.tillrec`,
                  estimated,
                );
                setPassword("");
                setProgress("Complete encrypted recovery bundle saved.");
              }, "Recovery bundle saved.");
            }}
          >
            <fieldset disabled={disabled || !workspace}>
              <Field
                label="Recovery passphrase"
                hint="12 to 1024 characters. Required each time you restore."
              >
                <input
                  type="password"
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={1024}
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </Field>
              <button className="primary">Save complete recovery bundle</button>
            </fieldset>
          </form>
          {!workspace && <p className="quiet">Create or restore a workspace first.</p>}
        </section>
        <section className="panel" id="restore-complete-copy" tabIndex={-1}>
          <h2>Restore a recovery bundle</h2>
          <p>Verify the ledger and retained files, then review before activating this workspace.</p>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!file) return;
              const slot = workspace?.slotId ?? null,
                revision = workspace?.state.revision ?? null;
              void perform(async () => {
                await discard();
                const settings = await documents.settings();
                const location = documents.local
                  ? settings.usingBrowser
                    ? "browser"
                    : "directory"
                  : "server";
                const sink = await createSink(location);
                const recovery = await prepareRecovery(
                  blobRecoverySource(file),
                  restorePassword,
                  sink,
                  location,
                  { hash: browserRecoveryHash, progress: setProgress },
                );
                if (!mounted.current) {
                  await recovery.discard();
                  return;
                }
                staged.current = recovery;
                setPreview({ recovery, slot, revision });
                setRestorePassword("");
                setProgress("Bundle verified. Review the preview before restoring.");
              }, "Recovery bundle verified.");
            }}
          >
            <fieldset disabled={disabled}>
              <Field label="Complete recovery file">
                <input
                  type="file"
                  accept=".tillrec"
                  onChange={(event) => {
                    void discard();
                    setFile(event.target.files?.[0] ?? null);
                  }}
                />
              </Field>
              <Field label="Backup passphrase">
                <input
                  type="password"
                  autoComplete="current-password"
                  minLength={12}
                  maxLength={1024}
                  required
                  value={restorePassword}
                  onChange={(event) => setRestorePassword(event.target.value)}
                />
              </Field>
              <button className="secondary" disabled={!file}>
                Verify and preview
              </button>
            </fieldset>
          </form>
          {preview && (
            <div className="opening recovery-preview">
              <h3>Verified recovery preview</h3>
              <dl className="settings-facts">
                <div>
                  <dt>Workspace</dt>
                  <dd>{preview.recovery.state.name}</dd>
                </div>
                <div>
                  <dt>Ledger revision</dt>
                  <dd>{preview.recovery.state.revision}</dd>
                </div>
                <div>
                  <dt>Retained files</dt>
                  <dd>{preview.recovery.documents.length}</dd>
                </div>
                <div>
                  <dt>Total file size</dt>
                  <dd>
                    {fileSize(preview.recovery.documents.reduce((sum, doc) => sum + doc.size, 0))}
                  </dd>
                </div>
              </dl>
              <p>
                This replaces the active workspace. Save a recovery copy of your current records
                first.
              </p>
              <TransferPreview
                current={workspace?.state ?? null}
                incoming={preview.recovery.state}
                complete
              />
              {stale && (
                <p className="alert" role="alert">
                  Active records changed after this preview. Verify the bundle again before
                  restoring.
                </p>
              )}
              <div className="settings-actions">
                <button
                  className="primary"
                  disabled={disabled || !!stale}
                  onClick={() =>
                    void perform(async () => {
                      const current = await storage.load();
                      check(
                        (current?.slotId ?? null) === preview.slot &&
                          (current?.state.revision ?? null) === preview.revision,
                        "Active workspace changed. Verify the bundle again before restoring.",
                      );
                      let result: Workspace;
                      try {
                        await preview.recovery.commitDocuments();
                        setProgress("Verifying published files and activating recovery…");
                        result = await storage.restore(
                          preview.recovery.state,
                          preview.slot,
                          preview.revision,
                          { verifyDocuments: true },
                        );
                      } finally {
                        await discard();
                      }
                      restored(result);
                      setProgress("Recovery activated.");
                    }, "Recovery activated.")
                  }
                >
                  Confirm and activate restored workspace
                </button>
                <button
                  className="secondary"
                  disabled={disabled}
                  onClick={() => void perform(discard, "Preview discarded.")}
                >
                  Discard preview
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      <p className="quiet" role="status" aria-live="polite">
        {working ? progress || "Preparing recovery…" : progress}
      </p>
      {schedule && <RecoverySchedule client={schedule} disabled={disabled} run={run} />}
    </>
  );
}
function RecoverySchedule({
  client,
  disabled,
  run,
}: {
  client: RecoveryScheduleClient;
  disabled: boolean;
  run: Run;
}) {
  const [status, setStatus] = useState<RecoveryScheduleStatus | null>(null);
  const [enabled, setEnabled] = useState(false),
    [directory, setDirectory] = useState("");
  const [intervalHours, setIntervalHours] = useState(24),
    [retention, setRetention] = useState(7);
  const [passphrase, setPassphrase] = useState(""),
    [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  function receiveStatus(value: RecoveryScheduleStatus) {
    setStatus(value);
    setEnabled(value.enabled);
    setDirectory(value.directory);
    setIntervalHours(value.intervalHours);
    setRetention(value.retention);
    setPassphrase("");
  }
  useEffect(() => {
    let active = true;
    void client
      .status()
      .then((value) => {
        if (active) receiveStatus(value);
      })
      .catch((cause: unknown) => {
        if (active)
          setError(cause instanceof Error ? cause.message : "Could not load backup settings.");
      });
    return () => {
      active = false;
    };
  }, [client]);
  async function perform(action: () => Promise<void>, success: string) {
    setWorking(true);
    setError("");
    try {
      await run(async () => {
        try {
          await action();
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : "Backup request failed.");
          throw cause;
        }
      }, success);
    } finally {
      setWorking(false);
    }
  }
  const changed =
    !!status &&
    (enabled !== status.enabled ||
      directory !== status.directory ||
      intervalHours !== status.intervalHours ||
      retention !== status.retention ||
      !!passphrase);
  return (
    <section className="panel recovery-schedule">
      <h2>Scheduled local backups</h2>
      <p>
        Off until enabled. Encrypted files are saved in the chosen folder on the computer running
        Tillpool. Backups run while the desktop app or hosted service is running. Tillpool stores
        your supplied passphrase in its private configuration; keep an independent copy.
      </p>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      {!status && !error && <p role="status">Loading backup settings…</p>}
      <div className="settings-actions">
        <button
          type="button"
          className="secondary"
          disabled={disabled || working || (!status && !error)}
          onClick={() =>
            void perform(async () => {
              receiveStatus(await client.status());
            }, "Backup status refreshed.")
          }
        >
          {changed ? "Discard changes & reload" : "Refresh backup status"}
        </button>
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void perform(async () => {
            receiveStatus(
              await client.configure({
                enabled,
                directory,
                intervalHours,
                retention,
                ...(passphrase ? { passphrase } : {}),
              }),
            );
          }, "Scheduled backup settings saved.");
        }}
      >
        <fieldset disabled={disabled || working || !status}>
          <Field label="Backup directory on the Tillpool computer">
            <input
              value={directory}
              onChange={(event) => setDirectory(event.target.value)}
              placeholder="/mnt/backups/tillpool"
              required={enabled}
            />
          </Field>
          <div className="two-col">
            <Field label="Hours between backups">
              <input
                type="number"
                min={1}
                max={168}
                required
                value={intervalHours}
                onChange={(event) => setIntervalHours(Number(event.target.value))}
              />
            </Field>
            <Field label="Backups to keep">
              <input
                type="number"
                min={1}
                max={365}
                required
                value={retention}
                onChange={(event) => setRetention(Number(event.target.value))}
              />
            </Field>
          </div>
          <Field
            label={
              status?.hasPassphrase
                ? "Replace saved passphrase (optional)"
                : "Scheduled backup passphrase"
            }
          >
            <input
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={1024}
              required={enabled && !status?.hasPassphrase}
              value={passphrase}
              onChange={(event) => setPassphrase(event.target.value)}
            />
          </Field>
          <label>
            <input
              type="checkbox"
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
            />{" "}
            Enable scheduled encrypted backups
          </label>
          <div className="settings-actions">
            <button className="primary">Save backup settings</button>
            <button
              type="button"
              className="secondary"
              disabled={changed || !status?.hasPassphrase || !status.directory || status.running}
              onClick={() =>
                void perform(async () => {
                  await client.backupNow();
                  setStatus(await client.status());
                }, "Encrypted local backup saved.")
              }
            >
              Back up now
            </button>
          </div>
          {changed && (
            <p className="quiet" role="status">
              Save or discard your changes before running a backup. Back up now uses the saved
              directory and passphrase.
            </p>
          )}
        </fieldset>
      </form>
      {status && <p>{backupFreshness(status.lastSuccessfulAt, status.intervalHours)}</p>}
      <p className="quiet">
        A copy on this device can be lost with it. Keep an encrypted copy on a disconnected device
        or independent storage, retain the passphrase separately, and verify restoration on a
        separate installation. Retained workspaces are local recovery copies.
      </p>
      {status && (
        <p className="quiet" role="status">
          {status.running
            ? "Backup in progress."
            : status.lastError
              ? `Last backup failed: ${status.lastError}`
              : status.lastSuccessfulAt
                ? `Last successful backup: ${new Date(status.lastSuccessfulAt).toLocaleString()}.`
                : "No scheduled backup has completed yet."}{" "}
          {status.nextBackupAt && `Next backup: ${new Date(status.nextBackupAt).toLocaleString()}.`}
        </p>
      )}
    </section>
  );
}

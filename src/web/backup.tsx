import type { DataEdition } from "../shared/data-transfer.js";
import { useState } from "react";
import type { State, Workspace } from "../shared/domain.js";
import type { Storage } from "../shared/storage.js";
import { decryptBackup, encryptBackup } from "../shared/backup.js";
import { CompleteRecoveryPanel } from "./recovery-client.js";
import { WorkspaceHistoryPanel } from "./workspace-history.js";
import type { DocumentStorage } from "./documents.js";
import { PageTitle, today, Icon, Field, download } from "./ui.js";
import { DataTransferGuide, OwnershipArchivePanel } from "./data-ownership.js";
import { TransferPreview } from "./transfer-preview.js";
import "./backup.css";

type Run = <T>(action: () => Promise<T>, success?: string) => Promise<T | undefined>;
export function BackupPage({
  workspace,
  busy,
  run,
  restored,
  storage,
  documents,
  edition,
}: {
  workspace: Workspace | null;
  busy: boolean;
  run: Run;
  restored: (w: Workspace) => void;
  storage: Storage;
  documents: DocumentStorage;
  edition?: DataEdition;
}) {
  const [password, setPassword] = useState(""),
    [restorePassword, setRestorePassword] = useState(""),
    [input, setInput] = useState(""),
    [staged, setStaged] = useState<State | null>(null),
    [expectedSlot, setExpectedSlot] = useState<string | null>(null),
    [expectedRevision, setExpectedRevision] = useState<number | null>(null),
    [exportText, setExportText] = useState("");
  const stale =
    !!staged &&
    ((workspace?.slotId ?? null) !== expectedSlot ||
      (workspace?.state.revision ?? null) !== expectedRevision);
  return (
    <>
      <div className="page-heading">
        <PageTitle page="backup">Backup & restore</PageTitle>
        <p>Keep independent copies, move between editions, or take your data to other tools.</p>
      </div>
      <DataTransferGuide workspace={workspace} local={documents.local} edition={edition} />
      <CompleteRecoveryPanel
        workspace={workspace}
        busy={busy}
        run={run}
        restored={restored}
        storage={storage}
        documents={documents}
      />
      <WorkspaceHistoryPanel
        workspace={workspace}
        storage={storage}
        local={documents.local}
        busy={busy}
        run={run}
        restored={restored}
      />
      <OwnershipArchivePanel workspace={workspace} documents={documents} busy={busy} run={run} />
      <details className="panel ledger-backup">
        <summary>Ledger-only backups (.tillpool)</summary>
        <p>
          These files contain financial records and document references. Use a complete recovery
          bundle above to include the original documents.
        </p>
        <div className="backup-grid">
          <section className="panel">
            <h2>Export ledger only</h2>
            <p className="quiet">
              Inbox document originals are stored separately. This backup includes their references
              and notes; also back up the document directory or download originals from the inbox.
            </p>
            <p>
              Save a copy somewhere separate from this device. Keep the passphrase somewhere safe,
              too.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (workspace)
                  void run(async () => {
                    const text = await encryptBackup(workspace.state, password);
                    download(text, `tillpool-${today()}-r${workspace.state.revision}.tillpool`);
                    setExportText(text);
                    setPassword("");
                    return true;
                  }, "Encrypted backup prepared for download.");
              }}
            >
              <fieldset disabled={busy}>
                <Field
                  label="New backup passphrase"
                  hint="At least 12 characters. We cannot recover a forgotten passphrase."
                >
                  <input
                    type="password"
                    autoComplete="new-password"
                    minLength={12}
                    maxLength={1024}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    disabled={!workspace}
                  />
                </Field>
                <button className="primary" disabled={busy || !workspace}>
                  Download encrypted backup <Icon kind="archive" />
                </button>
              </fieldset>
            </form>
            {!workspace && <p className="quiet">Create or restore a workspace first.</p>}
            {exportText && (
              <details className="opening">
                <summary>Copy encrypted backup contents</summary>
                <textarea
                  aria-label="Encrypted backup contents"
                  value={exportText}
                  readOnly
                  rows={4}
                />
                <p className="quiet">This is the same encrypted content as the downloaded file.</p>
              </details>
            )}
          </section>
          <section className="panel">
            <h2>Restore ledger-only file</h2>
            <p>Unlock and inspect the file before making it your active workspace.</p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setStaged(null);
                void run(async () => {
                  const value = await decryptBackup(input, restorePassword);
                  setExpectedSlot(workspace?.slotId ?? null);
                  setExpectedRevision(workspace?.state.revision ?? null);
                  setStaged(value);
                  setRestorePassword("");
                  return true;
                });
              }}
            >
              <fieldset disabled={busy}>
                <Field label="Encrypted backup file">
                  <input
                    type="file"
                    accept=".tillpool,.json"
                    onChange={(e) => {
                      setStaged(null);
                      setInput("");
                      const f = e.target.files?.[0];
                      if (f)
                        void run(async () => {
                          if (f.size > 16 * 1024 * 1024)
                            throw new Error("Backup exceeds the 16 MB file limit.");
                          setInput(await f.text());
                        });
                    }}
                  />
                </Field>
                <details className="opening">
                  <summary>Or paste encrypted file contents</summary>
                  <Field label="Backup file contents">
                    <textarea
                      value={input}
                      onChange={(e) => {
                        setInput(e.target.value);
                        setStaged(null);
                      }}
                      rows={4}
                    />
                  </Field>
                </details>
                <Field label="Backup passphrase">
                  <input
                    type="password"
                    autoComplete="off"
                    minLength={12}
                    maxLength={1024}
                    value={restorePassword}
                    onChange={(e) => {
                      setRestorePassword(e.target.value);
                      setStaged(null);
                    }}
                    required
                  />
                </Field>
                <button className="secondary" disabled={busy || !input}>
                  Unlock & preview <Icon kind="arrow" />
                </button>
              </fieldset>
            </form>
          </section>
        </div>
        {staged && (
          <section className="panel restore-preview">
            <h3>Restore preview</h3>
            <h2>{staged.name}</h2>
            <p>
              {staged.purchases.length} business purchases · {staged.incomes.length} business income
              payments · {staged.householdTransactions.length} household transactions ·{" "}
              {staged.repayments.length} repayments · {staged.transfers.length} transfers ·{" "}
              {staged.voids.length} voids · {staged.receipts.length} receipts · revision{" "}
              {staged.revision}
            </p>
            <p>
              {staged.accounts.filter((a) => a.paymentType).length} bank/card accounts ·{" "}
              {staged.accountChanges.length} account changes · {staged.reconciliations.length}{" "}
              statements · {staged.reconciliationReopens.length} reopens · {staged.imports.length}{" "}
              CSV files · {staged.importResolutions.length} import reviews
            </p>
            <p>
              Ledger entries balance and evidence/source checksums match. Restoring switches the
              active workspace; it does not merge records. Export your current workspace first if
              you want a readily accessible copy.
            </p>
            <TransferPreview
              current={workspace?.state ?? null}
              incoming={staged}
              complete={false}
            />
            {stale && (
              <p className="alert" role="alert">
                Active records changed after this preview. Unlock the backup again before restoring.
              </p>
            )}
            <div className="settings-actions">
              <button
                className="primary"
                disabled={busy || stale}
                onClick={() =>
                  void run(async () => {
                    const w = await storage.restore(staged, expectedSlot, expectedRevision);
                    restored(w);
                    setStaged(null);
                    setInput("");
                    setExportText("");
                    return true;
                  }, "Backup restored as the active workspace.")
                }
              >
                Restore as active workspace <Icon kind="check" />
              </button>
              <button className="secondary" disabled={busy} onClick={() => setStaged(null)}>
                Discard preview
              </button>
            </div>
          </section>
        )}
      </details>
    </>
  );
}

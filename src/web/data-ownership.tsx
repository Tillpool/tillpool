import { useState, type MouseEvent } from "react";
import type { Workspace } from "../shared/domain.js";
import { fragmentRoutes } from "../shared/route-location.js";
import { DATA_EDITIONS, transferSummary, type DataEdition } from "../shared/data-transfer.js";
import { createOwnershipArchive } from "../shared/ownership-archive.js";
import { DocumentStorage, fileSize } from "./documents.js";
import { browserRecoveryHash, documentRecoverySource, saveRecoveryFile } from "./recovery.js";
import { Field, today } from "./ui.js";
import "./data-ownership.css";

export function DataTransferGuide({
  workspace,
  local,
  edition = local ? "browser" : "service",
}: {
  workspace: Workspace | null;
  local: boolean;
  edition?: DataEdition;
}) {
  const [destination, setDestination] = useState<DataEdition>(local ? "service" : "browser");
  const summary = workspace ? transferSummary(workspace.state) : null;
  return (
    <section className="panel data-transfer-guide" aria-labelledby="data-transfer-title">
      <div>
        <p className="eyebrow">Your data, wherever you need it</p>
        <h2 id="data-transfer-title">Move between editions</h2>
        <p>
          You are using <strong>{DATA_EDITIONS[edition]}</strong>. Take your entire workspace to
          another edition, browser profile, computer or service without re-entering your records.
        </p>
        {summary && (
          <p className="quiet">
            {summary.name} · revision {summary.revision} · {summary.books} books · {summary.files}{" "}
            retained files ({fileSize(summary.bytes)})
          </p>
        )}
        <Field label="Where will you use the copy?">
          <select
            value={destination}
            onChange={(event) => setDestination(event.target.value as DataEdition)}
          >
            <option value="browser">Offline browser</option>
            <option value="service">Hosted service</option>
            <option value="desktop">Desktop</option>
          </select>
        </Field>
      </div>
      <div>
        <p>
          Use a complete encrypted .tillrec file to continue in{" "}
          <strong>{DATA_EDITIONS[destination]}</strong>. The file carries your records and retained
          originals together.
        </p>
        <div className="transfer-shortcuts">
          {(
            [
              ["save-complete-copy", "Save a complete copy"],
              ["restore-complete-copy", "Restore a copy"],
            ] as const
          ).map(([targetId, label]) => (
            <a
              key={targetId}
              href={`#${targetId}`}
              onClick={(event: MouseEvent<HTMLAnchorElement>) => {
                if (!fragmentRoutes) return;
                event.preventDefault();
                const section = document.getElementById(targetId);
                section?.scrollIntoView();
                section?.focus?.({ preventScroll: true });
              }}
            >
              {label}
            </a>
          ))}
        </div>
        <details className="transfer-instructions">
          <summary>Steps for moving your workspace</summary>
          <ol className="transfer-steps">
            <li>
              <strong>Save a complete copy.</strong> Use the .tillrec export below. It includes all
              books, history, notes, tax records and retained originals. Keep the passphrase
              separately.
            </li>
            <li>
              <strong>Open {DATA_EDITIONS[destination]}.</strong>{" "}
              {destination === "browser"
                ? "Use the browser profile and address where you want to keep the data. On a new profile, choose Restore a backup at setup."
                : destination === "desktop"
                  ? "Launch Tillpool Desktop on the destination computer. A new installation can restore a backup at setup."
                  : "Open your destination service and unlock it. A new service can restore a backup without creating a household first."}{" "}
              Open Backup & restore, select the file and enter its passphrase.
            </li>
            <li>
              <strong>Verify, compare and activate.</strong> Review the workspace and any edits
              missing from the incoming copy. Save the destination’s current workspace first if it
              has records you need.
            </li>
            <li>
              <strong>Continue in your chosen edition.</strong> Check your balances and open a
              document. The source copy remains available; later edits in the two editions are
              independent. To move back, export a fresh complete copy from the edition you used most
              recently.
            </li>
          </ol>
          {edition === "service" && (
            <a href="/local/?page=backup" target="_blank" rel="noopener noreferrer">
              Open offline browser edition in a new tab
            </a>
          )}
          <p className="quiet">
            Copies remain independent, with no automatic synchronization or merging. Desktop stores
            records on your computer and supports native streaming file save.
          </p>
          <p className="quiet">
            Without streaming file save, downloads are limited to 32 MB per file. Larger complete
            copies need a browser with streaming file save. Restoring external originals requires
            browser private file storage; missing permission or quota is reported before activation.
          </p>
        </details>
      </div>
    </section>
  );
}

export function OwnershipArchivePanel({
  workspace,
  documents,
  busy,
  run,
}: {
  workspace: Workspace | null;
  documents: DocumentStorage;
  busy: boolean;
  run: <T>(action: () => Promise<T>, success?: string) => Promise<T | undefined>;
}) {
  const [approved, setApproved] = useState(false),
    [progress, setProgress] = useState("");
  return (
    <section className="panel ownership-export" aria-labelledby="ownership-export-title">
      <h2 id="ownership-export-title">Use your data outside Tillpool</h2>
      <p>
        Download an open TAR archive with your complete workspace as JSON, every standard CSV view,
        original bank import text, embedded receipts and all retained document files. All books and
        years are included.
      </p>
      <p className="quiet">
        A readable manifest maps original filenames and IDs to archive paths and SHA-256 checksums.
        Standard archive, spreadsheet and JSON tools can read the files. Use an encrypted .tillrec
        bundle to restore into Tillpool.
      </p>
      <label className="ownership-consent">
        <input
          type="checkbox"
          checked={approved}
          disabled={busy || !workspace}
          onChange={(event) => setApproved(event.target.checked)}
        />{" "}
        I understand this archive is unencrypted and contains private financial data and documents.
      </label>
      <div className="settings-actions">
        <button
          className="secondary"
          disabled={busy || !workspace || !approved}
          onClick={() => {
            if (!workspace || !approved) return;
            void run(async () => {
              setProgress("");
              const archive = createOwnershipArchive(
                workspace.state,
                documentRecoverySource(documents),
                { hash: browserRecoveryHash, progress: setProgress },
              );
              try {
                await saveRecoveryFile(
                  archive.stream,
                  `tillpool-open-${today()}-r${workspace.state.revision}.tar`,
                  archive.estimatedBytes,
                );
                setApproved(false);
                setProgress("Open data archive prepared for download. Keep it in private storage.");
              } catch (cause) {
                setProgress("");
                throw cause;
              }
            }, "Open data archive prepared for download.");
          }}
        >
          Download open data archive
        </button>
      </div>
      {!workspace && <p className="quiet">Create or restore a workspace first.</p>}
      <p className="quiet" role="status" aria-live="polite">
        {progress}
      </p>
    </section>
  );
}

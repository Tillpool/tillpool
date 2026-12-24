import { useEffect, useState } from "react";
import type { State } from "../shared/domain.js";
import { EXPORT_TYPES, exportCsv, type ExportType } from "../shared/exports.js";
import { summaryCsv } from "../shared/reports.js";
import { ImportsPage } from "./imports.js";
import { emptyEtsyComparison, EtsyDepositsPage } from "./etsy-deposits.js";
import { PageTitle, Field, Icon, download, today, type Submission } from "./ui.js";
import { DocumentStorage, type DocumentSettings } from "./documents.js";
import type { Route } from "./routes.js";
type Run = <T>(fn: () => Promise<T>, success?: string) => Promise<T | undefined>;
export function DataPage({
  workspaceKey,
  state,
  busy,
  submit,
  run,
  inbox,
  view,
  onView,
  accountId,
  batchId,
  importScope,
  onAccountChange,
  browse,
}: {
  workspaceKey?: string;
  state: State;
  busy: boolean;
  submit: (c: Submission) => Promise<boolean>;
  run: Run;
  inbox: () => void;
  view: "start" | NonNullable<Route["view"]>;
  onView: (view: "start" | NonNullable<Route["view"]>) => void;
  accountId?: string;
  batchId?: string;
  importScope?: Pick<Route, "book" | "from" | "through">;
  onAccountChange: (accountId: string) => void;
  browse: (route: Route) => void;
}) {
  const [etsyComparison, setEtsyComparison] = useState(emptyEtsyComparison);
  return (
    <>
      <div className="page-heading">
        <PageTitle page="imports">Import & export</PageTitle>
        <p>Bring information into your workspace or take a copy of your records.</p>
      </div>
      <div className="data-tabs" role="group" aria-label="Import and export views">
        {(
          [
            ["start", "Choose an action", "data"],
            ["bank", "Bank statement import", "import"],
            ["etsy", "Etsy deposits", "accounts"],
            ["export", "Export CSV", "export"],
          ] as const
        ).map(([id, label, icon]) => (
          <button
            key={id}
            className={view === id ? "primary" : "secondary"}
            disabled={busy}
            aria-pressed={view === id}
            onClick={() => onView(id)}
          >
            <Icon kind={icon} size={17} />
            {label}
          </button>
        ))}
      </div>
      {view === "start" ? (
        <div className="data-choices">
          <section className="panel">
            <Icon kind="inbox" size={28} />
            <h2>Documents & notes</h2>
            <p>
              Save PDFs, images, spreadsheets, or pasted text now. Add context and financial details
              later.
            </p>
            <button className="primary" disabled={busy} onClick={inbox}>
              Open document inbox
            </button>
          </section>
          <section className="panel">
            <Icon kind="import" size={28} />
            <h2>Bank & card statements</h2>
            <p>
              Import CSV or TSV transactions into one account. Check the columns, review suggested
              matches, then choose what to post.
            </p>
            <button className="secondary" disabled={busy} onClick={() => onView("bank")}>
              Import a statement
            </button>
          </section>
          <section className="panel">
            <Icon kind="export" size={28} />
            <h2>Export your records</h2>
            <p>
              Download transactions, account summaries, detailed postings, recurring schedules,
              employment, contributions, or a document manifest.
            </p>
            <button className="secondary" disabled={busy} onClick={() => onView("export")}>
              Choose a CSV export
            </button>
          </section>
          <section className="panel">
            <Icon kind="backup" size={28} />
            <h2>Move or keep all your data</h2>
            <p>
              Transfer a complete workspace between editions, save an encrypted recovery copy, or
              download an open archive with records and original files.
            </p>
            <button
              className="secondary"
              disabled={busy}
              onClick={() => browse({ page: "backup" })}
            >
              Backups & data transfer
            </button>
          </section>
        </div>
      ) : view === "bank" ? (
        <>
          <div className="alert">
            For PDFs, photos, Word documents, and spreadsheets, use the document inbox. Statement
            import reads delimited text and requires a review before posting.
            <button disabled={busy} onClick={inbox}>
              Open inbox
            </button>
          </div>
          <ImportsPage
            workspaceKey={workspaceKey}
            key={`${accountId ?? "all"}:${batchId ?? "default"}:${importScope?.book ?? ""}:${importScope?.from ?? ""}:${importScope?.through ?? ""}`}
            state={state}
            busy={busy}
            submit={submit}
            run={run}
            accountId={accountId}
            batchId={batchId}
            scope={importScope}
            onAccountChange={onAccountChange}
            browse={browse}
          />
        </>
      ) : view === "etsy" ? (
        <EtsyDepositsPage
          state={state}
          busy={busy}
          run={run}
          browse={browse}
          draft={etsyComparison}
          update={(patch) => setEtsyComparison((previous) => ({ ...previous, ...patch }))}
        />
      ) : (
        <ExportPanel state={state} busy={busy} run={run} />
      )}
    </>
  );
}
const LABELS: Record<ExportType | string, string> = {
  transactions: "Income, expenses, transfers & reimbursements",
  postings: "Detailed ledger postings",
  accounts: "Accounts and balances",
  documents: "Document inbox manifest & notes",
  recurring: "Recurring payments & income",
  employment: "Per-person employment",
  contributions: "Retirement / HSA contributions",
  ownership: "Dated business ownership",
  invoices: "Invoices and outstanding balances",
  funds: "Reserves, annual bills & goals",
  paychecks: "Paychecks and deductions",
  summary: "Period summary",
};
function ExportPanel({ state, busy, run }: { state: State; busy: boolean; run: Run }) {
  const [type, setType] = useState<ExportType | "summary">("transactions"),
    [book, setBook] = useState("all"),
    [from, setFrom] = useState(""),
    [through, setThrough] = useState("");
  const employment = type === "employment" || type === "contributions" || type === "paychecks";
  return (
    <form
      className="panel"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          const range = { ...(from ? { from } : {}), ...(through ? { through } : {}) };
          const csv =
            type === "summary"
              ? summaryCsv(state, range, book, today())
              : exportCsv(state, type, book, range);
          download(csv, `tillpool-${type}-${today()}.csv`, "text/csv;charset=utf-8");
        }, "CSV prepared for download.");
      }}
    >
      <fieldset disabled={busy}>
        <h2>Export CSV</h2>
        <div className="two-col">
          <Field label="Records">
            <select value={type} onChange={(e) => setType(e.target.value as typeof type)}>
              {["summary", ...EXPORT_TYPES].map((t) => (
                <option value={t} key={t}>
                  {LABELS[t]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Book">
            <select disabled={employment} value={book} onChange={(e) => setBook(e.target.value)}>
              <option value="all">All books</option>
              {state.books.map((b) => (
                <option value={b.id} key={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="From (optional)">
            <input
              type="date"
              value={from}
              disabled={type === "employment"}
              onChange={(e) => setFrom(e.target.value)}
            />
          </Field>
          <Field label="Through (optional)">
            <input
              type="date"
              value={through}
              disabled={type === "employment"}
              onChange={(e) => setThrough(e.target.value)}
            />
          </Field>
        </div>
        <p className="quiet">
          {type === "documents"
            ? "Includes notes, original filenames, checksums, and storage references. Download original files from the inbox separately."
            : employment
              ? "Includes all household members. Contribution dates follow the selected range; employment exports include all jobs."
              : type === "accounts"
                ? "Account balances include all postings through the end date. The start date does not affect balances."
                : "Voided financial records remain labeled in transaction exports. Detailed postings include their balancing reversals."}
        </p>
        <div className="form-footer">
          <button className="primary" disabled={busy}>
            Download CSV
            <Icon kind="arrow" />
          </button>
        </div>
      </fieldset>
    </form>
  );
}
export function DocumentStoragePanel({
  documents,
  busy,
  run,
}: {
  documents: DocumentStorage;
  busy: boolean;
  run: Run;
}) {
  const [settings, setSettings] = useState<DocumentSettings | null>(null),
    [directory, setDirectory] = useState(""),
    [error, setError] = useState("");
  useEffect(() => {
    void documents
      .settings()
      .then((s) => {
        setSettings(s);
        setDirectory(s.directory);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Could not read document settings."));
  }, [documents]);
  const refresh = async () => {
    const s = await documents.settings();
    setSettings(s);
    setDirectory(s.directory);
  };
  return (
    <section className="panel document-settings">
      <h2>Document storage</h2>
      <p>
        Originals are stored outside the ledger, up to 1 GB per file. Changing a server directory or
        existing local folder copies and verifies its files before switching, retaining the previous
        directory. Files already in browser storage stay there.
      </p>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      {settings && (
        <>
          <p>
            <strong>Current location:</strong>{" "}
            <span className="storage-path">{settings.directory}</span>
          </p>
          {documents.local ? (
            <>
              <p className="quiet">
                Browser storage keeps files on this device. On desktop browsers with folder access,
                choose a local directory. Back up originals separately from the ledger.
              </p>
              <div className="data-tabs">
                {settings.folderAvailable ? (
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await documents.chooseDirectory();
                        await refresh();
                      }, "Local document folder configured.")
                    }
                  >
                    Choose / change local folder
                  </button>
                ) : (
                  <p className="quiet">
                    Folder access is unavailable in this browser. Files will remain in browser
                    storage.
                  </p>
                )}
                {!settings.usingBrowser && (
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await documents.useBrowser();
                        await refresh();
                      }, "New uploads will use browser storage; existing folder documents remain accessible.")
                    }
                  >
                    Use browser storage for new files
                  </button>
                )}
              </div>
            </>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  await documents.configure(directory);
                  await refresh();
                }, "Document directory changed and existing files copied.");
              }}
            >
              <fieldset disabled={busy || settings.adminLocked}>
                <Field
                  label="Server document directory"
                  hint="An absolute path on the server. Use a new empty directory that the service account can write to."
                >
                  <input
                    value={directory}
                    onChange={(e) => setDirectory(e.target.value)}
                    required
                    maxLength={4000}
                  />
                </Field>
                <button
                  className="secondary"
                  disabled={busy || settings.adminLocked || directory === settings.directory}
                >
                  Copy files & change directory
                </button>
              </fieldset>
              {settings.adminLocked && (
                <p className="quiet">
                  Managed by the administrator with the service's --documents option. Update that
                  setting to reconfigure storage.
                </p>
              )}
            </form>
          )}
        </>
      )}
    </section>
  );
}

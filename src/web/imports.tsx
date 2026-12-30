import { useEffect, useMemo, useRef, useState } from "react";
import { money, type State, type Command, type DateRange } from "../shared/domain.js";
import { checksum } from "../shared/backup.js";
import {
  parseCsv,
  normalizeCsv,
  inferMapping,
  detectDelimiter,
  MAX_CSV_BYTES,
  type CsvMapping,
} from "../shared/csv.js";
import {
  importDecisions,
  importRowInRange,
  importSourceIndex,
  MAX_IMPORT_REVIEW_ROWS,
  unresolvedImportCounts,
  rowStatus,
  sameImport,
  type ImportBatch,
  type ImportReviewAction,
} from "../shared/imports.js";
import { paymentAccounts } from "../shared/accounts.js";
import { Field, download, type Submission } from "./ui.js";
import { accountLabel } from "./transfers.js";
import { reusableImportMappings } from "../shared/import-settings.js";
import { ReviewRulesPanel } from "./review-rules.js";
import { ImportEditor } from "./import-editor.js";
import { importReviewCsv } from "../shared/import-report.js";
import { RouteLink } from "./route-link.js";
import type { Route } from "./routes.js";
import { useReviewPosition, useInboxListState } from "./use-review-position.js";
import { nextUnresolvedRow, importRowResolved } from "./review-loop.js";
import { ImportBulkReview } from "./import-bulk-review.js";
import { suggestImportReview } from "../shared/import-suggestions.js";
type Run = <T>(fn: () => Promise<T>, success?: string) => Promise<T | undefined>;

export function ImportsPage({
  workspaceKey,
  state,
  busy,
  submit,
  run,
  accountId = "",
  batchId,
  scope = {},
  onAccountChange,
  browse,
}: {
  workspaceKey?: string;
  state: State;
  busy: boolean;
  submit: (c: Submission) => Promise<boolean>;
  run: Run;
  accountId?: string;
  batchId?: string;
  scope?: Pick<Route, "book" | "from" | "through">;
  onAccountChange: (accountId: string) => void;
  browse: (route: Route) => void;
}) {
  const { book, from, through } = scope;
  const range = useMemo(() => ({ from, through }), [from, through]);
  const hasDates = !!(from || through);
  const bookName = state.books.find((candidate) => candidate.id === book)?.name;
  const accounts = paymentAccounts(state, book);
  const unavailable = !!accountId && !accounts.some((account) => account.id === accountId);
  const accountIds = new Set(accounts.map((a) => a.id));
  const accountFiles = state.imports.filter((file) =>
    accountId ? file.accountId === accountId && !unavailable : accountIds.has(file.accountId),
  );
  const files = hasDates
    ? accountFiles.filter((file) => file.rows.some((row) => importRowInRange(file, row, range)))
    : accountFiles;
  const counts = useMemo(() => unresolvedImportCounts(state, range), [state, range]);
  const needsReview = (file: ImportBatch) => (counts.get(file.id) ?? 0) > 0;
  const [upload, setUpload] = useState(!batchId && accountFiles.length === 0),
    [selected, setSelected] = useState<{
      id: string;
      accountId: string;
      sha256: string;
      mapping: CsvMapping;
    } | null>(null);
  const chosen = batchId
    ? state.imports.find((b) => b.id === batchId)
    : selected
      ? (state.imports.find((b) => b.id === selected.id) ?? sameImport(state, selected))
      : undefined;
  const batch =
    chosen && accountIds.has(chosen.accountId) && (!accountId || chosen.accountId === accountId)
      ? chosen
      : batchId
        ? undefined
        : ([...files].reverse().find(needsReview) ?? files.at(-1));
  const nextFile = [...files].reverse().find((file) => file.id !== batch?.id && needsReview(file));
  return (
    <>
      <div className="page-heading heading-row">
        <h2>Bank statement import</h2>
        <button
          className="secondary"
          disabled={busy || !accounts.length}
          onClick={() => setUpload(!upload)}
        >
          {upload ? "Close file preview" : "Import CSV / TSV"}
        </button>
      </div>
      <div className="import-account-filter">
        <Field label="Statement account">
          <select
            value={accountId}
            disabled={busy}
            onChange={(e) => onAccountChange(e.target.value)}
          >
            <option value="">{bookName ? `All accounts in ${bookName}` : "All accounts"}</option>
            {unavailable && <option value={accountId}>Unavailable account</option>}
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {accountLabel(state, account.id)}
              </option>
            ))}
          </select>
        </Field>
        {accountId && !unavailable && (
          <RouteLink
            route={{ page: "reconcile", account: accountId, through: through || undefined }}
            navigate={browse}
          >
            Reconcile this account
          </RouteLink>
        )}
      </div>
      {(book || hasDates) && (
        <div className="reconcile-actions">
          {hasDates && (
            <span>
              Statement rows {from && `from ${from}`}
              {from && through && " "}
              {through && `through ${through}`}
            </span>
          )}
          {book && from && through && (
            <RouteLink route={{ page: "monthly-review", book, from }} navigate={browse}>
              Back to monthly review
            </RouteLink>
          )}
          <RouteLink
            route={{
              page: "imports",
              view: "bank",
              account: accountId || undefined,
              record: batchId,
            }}
            navigate={browse}
          >
            Clear review filters
          </RouteLink>
        </div>
      )}
      {book && !bookName ? (
        <p role="alert">This book is unavailable. Clear the review filters to continue.</p>
      ) : (
        unavailable && (
          <p role="alert">
            This account is unavailable. Choose another account to import a statement.
          </p>
        )
      )}
      {upload && !unavailable && accounts.length > 0 && (
        <ImportUpload
          accounts={accounts}
          initialAccountId={accountId}
          state={state}
          busy={busy}
          submit={submit}
          run={run}
          saved={(value) => {
            const actual = state.imports.find((b) => b.id === value.id) ?? sameImport(state, value);
            browse({
              page: "imports",
              view: "bank",
              ...scope,
              account: actual?.accountId ?? value.accountId,
              record: actual?.id ?? value.id,
            });
            setSelected(value);
            setUpload(false);
          }}
        />
      )}
      <ReviewRulesPanel state={state} busy={busy} submit={submit} />
      {!upload && batch && (
        <>
          <ImportReview
            workspaceKey={workspaceKey}
            key={batch.id}
            state={state}
            batch={batch}
            range={range}
            busy={busy}
            submit={submit}
          />
          {!needsReview(batch) && nextFile && (
            <RouteLink
              className="secondary"
              disabled={busy}
              route={{
                page: "imports",
                view: "bank",
                ...scope,
                account: nextFile.accountId,
                record: nextFile.id,
              }}
              navigate={(route) => {
                setSelected(null);
                browse(route);
              }}
            >
              Next file needing review: {nextFile.fileName}
            </RouteLink>
          )}
        </>
      )}
      {!upload &&
        !batch &&
        (batchId ? (
          <p role="alert">
            The statement file in this link is unavailable for this account. Choose a saved file to
            continue.
          </p>
        ) : (
          <p>
            {hasDates
              ? "No saved statement rows in this date range."
              : `No statement files saved${accountId ? " for this account" : ""} yet.`}
          </p>
        ))}
      {!!files.length && (
        <section className="ledger-section">
          <div className="section-header">
            <h2>Saved files</h2>
            <span>
              {files.length} {files.length === 1 ? "file" : "files"}
            </span>
          </div>
          <div className="table-scroll">
            <table className="transactions-table imports-history">
              <thead>
                <tr>
                  <th>File / account</th>
                  <th>{hasDates ? "Rows in range" : "Rows"}</th>
                  <th>Needs review</th>
                  <th>Recorded</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {[...files].reverse().map((b) => (
                  <tr key={b.id}>
                    <th scope="row">
                      {b.fileName}
                      <small>{accountLabel(state, b.accountId)}</small>
                    </th>
                    <td>
                      {hasDates
                        ? b.rows.filter((row) => importRowInRange(b, row, range)).length
                        : b.rows.length}
                    </td>
                    <td>{counts.get(b.id) ?? 0}</td>
                    <td className="date-cell">{b.recordedAt.slice(0, 10)}</td>
                    <td>
                      <button
                        className="secondary small"
                        disabled={busy}
                        onClick={() => {
                          browse({
                            page: "imports",
                            view: "bank",
                            ...scope,
                            account: b.accountId,
                            record: b.id,
                          });
                          setSelected({
                            id: b.id,
                            accountId: b.accountId,
                            sha256: b.sha256,
                            mapping: b.mapping,
                          });
                          setUpload(false);
                        }}
                      >
                        Review file
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
function ImportUpload({
  accounts,
  state,
  busy,
  submit,
  run,
  saved,
  initialAccountId,
}: {
  accounts: ReturnType<typeof paymentAccounts>;
  state: State;
  busy: boolean;
  submit: (c: Submission) => Promise<boolean>;
  run: Run;
  saved: (value: { id: string; accountId: string; sha256: string; mapping: CsvMapping }) => void;
  initialAccountId: string;
}) {
  const [accountId, setAccountId] = useState(initialAccountId || accounts[0]!.id),
    [source, setSource] = useState(""),
    [name, setName] = useState("bank.csv"),
    [delimiter, setDelimiter] = useState<CsvMapping["delimiter"]>(","),
    [mapping, setMapping] = useState<CsvMapping | null>(null),
    [presetId, setPresetId] = useState(""),
    [problem, setProblem] = useState("");
  const pending = useRef<Extract<Command, { type: "import-file" }> | null>(null);
  function initialize(value: string, fileName: string, account = accountId) {
    pending.current = null;
    setSource(value);
    setName(fileName);
    setProblem("");
    setPresetId("");
    if (!value.trim()) {
      setMapping(null);
      return;
    }
    try {
      const detected = detectDelimiter(value);
      setDelimiter(detected);
      const table = parseCsv(value, detected),
        headers = table[0]!;
      const last = reusableImportMappings(state, account, headers, detected)[0];
      const next = last ? { ...last.mapping } : inferMapping(headers, detected);
      if (!last && table[1]?.[next.dateColumn]?.includes("/")) next.dateFormat = "mdy";
      setMapping(next);
      if (last) setPresetId(last.id);
    } catch (e) {
      setMapping(null);
      setProblem(e instanceof Error ? e.message : "Unable to parse CSV.");
    }
  }
  const { preview, error } = useMemo(() => {
    let preview: ReturnType<typeof normalizeCsv> | null = null,
      error = problem;
    try {
      if (mapping && source) preview = normalizeCsv(source, mapping);
    } catch (e) {
      error = e instanceof Error ? e.message : "Check the mapping.";
    }
    return { preview, error };
  }, [problem, mapping, source]);
  const account = state.accounts.find((a) => a.id === accountId)!;
  const headers = useMemo(() => {
    try {
      return mapping ? (parseCsv(source, mapping.delimiter)[0] ?? []) : [];
    } catch {
      return [];
    }
  }, [source, mapping]);
  const presets = useMemo(
    () =>
      mapping
        ? reusableImportMappings(state, accountId, headers, mapping.delimiter, "compatible")
        : [],
    [state, accountId, headers, mapping],
  );
  const accountPresets = presets.filter((file) => file.accountId === accountId);
  const otherPresets = presets.filter((file) => file.accountId !== accountId);
  const selectedPreset = presets.find((file) => file.id === presetId);
  const mapped = (key: keyof CsvMapping, value: string | number | null) => {
    pending.current = null;
    setPresetId("");
    setMapping(mapping ? { ...mapping, [key]: value } : null);
  };
  const column = (
    label: string,
    key:
      | "dateColumn"
      | "descriptionColumn"
      | "idColumn"
      | "currencyColumn"
      | "amountColumn"
      | "increaseColumn"
      | "decreaseColumn",
    optional = false,
  ) => (
    <Field label={label}>
      <select
        value={mapping?.[key] ?? -1}
        onChange={(e) => mapped(key, e.target.value === "-1" ? null : Number(e.target.value))}
      >
        {optional && <option value="-1">Not supplied</option>}
        {headers.map((h, i) => (
          <option key={i} value={i}>
            {i + 1}. {h || "Untitled column"}
          </option>
        ))}
      </select>
    </Field>
  );
  return (
    <section className="panel import-upload">
      <h3>1. Choose an account and statement file</h3>
      <p>
        Next, confirm the column mapping and preview the rows. Saving a file queues it for review;
        only explicitly posted rows change balances.
      </p>
      <fieldset disabled={busy}>
        <Field label="Import into account">
          <select
            value={accountId}
            onChange={(e) => {
              setAccountId(e.target.value);
              if (source) initialize(source, name, e.target.value);
            }}
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {accountLabel(state, a.id)}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label="Statement file (CSV / TSV)"
          hint="UTF-8; header row; up to 1 MB and 500 rows. No financial records are created during preview."
        >
          <input
            type="file"
            accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) {
                pending.current = null;
                setSource("");
                setMapping(null);
                setName(f.name);
                setProblem("");
              }
              if (f)
                void run(async () => {
                  if (f.size < 1 || f.size > MAX_CSV_BYTES)
                    throw new Error("Choose a nonempty CSV no larger than 1 MB.");
                  const bytes = await f.arrayBuffer();
                  initialize(
                    new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes),
                    f.name,
                  );
                });
            }}
          />
        </Field>
        <details className="opening">
          <summary>Or paste CSV / TSV statement text</summary>
          <Field label="CSV file name">
            <input
              maxLength={160}
              value={name}
              onChange={(e) => {
                pending.current = null;
                setName(e.target.value);
              }}
            />
          </Field>
          <Field label="CSV contents">
            <textarea value={source} rows={5} onChange={(e) => initialize(e.target.value, name)} />
          </Field>
        </details>
        {source && (
          <Field label="Column delimiter">
            <select
              value={delimiter}
              onChange={(e) => {
                pending.current = null;
                setProblem("");
                setPresetId("");
                const nextDelimiter = e.target.value as CsvMapping["delimiter"];
                setDelimiter(nextDelimiter);
                try {
                  const headers = parseCsv(source, nextDelimiter)[0]!;
                  setMapping({
                    ...inferMapping(headers, nextDelimiter),
                    dateFormat: mapping?.dateFormat ?? "iso",
                  });
                } catch (err) {
                  setMapping(null);
                  setProblem(err instanceof Error ? err.message : "Check the delimiter.");
                }
              }}
            >
              <option value=",">Comma</option>
              <option value=";">Semicolon</option>
              <option value={"\t"}>Tab</option>
            </select>
          </Field>
        )}
        {mapping && (
          <>
            <Field
              label="Reuse a saved mapping"
              hint="Choose a saved mapping with the same headers and delimiter. Confirm dates and signs in the preview."
            >
              <select
                value={selectedPreset?.id ?? ""}
                onChange={(e) => {
                  const preset = presets.find((b) => b.id === e.target.value);
                  if (preset) {
                    pending.current = null;
                    setPresetId(preset.id);
                    setMapping({ ...preset.mapping });
                  }
                }}
              >
                <option value="">
                  {presets.length ? "Choose a prior file mapping" : "No matching saved mappings"}
                </option>
                {accountPresets.length > 0 && (
                  <optgroup label="This account">
                    {accountPresets.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.fileName} · {b.recordedAt.slice(0, 10)}
                      </option>
                    ))}
                  </optgroup>
                )}
                {otherPresets.length > 0 && (
                  <optgroup label="Other accounts of the same type">
                    {otherPresets.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.fileName} · {accountLabel(state, b.accountId)}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </Field>
            <p className="quiet">
              {selectedPreset
                ? `Using the mapping from ${selectedPreset.fileName}.`
                : "Check each column before saving. The saved file makes this mapping available for future imports."}
            </p>
            <div className="two-col">
              <Field label="Date order">
                <select
                  value={mapping.dateFormat}
                  onChange={(e) => mapped("dateFormat", e.target.value)}
                >
                  <option value="iso">YYYY-MM-DD</option>
                  <option value="mdy">MM/DD/YYYY</option>
                  <option value="dmy">DD/MM/YYYY</option>
                </select>
              </Field>
              {column("Date column", "dateColumn")}
              {column("Description column", "descriptionColumn")}
              {column("Transaction ID column", "idColumn", true)}
              {column("Currency column (USD only)", "currencyColumn", true)}
              <Field label="Amount columns">
                <select
                  value={mapping.amountMode}
                  onChange={(e) => mapped("amountMode", e.target.value)}
                >
                  <option value="signed">One signed amount column</option>
                  <option value="separate">Separate increases and decreases</option>
                </select>
              </Field>
              {mapping.amountMode === "signed" ? (
                <>
                  {column("Amount column", "amountColumn")}
                  <Field label="Positive amounts mean">
                    <select value={mapping.sign} onChange={(e) => mapped("sign", e.target.value)}>
                      <option value="increase-positive">
                        {account.paymentType === "card"
                          ? "Charges / debt increases"
                          : "Money into this account"}
                      </option>
                      <option value="decrease-positive">
                        {account.paymentType === "card"
                          ? "Payments / debt decreases"
                          : "Money out of this account"}
                      </option>
                    </select>
                  </Field>
                </>
              ) : (
                <>
                  {column(
                    account.paymentType === "card" ? "Charges column" : "Money-in column",
                    "increaseColumn",
                  )}
                  {column(
                    account.paymentType === "card" ? "Payments column" : "Money-out column",
                    "decreaseColumn",
                  )}
                </>
              )}
            </div>
            <p className="quiet">
              Confirm dates and signs below. Bank increases add cash; card increases add debt. USD
              decimal amounts only.
            </p>
          </>
        )}
        {error && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}
        {preview && (
          <>
            <div className="import-summary">
              <span>{preview.rows.length} rows</span>
              <span>{preview.rows.filter((r) => !!r.error).length} invalid rows</span>
              <span>
                Net account movement{" "}
                <strong>
                  {money(
                    preview.rows
                      .filter((r) => !r.error)
                      .reduce((sum, r) => sum + BigInt(r.cents), 0n),
                  )}
                </strong>
              </span>
            </div>
            <div className="table-scroll import-preview">
              <table className="transactions-table">
                <thead>
                  <tr>
                    <th>Row</th>
                    <th>Date</th>
                    <th>Description</th>
                    <th>Movement</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.slice(0, 25).map((r) => (
                    <tr key={r.index}>
                      <td>{r.index + 1}</td>
                      <td className="date-cell">{r.date}</td>
                      <th>{r.description}</th>
                      <td>{r.error ? "Unavailable" : money(r.cents)}</td>
                      <td className="source-cell">{r.error || "Ready for review"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {preview.rows.length > 25 && (
              <p className="quiet">
                Showing the first 25 rows. All rows are available after saving for review.
              </p>
            )}
            <button
              className="primary"
              disabled={busy}
              onClick={() =>
                void (async () => {
                  const ok = await submit(async () => {
                    pending.current ??= {
                      id: crypto.randomUUID(),
                      expectedRevision: state.revision,
                      type: "import-file",
                      payload: {
                        accountId,
                        fileName: name,
                        sourceText: source,
                        sha256: await checksum(new TextEncoder().encode(source)),
                        mapping: preview!.mapping,
                        recordedAt: new Date().toISOString(),
                      },
                    };
                    return { ...pending.current, expectedRevision: state.revision };
                  });
                  if (ok && pending.current)
                    saved({
                      id: pending.current.id,
                      accountId: pending.current.payload.accountId,
                      sha256: pending.current.payload.sha256,
                      mapping: pending.current.payload.mapping,
                    });
                })()
              }
            >
              Save file for review
            </button>
          </>
        )}
      </fieldset>
    </section>
  );
}
function ImportReview({
  workspaceKey,
  state,
  batch,
  range,
  busy,
  submit,
}: {
  workspaceKey?: string;
  state: State;
  batch: ImportBatch;
  range: DateRange;
  busy: boolean;
  submit: (c: Submission) => Promise<boolean>;
}) {
  const [drafts, setDrafts] = useState<
      Record<number, { action: ImportReviewAction; duplicate?: string }>
    >({}),
    [bulkOpen, setBulkOpen] = useState(false),
    [editor, setEditor] = useState<number | null>(null),
    [reopen, setReopen] = useState<number | null>(null),
    [reason, setReason] = useState("");
  const listKey =
    range.from || range.through
      ? `import:${batch.id}:${range.from ?? ""}:${range.through ?? ""}`
      : `import:${batch.id}`;
  const memory = useInboxListState(workspaceKey, listKey);
  const filter = memory.search === "pending" ? "pending" : "all";
  const page = Math.max(0, Math.floor(memory.count / 25) - 1);
  const setPage = (value: number) => memory.setCount((Math.max(0, value) + 1) * 25);
  useReviewPosition(workspaceKey, `${listKey}:${filter}:${page}`);
  const [commitPending, setCommitPending] = useState<Extract<
    Command,
    { type: "import-review" }
  > | null>(null);
  const reopenPending = useRef<Extract<Command, { type: "import-review" }> | null>(null);
  const returnRowIndex = useRef<number | null>(null);
  const reopenPanel = useRef<HTMLFormElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const rowControls = useRef(new Map<number, HTMLButtonElement>());
  const [lastRow, setLastRow] = useState<number | null>(null);
  useEffect(() => {
    if (reopen === null) return;
    reopenPanel.current?.scrollIntoView({ block: "start" });
    reopenPanel.current?.focus({ preventScroll: true });
  }, [reopen]);
  function returnToRow() {
    const index = returnRowIndex.current;
    if (index === null) return;
    requestAnimationFrame(() => rowControls.current.get(index)?.focus());
  }
  const statuses = useMemo(() => {
    const decisions = importDecisions(state);
    const canceled = new Set(state.voids.map((v) => v.targetId));
    const entriesById = new Map(state.entries.map((e) => [e.id, e]));
    const sourceIndex = importSourceIndex(state, batch.accountId);
    return batch.rows
      .filter((r) => importRowInRange(batch, r, range))
      .map((r) => ({
        row: r,
        status: rowStatus(state, batch, r, decisions, canceled, entriesById, sourceIndex),
      }));
  }, [state, batch, range]);
  const statusByIndex = useMemo(
    () => new Map(statuses.map(({ row: r, status }) => [r.index, status])),
    [statuses],
  );
  const visible = statuses.filter(
    ({ status }) =>
      filter === "all" || ["pending", "conflict", "rejected", "duplicate"].includes(status.kind),
  );
  const pages = Math.max(1, Math.ceil(visible.length / 25)),
    current = Math.min(page, pages - 1),
    draftCount = Object.keys(drafts).length;
  const actions = useMemo(() => Object.values(drafts).map((draft) => draft.action), [drafts]);
  const suggestions = useMemo(
    () => (bulkOpen ? suggestImportReview(state, batch, statuses, actions) : []),
    [bulkOpen, state, batch, statuses, actions],
  );
  const committed =
    commitPending && state.operations.some((operation) => operation.id === commitPending.id);
  const staleDuplicate =
    !committed &&
    Object.values(drafts).some(({ action, duplicate }) => {
      if (!duplicate) return false;
      const status = statusByIndex.get(action.rowIndex);
      return status?.kind !== "duplicate" || status.detail !== duplicate;
    });
  const resolved = statuses.filter(({ status }) => importRowResolved(status.kind)).length;
  const staged = Object.keys(drafts).map(Number);
  const nextRow = nextUnresolvedRow(
    statuses,
    editor === null ? staged : [...staged, editor],
    lastRow,
  );
  function openRow(rowIndex: number) {
    setBulkOpen(false);
    setPage(Math.floor(visible.findIndex(({ row }) => row.index === rowIndex) / 25));
    returnRowIndex.current = rowIndex;
    setLastRow(rowIndex);
    setEditor(rowIndex);
  }
  const row = batch.rows.find((r) => r.index === editor);
  return (
    <section className="import-review">
      <div className="section-header">
        <h2>{batch.fileName}</h2>
        <span>{accountLabel(state, batch.accountId)}</span>
      </div>
      <p className="quiet">
        Source rows stay with your financial backups. Reviewing a match adds no posting. Invalid
        rows and unsupported activity can remain pending or be skipped with a reason.
      </p>
      <div className="review-loop-progress">
        <p role="status">
          <strong>
            {resolved} of {statuses.length} rows resolved
          </strong>
          {draftCount > 0 &&
            ` · ${draftCount} ${draftCount === 1 ? "decision" : "decisions"} not saved`}
          {statuses.length > 0 &&
            resolved === statuses.length &&
            (range.from || range.through ? " · Date range reviewed" : " · File review complete")}
        </p>
        <button
          className="secondary small"
          disabled={
            busy ||
            editor !== null ||
            reopen !== null ||
            draftCount >= MAX_IMPORT_REVIEW_ROWS ||
            nextRow === undefined
          }
          onClick={() => {
            if (nextRow !== undefined) openRow(nextRow);
          }}
        >
          Next unresolved row{nextRow === undefined ? "" : `: ${nextRow + 1}`}
        </button>
        {resolved < statuses.length && (
          <button
            className="secondary small"
            aria-expanded={bulkOpen}
            disabled={
              busy || editor !== null || reopen !== null || draftCount >= MAX_IMPORT_REVIEW_ROWS
            }
            onClick={() => setBulkOpen(!bulkOpen)}
          >
            Review suggested rows
          </button>
        )}
        {editor === null &&
          draftCount > 0 &&
          (nextRow === undefined || draftCount >= MAX_IMPORT_REVIEW_ROWS) && (
            <small>Save or discard staged decisions to continue.</small>
          )}
      </div>
      {bulkOpen && (
        <ImportBulkReview
          suggestions={suggestions}
          slots={MAX_IMPORT_REVIEW_ROWS - draftCount}
          busy={busy}
          stage={(selected) => {
            setCommitPending(null);
            setDrafts({
              ...drafts,
              ...Object.fromEntries(
                selected.map((suggestion) => [
                  suggestion.row.index,
                  {
                    action: suggestion.action,
                    ...("duplicate" in suggestion ? { duplicate: suggestion.duplicate } : {}),
                  },
                ]),
              ),
            });
            setBulkOpen(false);
            requestAnimationFrame(() => saveButton.current?.focus());
          }}
        />
      )}
      <div className="import-summary">
        {["pending", "linked", "posted", "duplicate", "conflict", "rejected", "skipped"].map(
          (kind) => (
            <span key={kind}>
              {statuses.filter(({ status }) => status.kind === kind).length} {kind}
            </span>
          ),
        )}
      </div>
      <div className="reconcile-actions">
        <button
          className="secondary"
          onClick={() => download(batch.sourceText, batch.fileName, "text/csv;charset=utf-8")}
        >
          Download original CSV
        </button>
        <button
          className="secondary"
          onClick={() =>
            download(
              importReviewCsv(state, batch),
              `review-${batch.fileName}`,
              "text/csv;charset=utf-8",
            )
          }
        >
          Export review
        </button>
        <button
          className="text-button"
          disabled={busy}
          onClick={() => {
            memory.setSearch(filter === "all" ? "pending" : "all");
          }}
        >
          Show {filter === "all" ? "rows needing review" : "all rows"}
        </button>
      </div>
      <div className="table-scroll">
        <table className="transactions-table import-rows">
          <thead>
            <tr>
              <th>Row / source ID</th>
              <th>Date</th>
              <th>Description</th>
              <th>Movement</th>
              <th>Status</th>
              <th>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {visible.slice(current * 25, current * 25 + 25).map(({ row: r, status }) => (
              <tr key={r.index}>
                <td>
                  {r.index + 1}
                  <small>{r.sourceId || "No source ID"}</small>
                </td>
                <td className="date-cell">{r.date}</td>
                <th>
                  {r.description}
                  <small>{status.detail}</small>
                </th>
                <td>{r.error ? "Unavailable" : money(r.cents)}</td>
                <td className="source-cell">
                  {drafts[r.index] ? reviewActionLabel(drafts[r.index]!.action) : status.kind}
                  {drafts[r.index] && <small>Not saved yet</small>}
                </td>
                <td>
                  {drafts[r.index] ? (
                    <button
                      ref={(control) => {
                        if (control) rowControls.current.set(r.index, control);
                        else rowControls.current.delete(r.index);
                      }}
                      className="text-button"
                      disabled={busy || editor !== null || reopen !== null}
                      onClick={() => {
                        setCommitPending(null);
                        setDrafts(
                          Object.fromEntries(
                            Object.entries(drafts).filter(([key]) => Number(key) !== r.index),
                          ),
                        );
                      }}
                    >
                      Remove review
                    </button>
                  ) : ["pending", "rejected", "conflict", "duplicate"].includes(status.kind) ? (
                    <button
                      ref={(control) => {
                        if (control) rowControls.current.set(r.index, control);
                        else rowControls.current.delete(r.index);
                      }}
                      className="secondary small"
                      disabled={
                        busy ||
                        draftCount >= MAX_IMPORT_REVIEW_ROWS ||
                        editor !== null ||
                        reopen !== null
                      }
                      onClick={() => openRow(r.index)}
                    >
                      Review row
                    </button>
                  ) : ["linked", "posted", "skipped"].includes(status.kind) ? (
                    <button
                      ref={(control) => {
                        if (control) rowControls.current.set(r.index, control);
                        else rowControls.current.delete(r.index);
                      }}
                      className="text-button"
                      disabled={busy || editor !== null || reopen !== null}
                      onClick={() => {
                        returnRowIndex.current = r.index;
                        setBulkOpen(false);
                        reopenPending.current = null;
                        setReopen(r.index);
                        setReason("");
                      }}
                    >
                      Reopen row
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="import-pagination">
        <button
          className="secondary small"
          disabled={busy || current === 0}
          onClick={() => setPage(current - 1)}
        >
          Previous rows
        </button>
        <span>
          Page {current + 1} of {pages}
        </span>
        <button
          className="secondary small"
          disabled={busy || current === pages - 1}
          onClick={() => setPage(current + 1)}
        >
          Next rows
        </button>
      </div>
      {row && (
        <ImportEditor
          key={row.index}
          state={state}
          batch={batch}
          row={row}
          queued={actions}
          busy={busy}
          canReviewNext={nextRow !== undefined && draftCount + 1 < MAX_IMPORT_REVIEW_ROWS}
          cancel={() => {
            setEditor(null);
            returnToRow();
          }}
          conflict={["conflict", "duplicate"].includes(statusByIndex.get(row.index)?.kind ?? "")}
          prepared={(a, reviewNext) => {
            setCommitPending(null);
            setDrafts({ ...drafts, [a.rowIndex]: { action: a } });
            if (reviewNext && nextRow !== undefined) openRow(nextRow);
            else {
              setEditor(null);
              returnToRow();
            }
          }}
        />
      )}
      {reopen !== null && (
        <form
          ref={reopenPanel}
          tabIndex={-1}
          aria-label={`Reopen source row ${reopen + 1}`}
          className="panel import-editor"
          onSubmit={(e) => {
            e.preventDefault();
            void (async () => {
              reopenPending.current ??= {
                id: crypto.randomUUID(),
                expectedRevision: state.revision,
                type: "import-review",
                payload: {
                  batchId: batch.id,
                  actions: [{ rowIndex: reopen, action: "reopen", reason }],
                  recordedAt: new Date().toISOString(),
                },
              };
              if (await submit({ ...reopenPending.current, expectedRevision: state.revision })) {
                reopenPending.current = null;
                setReopen(null);
                returnToRow();
              }
            })();
          }}
        >
          <fieldset disabled={busy}>
            <h2>Reopen source row {reopen + 1}</h2>
            <p>
              Reopening removes its import link or skip decision. A posted financial record remains
              active; correct it from the ledger before posting a replacement.
            </p>
            <Field label="Row reopen reason">
              <textarea
                required
                maxLength={500}
                value={reason}
                onChange={(e) => {
                  reopenPending.current = null;
                  setReason(e.target.value);
                }}
              />
            </Field>
            <div className="form-footer">
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  reopenPending.current = null;
                  setReopen(null);
                  returnToRow();
                }}
              >
                Cancel reopening
              </button>
              <button className="primary">Reopen source row</button>
            </div>
          </fieldset>
        </form>
      )}
      {!!draftCount && (
        <div className="import-commit panel">
          <strong>
            {draftCount} reviewed {draftCount === 1 ? "row" : "rows"}
          </strong>
          <p>
            Save these decisions together. Linked and skipped rows add no financial posting; newly
            classified rows create records.
          </p>
          <button
            ref={saveButton}
            className="primary"
            disabled={busy || reopen !== null || editor !== null || staleDuplicate}
            onClick={() =>
              void (async () => {
                const command = commitPending ?? {
                  id: crypto.randomUUID(),
                  expectedRevision: state.revision,
                  type: "import-review" as const,
                  payload: {
                    batchId: batch.id,
                    actions: [...actions].sort((a, b) => a.rowIndex - b.rowIndex),
                    recordedAt: new Date().toISOString(),
                  },
                };
                setCommitPending(command);
                if (await submit({ ...command, expectedRevision: state.revision })) {
                  setCommitPending(null);
                  setDrafts({});
                  setEditor(null);
                }
              })()
            }
          >
            Save reviewed rows
          </button>
          {staleDuplicate && (
            <p role="alert">
              A suggested duplicate changed. Remove its staged decision and review the row again.
            </p>
          )}
          <button
            className="text-button"
            disabled={busy || reopen !== null || editor !== null}
            onClick={() => {
              setCommitPending(null);
              setDrafts({});
              setEditor(null);
            }}
          >
            Discard review draft
          </button>
          {editor !== null && (
            <p role="status">Finish or cancel the open row review before saving these decisions.</p>
          )}
        </div>
      )}
    </section>
  );
}

function reviewActionLabel(action: ImportReviewAction): string {
  if (action.action === "match") return "Link existing movement";
  if (action.action === "skip") return `Skip: ${action.reason}`;
  if (action.action === "reopen") return "Reopen row";
  const type = action.posting.type;
  if (type === "purchase") return "New business expense";
  if (type === "personal-expense") return "New personal expense";
  if (type === "household-income") return "New household income";
  if (type === "income") return "New business income";
  if (type === "repayment") return "New reimbursement";
  return "New transfer";
}

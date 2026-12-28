import {
  Suspense,
  lazy,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type SetStateAction,
} from "react";
import type { State } from "../shared/domain.js";
import { MAX_DOCUMENT_BYTES, workspaceData, type IntakeItem } from "../shared/workspace.js";
import { DocumentStorage, fileSize } from "./documents.js";
import { InboxCaptureSession, type InboxCaptureDraft } from "./inbox-capture-session.js";
import { useWorkspaceFormDraft } from "./workspace-form-drafts.js";
import { emptyInstructions } from "./secretary-instructions-state.js";
import { useSecretary } from "./secretary-context.js";
import { Field, Icon, type Submission } from "./ui.js";
import { RouteLink } from "./route-link.js";
import type { Route } from "./routes.js";
import "./inbox-capture.css";

const SecretaryInstructions = lazy(() =>
  import("./secretary-instructions.js").then((module) => ({
    default: module.SecretaryInstructions,
  })),
);

export function InboxCapture({
  state,
  busy,
  submit,
  documents,
  compact = false,
  onDraftChange,
  onSaved,
  navigate,
}: {
  state: State;
  busy: boolean;
  submit: (command: Submission) => Promise<boolean>;
  documents: DocumentStorage;
  compact?: boolean;
  onDraftChange?: (hasDraft: boolean) => void;
  onSaved?: (item: IntakeItem) => void;
  navigate?: (route: Route) => void;
}) {
  const [draft, setDraft] = useWorkspaceFormDraft<
    InboxCaptureDraft & { session: InboxCaptureSession }
  >(compact ? "overview-capture" : "inbox-capture", () => ({
    title: "",
    text: "",
    kind: "other",
    bookId: "",
    personId: "",
    instructions: emptyInstructions(),
    files: [],
    session: new InboxCaptureSession(),
  }));
  const { title, text, kind, bookId, personId, instructions, files, session } = draft;
  const setTitle = (title: string) => setDraft((value) => ({ ...value, title }));
  const setText = (text: string) => setDraft((value) => ({ ...value, text }));
  const setKind = (kind: IntakeItem["kind"]) => setDraft((value) => ({ ...value, kind }));
  const setBook = (bookId: string) => setDraft((value) => ({ ...value, bookId }));
  const setPerson = (personId: string) => setDraft((value) => ({ ...value, personId }));
  const setInstructions = (instructions: InboxCaptureDraft["instructions"]) =>
    setDraft((value) => ({ ...value, instructions }));
  const setFiles = (files: SetStateAction<InboxCaptureDraft["files"]>) =>
    setDraft((value) => ({
      ...value,
      files: typeof files === "function" ? files(value.files) : files,
    }));
  const [progress, setProgress] = useState("");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useState<IntakeItem>();
  const locked = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const hasDraft = !!(title.trim() || text.trim() || files.length || instructions.text.trim());
  useEffect(() => onDraftChange?.(hasDraft), [hasDraft, onDraftChange]);
  const fileError =
    files.length > 100
      ? "Choose up to 100 files per item. Remove files or save them in another item."
      : files.some(({ file }) => !file.size || file.size > MAX_DOCUMENT_BYTES)
        ? "Remove empty files and files larger than 1 GB before saving."
        : "";
  const disabled = busy || saving;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (locked.current || disabled || fileError || (!text.trim() && !files.length)) return;
    locked.current = true;
    setSaving(true);
    setFailed(false);
    let item: IntakeItem | undefined;
    try {
      const ok = await submit(async () => {
        const prepared = await session.prepare(
          { title, text, kind, bookId, personId, instructions, files },
          state.revision,
          (file, id, report) => documents.save(file, id, report),
          setProgress,
        );
        item = prepared.item;
        setProgress("Saving inbox item…");
        return prepared.command;
      });
      if (ok && item) {
        session.reset();
        setSaved(item);
        setTitle("");
        setText("");
        setFiles([]);
        setInstructions(emptyInstructions());
        // A quick capture starts fresh; full inbox entry keeps its chosen context.
        if (compact) {
          setKind("other");
          setBook("");
          setPerson("");
        }
        onSaved?.(item);
      } else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setProgress("");
      setSaving(false);
      locked.current = false;
    }
  }

  const { enabled: secretaryEnabled } = useSecretary();
  const activePeople = useMemo(
    () => workspaceData(state).people.filter((person) => !person.archived),
    [state],
  );
  const secretaryInstructions = secretaryEnabled ? (
    <Suspense fallback={null}>
      <SecretaryInstructions
        state={state}
        bookId={bookId}
        personId={personId}
        value={instructions}
        disabled={disabled}
        onChange={setInstructions}
      />
    </Suspense>
  ) : null;
  return (
    <form
      className={`intake-form inbox-composer${compact ? " inbox-composer-compact" : " panel"}`}
      onSubmit={(event) => void save(event)}
      aria-label="Add to inbox"
    >
      <fieldset disabled={disabled}>
        <p className="intake-intro">
          {compact
            ? "Add a note, files, or both to the inbox."
            : "Add a note, files, or both. Each save keeps them together as one item; no financial details are required."}
        </p>
        {hasDraft && (
          <p className="quiet" role="status">
            Unsent notes and attachments stay here as you switch tools in this open app. Save to
            inbox before closing, reloading, explicitly locking or changing workspaces.
          </p>
        )}
        <Field label="Notes or pasted text">
          <textarea
            rows={compact ? 3 : 4}
            value={text}
            maxLength={50000}
            placeholder="Paste an email, describe a payment, or add context for your documents…"
            onChange={(event) => setText(event.target.value)}
          />
        </Field>
        <div className="inbox-composer-files">
          <input
            ref={fileInput}
            className="sr-only"
            type="file"
            multiple
            aria-label="Choose inbox attachments"
            tabIndex={-1}
            onChange={(event) => {
              const selected = Array.from(event.target.files ?? []);
              setFiles((previous) => [
                ...previous,
                ...selected.map((file) => ({ file, id: crypto.randomUUID() })),
              ]);
              event.target.value = "";
            }}
          />
          <button type="button" className="secondary" onClick={() => fileInput.current?.click()}>
            <Icon kind="upload" size={16} /> Attach files
          </button>
          <span>
            {files.length
              ? `${files.length} ${files.length === 1 ? "file" : "files"} · ${fileSize(files.reduce((sum, { file }) => sum + file.size, 0))}`
              : "PDFs, photos, documents & more"}
          </span>
        </div>
        {!!files.length && (
          <ul className="attachment-list">
            {files.map(({ file, id }) => (
              <li key={id}>
                <span>
                  {file.name}
                  <small>{fileSize(file.size)}</small>
                </span>
                <button
                  type="button"
                  className="text-button"
                  aria-label={`Remove ${file.name}`}
                  onClick={() =>
                    setFiles((previous) => previous.filter((entry) => entry.id !== id))
                  }
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        <details className="opening inbox-composer-context">
          <summary>
            Optional title & context
            {bookId
              ? ` · ${state.books.find((book) => book.id === bookId)?.name ?? "Selected book"}`
              : ""}
          </summary>
          <p className="quiet">
            Leave these blank to decide later. Up to 100 files per item, 1 GB each.
          </p>
          <Field label="Title">
            <input
              value={title}
              maxLength={200}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="e.g. Health insurance renewal"
            />
          </Field>
          <div className="two-col">
            <Field label="Information type">
              <select
                value={kind}
                onChange={(event) => setKind(event.target.value as IntakeItem["kind"])}
              >
                <option value="other">General information</option>
                <option value="expense">Expenses</option>
                <option value="income">Income</option>
                <option value="employment">Employment / benefits</option>
                <option value="insurance">Insurance</option>
              </select>
            </Field>
            <Field label="Book (optional)">
              <select
                value={bookId}
                onChange={(event) => {
                  setBook(event.target.value);
                  setInstructions({
                    ...instructions,
                    expenseAccountId: "",
                    expenseApproval: "manual",
                    incomeAccountId: "",
                    incomeApproval: "manual",
                    incomeFeesAllowed: false,
                  });
                }}
              >
                <option value="">Decide later</option>
                {state.books.map((book) => (
                  <option key={book.id} value={book.id}>
                    {book.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Person (optional)">
              <select value={personId} onChange={(event) => setPerson(event.target.value)}>
                <option value="">Decide later</option>
                {activePeople.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          {compact && secretaryInstructions}
        </details>
        {!compact && secretaryInstructions}
        {fileError && (
          <p className="inline-error" role="alert">
            {fileError}
          </p>
        )}
        {failed && (
          <p className="inline-error" role="alert">
            Couldn’t save. Your note and attachments are still here. Check the error above, then try
            again.
          </p>
        )}
        {progress && (
          <p className="quiet" role="status">
            {progress}
          </p>
        )}
        <div className="form-footer">
          <button
            className="primary"
            disabled={disabled || (!text.trim() && !files.length) || !!fileError}
          >
            <Icon kind="plus" size={16} /> {saving ? "Saving…" : "Save to inbox"}
          </button>
          {compact && <span className="quiet">No transaction is created.</span>}
        </div>
      </fieldset>
      {compact && saved && (
        <p className="inbox-composer-saved" role="status">
          <Icon kind="check" size={16} />
          <span>
            Saved “{saved.title}”.{" "}
            {navigate && (
              <RouteLink
                route={{ page: "inbox", item: saved.id, status: "all" }}
                navigate={navigate}
              >
                Open item
              </RouteLink>
            )}
          </span>
        </p>
      )}
    </form>
  );
}

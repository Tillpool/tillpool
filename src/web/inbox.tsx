import { secretaryThreads } from "../shared/secretary-threads.js";
import type { SecretaryMessages as SecretaryMessagesType } from "./secretary-messages.js";
import type { PreparedSecretaryFollowUp } from "./secretary-tasks.js";
import {
  INBOX_VIEWS,
  INBOX_KIND_LABELS,
  inboxItems,
  inboxStatusLabel,
  inboxItemSummary,
  type InboxDetail,
  undoInboxStatus,
  type InboxView,
  type InboxStatusChange,
} from "./inbox-view.js";
import { DocumentReviewPanel, type DocumentProposal } from "./document-review.js";
import { intakeDraft, secretaryCanProcess } from "../shared/secretary.js";
import { documentDrafts, revisionTargets } from "../shared/document-transactions.js";
import type { SecretaryInstructions as SecretaryInstructionsType } from "./secretary-instructions.js";
import { emptyInstructions, hasInstructions } from "./secretary-instructions-state.js";
import { ReviewRulesPanel } from "./review-rules.js";
import type { SecretaryPanel as SecretaryPanelType } from "./secretary.js";
import { queueSecretaryItem, useSecretary } from "./secretary-context.js";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ComponentType,
} from "react";
import { InboxCapture } from "./inbox-capture.js";
import { InboxReplies } from "./inbox-replies.js";
import { voidFor, type State, type Command } from "../shared/domain.js";
import { canonical } from "../shared/validation.js";
import {
  workspaceData,
  intakeTransactionIds,
  intakeSource,
  personName,
  type IntakeItem,
} from "../shared/workspace.js";
import { RouteLink } from "./route-link.js";
import { mediaRecord } from "../shared/media.js";
import { PageTitle, Field, Icon, type Submission } from "./ui.js";
import paperBoat from "../../assets/illustrations/paper-boat.svg";
import { DocumentStorage, fileSize } from "./documents.js";
import "./planning.css";
import "./inbox.css";
import type { Route } from "./routes.js";
import { useReviewPosition, useInboxListState } from "./use-review-position.js";
import { useWorkspaceFormDraft } from "./workspace-form-drafts.js";
type Run = <T>(fn: () => Promise<T>, success?: string) => Promise<T | undefined>;
export function InboxPage({
  navigate,
  reviewId,
  workspaceKey,
  messageId,
  onMessageChange,
  section,
  onSectionChange,
  detail,
  onDetailChange,
  view,
  bookFilter,
  onViewChange,
  onReview,
  state,
  busy,
  submit,
  documents,
  run,
  onRecord,
  onReviewed,
  SecretaryMessagesComponent,
  SecretaryPanelComponent,
  SecretaryInstructionsComponent,
}: {
  navigate?: (route: Route) => void;
  reviewId: string;
  workspaceKey?: string;
  messageId?: string;
  onMessageChange?: (id?: string) => void;
  section?: "secretary" | "messages";
  detail?: InboxDetail;
  onDetailChange?: (detail?: InboxDetail) => void;
  onSectionChange?: (section?: "secretary" | "messages") => void;
  view: InboxView;
  bookFilter: string;
  onViewChange: (view: InboxView, book: string) => void;
  onReview: (id: string) => void;
  state: State;
  busy: boolean;
  submit: (c: Submission) => Promise<boolean>;
  documents: DocumentStorage;
  run: Run;
  onRecord?: (item: IntakeItem) => void;
  onReviewed?: (item: IntakeItem, proposal: DocumentProposal) => void;
  SecretaryMessagesComponent?: ComponentType<ComponentProps<typeof SecretaryMessagesType>>;
  SecretaryPanelComponent?: ComponentType<ComponentProps<typeof SecretaryPanelType>>;
  SecretaryInstructionsComponent?: ComponentType<ComponentProps<typeof SecretaryInstructionsType>>;
}) {
  const heading = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (reviewId) heading.current?.scrollIntoView({ block: "start" });
  }, [reviewId]);
  const data = useMemo(() => workspaceData(state), [state]);
  const { local } = documents;
  const { enabled: secretaryEnabled, status: secretaryStatus } = useSecretary();
  const secretaryView = secretaryEnabled && section === "secretary";
  const messagesView = !local && section === "messages";
  const [mountedMessages, setMountedMessages] = useState(messagesView);
  const [mountedSecretary, setMountedSecretary] = useState(secretaryView);
  if (messagesView && !mountedMessages) setMountedMessages(true);
  if (secretaryView && !mountedSecretary) setMountedSecretary(true);
  const [preparedFollowUp, setPreparedFollowUp] = useState<PreparedSecretaryFollowUp>();
  const threadAttentionCount = useMemo(
    () =>
      local
        ? 0
        : secretaryThreads(state).filter(
            (thread) =>
              thread.unread > 0 || thread.questions.length > 0 || thread.pendingForms.length > 0,
          ).length,
    [local, state],
  );
  const reviewItem = data.inbox.find((i) => i.id === reviewId);
  const [selectedDraft, setSelectedDraft] = useState<{ itemId: string; draftId: string }>();
  const [editingSource, setEditingSource] = useState(false);
  const [hasDraft, setHasDraft] = useState(false);
  const {
    search,
    setSearch,
    count: limit,
    setCount,
    reset: resetList,
  } = useInboxListState(workspaceKey, JSON.stringify([view, bookFilter]));
  const [captureOpen, setCaptureOpen] = useState(!data.inbox.length),
    [saved, setSaved] = useState<{ id: string; title: string }>(),
    [statusChange, setStatusChange] = useState<InboxStatusChange>(),
    [statusMessage, setStatusMessage] = useState("");
  const capturePanel = useRef<HTMLDetailsElement>(null),
    library = useRef<HTMLElement>(null),
    undoCommand = useRef<Command | null>(null),
    saveDraftPending = useRef<{ signature: string; command: Command } | null>(null);
  function openCapture() {
    onSectionChange?.(undefined);
    onReview("");
    setCaptureOpen(true);
    requestAnimationFrame(() => {
      capturePanel.current?.scrollIntoView({ block: "start" });
      capturePanel.current?.querySelector("textarea")?.focus({ preventScroll: true });
    });
  }
  function closeReview() {
    onReview("");
    requestAnimationFrame(() => library.current?.focus({ preventScroll: true }));
  }
  function statusChanged(change: InboxStatusChange) {
    undoCommand.current = null;
    setStatusChange(change);
    setStatusMessage(`“${change.title}” moved to ${inboxStatusLabel(change.to)}.`);
  }
  async function undoStatus() {
    if (!statusChange) return;
    const current = data.inbox.find((i) => i.id === statusChange.id);
    const value = undoInboxStatus(current, statusChange);
    if (!value) {
      setStatusChange(undefined);
      setStatusMessage("This item changed since that action. Open it to check its current status.");
      return;
    }
    // Rebuild from the current item on every retry; never overwrite newer notes or a record link.
    const payload = { kind: "intake" as const, value };
    if (
      !undoCommand.current ||
      JSON.stringify(undoCommand.current.payload) !== JSON.stringify(payload)
    )
      undoCommand.current = {
        id: crypto.randomUUID(),
        expectedRevision: state.revision,
        type: "workspace-change",
        payload,
      };
    const ok = await submit({ ...undoCommand.current, expectedRevision: state.revision });
    if (ok) {
      undoCommand.current = null;
      setStatusMessage(`Restored “${statusChange.title}” to ${inboxStatusLabel(value.status)}.`);
      setStatusChange(undefined);
    }
  }
  const items = useMemo(
    () => inboxItems(data.inbox, view, bookFilter, search),
    [data.inbox, view, bookFilter, search],
  );
  const scopeKey = JSON.stringify([view, bookFilter, search]);
  useReviewPosition(
    workspaceKey,
    JSON.stringify([scopeKey, section, reviewId, detail]),
    // An explicit message link takes priority over the list's remembered scroll position.
    !messagesView || !messageId,
  );
  const scopedItems = useMemo(
    () => inboxItems(data.inbox, "all", bookFilter, search),
    [data.inbox, bookFilter, search],
  );
  const viewCounts = useMemo(
    () =>
      new Map(INBOX_VIEWS.map((v) => [v.id, inboxItems(data.inbox, v.id, bookFilter, "").length])),
    [data.inbox, bookFilter],
  );
  // Status is the explicit review outcome; a saved transaction may still need follow-up.
  const queue = useMemo(() => scopedItems.filter((item) => item.status === "new"), [scopedItems]);
  const progress = `${scopedItems.length - queue.length} of ${scopedItems.length} reviewed or archived · ${queue.length} left`;
  const sourceRoute = (id: string): Route => ({
    page: "inbox",
    item: id,
    status: view,
    book: bookFilter || undefined,
  });
  const itemPosition = items.findIndex((i) => i.id === reviewId);
  const previousItem = items[itemPosition - 1];
  const followingItem = items[itemPosition + 1];
  const position = queue.findIndex((i) => i.id === reviewId);
  const nextItem = [...queue.slice(position + 1), ...queue.slice(0, position + 1)].find(
    (i) => i.id !== reviewId,
  );
  return (
    <div className="inbox-page">
      <div ref={heading} className="page-heading inbox-heading">
        <div>
          <PageTitle page="inbox" icon={secretaryView || messagesView ? "secretary" : "inbox"}>
            {messagesView
              ? "Secretary messages"
              : secretaryView
                ? "AI Secretary"
                : reviewItem?.title || "Document inbox"}
          </PageTitle>
          <p className="page-subtitle">
            {messagesView
              ? "Results, questions and next steps saved with your workspace."
              : secretaryView
                ? "Process the backlog, give instructions and review the results."
                : reviewItem
                  ? `${INBOX_KIND_LABELS[reviewItem.kind]} · ${inboxStatusLabel(reviewItem.status)} · ${state.books.find((b) => b.id === reviewItem.bookId)?.name || "Unassigned"}`
                  : "Collect now. Review and record when you’re ready."}
          </p>
        </div>
        <div className="inbox-heading-actions" hidden={!!reviewId && !secretaryView}>
          {!secretaryView && !messagesView && !reviewId && nextItem && onReviewed && (
            <button className="secondary" disabled={busy} onClick={() => onReview(nextItem.id)}>
              Review next <Icon kind="arrow" size={16} />
            </button>
          )}
          {!reviewId && (
            <button className="primary" disabled={busy} onClick={openCapture}>
              <Icon kind="plus" size={18} /> Add notes or documents
            </button>
          )}
        </div>
      </div>
      {!local && !secretaryEnabled && !messagesView && !reviewId && (
        <aside className="inbox-secretary-intro" aria-label="Optional AI Secretary">
          <div>
            <strong>Want help reviewing your inbox?</strong>
            <p>
              The optional AI Secretary can prepare entries and answer questions about saved
              records.
            </p>
          </div>
          <RouteLink
            route={{ page: "settings", settingsSection: "automation" }}
            navigate={navigate}
          >
            Set up AI Secretary
          </RouteLink>
        </aside>
      )}
      {!local && (secretaryEnabled || data.secretaryMessages.length > 0 || messagesView) && (
        <nav className="inbox-workflow-nav" aria-label="Inbox workspace">
          <button
            className={!secretaryView && !messagesView ? "active" : ""}
            aria-current={!secretaryView && !messagesView ? "page" : undefined}
            onClick={() => onReview("")}
          >
            <Icon kind="inbox" size={18} />
            Inbox <span>{data.inbox.filter((i) => i.status === "new").length}</span>
          </button>
          {secretaryEnabled && (
            <button
              className={secretaryView ? "active" : ""}
              aria-current={secretaryView ? "page" : undefined}
              onClick={() => onSectionChange?.("secretary")}
            >
              <Icon kind="secretary" size={18} />
              Secretary{" "}
              {secretaryStatus?.activeItemId || secretaryStatus?.activeTaskId ? (
                <span className="working">Working</span>
              ) : null}
            </button>
          )}
          <button
            className={messagesView ? "active" : ""}
            aria-current={messagesView ? "page" : undefined}
            onClick={() => onSectionChange?.("messages")}
          >
            Messages <span>{threadAttentionCount}</span>
          </button>
        </nav>
      )}
      {!local && mountedMessages && SecretaryMessagesComponent && (
        <div hidden={!messagesView}>
          <SecretaryMessagesComponent
            messageId={messageId}
            onMessageChange={onMessageChange}
            state={state}
            busy={busy}
            submit={submit}
            enabled={secretaryEnabled}
            onOpen={onReview}
            onFollowUp={(value) => {
              setPreparedFollowUp(value);
              onSectionChange?.("secretary");
            }}
          />
        </div>
      )}
      <div hidden={secretaryView || messagesView}>
        {(statusMessage || saved) && (
          <div className="inbox-feedback" role="status">
            <div>{statusMessage || `Saved “${saved!.title}” to the inbox.`}</div>
            <div className="inbox-feedback-actions">
              {statusChange && (
                <button className="text-button" disabled={busy} onClick={() => void undoStatus()}>
                  Undo
                </button>
              )}
              {!statusMessage && saved && (
                <button className="text-button" disabled={busy} onClick={() => onReview(saved.id)}>
                  Review saved item
                </button>
              )}
              <button
                className="icon-button"
                aria-label="Dismiss inbox message"
                onClick={() => {
                  setStatusMessage("");
                  setStatusChange(undefined);
                  setSaved(undefined);
                }}
              >
                <Icon kind="close" size={16} />
              </button>
            </div>
          </div>
        )}
        {reviewId && !reviewItem && (
          <p className="alert error" role="alert">
            This document inbox item is unavailable in the current workspace.
            <button className="text-button" onClick={() => onReview("")}>
              Return to inbox
            </button>
          </p>
        )}
        {reviewItem && (
          <nav className="inbox-item-navigation" aria-label="Item navigation">
            <button className="text-button" disabled={busy || editingSource} onClick={closeReview}>
              <Icon kind="chevron-left" size={16} /> Back to inbox
            </button>
            <span>
              {itemPosition >= 0
                ? `Item ${itemPosition + 1} of ${items.length}`
                : "Outside the current filters"}
            </span>
            <div>
              <button
                className="secondary small"
                aria-label="Previous"
                disabled={busy || editingSource || !previousItem}
                onClick={() => previousItem && onReview(previousItem.id)}
              >
                <Icon kind="chevron-left" size={16} /> <span>Previous</span>
              </button>
              <button
                className="secondary small"
                aria-label="Next"
                disabled={busy || editingSource || !followingItem}
                onClick={() => followingItem && onReview(followingItem.id)}
              >
                <span>Next</span> <Icon kind="chevron-right" size={16} />
              </button>
            </div>
          </nav>
        )}
        {reviewItem && (
          <div hidden={detail === "prepare" && reviewItem.status !== "trashed"}>
            <InboxItem
              navigate={navigate}
              key={reviewItem.id}
              item={reviewItem}
              detail={detail}
              onDetailChange={onDetailChange}
              state={state}
              busy={busy}
              submit={submit}
              documents={documents}
              run={run}
              onRecord={onRecord}
              onStatusChange={statusChanged}
              onEditingChange={setEditingSource}
              reviewProgress={progress}
              onNextReview={nextItem ? () => onReview(nextItem.id) : undefined}
              SecretaryInstructionsComponent={SecretaryInstructionsComponent}
              onReview={
                onReviewed
                  ? (item, draftId) => {
                      setSelectedDraft(draftId ? { itemId: item.id, draftId } : undefined);
                      onDetailChange?.("prepare");
                    }
                  : undefined
              }
            />
          </div>
        )}
        {reviewItem && detail === "prepare" && reviewItem.status !== "trashed" && onReviewed && (
          <DocumentReviewPanel
            state={state}
            item={reviewItem}
            initialDraftId={
              selectedDraft?.itemId === reviewItem.id ? selectedDraft.draftId : undefined
            }
            documents={documents}
            busy={busy}
            onClose={() => onDetailChange?.(undefined)}
            onNext={nextItem ? () => onReview(nextItem.id) : undefined}
            onPrepare={(proposal) => onReviewed(reviewItem, proposal)}
            onSaveDraft={async (proposal) => {
              const drafts = documentDrafts(reviewItem);
              const entry = { id: proposal.draftId!, proposal, transactionId: "" };
              const signature = canonical([reviewItem, entry]);
              if (saveDraftPending.current?.signature !== signature) {
                const value = {
                  ...reviewItem,
                  draftControl: { version: crypto.randomUUID(), owner: "user" as const },
                  drafts: drafts.some((d) => d.id === entry.id)
                    ? drafts.map((d) => (d.id === entry.id ? entry : d))
                    : [...drafts, entry],
                };
                saveDraftPending.current = {
                  signature,
                  command: {
                    id: crypto.randomUUID(),
                    expectedRevision: state.revision,
                    type: "workspace-change",
                    payload: { kind: "intake", value },
                  },
                };
              }
              const ok = await submit({
                ...saveDraftPending.current.command,
                expectedRevision: state.revision,
              });
              if (ok) {
                saveDraftPending.current = null;
                setSelectedDraft({ itemId: reviewItem.id, draftId: proposal.draftId! });
              }
              return ok;
            }}
          />
        )}
        <details
          ref={capturePanel}
          className="inbox-capture"
          hidden={!!reviewId || (!captureOpen && !hasDraft)}
          open={captureOpen}
          onToggle={(e) => setCaptureOpen(e.currentTarget.open)}
        >
          <summary>
            <span className="inbox-capture-chevron">
              <Icon kind="chevron" size={16} />
            </span>
            <Icon kind="upload" size={18} />
            <span>Add notes or documents</span>
            <small>{hasDraft ? "Unsaved item" : "No financial details required"}</small>
          </summary>
          <div className="inbox-layout">
            <InboxCapture
              state={state}
              busy={busy}
              submit={submit}
              documents={documents}
              onDraftChange={setHasDraft}
              onSaved={(item) => {
                setSaved({ id: item.id, title: item.title });
                setStatusMessage("");
                setStatusChange(undefined);
                setCaptureOpen(false);
                resetList(JSON.stringify(["new", ""]));
                onViewChange("new", "");
              }}
            />
          </div>
        </details>
        <section
          className="inbox-library"
          hidden={!!reviewId}
          ref={library}
          tabIndex={-1}
          aria-labelledby="inbox-library-title"
        >
          <div className="section-header">
            <h2 id="inbox-library-title">Inbox</h2>
            <span role="status">{progress}</span>
          </div>
          <div className="inbox-view-tabs" role="group" aria-label="Inbox views">
            {INBOX_VIEWS.map((v) => (
              <button
                key={v.id}
                className={view === v.id ? "active" : ""}
                aria-pressed={view === v.id}
                onClick={() => onViewChange(v.id, bookFilter)}
              >
                {v.label}
                <span>{viewCounts.get(v.id) ?? 0}</span>
              </button>
            ))}
          </div>
          <div className="inbox-filters">
            <Field label="Search inbox">
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search notes, questions, transactions or files"
              />
            </Field>
            <Field label="Inbox book">
              <select value={bookFilter} onChange={(e) => onViewChange(view, e.target.value)}>
                <option value="">All books</option>
                <option value="unassigned">Unassigned</option>
                {bookFilter &&
                  bookFilter !== "unassigned" &&
                  !state.books.some((b) => b.id === bookFilter) && (
                    <option value={bookFilter}>Unavailable book</option>
                  )}
                {state.books.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </Field>
            {(search || bookFilter) && (
              <button
                className="text-button inbox-clear-filters"
                onClick={() => {
                  resetList(JSON.stringify([view, ""]));
                  onViewChange(view, "");
                }}
              >
                Clear filters
              </button>
            )}
          </div>
          <p className="quiet inbox-result-count" role="status">
            {Math.min(items.length, limit)} of {items.length} matching{" "}
            {items.length === 1 ? "item" : "items"}
            {search.trim() ? ` for “${search.trim()}”` : ""}.
            {view === "all" ? " All saved excludes Trash." : ""}
          </p>
          {!items.length && (
            <div className="empty">
              {view === "trashed" ? (
                <Icon kind="trash" size={28} />
              ) : (
                <img
                  className="empty-illustration"
                  src={paperBoat}
                  width="180"
                  height="120"
                  alt=""
                />
              )}
              <h3>
                {search || bookFilter
                  ? "No matching items"
                  : view === "new"
                    ? "You’re all caught up"
                    : view === "trashed"
                      ? "Trash is empty"
                      : "Nothing here yet"}
              </h3>
              <p>
                {search || bookFilter
                  ? "Try another search or clear the filters."
                  : "Add notes or documents any time. Saved items stay available in the other views."}
              </p>
              {search || bookFilter ? (
                <button
                  className="secondary"
                  onClick={() => {
                    resetList(JSON.stringify([view, ""]));
                    onViewChange(view, "");
                  }}
                >
                  Clear filters
                </button>
              ) : (
                <button className="secondary" onClick={openCapture}>
                  Add notes or documents
                </button>
              )}
            </div>
          )}
          <div className="inbox-items">
            {items.slice(0, limit).map((item) => (
              <InboxRow
                key={item.id}
                item={item}
                state={state}
                route={sourceRoute(item.id)}
                onOpen={() => onReview(item.id)}
              />
            ))}
          </div>
          {items.length > limit && (
            <div className="inbox-show-more">
              <p>
                Showing {limit} of {items.length}
              </p>
              <button className="secondary" onClick={() => setCount(limit + 25)}>
                Show 25 more
              </button>
            </div>
          )}
        </section>
        <div className="inbox-utilities" hidden={!!reviewId}>
          <ReviewRulesPanel state={state} busy={busy} submit={submit} />
          <RouteLink route={{ page: "media" }} navigate={navigate}>
            <Icon kind="storage" size={16} /> Storage & media
          </RouteLink>
        </div>
      </div>
      {!local && mountedSecretary && SecretaryPanelComponent && (
        <div hidden={!secretaryView} className="inbox-secretary-view">
          <SecretaryPanelComponent followUp={preparedFollowUp} state={state} onOpen={onReview} />
        </div>
      )}
    </div>
  );
}
function InboxRow({
  item,
  state,
  route,
  onOpen,
}: {
  item: IntakeItem;
  state: State;
  route: Route;
  onOpen: () => void;
}) {
  const summary = inboxItemSummary(item);
  return (
    <RouteLink className="inbox-row" route={route} navigate={() => onOpen()}>
      <span className="inbox-row-icon">
        <Icon kind={item.documents.length ? "file" : "inbox"} size={20} />
      </span>
      <span className="inbox-row-content">
        <strong>{item.title}</strong>
        <span className="inbox-row-preview">
          {(summary.question || item.text || item.documents.map((d) => d.name).join(", ")).slice(
            0,
            180,
          )}
        </span>
        <small>
          {state.books.find((b) => b.id === item.bookId)?.name || "Unassigned"} ·{" "}
          {new Date(item.recordedAt).toLocaleDateString()}
          {item.documents.length
            ? ` · ${item.documents.length} file${item.documents.length === 1 ? "" : "s"}`
            : ""}
        </small>
      </span>
      <span className={`inbox-row-status ${summary.question ? "needs-answer" : ""}`}>
        <span>{summary.label}</span>
        {!!summary.saved && <small>{summary.saved} saved</small>}
      </span>
      <Icon kind="chevron-right" size={18} />
    </RouteLink>
  );
}
function InboxItem({
  navigate,
  item,
  detail,
  onDetailChange,
  state,
  busy,
  submit,
  documents,
  run,
  onRecord,
  onReview,
  onStatusChange,
  reviewProgress,
  onNextReview,
  onEditingChange,
  SecretaryInstructionsComponent,
}: {
  navigate?: (route: Route) => void;
  item: IntakeItem;
  detail?: InboxDetail;
  onDetailChange?: ((detail?: InboxDetail) => void) | undefined;
  state: State;
  busy: boolean;
  submit: (c: Submission) => Promise<boolean>;
  documents: DocumentStorage;
  run: Run;
  onRecord?: ((item: IntakeItem) => void) | undefined;
  onReview?: (item: IntakeItem, draftId?: string) => void;
  onStatusChange: (change: InboxStatusChange) => void;
  reviewProgress: string;
  onNextReview?: () => void;
  onEditingChange?: (editing: boolean) => void;
  SecretaryInstructionsComponent?: ComponentType<ComponentProps<typeof SecretaryInstructionsType>>;
}) {
  const panel = useRef<HTMLElement>(null);
  const addPending = useRef<{
    source: string;
    id: string;
    value: IntakeItem;
    draftId: string;
  } | null>(null);
  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
  }, [item.id]);
  const tab = detail === "prepare" ? "work" : (detail ?? "work");
  const { local } = documents;
  const drafts = documentDrafts(item);
  const pendingDrafts = drafts.filter((d) => !d.transactionId);
  const visibleDrafts = pendingDrafts;
  const [draft, setDraft] = useWorkspaceFormDraft(`inbox-source:${item.id}`, () => ({
    editing: false,
    editBaseline: "",
    note: item.text,
    title: item.title,
    links: intakeTransactionIds(item),
    instructions: item.instructions ?? emptyInstructions(),
    pendingRef: { current: null as Command | null },
  }));
  const { editing, editBaseline, note, title, links, instructions, pendingRef } = draft;
  const setLocalEditing = (editing: boolean) => setDraft((value) => ({ ...value, editing }));
  const setEditBaseline = (editBaseline: string) =>
    setDraft((value) => ({ ...value, editBaseline }));
  const setNote = (note: string) => setDraft((value) => ({ ...value, note }));
  const setTitle = (title: string) => setDraft((value) => ({ ...value, title }));
  const setLinks = (links: string[]) => setDraft((value) => ({ ...value, links }));
  const setInstructions = (instructions: NonNullable<IntakeItem["instructions"]>) =>
    setDraft((value) => ({ ...value, instructions }));
  const staleEdit = editing && editBaseline !== canonical(item);
  const setEditing = (value: boolean) => {
    setLocalEditing(value);
    onEditingChange?.(value);
  };
  useEffect(() => {
    onEditingChange?.(editing);
    return () => onEditingChange?.(false);
  }, [editing, onEditingChange]);
  const { enabled: secretaryEnabled } = useSecretary();
  const change = async (value: IntakeItem) => {
    const sourceChanged =
      intakeSource({ ...value, draftControl: item.draftControl }) !== intakeSource(item);
    if (sourceChanged) {
      const instructionsOnly =
        intakeSource({
          ...value,
          instructions: item.instructions,
          draftControl: item.draftControl,
        }) === intakeSource(item);
      value = {
        ...value,
        drafts: value.drafts
          ?.filter((d) => d.transactionId || instructionsOnly)
          .map((d) => {
            if (d.transactionId) return d;
            const { approval: _approval, ...draft } = d;
            return draft;
          }),
      };
    }
    if (value.preparation && sourceChanged) {
      const { preparation: _preparation, ...rest } = value;
      value = rest;
    }
    if (value.review && value.review.proposal.originalNotes !== value.text) {
      const { review: _review, ...rest } = value;
      value = rest;
    }
    const payload = { kind: "intake" as const, value };
    if (
      !pendingRef.current ||
      JSON.stringify(pendingRef.current.payload) !== JSON.stringify(payload)
    )
      pendingRef.current = {
        id: crypto.randomUUID(),
        expectedRevision: state.revision,
        type: "workspace-change",
        payload,
      };
    const ok = await submit({ ...pendingRef.current, expectedRevision: state.revision });
    if (ok) {
      pendingRef.current = null;
      setEditing(false);
      if (
        value.status !== item.status &&
        canonical(value.transactionIds) === canonical(item.transactionIds)
      )
        onStatusChange({
          id: item.id,
          title: item.title,
          from: item.status,
          to: value.status,
          transactionIds: intakeTransactionIds(item),
        });
    }
  };
  const linkedIds = intakeTransactionIds(item);
  const { transactions, transactionLabels } = useMemo(() => {
    const list = revisionTargets(state, true).map((t) => ({
      id: t.id,
      label: `${t.date} · ${t.payee} · $${t.amount}${voidFor(state, t.id) ? " · Voided / revised" : ""}`,
    }));
    return {
      transactions: list,
      transactionLabels: new Map(list.map((t) => [t.id, t.label])),
    };
  }, [state]);
  return (
    <article
      ref={panel}
      tabIndex={-1}
      className="panel inbox-item inbox-focused-item"
      aria-label={`Inbox item: ${item.title}`}
    >
      <p className="inbox-item-received quiet">
        Added {new Date(item.recordedAt).toLocaleString()}
        {item.personId ? ` · ${personName(state, item.personId)}` : ""}
      </p>
      <nav className="inbox-detail-nav" aria-label="Item sections">
        {(
          [
            ["work", "To do", pendingDrafts.length],
            ["source", "Source", item.documents.length],
            ["instructions", "Instructions", 0],
            ["history", "History", linkedIds.length],
          ] as const
        )
          .filter(([value]) => !local || value !== "instructions")
          .map(([value, label, count]) => (
            <button
              key={value}
              aria-current={tab === value ? "page" : undefined}
              onClick={() => onDetailChange?.(value === "work" ? undefined : value)}
            >
              {label}
              {!!count && <span>{count}</span>}
            </button>
          ))}
      </nav>
      {editing && (
        <p className="planning-note" role="status">
          You have unsaved edits in Source. They stay here when you switch tools in this open app.
          Save or cancel before filing or organizing this item. Save before reloading, explicitly
          locking or changing workspaces.
        </p>
      )}
      <div className="inbox-item-detail-body">
        <div hidden={tab !== "source"}>
          <h3 className="inbox-section-title">Original notes & files</h3>
          <button
            className="text-button"
            disabled={busy}
            onClick={() => {
              pendingRef.current = null;
              setEditBaseline(canonical(item));
              setNote(item.text);
              setTitle(item.title);
              setLinks(linkedIds);
              setInstructions(item.instructions ?? emptyInstructions());
              setEditing(!editing);
            }}
          >
            {editing ? "Cancel editing" : "Edit / link record"}
          </button>
          {editing ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (staleEdit) return;
                void change({
                  ...item,
                  title,
                  text: note,
                  transactionIds: links,
                  ...(!local && { instructions }),
                  ...(links.length && !linkedIds.length && item.status === "new"
                    ? { status: "reviewed" }
                    : {}),
                });
              }}
            >
              <fieldset disabled={busy}>
                {staleEdit && (
                  <p className="planning-note" role="alert">
                    This inbox item changed while you were editing. Your draft is still shown.
                    Cancel editing and reopen the editor to load the current notes, links and
                    permissions before saving.
                  </p>
                )}
                <Field label="Inbox title">
                  <input
                    value={title}
                    maxLength={200}
                    required
                    onChange={(e) => {
                      pendingRef.current = null;
                      setTitle(e.target.value);
                    }}
                  />
                </Field>
                <Field label="Inbox notes">
                  <textarea
                    value={note}
                    rows={5}
                    maxLength={50000}
                    onChange={(e) => {
                      pendingRef.current = null;
                      setNote(e.target.value);
                    }}
                  />
                </Field>
                {!local && SecretaryInstructionsComponent && (
                  <SecretaryInstructionsComponent
                    state={state}
                    bookId={item.bookId}
                    personId={item.personId}
                    value={instructions}
                    disabled={busy}
                    onChange={(value) => {
                      pendingRef.current = null;
                      setInstructions(value);
                    }}
                  />
                )}
                <Field label="Link another existing transaction">
                  <select
                    value=""
                    onChange={(e) => {
                      if (e.target.value) {
                        pendingRef.current = null;
                        setLinks([...links, e.target.value]);
                      }
                    }}
                  >
                    <option value="">Select a record…</option>
                    {transactions
                      .filter((t) => !links.includes(t.id))
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.label}
                        </option>
                      ))}
                  </select>
                </Field>
                {!!links.length && (
                  <ul className="instruction-targets">
                    {links.map((id) => (
                      <li key={id}>
                        <span>{transactionLabels.get(id) ?? id}</span>
                        <button
                          type="button"
                          className="text-button"
                          disabled={documentDrafts(item).some((d) => d.transactionId === id)}
                          onClick={() => {
                            pendingRef.current = null;
                            setLinks(links.filter((link) => link !== id));
                          }}
                        >
                          Unlink
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <button className="primary" disabled={busy || staleEdit}>
                  Save changes
                </button>
              </fieldset>
            </form>
          ) : (
            item.text && <p className="intake-text">{item.text}</p>
          )}
          {!!item.documents.length && (
            <ul className="attachment-list">
              {item.documents.map((doc) => {
                const media = mediaRecord(state, doc.id);
                return (
                  <li key={doc.id}>
                    <span>
                      {doc.name}
                      {media.permanent && <span className="pill">Permanent</span>}
                      {media.deletedAt && <span className="pill">Original deleted</span>}
                      <small>
                        {fileSize(doc.size)} ·{" "}
                        {doc.location === "server"
                          ? "Server"
                          : doc.location === "directory"
                            ? "Local folder"
                            : "Browser"}
                      </small>
                    </span>
                    {media.deletedAt && !media.replacement ? (
                      <RouteLink
                        className="secondary"
                        route={{ page: "media" }}
                        navigate={navigate}
                      >
                        View retained text / history
                      </RouteLink>
                    ) : (
                      <button
                        className="secondary"
                        disabled={busy}
                        onClick={() =>
                          void run(() =>
                            documents.download(media.deletedAt ? media.replacement! : doc),
                          )
                        }
                      >
                        {media.deletedAt ? "Download replacement" : "Download"}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        {!local && (
          <div hidden={tab !== "instructions"}>
            <h3 className="inbox-section-title">Secretary instructions & permissions</h3>
            <button
              className="secondary small"
              disabled={busy}
              onClick={() => {
                if (editing) {
                  onDetailChange?.("source");
                  return;
                }
                pendingRef.current = null;
                setEditBaseline(canonical(item));
                setNote(item.text);
                setTitle(item.title);
                setLinks(linkedIds);
                setInstructions(item.instructions ?? emptyInstructions());
                setEditing(true);
                onDetailChange?.("source");
              }}
            >
              {editing ? "Continue editing in Source" : "Edit instructions & permissions"}
            </button>
            {!hasInstructions(item.instructions) && (
              <p className="quiet">No instructions have been added for this item.</p>
            )}
            {item.instructions && hasInstructions(item.instructions) && (
              <div className="planning-note">
                <strong>Secretary instructions</strong>
                <p className="intake-text">{item.instructions.text}</p>
                <p className="quiet">
                  {item.instructions.expenseAccountId
                    ? "File verified expenses"
                    : "Expenses need review"}{" "}
                  ·{" "}
                  {item.instructions.incomeAccountId
                    ? item.instructions.incomeFeesAllowed
                      ? "File income with processing fees"
                      : "File income receipts without fees"
                    : "Income needs review"}{" "}
                  · {item.instructions.targetIds.length} selected existing transaction
                  {item.instructions.targetIds.length === 1 ? "" : "s"} ·{" "}
                  {item.instructions.revisionMode === "apply"
                    ? "Verified revisions may be applied automatically"
                    : "Revisions require your review"}
                </p>
              </div>
            )}
          </div>
        )}
        <div hidden={tab !== "work"}>
          {!pendingDrafts.length && <h3 className="inbox-section-title">Work to finish</h3>}
          {item.status === "trashed" ? (
            <p className="planning-note">
              This item is in Trash. Restore it below to continue working.
            </p>
          ) : (
            !pendingDrafts.length && (
              <p className="quiet">
                {linkedIds.length
                  ? "All prepared transactions are saved. Open History to see them."
                  : local
                    ? "Review the source to prepare an entry."
                    : "Review the source to prepare an entry, or let the Secretary follow this item’s instructions."}
              </p>
            )
          )}
          {item.preparation && (
            <div className="inbox-preparation-summary">
              <p className="quiet">
                <strong>{local ? "Preparation notes:" : "Secretary:"}</strong>{" "}
                {item.preparation.summary}
              </p>
              {!!item.preparation.questions?.length && (
                <ul>
                  {item.preparation.questions.map((question, i) => (
                    <li key={i}>{question}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
        {!!visibleDrafts.length && tab === "work" && (
          <section
            className="inbox-transaction-drafts"
            aria-label={`Transaction drafts for ${item.title}`}
          >
            <h4>
              Transactions to review <span>{visibleDrafts.length}</span>
            </h4>
            {item.draftControl?.owner === "user" && (
              <p className="quiet">Manual drafts are protected from background replacement.</p>
            )}
            {visibleDrafts.map((d, index) => (
              <article key={d.id}>
                <div>
                  <strong>
                    {index + 1}. {d.proposal.payee || "Counterparty needed"}
                  </strong>
                  <p className="quiet">
                    {[
                      d.proposal.kind === "income" ? "Income" : "Expense",
                      d.proposal.date || "Date needed",
                      d.proposal.amount
                        ? `${d.proposal.fees !== undefined ? "Gross " : ""}$${d.proposal.amount}`
                        : "Amount needed",
                      d.proposal.category || "Category needed",
                    ].join(" · ")}
                  </p>
                  {d.proposal.fees !== undefined && (
                    <p className="quiet">
                      Fees: {d.proposal.fees ? `$${d.proposal.fees}` : "needed"} · Net deposit:{" "}
                      {d.proposal.net ? `$${d.proposal.net}` : "needed"}
                    </p>
                  )}
                  <small>
                    {d.proposal.revision
                      ? `Revision to ${transactionLabels.get(d.proposal.revision.targetId) ?? d.proposal.revision.targetId}`
                      : state.books.find((b) => b.id === d.proposal.bookId)?.name}{" "}
                    · {d.transactionId ? "Saved" : "Draft"}
                  </small>
                  {!d.transactionId && !!d.proposal.questions?.length && (
                    <ul>
                      {d.proposal.questions.map((q, n) => (
                        <li key={n}>{q}</li>
                      ))}
                    </ul>
                  )}
                </div>
                {!d.transactionId && onReview && item.status !== "trashed" && (
                  <div className="inbox-draft-actions">
                    <button
                      className="secondary small"
                      disabled={busy || editing}
                      onClick={() => onReview(item, d.id)}
                    >
                      {d.proposal.revision ? "Review revision" : "Review & prepare"}
                    </button>
                    <button
                      className="text-button"
                      disabled={busy || editing}
                      onClick={() => {
                        pendingRef.current = null;
                        const drafts = documentDrafts(item).filter((other) => other.id !== d.id);
                        void change({
                          ...item,
                          drafts,
                          draftControl: { version: crypto.randomUUID(), owner: "user" as const },
                          preparation: undefined,
                          review: undefined,
                        });
                      }}
                    >
                      Remove draft
                    </button>
                  </div>
                )}
              </article>
            ))}
          </section>
        )}
        <div hidden={tab !== "history"}>
          <h3 className="inbox-section-title">Saved records & reply history</h3>
          {!!linkedIds.length && (
            <div className="inbox-linked-records">
              <strong>Linked transactions ({linkedIds.length})</strong>
              <ul>
                {linkedIds.map((id) => (
                  <li key={id}>
                    <RouteLink
                      route={{ page: "transactions", record: id, activity: "all" }}
                      navigate={navigate}
                    >
                      {transactionLabels.get(id) ?? id}
                    </RouteLink>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {!linkedIds.length && !item.replies?.length && !item.review && (
            <p className="quiet">No saved records or replies yet.</p>
          )}
        </div>
        <div hidden={tab !== "work" && tab !== "history"}>
          <InboxReplies
            item={item}
            local={documents.local}
            disabled={busy || editing}
            view={tab === "history" ? "history" : "compose"}
          />
        </div>
        <div hidden={tab !== "work"}>
          <div className="inbox-actions">
            {secretaryEnabled &&
              !documents.local &&
              (item.draftControl?.owner === "user" || linkedIds.length > 0) &&
              item.status === "new" &&
              secretaryCanProcess(item) && (
                <button
                  className="secondary"
                  disabled={busy || editing}
                  onClick={() =>
                    void run(
                      () => queueSecretaryItem(item.id),
                      "Drafts queued for the next enabled Secretary session.",
                    )
                  }
                >
                  {linkedIds.length && !item.instructions?.targetIds.length
                    ? "Continue remaining drafts"
                    : "Ask Secretary to rework drafts"}
                </button>
              )}
            {onReview && item.status !== "trashed" && (
              <button
                className="secondary"
                disabled={busy || editing || documentDrafts(item).length >= 50}
                onClick={async () => {
                  // Reuse the request after a lost response, but never for a changed item.
                  const source = canonical(item);
                  if (addPending.current?.source !== source) {
                    const draftId = crypto.randomUUID();
                    const proposal = {
                      ...intakeDraft(
                        {
                          ...item,
                          drafts: undefined,
                          preparation: undefined,
                          review: undefined,
                          text: "",
                        },
                        state,
                      ),
                      draftId,
                      sourceItemId: item.id,
                      originalNotes: item.text,
                      documentIds: item.documents.map((d) => d.id),
                      memo: "",
                    };
                    const value = {
                      ...item,
                      status: "new" as const,
                      draftControl: { version: crypto.randomUUID(), owner: "user" as const },
                      drafts: [
                        ...documentDrafts(item),
                        { id: draftId, proposal, transactionId: "" },
                      ],
                    };
                    addPending.current = { source, id: crypto.randomUUID(), value, draftId };
                  }
                  const { id, value, draftId } = addPending.current;
                  const ok = await submit({
                    id,
                    expectedRevision: state.revision,
                    type: "workspace-change",
                    payload: { kind: "intake", value },
                  });
                  if (ok) {
                    addPending.current = null;
                    onReview(value, draftId);
                  }
                }}
              >
                <Icon kind="plus" size={16} /> Add transaction
              </button>
            )}

            {onReview && !pendingDrafts.length && item.status !== "trashed" && (
              <button className="primary" disabled={busy || editing} onClick={() => onReview(item)}>
                Review suggestions
              </button>
            )}
            {!linkedIds.length &&
              !documentDrafts(item).length &&
              onRecord &&
              !onReview &&
              item.status !== "trashed" && (
                <button
                  className="secondary"
                  disabled={busy || editing}
                  onClick={() => onRecord(item)}
                >
                  Prepare{" "}
                  {item.review?.proposal.kind ??
                    (item.kind === "income" || item.kind === "employment"
                      ? "income"
                      : "expense")}{" "}
                  entry
                </button>
              )}
          </div>
        </div>
        <div hidden={tab !== "history"}>
          {item.review && (
            <details>
              <summary>Saved review evidence</summary>
              <p>
                Reviewed {item.review.reviewedAt}. Original notes and documents remain in this item.
              </p>
              <ul>
                {item.review.proposal.reviewedCandidates.map((c) => (
                  <li key={c.id}>
                    {c.field}: {c.value} · {c.source.sourceName}, page {c.source.page}, line{" "}
                    {c.source.line}: “{c.source.snippet}”
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
        <div className="review-loop-progress">
          <p role="status">{reviewProgress}</p>
          <button
            className="secondary"
            disabled={busy || editing || !onNextReview}
            onClick={onNextReview}
          >
            Next item needing review
          </button>
        </div>
        <details className="inbox-more-actions">
          <summary>Organize item</summary>
          <div className="inbox-actions">
            {item.status !== "reviewed" && item.status !== "trashed" && (
              <button
                className="text-button"
                disabled={busy || editing}
                onClick={() => {
                  pendingRef.current = null;
                  void change({ ...item, status: "reviewed" });
                }}
              >
                Mark reviewed
              </button>
            )}
            {item.status !== "new" && item.status !== "trashed" && (
              <button
                className="text-button"
                disabled={busy || editing}
                onClick={() => {
                  pendingRef.current = null;
                  void change({ ...item, status: "new" });
                }}
              >
                Return to review
              </button>
            )}
            {item.status !== "archived" && item.status !== "trashed" && (
              <button
                className="text-button"
                disabled={busy || editing}
                onClick={() => {
                  pendingRef.current = null;
                  void change({ ...item, status: "archived" });
                }}
              >
                Archive
              </button>
            )}
            <button
              className="text-button"
              disabled={busy || editing}
              onClick={() => {
                pendingRef.current = null;
                void change({ ...item, status: item.status === "trashed" ? "new" : "trashed" });
              }}
            >
              {item.status === "trashed" ? "Restore from trash" : "Move to trash"}
            </button>
          </div>
        </details>
      </div>
    </article>
  );
}

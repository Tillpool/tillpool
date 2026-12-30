import { intakeDraft } from "../shared/secretary.js";
import { documentDrafts, revisionTarget } from "../shared/document-transactions.js";
import { AnalysisControls } from "./analysis-controls.js";
import type { AnalysisJob, AgentFindings } from "../shared/analysis.js";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { State } from "../shared/domain.js";
import { canonical, validDate } from "../shared/validation.js";
import { validateIncomeBreakdown } from "../shared/income-breakdown.js";
import { decimal, parseMoney } from "../shared/money.js";
import {
  categoryNames,
  knownPayees,
  workspaceData,
  intakeTransactionIds,
  type IntakeItem,
} from "../shared/workspace.js";
import {
  matchingReviewRules,
  MAX_ANALYSIS_BYTES,
  MAX_ANALYSIS_TEXT,
  inboxTextLength,
  isTextDocument,
  readTextDocument,
  reviewDocuments,
  findDocumentDuplicates,
  type DocumentProposal,
  type DocumentReview,
  type ExtractedDocument,
  type ReviewCandidate,
} from "../shared/document-review.js";
import { Field, SuggestedField, Icon } from "./ui.js";
import type { DocumentStorage } from "./documents.js";
import { mediaRecord } from "../shared/media.js";
import { useWorkspaceFormDraft } from "./workspace-form-drafts.js";
import "./planning.css";
import "./document-review.css";
export type { DocumentProposal } from "../shared/document-review.js";
export interface DocumentReviewPanelProps {
  state: State;
  item: IntakeItem;
  documents: Pick<DocumentStorage, "read" | "local">;
  busy: boolean;
  onPrepare: (proposal: DocumentProposal) => void;
  onSaveDraft?: ((proposal: DocumentProposal) => Promise<boolean> | boolean | void) | undefined;
  initialDraftId?: string | undefined;
  onClose: () => void;
  onNext?: (() => void) | undefined;
}
function transactionFields({
  kind,
  bookId,
  personId,
  payee,
  date,
  amount,
  fees,
  net,
  category,
  memo,
}: Pick<
  DocumentProposal,
  | "kind"
  | "bookId"
  | "personId"
  | "payee"
  | "date"
  | "amount"
  | "fees"
  | "net"
  | "category"
  | "memo"
>) {
  return {
    kind,
    bookId,
    personId,
    payee,
    date,
    amount,
    ...(fees !== undefined ? { fees, net } : {}),
    category,
    memo,
  };
}
export function DocumentReviewPanel(props: DocumentReviewPanelProps) {
  // Source edits invalidate cached findings; background preparation/status changes preserve an open draft.
  const { id, title, text, kind, bookId, personId, documents, instructions } = props.item;
  const source = JSON.stringify({
    id,
    title,
    text,
    kind,
    bookId,
    personId,
    documents,
    instructions,
    replies: props.item.replies,
    media: documents.map((d) => mediaRecord(props.state, d.id)),
  });
  return <ReviewDraft key={source} sourceKey={source} {...props} />;
}
function initialReviewState(
  props: Pick<DocumentReviewPanelProps, "item" | "state" | "initialDraftId">,
  sourceKey: string,
) {
  const drafts = documentDrafts(props.item);
  const activeDraftId =
    props.initialDraftId ?? drafts.find((d) => !d.transactionId)?.id ?? drafts[0]?.id ?? "";
  const proposal = drafts.find((d) => d.id === activeDraftId)?.proposal;
  return {
    sourceKey,
    review: reviewDocuments(props.item, [], props.state),
    agent: undefined as AgentFindings | undefined,
    activeDraftId,
    loadedProposal: proposal,
    selected: proposal?.reviewedCandidates ?? [],
    localDraft: transactionFields(proposal ?? intakeDraft(props.item, props.state)),
  };
}
function ReviewDraft({
  state,
  item,
  documents,
  busy,
  onPrepare,
  onSaveDraft,
  onClose,
  onNext,
  initialDraftId,
  sourceKey,
}: DocumentReviewPanelProps & { sourceKey: string }) {
  const initial = () => initialReviewState({ item, state, initialDraftId }, sourceKey);
  const payees = useMemo(() => knownPayees(state), [state]);
  const [remembered, remember] = useWorkspaceFormDraft(`document-review:${item.id}`, initial);
  const [seed] = useState(() =>
    remembered.sourceKey === sourceKey &&
    (!initialDraftId || remembered.activeDraftId === initialDraftId)
      ? remembered
      : initial(),
  );
  const checkpoint = useRef(remember);
  useEffect(() => {
    checkpoint.current = remember;
  }, [remember]);
  const prefix = useId();
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    panel.current?.scrollIntoView({ block: "start" });
    panel.current?.focus({ preventScroll: true });
  }, [item.id]);
  const [review, setReview] = useState<DocumentReview>(() => seed.review);
  // Findings are cached, but duplicate evidence follows the current ledger and inbox.
  const duplicates = useMemo(
    () => findDocumentDuplicates(state, item, review),
    [state, item, review],
  );
  const duplicateKey = useMemo(() => canonical(duplicates), [duplicates]);
  const [loading, setLoading] = useState(false);
  const [readingStage, setReadingStage] = useState("");
  const [agent, setAgent] = useState<AgentFindings | undefined>(() => seed.agent);
  const controller = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => controller.current?.abort(), []);
  const [error, setError] = useState("");
  const [saveNotice, setSaveNotice] = useState("");
  const availableDrafts = documentDrafts(item);
  const [activeDraftId, setActiveDraftId] = useState(() => seed.activeDraftId);
  const unsavedDraftId = useRef<string | undefined>(undefined);
  const activeDraft = availableDrafts.find((d) => d.id === activeDraftId);
  const [loadedProposal, setLoadedProposal] = useState(() => seed.loadedProposal);
  const proposal = activeDraft?.transactionId ? activeDraft.proposal : loadedProposal;
  const findings = [
    ...review.candidates,
    ...(proposal?.reviewedCandidates ?? []).filter(
      (candidate) =>
        !review.candidates.some(
          (c) =>
            (c.field === candidate.field ||
              (c.field === "gross" &&
                candidate.field === "amount" &&
                proposal?.kind === "income" &&
                proposal.bookId !== "household")) &&
            c.value === candidate.value &&
            canonical(c.source) === canonical(candidate.source),
        ),
    ),
  ];
  const draftChanged =
    !!activeDraftId &&
    (!activeDraft ||
      (!activeDraft.transactionId &&
        canonical(activeDraft.proposal) !== canonical(loadedProposal)));
  const incomingDrafts = !activeDraftId && availableDrafts.length > 0;
  const revisionBefore = proposal?.revision
    ? revisionTarget(state, proposal.revision.targetId, !!activeDraft?.transactionId)
    : undefined;
  const revisionBlocked =
    !!proposal?.revision &&
    !activeDraft?.transactionId &&
    (!revisionBefore || revisionBefore.expectedRecord !== proposal.revision.expectedRecord);
  const [selected, setSelected] = useState<ReviewCandidate[]>(() => seed.selected);
  const [acknowledgment, setAcknowledgment] = useState({ checked: false, hints: duplicateKey });
  const acknowledged = acknowledgment.checked && acknowledgment.hints === duplicateKey;
  if (acknowledgment.hints !== duplicateKey) {
    setAcknowledgment({ checked: false, hints: duplicateKey });
  }
  function setAcknowledged(checked: boolean) {
    setAcknowledgment({ checked, hints: duplicateKey });
  }
  const [localDraft, setDraft] = useState(() => seed.localDraft);
  // Checkpoint committed UI state only. Loading/cancellation and acknowledgement restart on return.
  useEffect(() => {
    checkpoint.current({
      sourceKey,
      review,
      agent,
      activeDraftId,
      loadedProposal,
      selected,
      localDraft,
    });
  }, [sourceKey, review, agent, activeDraftId, loadedProposal, selected, localDraft]);
  const savedFields = activeDraft?.transactionId
    ? transactionFields({
        ...activeDraft.proposal,
        ...(revisionTarget(state, activeDraft.transactionId, true) ?? {}),
        ...(activeDraft.proposal.fees !== undefined
          ? (() => {
              const income = state.incomes.find((i) => i.id === activeDraft.transactionId);
              return income
                ? { fees: decimal(income.feesCents), net: decimal(income.netCents) }
                : {};
            })()
          : {}),
      })
    : undefined;
  const draft = savedFields ?? localDraft;
  const retainedFields = savedFields
    ? (Object.keys(localDraft) as (keyof typeof localDraft)[]).filter(
        (field) => localDraft[field] !== savedFields[field],
      )
    : [];
  const disabled = busy || loading;
  const data = useMemo(() => workspaceData(state), [state]);
  const scope =
    draft.kind === "expense"
      ? draft.bookId === "household"
        ? "personal-expense"
        : "business-expense"
      : draft.bookId === "household"
        ? "household-income"
        : "business-income";
  const categories = useMemo(() => categoryNames(state, scope), [state, scope]);
  function loadDraft(next: (typeof availableDrafts)[number]) {
    setActiveDraftId(next.id);
    setLoadedProposal(next.proposal);
    setDraft(transactionFields(next.proposal));
    setSelected(next.proposal.reviewedCandidates);
    setAcknowledged(false);
    setError("");
    setSaveNotice("");
  }
  const [syncedInitialDraft, setSyncedInitialDraft] = useState(initialDraftId);
  if (initialDraftId !== syncedInitialDraft) {
    setSyncedInitialDraft(initialDraftId);
    if (initialDraftId && initialDraftId !== activeDraftId) {
      const match = availableDrafts.find((d) => d.id === initialDraftId);
      if (match) loadDraft(match);
    }
  }
  const businessIncome =
    draft.kind === "income" &&
    draft.bookId !== "household" &&
    !!draft.bookId &&
    !proposal?.revision;
  const breakdown = draft.fees !== undefined;
  function candidateField(candidate: ReviewCandidate) {
    if (candidate.field === "gross" && businessIncome) return "amount";
    if (candidate.field === "net") return breakdown ? "net" : "amount";
    return candidate.field === "premium" ? "amount" : candidate.field;
  }
  function edit<K extends keyof typeof draft>(key: K, value: (typeof draft)[K]) {
    setSaveNotice("");
    setDraft((d) => ({
      ...d,
      [key]: value,
      ...(["kind", "bookId"].includes(key)
        ? { category: "", fees: undefined, net: undefined }
        : {}),
    }));
    setSelected((current) =>
      current.filter(
        (c) =>
          candidateField(c) !== key &&
          (!["kind", "bookId"].includes(key) ||
            !["gross", "fees", "net", "amount"].includes(c.field)),
      ),
    );
    setAcknowledged(false);
  }
  async function extract() {
    const abort = new AbortController();
    controller.current = abort;
    const deadline = setTimeout(() => abort.abort(), 5 * 60000);
    setLoading(true);
    setReadingStage("");
    setAgent(undefined);
    setError("");
    setAcknowledged(false);
    try {
      const result = await (async () => {
        const extracted: ExtractedDocument[] = [];
        let remaining = Math.max(0, MAX_ANALYSIS_TEXT - inboxTextLength(item));
        let byteBudget = 100 * 1024 * 1024;
        for (const ref of item.documents) {
          abort.signal.throwIfAborted();
          const media = mediaRecord(state, ref.id);
          const reviewedText = !!(media.reviewedAt && media.ocr && media.correctedText);
          const effective = media.deletedAt && media.replacement ? media.replacement : ref;
          const inputBytes = reviewedText ? 0 : effective.size;
          if (!remaining || inputBytes > byteBudget || inputBytes > MAX_ANALYSIS_BYTES) {
            extracted.push({
              sourceId: ref.id,
              sourceName: ref.name,
              text: "",
              method: "unavailable",
              warnings: [
                !remaining
                  ? "Skipped: combined text limit reached."
                  : "Skipped: reading is limited to 50 MB per file and 100 MB of attachments.",
              ],
            });
            continue;
          }
          try {
            if (media.reviewedAt && media.ocr && media.correctedText) {
              const source = {
                ...media.ocr,
                text: media.correctedText.slice(0, remaining),
                warnings: [
                  ...media.ocr.warnings,
                  `Using reviewed transcription saved ${media.reviewedAt}.${media.deletedAt ? " Original deliberately deleted; retained text used." : ""}`,
                  ...(media.correctedText.length > remaining
                    ? ["Combined text limit reached. Some corrected text was omitted."]
                    : []),
                ],
              };
              extracted.push(source);
              remaining -= source.text.length;
              continue;
            }
            const blob = await documents.read(effective);
            if (blob.size > byteBudget)
              throw new Error("Attachment exceeds the review input budget.");
            byteBudget -= blob.size;
            const source = isTextDocument(effective)
              ? await readTextDocument(effective, blob)
              : await (
                  await import("./extraction.js")
                ).analyzeLocalDocument(effective, blob, {
                  signal: abort.signal,
                  progress: (p) => {
                    if (!abort.signal.aborted)
                      setReadingStage(`${ref.name} · ${p.stage} · page ${p.page} of ${p.pages}`);
                  },
                });
            if (source.text.length > remaining)
              source.warnings = [
                ...source.warnings,
                "Text exceeds the combined 50,000-character limit.",
              ];
            const text = source.text.slice(0, remaining);
            extracted.push({
              ...source,
              text,
              sourceId: ref.id,
              sourceName: ref.name,
              warnings: [
                ...source.warnings,
                ...(effective.id !== ref.id
                  ? [
                      `Read optimized replacement ${effective.name} (${effective.id}); original deliberately deleted.`,
                    ]
                  : []),
              ],
            });
            remaining -= text.length;
          } catch {
            abort.signal.throwIfAborted();
            extracted.push({
              sourceId: ref.id,
              sourceName: ref.name,
              text: "",
              method: "unavailable",
              warnings: [
                "Could not read or analyze this document. Keep the original and review it manually.",
              ],
            });
          }
        }
        abort.signal.throwIfAborted();
        return reviewDocuments(item, extracted, state);
      })();
      if (result && !abort.signal.aborted) {
        setReview(result);
        setReadingStage("");
        setSelected([]);
      }
    } catch {
      setReadingStage(
        abort.signal.aborted ? "Reading stopped. Retry or review the originals manually." : "",
      );
      setError(
        abort.signal.aborted
          ? ""
          : "Document review failed. Retry or enter fields from the originals.",
      );
    } finally {
      clearTimeout(deadline);
      setLoading(false);
    }
  }
  function receiveJob(job: AnalysisJob) {
    if (!job.result) return;
    const next = reviewDocuments(item, job.result.documents, state);
    if (job.result.agent)
      next.candidates = [
        ...next.candidates,
        ...job.result.agent.candidates.map((c) => ({ ...c, id: `${job.id}:${c.id}` })),
      ];
    setReview(next);
    setAgent(job.result.agent);
    setAcknowledged(false);
    setSelected((current) =>
      current.filter((candidate) =>
        next.sources.some(
          (source) =>
            source.sourceId === candidate.source.sourceId &&
            source.text
              .split("\f")
              [candidate.source.page - 1]?.split(/\r?\n/)
              ?.slice(
                candidate.source.line - 1,
                candidate.source.line - 1 + candidate.source.snippet.split("\n").length,
              )
              .join("\n")
              .includes(candidate.source.snippet),
        ),
      ),
    );
    setError("");
  }
  function choose(candidate: ReviewCandidate) {
    const field = candidateField(candidate);
    if (
      field !== "payee" &&
      field !== "date" &&
      field !== "amount" &&
      field !== "fees" &&
      field !== "net"
    )
      return;
    if ((field === "fees" || field === "net") && !breakdown) return;
    edit(field, candidate.value);
    setSelected((current) => [...current.filter((c) => candidateField(c) !== field), candidate]);
  }
  function isSelected(candidate: ReviewCandidate) {
    return selected.some(
      (s) =>
        s.field === candidate.field &&
        s.value === candidate.value &&
        s.source.sourceId === candidate.source.sourceId &&
        s.source.page === candidate.source.page &&
        s.source.line === candidate.source.line &&
        s.source.snippet === candidate.source.snippet,
    );
  }
  function prepare() {
    setError("");
    try {
      if (activeDraft?.transactionId)
        throw new Error("This transaction draft has already been saved.");
      if (draftChanged || incomingDrafts)
        throw new Error("Choose the current transaction draft before preparing an entry.");
      validateIncomeBreakdown({
        ...draft,
        ...(proposal?.revision ? { revision: proposal.revision } : {}),
      });
      validDate(draft.date);
      if (parseMoney(draft.amount) <= 0n) throw new Error("Enter a positive amount.");
      if (
        !draft.payee.trim() ||
        draft.payee.trim().length > 140 ||
        !state.books.some((b) => b.id === draft.bookId)
      )
        throw new Error("Choose a book and enter a counterparty.");
      if (!categories.includes(draft.category)) throw new Error("Choose a category.");
      if (
        draft.personId &&
        draft.personId !== "household" &&
        !data.people.some((p) => p.id === draft.personId)
      )
        throw new Error("Choose a valid person.");
      if (
        draft.kind === "income" &&
        draft.bookId === "household" &&
        draft.category === "Take-home pay" &&
        (!draft.personId || draft.personId === "household")
      )
        throw new Error("Choose the person whose paycheck this is.");
      if (!acknowledged || disabled) return;
      onPrepare({
        ...draft,
        draftId: activeDraftId || crypto.randomUUID(),
        ...(proposal?.revision ? { revision: proposal.revision } : {}),
        payee: draft.payee.trim(),
        sourceItemId: item.id,
        documentIds: item.documents.map((d) => d.id),
        originalNotes: item.text,
        reviewedCandidates: selected.filter((c) => {
          const key = candidateField(c);
          return (
            ["payee", "date", "amount", "fees", "net"].includes(key) &&
            draft[key as keyof typeof draft] === c.value
          );
        }),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check the reviewed fields.");
    }
  }
  async function saveDraft() {
    if (draftChanged || activeDraft?.transactionId || disabled) return;
    setError("");
    setSaveNotice("");
    // The workspace may already have saved this draft if the response was lost.
    const draftId = activeDraftId || (unsavedDraftId.current ??= crypto.randomUUID());
    const savedProposal: DocumentProposal = {
      ...draft,
      draftId,
      ...(proposal?.questions?.length ? { questions: proposal.questions } : {}),
      ...(proposal?.revision ? { revision: proposal.revision } : {}),
      sourceItemId: item.id,
      documentIds: item.documents.map((d) => d.id),
      originalNotes: item.text,
      reviewedCandidates: selected,
    };
    const saved = await onSaveDraft?.(savedProposal);
    if (saved !== false) {
      unsavedDraftId.current = undefined;
      setActiveDraftId(draftId);
      setLoadedProposal(savedProposal);
      setSaveNotice("Draft saved for later.");
    }
  }
  return (
    <section
      ref={panel}
      tabIndex={-1}
      className="panel document-review"
      aria-labelledby={`${prefix}-title`}
    >
      <div className="document-review-heading">
        <div>
          <h2 id={`${prefix}-title`}>Review document suggestions</h2>
          <p>{item.title} · Source-backed suggestions</p>
        </div>
        <div className="document-review-heading-actions">
          {onNext && (
            <button className="secondary" type="button" disabled={disabled} onClick={onNext}>
              Next item <Icon kind="arrow" size={16} />
            </button>
          )}
          <button className="secondary" type="button" disabled={disabled} onClick={onClose}>
            Close review
          </button>
        </div>
      </div>
      {!!intakeTransactionIds(item).length && (
        <p className="planning-note">
          This item links to {intakeTransactionIds(item).length} saved transaction
          {intakeTransactionIds(item).length === 1 ? "" : "s"}. Each remaining draft can be reviewed
          and saved separately.
        </p>
      )}
      <p>
        Compare suggestions with the originals.{" "}
        {proposal?.revision
          ? activeDraft?.transactionId
            ? "This revision has been saved. The original was reversed and its replacement recorded."
            : "Apply reviewed revision reverses the original and saves its replacement here in one step."
          : "Preparing a reviewed entry opens your normal entry form; it does not post a transaction."}
      </p>
      {!activeDraft?.transactionId && (
        <p className="quiet">
          Unfinished review fields stay here when you switch tools or close this review in the same
          open app. Check the sources again when you return. Save draft for later before reloading,
          closing the app, explicitly locking or changing workspaces. Source changes reset this
          review.
        </p>
      )}
      <p className="muted">
        Read documents with built-in English OCR. Check names, dates and amounts against the
        originals. {documents.local ? "Text extraction" : "Text extraction and agent suggestions"}{" "}
        can contain mistakes.
      </p>
      {!activeDraft?.transactionId && !!proposal?.questions?.length && (
        <div className="planning-note">
          <strong>Questions for this entry</strong>
          <ul>
            {proposal.questions.map((q, n) => (
              <li key={n}>{q}</li>
            ))}
          </ul>
          <p>
            {documents.local
              ? "Resolve these questions while reviewing this entry."
              : "Clarify the Secretary instructions on the inbox item and queue it again, or resolve these questions while reviewing this entry."}
          </p>
        </div>
      )}
      {documents.local ? (
        <div className="analysis-controls">
          <div className="analysis-actions">
            <button
              className="secondary"
              type="button"
              disabled={disabled}
              onClick={() => void extract()}
            >
              {loading ? "Reading documents…" : "Read documents"}
            </button>
            {loading && (
              <button
                className="text-button"
                type="button"
                onClick={() => controller.current?.abort()}
              >
                Cancel reading
              </button>
            )}
          </div>
          <p className="quiet">
            Reading runs on this device. No documents are sent to an OCR provider.
          </p>
          <p role="status" aria-live="polite">
            {loading
              ? readingStage || "Preparing document reader…"
              : readingStage || `${findings.length} source-backed candidates`}
          </p>
        </div>
      ) : (
        <AnalysisControls
          itemId={item.id}
          hasDocuments={!!item.documents.length}
          busy={busy}
          onResult={receiveJob}
          onBusy={setLoading}
        />
      )}
      {agent && (
        <aside className="analysis-summary">
          <h3>Agent review</h3>
          <p>{agent.summary}</p>
          {!!agent.questions.length && (
            <>
              <h4>Questions to resolve</h4>
              <ul>
                {agent.questions.map((q, i) => (
                  <li key={i}>{q}</li>
                ))}
              </ul>
            </>
          )}
        </aside>
      )}
      {!!review.warnings.length && (
        <ul className="document-review-warnings">
          {review.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      {!!duplicates.length && (
        <div>
          <h3>Possible duplicates — inspect before continuing</h3>
          <ul>
            {duplicates.map((d) => {
              const record = revisionTarget(state, d.id, true);
              const label = record
                ? `${record.date} · ${record.payee} · $${record.amount}`
                : (data.inbox.find((i) => i.id === d.id)?.title ??
                  state.receipts.find((r) => r.id === d.id)?.name ??
                  d.id);
              return (
                <li key={`${d.evidence}:${d.id}`}>
                  <span title={d.id}>{label}</span>: {d.reason}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <div className="document-review-columns">
        <div>
          <h3 id={`${prefix}-findings`}>Findings and evidence · {findings.length}</h3>
          <p className="quiet">
            Choose a finding to copy its value into the transaction. Selected findings are marked;
            editing a field clears its selection.
          </p>
          <p>
            For business payouts, use gross receipts, processing fees and net deposit separately.
            Payroll withholding, deductions and renewal dates remain reference findings.
          </p>
          <div
            className="document-review-findings"
            role="region"
            aria-labelledby={`${prefix}-findings`}
            tabIndex={0}
          >
            {findings.map((c) => (
              <article key={`${c.id}:${c.field}`}>
                <strong>
                  {c.field}: {c.value}
                </strong>
                <p>{c.uncertainty}</p>
                {c.calculation && (
                  <div>
                    <strong>Calculated amount</strong>
                    <p>{c.calculation.explanation}</p>
                    <p>
                      {c.calculation.operation}:{" "}
                      {c.calculation.inputs.map((i) => `$${i.value}`).join(", ")} → ${c.value}
                    </p>
                    <ul>
                      {c.calculation.inputs.map((input, n) => (
                        <li key={n}>
                          {input.source.sourceName} · page {input.source.page}, line{" "}
                          {input.source.line}
                          <pre>{input.source.snippet}</pre>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <small>
                  {c.source.sourceName} · page {c.source.page}, line {c.source.line}
                </small>
                <pre>{c.source.snippet}</pre>
                {(["payee", "date", "amount", "net", "premium"].includes(c.field) ||
                  (businessIncome &&
                    (c.field === "gross" || (breakdown && c.field === "fees")))) && (
                  <button
                    className="secondary small"
                    type="button"
                    disabled={disabled || !!activeDraft?.transactionId}
                    aria-pressed={isSelected(c)}
                    onClick={() => choose(c)}
                  >
                    Use{" "}
                    {c.field === "gross"
                      ? "as gross receipts"
                      : c.field === "net" && breakdown
                        ? "net deposit"
                        : c.field === "net" || c.field === "premium"
                          ? "as amount"
                          : c.field}
                    {isSelected(c) && <span aria-hidden="true"> · Selected</span>}
                  </button>
                )}
              </article>
            ))}
          </div>
          <h3>Source text</h3>
          {review.sources.map((source, index) => (
            <details key={`${source.sourceId}:${index}`}>
              <summary>
                {source.sourceName} · {source.method}
              </summary>
              <pre>
                {source.text.replace(/\f/g, "\n\n[Page break]\n\n") ||
                  "No extracted text. Open the original document from the inbox."}
              </pre>
            </details>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            prepare();
          }}
        >
          <fieldset disabled={disabled}>
            <h3>Reviewed transaction</h3>
            {!!availableDrafts.length && (
              <Field label="Transaction draft">
                <select
                  value={activeDraftId}
                  onChange={(e) => {
                    const next = availableDrafts.find((d) => d.id === e.target.value);
                    if (!next) return;
                    loadDraft(next);
                  }}
                >
                  {!activeDraft && (
                    <option value={activeDraftId}>
                      {activeDraftId ? "Current draft is unavailable" : "Current unsaved review"}
                    </option>
                  )}
                  {availableDrafts.map((d, i) => (
                    <option key={d.id} value={d.id}>
                      {i + 1}. {d.proposal.payee || "New transaction"}
                      {d.proposal.amount ? ` · $${d.proposal.amount}` : ""}
                      {d.transactionId ? " · Saved" : d.proposal.revision ? " · Revision" : ""}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {incomingDrafts && (
              <p className="planning-note" role="status">
                New drafts arrived while you were reviewing. Your fields are unchanged. Select a
                transaction draft to load its details, or save your current fields as a separate
                draft.
              </p>
            )}
            {draftChanged && (
              <div className="planning-note" role="alert">
                <p>
                  This draft changed in the background. Your fields are unchanged. Load the latest
                  draft, choose another draft, or reopen this review before continuing.
                </p>
                {activeDraft && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => loadDraft(activeDraft)}
                  >
                    Load latest draft
                  </button>
                )}
              </div>
            )}
            {proposal?.revision && (
              <div className="planning-note">
                <strong>
                  {activeDraft?.transactionId
                    ? "Saved revision"
                    : "Revision to an existing transaction"}
                </strong>
                <p>{proposal.revision.reason}</p>
                {(() => {
                  const before = revisionBefore;
                  return before && !revisionBlocked ? (
                    <dl className="revision-comparison">
                      {(["payee", "date", "amount", "category", "memo"] as const)
                        .filter((field) => draft[field] !== before[field])
                        .map((field) => (
                          <div key={field}>
                            <dt>{field}</dt>
                            <dd>
                              <del>{before[field] || "Empty"}</del> →{" "}
                              <strong>{draft[field] || "Empty"}</strong>
                            </dd>
                          </div>
                        ))}
                    </dl>
                  ) : (
                    <p role="alert">
                      The original transaction changed or is no longer active. Select the current
                      record in the inbox item's instructions and request a fresh revision.
                    </p>
                  );
                })()}
                <p className="quiet">
                  {activeDraft?.transactionId
                    ? "The original was reversed and its replacement saved."
                    : "Saving reverses the original and adds its replacement atomically."}{" "}
                  The original account route, fees, allocation, recipient, and receipt remain.
                </p>
              </div>
            )}
            {activeDraft?.transactionId && (
              <div className="planning-note">
                <p>
                  The fields below show the saved transaction and are read-only. Choose an unsaved
                  draft to continue reviewing.
                </p>
                {state.voids.some((v) => v.targetId === activeDraft.transactionId) && (
                  <p>This saved transaction has since been voided or revised.</p>
                )}
                {!!retainedFields.length && (
                  <details>
                    <summary>Retained local fields (not saved)</summary>
                    <p>Your local review fields differ from the saved transaction.</p>
                    <dl>
                      {retainedFields.map((field) => (
                        <div key={field}>
                          <dt>{field}</dt>
                          <dd>{localDraft[field] || "Empty"}</dd>
                        </div>
                      ))}
                    </dl>
                  </details>
                )}
              </div>
            )}
            <fieldset disabled={!!activeDraft?.transactionId}>
              {matchingReviewRules(data.reviewRules, draft.payee, draft.kind).length > 0 && (
                <div className="planning-note">
                  <strong>Matching review rules</strong>
                  <p>Choose a rule to apply its payee and category suggestion.</p>
                  {matchingReviewRules(data.reviewRules, draft.payee, draft.kind).map((rule) => (
                    <button
                      key={rule.id}
                      className="secondary small"
                      type="button"
                      onClick={() => {
                        setDraft((d) => ({
                          ...d,
                          payee: rule.payee || d.payee,
                          category: categories.includes(rule.category) ? rule.category : d.category,
                        }));
                        setAcknowledged(false);
                        setSelected((c) => (rule.payee ? c.filter((c) => c.field !== "payee") : c));
                      }}
                    >
                      Apply “{rule.match}”
                      {rule.category && !categories.includes(rule.category)
                        ? " (category unavailable in this book)"
                        : ""}
                    </button>
                  ))}
                </div>
              )}
              <Field label="Entry type">
                <select
                  disabled={!!activeDraft?.proposal.revision}
                  value={draft.kind}
                  onChange={(e) => edit("kind", e.target.value as "expense" | "income")}
                >
                  <option value="expense">Expense</option>
                  <option value="income">Income</option>
                </select>
              </Field>
              <Field label="Book">
                <select
                  required
                  disabled={!!activeDraft?.proposal.revision}
                  value={draft.bookId}
                  onChange={(e) => edit("bookId", e.target.value)}
                >
                  <option value="">Choose a book</option>
                  {state.books.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Person (optional)">
                <select
                  disabled={!!activeDraft?.proposal.revision}
                  value={draft.personId}
                  onChange={(e) => edit("personId", e.target.value)}
                >
                  <option value="">Choose a person</option>
                  <option value="household">Household</option>
                  {data.people
                    .filter((p) => !p.archived || p.id === draft.personId)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </Field>
              <SuggestedField
                label={draft.kind === "income" ? "Payer" : "Payee"}
                value={draft.payee}
                change={(value) => edit("payee", value)}
                choices={payees}
                choiceLabel={`Use a saved ${draft.kind === "income" ? "payer" : "payee"}`}
              />
              <div className="two-col">
                <Field label="Transaction date">
                  <input
                    required
                    type="date"
                    value={draft.date}
                    onChange={(e) => edit("date", e.target.value)}
                  />
                </Field>
                <Field label={breakdown ? "Gross receipts (USD)" : "Positive amount (USD)"}>
                  <input
                    required
                    inputMode="decimal"
                    value={draft.amount}
                    onChange={(e) => edit("amount", e.target.value)}
                  />
                </Field>
              </div>
              {businessIncome && !activeDraft?.transactionId && (
                <label>
                  <input
                    type="checkbox"
                    checked={breakdown}
                    onChange={(e) => {
                      setDraft((d) => ({
                        ...d,
                        fees: e.target.checked ? "" : undefined,
                        net: e.target.checked ? "" : undefined,
                      }));
                      setSelected((c) =>
                        c.filter((c) => !["amount", "gross", "fees", "net"].includes(c.field)),
                      );
                      setAcknowledged(false);
                    }}
                  />{" "}
                  Review gross, fees and net separately
                </label>
              )}
              {breakdown && (
                <div className="two-col">
                  <Field label="Processing fees (USD)">
                    <input
                      required
                      inputMode="decimal"
                      value={draft.fees}
                      onChange={(e) => edit("fees", e.target.value)}
                    />
                  </Field>
                  <Field
                    label="Net deposit (USD)"
                    hint="Gross receipts minus fees must equal this deposit."
                  >
                    <input
                      required
                      inputMode="decimal"
                      value={draft.net}
                      onChange={(e) => edit("net", e.target.value)}
                    />
                  </Field>
                </div>
              )}
              <Field label="Category">
                <select
                  required
                  value={draft.category}
                  onChange={(e) => edit("category", e.target.value)}
                >
                  <option value="">Choose a category</option>
                  {categories.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
              <Field label="Entry memo">
                <textarea
                  maxLength={500}
                  value={draft.memo}
                  onChange={(e) => edit("memo", e.target.value)}
                />
              </Field>
              <p>Original notes and document references stay with the proposal and inbox item.</p>
              <label className="document-review-ack">
                <input
                  type="checkbox"
                  checked={acknowledged}
                  onChange={(e) => setAcknowledged(e.target.checked)}
                />
                I checked the fields against the sources and reviewed possible duplicates.
              </label>
              {error && <p role="alert">{error}</p>}
              {saveNotice && <p role="status">{saveNotice}</p>}
            </fieldset>
            <div className="document-review-draft-actions">
              {!activeDraft?.transactionId && (
                <button
                  className="text-button"
                  type="button"
                  disabled={disabled || draftChanged}
                  onClick={() => {
                    if (activeDraft) loadDraft(activeDraft);
                    else {
                      setDraft(transactionFields(intakeDraft(item, state)));
                      setSelected([]);
                      setAcknowledged(false);
                      setError("");
                    }
                  }}
                >
                  Reset reviewed fields
                </button>
              )}
              {onSaveDraft && (
                <button
                  className="secondary"
                  type="button"
                  disabled={disabled || !!activeDraft?.transactionId || draftChanged}
                  onClick={() => void saveDraft()}
                >
                  Save draft for later
                </button>
              )}
              <button
                className="primary"
                type="submit"
                disabled={
                  disabled ||
                  !acknowledged ||
                  !!activeDraft?.transactionId ||
                  revisionBlocked ||
                  draftChanged ||
                  incomingDrafts
                }
              >
                {activeDraft?.transactionId
                  ? "Already saved"
                  : proposal?.revision
                    ? "Apply reviewed revision"
                    : "Prepare reviewed entry"}
              </button>
            </div>
          </fieldset>
        </form>
      </div>
    </section>
  );
}

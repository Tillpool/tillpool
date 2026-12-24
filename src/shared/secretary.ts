import { readSecretaryMessage } from "./secretary-messages.js";
import type { InboxApproval } from "./inbox-approval.js";
import type { PermissionAgentResult } from "./secretary-permissions.js";
import type { State } from "./domain.js";
import {
  categoryNames,
  workspaceData,
  intakeTransactionIds,
  type IntakeItem,
  type IntakeReply,
} from "./workspace.js";
import { documentDrafts, revisionTarget, type RevisionTarget } from "./document-transactions.js";
import {
  reviewDocuments,
  replyEvidenceMatches,
  matchingReviewRules,
  type DocumentProposal,
  type DocumentReview,
  type ReviewCandidate,
  type ExtractedDocument,
} from "./document-review.js";
import { check, id, integer, object, text, validDate } from "./validation.js";
import { parseMoney } from "./money.js";
import { validateIncomeBreakdown } from "./income-breakdown.js";
import type { AgentModelSelection } from "./analysis.js";
import type { SecretaryTaskReport } from "./secretary-tasks.js";

export interface SecretarySettings {
  enabled: boolean;
  mode: "off" | "continuous" | "window" | "daily";
  timeZone: string;
  start: string;
  end: string;
  days: number[];
  useAgent: boolean;
  learnTemplates: boolean;
}
export const defaultSecretarySettings = (): SecretarySettings => ({
  enabled: false,
  mode: "off",
  timeZone: "UTC",
  start: "09:00",
  end: "17:00",
  days: [1, 2, 3, 4, 5],
  useAgent: true,
  learnTemplates: true,
});
export interface SecretaryTemplateEntry {
  anchors: string[];
  kind: "expense" | "income";
  bookId: string;
  personId: string;
  category: string;
  selectors: { field: "payee" | "date" | "amount"; prefix: string }[];
  allSources?: boolean;
  repeatPrefix?: string;
}
export interface SecretaryTemplate extends SecretaryTemplateEntry {
  id: string;
  name: string;
  enabled: boolean;
  additionalEntries?: SecretaryTemplateEntry[];
}
export interface SecretaryTransaction {
  draftId?: string;
  questions?: string[];
  kind: "expense" | "income";
  bookId: string;
  personId: string;
  category: string;
  memo: string;
  targetId: string;
  payeeCandidate: number | null;
  dateCandidate: number | null;
  amountCandidate: number | null;
  feesCandidate?: number | null;
  netCandidate?: number | null;
}
export interface SecretaryDecision {
  feedbackWarning?: string;
  message?: import("./secretary-messages.js").SecretaryMessageDraft;
  action: "prepare" | "skip" | "trash";
  reason: string;
  kind: "expense" | "income";
  bookId: string;
  personId: string;
  category: string;
  template?: SecretaryTemplate;
  transactions: SecretaryTransaction[];
}
export type SecretaryDraftSummary = Pick<
  DocumentProposal,
  | "draftId"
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
  | "questions"
>;
export function secretaryDraftSummary(proposal: DocumentProposal): SecretaryDraftSummary {
  const {
    draftId,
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
    questions,
  } = proposal;
  return {
    draftId,
    kind,
    bookId,
    personId,
    payee,
    date,
    amount,
    ...(fees !== undefined ? { fees, net } : {}),
    category,
    memo,
    ...(questions?.length ? { questions } : {}),
  };
}
/** Only source-linked unfinished plans can continue alongside their completed entries. */
export function secretaryCanProcess(item: IntakeItem): boolean {
  const links = intakeTransactionIds(item);
  return (
    !links.length ||
    !!item.instructions?.targetIds.length ||
    (!!(item.instructions?.expenseAccountId || item.instructions?.incomeAccountId) &&
      links.every((id) => documentDrafts(item).some((d) => d.transactionId === id)) &&
      documentDrafts(item).some((d) => !d.transactionId) &&
      documentDrafts(item)
        .filter((d) => !d.transactionId)
        .every(
          (d) =>
            d.proposal.originalNotes === item.text &&
            JSON.stringify(d.proposal.documentIds) ===
              JSON.stringify(item.documents.map((doc) => doc.id)),
        ))
  );
}
export interface SecretaryAgentContext {
  replies?: IntakeReply[];
  pendingDrafts?: SecretaryDraftSummary[];
  completedDrafts?: (SecretaryDraftSummary & { transactionId: string })[];
  books: { id: string; name: string; incomeCategories: string[]; expenseCategories: string[] }[];
  people: { id: string; name: string }[];
  prefill: DocumentProposal;
  instructions?: string;
  revisionMode?: "suggest" | "apply";
  expenseAccountId?: string;
  expenseApproval?: "manual" | "auto";
  incomeAccountId?: string;
  incomeApproval?: "manual" | "auto";
  incomeRecipientId?: string;
  incomeFeesAllowed?: boolean;
  revisionTargets?: Omit<RevisionTarget, "expectedRecord">[];
}
/** Only whole, explicit notes-only requests qualify; attachment text never controls this shortcut. */
export function secretaryNoteAction(
  item: IntakeItem,
): { action: "trash"; reason: string } | undefined {
  if (
    item.documents.length ||
    item.replies?.length ||
    intakeTransactionIds(item).length ||
    item.instructions?.text.trim() ||
    item.instructions?.targetIds.length ||
    item.status !== "new"
  )
    return;
  const note = item.text.trim().replace(/\s+/g, " ");
  if (
    /^(?:please )?(?:trash|discard) this(?: (?:test |dummy |sample )?(?:document|note|item))?[.!]?$/i.test(
      note,
    ) ||
    /^(?:please )?(?:put|move|send) this(?: (?:test |dummy |sample )?(?:document|note|item))? (?:in|into|to) (?:the )?trash[.!]?$/i.test(
      note,
    ) ||
    /^this is a (?:test|dummy|sample) (?:document|note|item)(?: that)? should be (?:put|moved|sent) (?:in|into|to) (?:the )?trash[.!]?$/i.test(
      note,
    )
  )
    return {
      action: "trash",
      reason:
        "The household's inbox note explicitly asks to move this item to Trash. Originals are retained and the item can be restored.",
    };
}
/** Templates cannot interpret household requests; leave these to the agent/human review. */
export function secretaryNotesNeedReview(item: IntakeItem): boolean {
  return (
    !!item.replies?.length ||
    !!item.instructions?.text.trim() ||
    !!item.instructions?.targetIds.length ||
    !!secretaryNoteAction({ ...item, documents: [] }) ||
    /(?:^|\n)\s*(?:please\s+)?(?:trash|discard|keep|retain|skip|file|classify|categorize|leave|put|move|send|check|review)\b/i.test(
      item.text,
    )
  );
}
export function validateSecretaryDecision(value: unknown): SecretaryDecision {
  const v = object(value);
  check(["prepare", "skip", "trash"].includes(String(v.action)), "Invalid Secretary action.");
  check(v.kind === "expense" || v.kind === "income", "Invalid Secretary entry type.");
  check(
    Array.isArray(v.transactions) && v.transactions.length <= 20,
    "Prepare at most 20 transactions per Secretary pass.",
  );
  const transactions = v.transactions.map((raw) => {
    const t = object(raw);
    check(t.kind === "expense" || t.kind === "income", "Invalid transaction draft type.");
    const candidate = (key: string) => (t[key] === null ? null : integer(t[key], 0, 199));
    check(
      t.questions === undefined || (Array.isArray(t.questions) && t.questions.length <= 5),
      "Keep at most five questions per transaction.",
    );
    return {
      ...(t.draftId ? { draftId: text(t.draftId, "Existing draft", 100) } : {}),
      ...(Array.isArray(t.questions) && t.questions.length
        ? { questions: t.questions.map((q) => text(q, "Transaction question", 500)) }
        : {}),
      kind: t.kind as "expense" | "income",
      bookId: text(t.bookId, "Draft book", 100, true),
      personId: text(t.personId, "Draft person", 100, true),
      category: text(t.category, "Draft category", 140, true),
      memo: text(t.memo, "Draft memo", 500, true),
      targetId: text(t.targetId, "Revision target", 100, true),
      payeeCandidate: candidate("payeeCandidate"),
      dateCandidate: candidate("dateCandidate"),
      amountCandidate: candidate("amountCandidate"),
      ...(t.feesCandidate !== undefined ? { feesCandidate: candidate("feesCandidate") } : {}),
      ...(t.netCandidate !== undefined ? { netCandidate: candidate("netCandidate") } : {}),
    };
  });
  const targets = transactions.map((t) => t.targetId).filter(Boolean);
  check(
    new Set(targets).size === targets.length,
    "Propose only one revision per existing transaction.",
  );
  check(
    v.action === "prepare" || !transactions.length,
    "Skip and trash decisions cannot contain transaction drafts.",
  );
  return {
    action: v.action as SecretaryDecision["action"],
    ...readSecretaryMessage(v.message),
    reason: text(v.reason, "Secretary explanation", 1500),
    kind: v.kind,
    bookId: text(v.bookId, "Book", 100, true),
    personId: text(v.personId, "Person", 100, true),
    category: text(v.category, "Category", 140, true),
    ...(v.template ? { template: validateSecretaryTemplate(v.template) } : {}),
    transactions,
  };
}
export interface SecretaryAdmission {
  key: string;
  estimatedMs: number;
  sampleCount: number;
}
export interface SecretaryReport {
  feedbackWarning?: string;
  message?: import("./secretary-messages.js").SecretaryMessageDraft;
  messageId?: string;
  feedbackError?: string;
  id: string;
  itemId: string;
  title: string;
  fingerprint: string;
  startedAt: string;
  finishedAt?: string;
  outcome:
    | "running"
    | "prepared"
    | "filed"
    | "revised"
    | "skipped"
    | "trashed"
    | "failed"
    | "interrupted";
  method: "notes" | "reader" | "template" | "agent";
  summary: string;
  warnings: string[];
  templateId?: string;
  runner?: string;
  modelSelection?: AgentModelSelection;
  readingJobId?: string;
  agentJobId?: string;
  drafts?: DocumentProposal[];
  filingApproval?: PermissionAgentResult<InboxApproval>;
  entries?: {
    draftId: string;
    result: "prepared" | "filed" | "needs-review";
    reason: string;
    transactionId?: string;
  }[];
  revisions?: {
    targetId: string;
    transactionId: string;
    before: RevisionTarget;
    after: DocumentProposal;
  }[];
  review?: DocumentReview;
  admission?: SecretaryAdmission;
}
export interface SecretaryStatus {
  queuedTasks?: import("./secretary-queue.js").SecretaryQueuedTask[];
  instructionReports?: SecretaryTaskReport[];
  activeTaskId?: string;
  workspaceRevision: number;
  settings: SecretarySettings;
  revision: number;
  session?: { until?: string };
  paused?: boolean;
  phase: string;
  activeItemId?: string;
  pending: number;
  reports: SecretaryReport[];
  templates: SecretaryTemplate[];
}
export function validateSecretarySettings(value: unknown): SecretarySettings {
  const v = object(value);
  check(typeof v.enabled === "boolean", "Invalid Secretary toggle.");
  check(
    ["off", "continuous", "window", "daily"].includes(String(v.mode)),
    "Choose a Secretary operating mode.",
  );
  const timeZone = text(v.timeZone, "Time zone", 100);
  try {
    new Intl.DateTimeFormat("en", { timeZone }).format();
  } catch {
    check(false, "Choose a valid IANA time zone, such as America/Chicago.");
  }
  for (const k of ["start", "end"])
    check(
      typeof v[k] === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v[k] as string),
      "Choose valid start and end times.",
    );
  check(
    v.mode !== "window" || v.start !== v.end,
    "A daily window must have different start and end times.",
  );
  check(
    Array.isArray(v.days) &&
      v.days.length > 0 &&
      v.days.length <= 7 &&
      new Set(v.days).size === v.days.length,
    "Choose at least one day, without duplicates.",
  );
  const days = v.days.map((d) => integer(d, 0, 6)).sort();
  check(
    typeof v.useAgent === "boolean" && typeof v.learnTemplates === "boolean",
    "Choose the agent and template options.",
  );
  return {
    enabled: v.enabled,
    mode: v.mode as SecretarySettings["mode"],
    timeZone,
    start: v.start as string,
    end: v.end as string,
    days,
    useAgent: v.useAgent,
    learnTemplates: v.learnTemplates,
  };
}
export function secretaryClock(now: Date, timeZone: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const date = `${p.year}-${p.month}-${p.day}`,
    minutes = Number(p.hour) * 60 + Number(p.minute);
  return { date, minutes, day: new Date(`${date}T12:00:00Z`).getUTCDay() };
}
const minute = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
/** End is exclusive; overnight windows belong to the day on which they start. */
export function secretaryWindow(
  settings: SecretarySettings,
  now: Date,
): { allowed: boolean; remainingMs: number; session: string } {
  const clock = secretaryClock(now, settings.timeZone),
    start = minute(settings.start),
    end = minute(settings.end);
  if (!settings.enabled || settings.mode === "off")
    return { allowed: false, remainingMs: 0, session: "" };
  if (settings.mode === "continuous")
    return { allowed: true, remainingMs: Infinity, session: "continuous" };
  if (settings.mode === "daily")
    return {
      allowed: settings.days.includes(clock.day) && clock.minutes >= start,
      remainingMs: Infinity,
      session: clock.date,
    };
  const overnight = end < start,
    early = overnight && clock.minutes < end,
    day = early ? (clock.day + 6) % 7 : clock.day;
  const allowed =
    settings.days.includes(day) &&
    (overnight ? clock.minutes >= start || early : clock.minutes >= start && clock.minutes < end);
  return {
    allowed,
    remainingMs: allowed
      ? ((end - clock.minutes + 1440) % 1440) * 60000 - now.getSeconds() * 1000
      : 0,
    session: clock.date,
  };
}
function validateTemplateEntry(value: unknown): SecretaryTemplateEntry {
  const v = object(value);
  check(
    v.allSources === undefined || typeof v.allSources === "boolean",
    "Invalid template source mode.",
  );
  check(v.kind === "expense" || v.kind === "income", "Choose an expense or income template.");
  check(
    Array.isArray(v.anchors) && v.anchors.length >= 2 && v.anchors.length <= 8,
    "Use two to eight template anchors.",
  );
  const anchors = v.anchors.map((a) => text(a, "Template anchor", 120).trim());
  check(
    anchors.every((a) => a.length >= 4) &&
      new Set(anchors.map((a) => a.toLowerCase())).size === anchors.length &&
      anchors.join("").length >= 16,
    "Template anchors must be distinct and specific.",
  );
  check(
    Array.isArray(v.selectors) && v.selectors.length === 3,
    "Templates need payee, date and amount selectors.",
  );
  const selectors = v.selectors.map((s) => {
    const r = object(s);
    check(["payee", "date", "amount"].includes(String(r.field)), "Invalid template field.");
    return {
      field: r.field as "payee" | "date" | "amount",
      prefix: text(r.prefix, "Literal field prefix", 100).trim(),
    };
  });
  check(new Set(selectors.map((s) => s.field)).size === 3, "Use one selector for each field.");
  return {
    anchors,
    kind: v.kind,
    bookId: id(v.bookId),
    personId: text(v.personId, "Template person", 100, true),
    category: text(v.category, "Template category", 140),
    selectors,
    ...(v.allSources !== undefined ? { allSources: v.allSources === true } : {}),
    ...(v.repeatPrefix
      ? { repeatPrefix: text(v.repeatPrefix, "Transaction block prefix", 100).trim() }
      : {}),
  };
}
export function validateSecretaryTemplate(value: unknown): SecretaryTemplate {
  const v = object(value);
  check(typeof v.enabled === "boolean", "Invalid template status.");
  check(
    v.allSources === undefined || typeof v.allSources === "boolean",
    "Invalid template source mode.",
  );
  if (v.additionalEntries !== undefined)
    check(
      Array.isArray(v.additionalEntries) && v.additionalEntries.length <= 19,
      "Templates support at most 20 transaction layouts.",
    );
  return {
    ...validateTemplateEntry(v),
    id: id(v.id),
    name: text(v.name, "Template name", 140),
    enabled: v.enabled,
    ...(Array.isArray(v.additionalEntries)
      ? { additionalEntries: v.additionalEntries.map(validateTemplateEntry) }
      : {}),
  };
}
export const secretaryTemplateEntries = (template: SecretaryTemplate): SecretaryTemplateEntry[] => [
  template,
  ...(template.additionalEntries ?? []),
];
export function draftScope(state: State, kind: "income" | "expense", bookId: string) {
  return categoryNames(
    state,
    kind === "expense"
      ? bookId === "household"
        ? "personal-expense"
        : "business-expense"
      : bookId === "household"
        ? "household-income"
        : "business-income",
  );
}
export function intakeDraft(
  item: IntakeItem,
  state: State,
  review = reviewDocuments(item, [], state),
): DocumentProposal {
  const saved = documentDrafts(item).find((d) => !d.transactionId)?.proposal;
  if (saved && saved.originalNotes === item.text) return structuredClone(saved);
  const kind = item.kind === "income" || item.kind === "employment" ? "income" : "expense";
  const proposal: DocumentProposal = {
    kind,
    bookId: item.bookId || "household",
    personId: item.personId,
    payee: "",
    date: "",
    amount: "",
    category: "",
    memo: item.text.slice(0, 500),
    sourceItemId: item.id,
    documentIds: item.documents.map((d) => d.id),
    originalNotes: item.text,
    reviewedCandidates: [],
  };
  for (const field of ["payee", "date", "amount"] as const) {
    const candidates = review.candidates.filter(
      (c) =>
        c.field === field ||
        (field === "amount" &&
          ((kind === "income" && c.field === "net") ||
            (item.kind === "insurance" && c.field === "premium"))),
    );
    if (new Set(candidates.map((c) => c.value)).size === 1) {
      proposal[field] = candidates[0]!.value;
      proposal.reviewedCandidates.push(
        candidates[0]!.field === field ? candidates[0]! : { ...candidates[0]!, field },
      );
    }
  }
  if (
    kind === "income" &&
    proposal.bookId !== "household" &&
    review.candidates.some((c) => c.field === "fees")
  ) {
    proposal.fees = "";
    proposal.net = "";
    for (const [field, target] of [
      ["gross", "amount"],
      ["fees", "fees"],
      ["net", "net"],
    ] as const) {
      const choices = review.candidates.filter((c) => c.field === field);
      if (new Set(choices.map((c) => c.value)).size === 1) {
        proposal[target] = choices[0]!.value;
        proposal.reviewedCandidates = proposal.reviewedCandidates.filter((c) => c.field !== target);
        proposal.reviewedCandidates.push({ ...choices[0]!, field: target });
      } else if (target === "amount") proposal.amount = "";
    }
  }
  const rules = matchingReviewRules(workspaceData(state).reviewRules, proposal.payee, kind);
  if (rules.length === 1) {
    const rule = rules[0]!;
    if (rule.payee) proposal.payee = rule.payee;
    if (draftScope(state, kind, proposal.bookId).includes(rule.category))
      proposal.category = rule.category;
  }
  return proposal;
}
/** Each financial value is tied to one validated agent finding, never pooled across transactions. */
export function secretaryTransactionDrafts(
  transactions: SecretaryTransaction[],
  candidates: ReviewCandidate[],
  item: IntakeItem,
  state: State,
  reason: string,
): DocumentProposal[] {
  const used = new Set<string>();
  const draftIds = new Set<string>();
  return transactions.map((transaction, index) => {
    const target = transaction.targetId ? revisionTarget(state, transaction.targetId) : undefined;
    check(
      !transaction.targetId ||
        (target && item.instructions?.targetIds.includes(transaction.targetId)),
      "The agent proposed revising a transaction that was not explicitly selected.",
    );
    if (transaction.draftId)
      check(
        documentDrafts(item).some((d) => d.id === transaction.draftId && !d.transactionId),
        "Continue only an unfinished draft from this item.",
      );
    if (
      intakeTransactionIds(item).length &&
      !transaction.targetId &&
      !item.instructions?.targetIds.length
    )
      check(
        transaction.draftId,
        "A partial document can continue only its identified remaining drafts; saved transactions cannot be recreated.",
      );
    const draft: DocumentProposal = {
      draftId: transaction.draftId || `transaction-${index + 1}`,
      ...(transaction.questions?.length ? { questions: [...transaction.questions] } : {}),
      kind: transaction.kind,
      bookId: transaction.bookId,
      personId: transaction.personId,
      payee: target?.payee ?? "",
      date: target?.date ?? "",
      amount: target?.amount ?? "",
      category: transaction.category || target?.category || "",
      memo: transaction.memo || target?.memo || "",
      sourceItemId: item.id,
      documentIds: item.documents.map((d) => d.id),
      originalNotes: item.text,
      reviewedCandidates: [],
      ...(target
        ? {
            revision: {
              targetId: target.id,
              expectedRecord: target.expectedRecord,
              reason: reason.slice(0, 450),
            },
          }
        : {}),
    };
    check(!draftIds.has(draft.draftId!), "Propose only one update per unfinished draft.");
    draftIds.add(draft.draftId!);
    if (target)
      check(
        target.kind === draft.kind &&
          target.bookId === draft.bookId &&
          target.personId === draft.personId,
        "Revisions must preserve transaction type, book and recipient.",
      );
    for (const field of ["payee", "date", "amount"] as const) {
      const position = transaction[`${field}Candidate`];
      if (position === null) continue;
      const candidate = candidates[position];
      check(
        candidate &&
          (candidate.field === field ||
            (field === "amount" &&
              candidate.field === "net" &&
              draft.bookId === "household" &&
              draft.kind === "income") ||
            (field === "amount" &&
              candidate.field === "gross" &&
              draft.kind === "income" &&
              draft.bookId !== "household")),
        "A transaction references an unavailable or incompatible source finding.",
      );
      draft[field] = candidate.value;
      draft.reviewedCandidates.push(
        candidate.field === field ? candidate : { ...candidate, field },
      );
      check(
        replyEvidenceMatches(item, draft.draftId, candidate),
        "A household reply may supply financial evidence only for its named entry.",
      );
    }
    if (
      transaction.feesCandidate != null ||
      transaction.netCandidate != null ||
      (transaction.amountCandidate !== null &&
        candidates[transaction.amountCandidate]?.field === "gross" &&
        draft.kind === "income" &&
        draft.bookId !== "household" &&
        !target) ||
      (transaction.draftId &&
        documentDrafts(item).some(
          (d) => d.id === transaction.draftId && !d.transactionId && d.proposal.fees !== undefined,
        ))
    ) {
      check(
        draft.kind === "income" && draft.bookId !== "household" && !target,
        "Fee findings belong only to new business income.",
      );
      draft.fees = "";
      draft.net = "";
      for (const field of ["fees", "net"] as const) {
        const position = transaction[`${field}Candidate`];
        if (position == null) continue;
        const candidate = candidates[position];
        check(
          candidate?.field === field,
          "A payout references an unavailable or incompatible fee/deposit finding.",
        );
        check(
          replyEvidenceMatches(item, draft.draftId, candidate),
          "A household reply may supply financial evidence only for its named entry.",
        );
        draft[field] = candidate.value;
        draft.reviewedCandidates.push(candidate);
      }
      try {
        validateIncomeBreakdown(draft);
      } catch (error) {
        draft.questions = [
          ...(draft.questions ?? []).slice(0, 4),
          error instanceof Error
            ? error.message
            : "Confirm gross, processing fees and net deposit.",
        ];
      }
    }
    const signature = JSON.stringify([
      transaction.targetId,
      ...["payee", "date", "amount"].map((field) => {
        const position = transaction[`${field}Candidate` as keyof SecretaryTransaction];
        const candidate = typeof position === "number" ? candidates[position] : undefined;
        return candidate
          ? [
              candidate.value,
              candidate.source.sourceId,
              candidate.source.page,
              candidate.source.line,
              candidate.source.snippet,
            ]
          : null;
      }),
    ]);
    check(
      !used.has(signature),
      "Multiple drafts reuse the same transaction evidence. Review possible duplicates.",
    );
    used.add(signature);
    if (target)
      check(
        ["payee", "date", "amount", "category", "memo"].some(
          (field) =>
            draft[field as keyof DocumentProposal] !== target[field as keyof RevisionTarget],
        ),
        "The proposed revision does not change the selected transaction.",
      );
    return draft;
  });
}
export function completeSecretaryDraft(state: State, draft: DocumentProposal): boolean {
  try {
    validateIncomeBreakdown(draft);
    validDate(draft.date);
    return (
      parseMoney(draft.amount) > 0n &&
      !!draft.payee.trim() &&
      state.books.some((b) => b.id === draft.bookId) &&
      draftScope(state, draft.kind, draft.bookId).includes(draft.category) &&
      (!draft.personId ||
        draft.personId === "household" ||
        workspaceData(state).people.some((p) => p.id === draft.personId && !p.archived)) &&
      !(
        draft.kind === "income" &&
        draft.category === "Take-home pay" &&
        (!draft.personId || draft.personId === "household")
      )
    );
  } catch {
    return false;
  }
}
export function applySecretaryTemplateBatch(
  template: SecretaryTemplate,
  sources: ExtractedDocument[],
  item: IntakeItem,
  _state: State,
): DocumentProposal[] | undefined {
  if (!template.enabled) return;
  const drafts: DocumentProposal[] = [];
  const usedSources = new Set<string>();
  const preambleEvidence = new Set<string>();
  const evidenceLine = (sourceId: string, page: number, line: number) =>
    JSON.stringify([sourceId, page, line]);
  for (const entry of secretaryTemplateEntries(template)) {
    const matching = sources.filter((s) =>
      entry.anchors.every((a) => s.text.toLowerCase().includes(a.toLowerCase())),
    );
    if (!matching.length || (!entry.allSources && matching.length !== 1)) return;
    for (const source of matching) {
      usedSources.add(source.sourceId);
      const lines = source.text
        .split("\f")
        .flatMap((page, p) =>
          page.split(/\r?\n/).map((line, l) => ({ line, page: p + 1, number: l + 1 })),
        );
      const starts = entry.repeatPrefix
        ? lines.flatMap((line, i) =>
            line.line.trimStart().toLowerCase().startsWith(entry.repeatPrefix!.toLowerCase())
              ? [i]
              : [],
          )
        : [0];
      if (!starts.length || starts.length > 20) return;
      if (starts[0]! > 0) {
        const financialLines = new Set(
          reviewDocuments({ ...item, text: "" }, [source]).candidates.map((c) =>
            evidenceLine(c.source.sourceId, c.source.page, c.source.line),
          ),
        );
        for (const line of lines.slice(0, starts[0])) {
          const key = evidenceLine(source.sourceId, line.page, line.number);
          if (
            financialLines.has(key) ||
            entry.selectors.some((s) =>
              line.line.trimStart().toLowerCase().startsWith(s.prefix.toLowerCase()),
            )
          )
            preambleEvidence.add(key);
        }
      }
      for (const [blockIndex, start] of starts.entries()) {
        const block = lines.slice(start, starts[blockIndex + 1] ?? lines.length);
        const candidates: ReviewCandidate[] = [];
        for (const selector of entry.selectors) {
          const found = block.filter(({ line }) =>
            line.trimStart().toLowerCase().startsWith(selector.prefix.toLowerCase()),
          );
          if (found.length !== 1) return;
          const line = found[0]!;
          let value = line.line.trimStart().slice(selector.prefix.length).trim();
          try {
            if (selector.field === "date") validDate(value);
            else if (selector.field === "amount") {
              check(
                !/\b(EUR|GBP|CAD|AUD|JPY|CR)\b|[€£¥()−-]/i.test(value),
                "Unclear currency or sign.",
              );
              value = value.replace(/^USD\s*/i, "").replace(/^\$\s*/, "");
              check(
                /^(?:\d{1,12}|\d{1,3}(?:,\d{3}){1,3})\.\d{2}$/.test(value),
                "Unclear amount formatting.",
              );
              value = value.replaceAll(",", "");
              check(/^\d{1,12}\.\d{2}$/.test(value) && parseMoney(value) > 0n, "Unclear amount.");
            } else check(value.length > 0 && value.length <= 140, "Unclear payee.");
          } catch {
            return;
          }
          if (
            selector.field === "payee" &&
            !entry.anchors.some(
              (anchor) =>
                anchor.toLowerCase().includes(value.toLowerCase()) ||
                (anchor.length >= 8 && value.toLowerCase().includes(anchor.toLowerCase())),
            )
          )
            return;
          candidates.push({
            id: `template-${drafts.length + 1}-${selector.field}`,
            field: selector.field,
            value,
            source: {
              sourceId: source.sourceId,
              sourceName: source.sourceName,
              page: line.page,
              line: line.number,
              snippet: line.line,
            },
            uncertainty: `Template ${template.name}; verify against the original.`,
          });
        }
        const byField = (field: "payee" | "date" | "amount") =>
          candidates.find((c) => c.field === field)?.value ?? "";
        drafts.push({
          draftId: `transaction-${drafts.length + 1}`,
          kind: entry.kind,
          bookId: entry.bookId,
          personId: item.personId || entry.personId,
          payee: byField("payee"),
          date: byField("date"),
          amount: byField("amount"),
          category: entry.category,
          memo: item.text.slice(0, 500),
          sourceItemId: item.id,
          documentIds: item.documents.map((d) => d.id),
          originalNotes: item.text,
          reviewedCandidates: candidates,
        });
        if (drafts.length > 20) return;
      }
    }
  }
  const signatures = drafts.map((d) =>
    JSON.stringify(
      [...d.reviewedCandidates]
        .sort((a, b) => a.field.localeCompare(b.field))
        .map((c) => [c.field, c.source.sourceId, c.source.page, c.source.line]),
    ),
  );
  if (new Set(signatures).size !== signatures.length) return;
  const consumed = new Set(
    drafts.flatMap((d) =>
      d.reviewedCandidates.map((c) =>
        evidenceLine(c.source.sourceId, c.source.page, c.source.line),
      ),
    ),
  );
  if ([...preambleEvidence].some((line) => !consumed.has(line))) return;
  if (
    sources.some(
      (s) => s.text.trim() && s.sourceId !== `notes:${item.id}` && !usedSources.has(s.sourceId),
    )
  )
    return;
  if (
    !usedSources.has(`notes:${item.id}`) &&
    reviewDocuments(item, []).candidates.some((c) =>
      ["amount", "date", "payee", "net"].includes(c.field),
    )
  )
    return;
  return drafts;
}

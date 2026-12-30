import type { AmountCalculation } from "./agent-evidence.js";
import type { ExtractedDocument } from "./document-text.js";
import type { IntakeItem } from "./workspace.js";
import { check } from "./validation.js";

export const inboxTextLength = (item: IntakeItem) =>
  item.text.length + (item.replies ?? []).reduce((total, reply) => total + reply.text.length, 0);

export function replyEvidenceMatches(
  item: IntakeItem,
  draftId: string | undefined,
  candidate: ReviewCandidate,
): boolean {
  return [
    candidate.source,
    ...(candidate.calculation?.inputs.map((input) => input.source) ?? []),
  ].every((source) => {
    if (!source.sourceId.startsWith("reply:")) return true;
    const reply = item.replies?.find((r) => source.sourceId === `reply:${r.id}`);
    return !!reply && (!reply.draftId || reply.draftId === draftId);
  });
}

export type ReviewField =
  | "payee"
  | "date"
  | "amount"
  | "gross"
  | "fees"
  | "withholding"
  | "deductions"
  | "net"
  | "premium"
  | "renewal";

export interface SourcePointer {
  sourceId: string;
  sourceName: string;
  page: number;
  line: number;
  snippet: string;
}

export interface ReviewCandidate {
  id: string;
  field: ReviewField;
  value: string;
  source: SourcePointer;
  uncertainty: string;
  calculation?: AmountCalculation;
}

export interface DuplicateHint {
  id: string;
  reason: string;
  evidence: "same-source" | "similar-fields";
}

export interface DocumentReview {
  sources: ExtractedDocument[];
  candidates: ReviewCandidate[];
  warnings: string[];
  duplicates: DuplicateHint[];
  context: string;
}

/** A draft only. The caller must display its normal entry form and validate before posting. */
export interface DocumentProposal {
  draftId?: string;
  questions?: string[];
  revision?: { targetId: string; expectedRecord: string; reason: string };
  kind: "expense" | "income";
  bookId: string;
  personId: string;
  payee: string;
  date: string;
  amount: string;
  fees?: string;
  net?: string;
  category: string;
  memo: string;
  sourceItemId: string;
  documentIds: string[];
  originalNotes: string;
  reviewedCandidates: ReviewCandidate[];
}

/** Literal, case-insensitive matching; never evaluate user regex or code. Parent owns persistence. */
export interface DocumentReviewRule {
  id: string;
  enabled: boolean;
  match: string;
  kind: "expense" | "income" | "any";
  payee: string;
  category: string;
}

export function validateDocumentReviewRule(value: unknown): DocumentReviewRule {
  check(
    value && typeof value === "object" && !Array.isArray(value),
    "Invalid document review rule.",
  );
  const r = value as Record<string, unknown>;
  for (const [key, max] of [
    ["id", 100],
    ["match", 200],
    ["payee", 200],
    ["category", 200],
  ] as const) {
    check(
      typeof r[key] === "string" &&
        r[key].length <= max &&
        ![...r[key]].some((c) => c.charCodeAt(0) < 32),
      `Invalid rule ${key}.`,
    );
  }
  check(
    (r.id as string).trim() && (r.match as string).trim(),
    "Rule ID and match text are required.",
  );
  check(
    typeof r.enabled === "boolean" && ["expense", "income", "any"].includes(r.kind as string),
    "Invalid rule status or kind.",
  );
  return {
    id: r.id as string,
    enabled: r.enabled,
    match: (r.match as string).trim(),
    kind: r.kind as DocumentReviewRule["kind"],
    payee: (r.payee as string).trim(),
    category: (r.category as string).trim(),
  };
}

export function matchingReviewRules(
  rules: readonly DocumentReviewRule[],
  payee: string,
  kind: DocumentProposal["kind"],
): DocumentReviewRule[] {
  return rules
    .map(validateDocumentReviewRule)
    .filter(
      (r) =>
        r.enabled &&
        (r.kind === "any" || r.kind === kind) &&
        payee.toLowerCase().includes(r.match.toLowerCase()),
    );
}

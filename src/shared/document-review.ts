import type { AmountCalculation } from "./agent-evidence.js";
import type { State } from "./domain.js";
import {
  workspaceData,
  intakeTransactionIds,
  type DocumentRef,
  type IntakeItem,
} from "./workspace.js";
import { parseMoney, decimal } from "./money.js";
import { check, voidedSet } from "./validation.js";

export const MAX_ANALYSIS_BYTES = 50 * 1024 * 1024;
export const MAX_ANALYSIS_TEXT = 50000;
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
export interface ExtractedDocument {
  sourceId: string;
  sourceName: string;
  text: string;
  method: "text" | "pdf" | "ocr" | "unavailable";
  warnings: string[];
  pages?: { page: number; method: "pdf" | "ocr"; textLength: number }[];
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
export function isTextDocument(ref: Pick<DocumentRef, "type" | "name">): boolean {
  return (
    ["text/plain", "text/csv", "text/tab-separated-values", "text/markdown"].includes(ref.type) ||
    (!ref.type && /\.(txt|csv|tsv|md)$/i.test(ref.name))
  );
}
/** Read at most 200 KB, enough for 50,000 UTF-8 characters; retain original elsewhere. */
export async function readTextDocument(ref: DocumentRef, blob: Blob): Promise<ExtractedDocument> {
  if (ref.size > MAX_ANALYSIS_BYTES || blob.size > MAX_ANALYSIS_BYTES)
    throw new Error("Document analysis is limited to 50 MB per file.");
  if (!isTextDocument(ref))
    return {
      sourceId: ref.id,
      sourceName: ref.name,
      text: "",
      method: "unavailable",
      warnings: [
        "This format needs a supported self-hosted extractor. Paste text to review it locally.",
      ],
    };
  const text = await blob.slice(0, MAX_ANALYSIS_TEXT * 4 + 4).text();
  return {
    sourceId: ref.id,
    sourceName: ref.name,
    text: text.slice(0, MAX_ANALYSIS_TEXT),
    method: "text",
    warnings:
      text.length > MAX_ANALYSIS_TEXT || blob.size > MAX_ANALYSIS_TEXT * 4 + 4
        ? ["Text was limited to 50,000 characters; review the original for omitted content."]
        : [],
  };
}
function isoDate(year: number, month: number, day: number): string | undefined {
  if (year < 1000 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() + 1 !== month || d.getUTCDate() !== day)
    return;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
function dates(line: string): { values: string[]; ambiguous: boolean } {
  const values: string[] = [];
  let ambiguous = false;
  for (const m of line.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b|\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g)) {
    let date: string | undefined;
    if (m[1]) date = isoDate(Number(m[1]), Number(m[2]), Number(m[3]));
    else {
      const a = Number(m[4]),
        b = Number(m[5]),
        y = Number(m[6]);
      if (a <= 12 && b <= 12 && a !== b) ambiguous = true;
      else date = a > 12 ? isoDate(y, b, a) : isoDate(y, a, b);
    }
    if (date) values.push(date);
  }
  return { values, ambiguous };
}
const amountPattern =
  /(?<![\w.,])(?:-\s*\$?\s*|\(\s*\$?\s*|\$\s*-?\s*)?(?:\d{1,3}(?:,\d{3})+|\d{1,12})\.\d{2}\)?(?![\w.,])/g;

/** Deterministic label extraction, with no model, network calls, confidence scores or writes. */
export function reviewDocuments(
  item: IntakeItem,
  documents: readonly ExtractedDocument[],
  state?: State,
): DocumentReview {
  const warnings = new Set<string>();
  const sources: ExtractedDocument[] = [];
  let budget = MAX_ANALYSIS_TEXT;
  const inputs = [
    {
      sourceId: `notes:${item.id}`,
      sourceName: "Original inbox notes",
      text: item.text,
      method: "text" as const,
      warnings: [],
    },
    ...(item.replies ?? []).map((reply, index) => ({
      sourceId: `reply:${reply.id}`,
      sourceName: `Household reply ${index + 1}${reply.draftId ? ` for ${reply.draftId}` : " for this document"}`,
      text: reply.text,
      method: "text" as const,
      warnings: [],
    })),
    ...documents,
  ];
  for (const input of inputs) {
    for (const warning of input.warnings) warnings.add(`${input.sourceName}: ${warning}`);
    const text = input.text.slice(0, budget);
    if (text.length < input.text.length)
      warnings.add(
        "Combined analysis text is limited to 50,000 characters; some source content was omitted.",
      );
    budget -= text.length;
    sources.push({ ...input, text });
  }
  const candidates: ReviewCandidate[] = [];
  function add(field: ReviewField, value: string, source: SourcePointer, uncertainty: string) {
    if (candidates.length >= 200) {
      warnings.add(
        "Candidate limit reached (200); review remaining content in the original sources.",
      );
      return;
    }
    candidates.push({ id: `candidate-${candidates.length}`, field, value, source, uncertainty });
  }
  for (const source of sources) {
    let page = 1,
      lineNumber = 0;
    // Form feed is the page delimiter preserved by the PDF/OCR adapters.
    for (const part of source.text.split(/(\f)/)) {
      if (part === "\f") {
        page++;
        lineNumber = 0;
        continue;
      }
      for (const line of part.split(/\r?\n/)) {
        lineNumber++;
        if (line.length > 2000) {
          warnings.add(
            "A source line exceeded 2,000 characters and was not parsed; review its source text manually.",
          );
          continue;
        }
        const pointer: SourcePointer = {
          sourceId: source.sourceId,
          sourceName: source.sourceName,
          page,
          line: lineNumber,
          snippet: line,
        };
        const d = dates(line);
        if (d.ambiguous)
          warnings.add("Ambiguous numeric date found; choose the date from the original document.");
        const renewal = /\brenewal(?: date)?\b/i.test(line);
        for (const date of d.values)
          add(
            renewal ? "renewal" : "date",
            date,
            pointer,
            "Calendar date found; confirm its purpose (transaction, pay period, due date or renewal).",
          );
        const party = line.match(
          /^\s*(?:payee|payer|merchant|vendor|employer|insurer|insurance company|paid to|from)\s*:\s*(\S.*?)\s*$/i,
        );
        if (party)
          add(
            "payee",
            party[1]!,
            pointer,
            "Explicit party label; confirm this is the counterparty.",
          );
        if (/\b(refund|credit note|reversal)\b/i.test(line))
          warnings.add(
            "Possible refund or credit: review the appropriate correction workflow before preparing an entry.",
          );
        if (/\b(EUR|GBP|CAD|AUD|JPY)\b|[€£¥]/i.test(line)) {
          warnings.add("Non-USD or unclear currency found; no amount suggested from that line.");
          continue;
        }
        let field: ReviewField | undefined;
        if (/\bnet (?:pay|amount|earnings|deposit|payout)|\btake[- ]home(?: pay)?\b/i.test(line))
          field = "net";
        else if (/\bgross (?:pay|earnings|amount|receipts|sales)\b/i.test(line)) field = "gross";
        else if (/\b(?:processing|platform|transaction|payment) fees?\b|^\s*fees?\s*:/i.test(line))
          field = "fees";
        else if (
          /\bwithhold(?:ing|ings)?\b|\b(?:federal|state|local|income|social security|medicare) tax\b/i.test(
            line,
          )
        )
          field = "withholding";
        else if (/\bdeductions?\b|\b401\(?k\)?\b|\bHSA\b/i.test(line)) field = "deductions";
        else if (/\bpremium\b/i.test(line)) field = "premium";
        else if (
          !/\b(subtotal|sub total|tax|balance forward|previous balance)\b/i.test(line) &&
          /\b(grand total|total(?: paid| due| amount)?|amount (?:paid|due)|payment amount)\b/i.test(
            line,
          )
        )
          field = "amount";
        if (!field) continue;
        const amounts = [...line.matchAll(amountPattern)];
        const ytd = /\bYTD\b|year.to.date/i.test(line);
        for (const match of amounts) {
          const raw = match[0];
          const before = line.slice(0, match.index);
          const after = line.slice(match.index + raw.length);
          const negativePrefix =
            /^[-−(]|\$\s*[-−]/.test(raw) ||
            /\(\s*\$?\s*$/.test(before) ||
            /(?:^|[\s:,=$])[-−]\s*\$?\s*$/.test(before);
          const negativeSuffix = /\)$/.test(raw) || /^(?:[-−]|\s*\)|\s*\bCR\b)/i.test(after);
          if (negativePrefix || negativeSuffix) {
            warnings.add(
              "Negative or parenthesized amount found; it is not proposed as a positive entry.",
            );
            continue;
          }
          const value = raw.replace(/[$,\s]/g, "");
          try {
            if (parseMoney(value) <= 0n && field !== "fees") continue;
          } catch {
            continue;
          }
          add(
            field,
            value,
            pointer,
            ytd || amounts.length > 1
              ? "Multiple columns or year-to-date values: explicitly select the current-period amount."
              : "Amount follows a recognized label; verify currency, period and payment status.",
          );
        }
      }
    }
  }
  for (const field of ["date", "amount", "net", "gross", "premium", "renewal"] as const) {
    if (new Set(candidates.filter((c) => c.field === field).map((c) => c.value)).size > 1)
      warnings.add(
        `Conflicting ${field} candidates; select the value supported by the intended entry.`,
      );
  }
  if (!candidates.length)
    warnings.add("No labeled fields found. Enter a draft manually using the original sources.");
  const review: DocumentReview = {
    sources,
    candidates,
    warnings: [...warnings],
    duplicates: [],
    context: item.text,
  };
  if (state) review.duplicates = findDocumentDuplicates(state, item, review);
  return review;
}
export function findDocumentDuplicates(
  state: State,
  item: IntakeItem,
  review: DocumentReview,
): DuplicateHint[] {
  const result: DuplicateHint[] = [];
  const hashes = new Set(item.documents.map((d) => d.sha256).filter(Boolean));
  for (const receipt of state.receipts)
    if (hashes.has(receipt.sha256))
      result.push({
        id: receipt.id,
        evidence: "same-source",
        reason: "Original document hash matches an existing receipt; inspect the linked records.",
      });
  for (const other of workspaceData(state).inbox) {
    if (other.id !== item.id && other.documents.some((d) => hashes.has(d.sha256))) {
      const linked = intakeTransactionIds(other);
      result.push({
        id: other.id,
        evidence: "same-source",
        reason: `Same original document occurs in another inbox item${linked.length ? ` linked to ${linked.join(", ")}` : ""}; inspect it before recording again.`,
      });
    }
  }
  for (const transactionId of intakeTransactionIds(item))
    result.push({
      id: transactionId,
      evidence: "same-source",
      reason:
        "This inbox item already links to a recorded transaction; inspect it before preparing another entry.",
    });
  const amountValues = new Set(
    review.candidates
      .filter((c) => ["amount", "gross", "net", "premium"].includes(c.field))
      .map((c) => c.value),
  );
  const dateValues = new Set(
    review.candidates.filter((c) => c.field === "date").map((c) => c.value),
  );
  const parties = new Set(
    review.candidates.filter((c) => c.field === "payee").map((c) => c.value.toLowerCase()),
  );
  const rows = [
    ...state.purchases.map((p) => ({
      id: p.id,
      bookId: p.bookId,
      date: p.date,
      amount: decimal(p.totalCents),
      party: p.payee,
    })),
    ...state.incomes.map((p) => ({
      id: p.id,
      bookId: p.bookId,
      date: p.date,
      amount: decimal(p.netCents),
      gross: decimal(p.grossCents),
      party: p.payer,
    })),
    ...state.householdTransactions.map((p) => ({
      id: p.id,
      bookId: "household",
      date: p.date,
      amount: decimal(p.cents),
      party: p.type === "expense" ? p.payee : p.payer,
    })),
  ];
  const voided = voidedSet(state);
  for (const row of rows) {
    if (voided.has(row.id) || (item.bookId && item.bookId !== row.bookId)) continue;
    if (
      (amountValues.has(row.amount) ||
        ("gross" in row && typeof row.gross === "string" && amountValues.has(row.gross))) &&
      dateValues.has(row.date)
    )
      result.push({
        id: row.id,
        evidence: "similar-fields",
        reason: `Same amount and date${parties.has(row.party.toLowerCase()) ? " and counterparty" : ""}; possible duplicate, not proof.`,
      });
  }
  return result;
}

import type { State } from "./domain.js";
import { canonical, check, integer, object, text, timestamp } from "./validation.js";
import { validateDocument, workspaceData, type DocumentRef } from "./workspace.js";
import type { ExtractedDocument } from "./document-review.js";

export interface MediaRecord {
  id: string;
  permanent: boolean;
  updatedAt: string;
  reason: string;
  replacement?: DocumentRef;
  ocr?: ExtractedDocument;
  correctedText?: string;
  reviewedAt?: string;
  retiredAt?: string;
  deletedAt?: string;
  discardedAsJunk?: boolean;
}
export interface MediaPolicy {
  id: "media-policy";
  autoDeleteDays: number;
  updatedAt: string;
}
export interface MediaEntry {
  document: DocumentRef;
  record: MediaRecord;
  itemIds: string[];
  titles: string[];
  bookIds: string[];
  statuses: string[];
  recordedAt: string;
  originalPresent?: boolean;
  version: string;
}
export function allMediaDocuments(state: State): DocumentRef[] {
  const docs = new Map<string, DocumentRef>();
  const add = (doc: DocumentRef) => {
    const previous = docs.get(doc.id);
    check(
      !previous ||
        canonical({ ...previous, location: "server" }) ===
          canonical({ ...doc, location: "server" }),
      `Conflicting document metadata: ${doc.name}`,
    );
    if (!previous) docs.set(doc.id, doc);
  };
  for (const change of state.workspaceChanges) {
    if (change.type === "intake") change.value.documents.forEach(add);
    if (change.type === "media" && change.value.replacement) add(change.value.replacement);
  }
  return [...docs.values()];
}
export function mediaVersion(state: State, id: string): string {
  for (let i = state.workspaceChanges.length - 1; i >= 0; i--) {
    const c = state.workspaceChanges[i]!;
    if (c.type === "media" && c.value.id === id) return c.id;
  }
  return "";
}
export function mediaPolicyVersion(state: State): string {
  for (let i = state.workspaceChanges.length - 1; i >= 0; i--) {
    const c = state.workspaceChanges[i]!;
    if (c.type === "media-policy") return c.id;
  }
  return "";
}
export function mediaRecord(state: State, id: string): MediaRecord {
  for (let i = state.workspaceChanges.length - 1; i >= 0; i--) {
    const c = state.workspaceChanges[i]!;
    if (c.type === "media" && c.value.id === id) return c.value;
  }
  return { id, permanent: false, updatedAt: "", reason: "" };
}
export function mediaPolicy(state: State): MediaPolicy {
  for (let i = state.workspaceChanges.length - 1; i >= 0; i--) {
    const c = state.workspaceChanges[i]!;
    if (c.type === "media-policy") return c.value;
  }
  return { id: "media-policy", autoDeleteDays: 0, updatedAt: "" };
}
export function mediaEntries(state: State): MediaEntry[] {
  const inbox = workspaceData(state).inbox;
  const originals = new Map<string, DocumentRef>();
  const records = new Map<string, { record: MediaRecord; version: string }>();
  for (const change of state.workspaceChanges) {
    if (change.type === "intake") for (const d of change.value.documents) originals.set(d.id, d);
    else if (change.type === "media")
      records.set(change.value.id, { record: change.value, version: change.id });
  }
  const itemsByDoc = new Map<string, typeof inbox>();
  for (const item of inbox) {
    for (const d of item.documents) {
      let list = itemsByDoc.get(d.id);
      if (!list) {
        list = [];
        itemsByDoc.set(d.id, list);
      }
      list.push(item);
    }
  }
  const entries: MediaEntry[] = [];
  for (const document of originals.values()) {
    const items = itemsByDoc.get(document.id) ?? [];
    const saved = records.get(document.id);
    let earliest = "";
    for (const item of items)
      if (!earliest || item.recordedAt < earliest) earliest = item.recordedAt;
    entries.push({
      document,
      record: saved?.record ?? { id: document.id, permanent: false, updatedAt: "", reason: "" },
      version: saved?.version ?? "",
      itemIds: items.map((i) => i.id),
      titles: items.map((i) => i.title),
      bookIds: [...new Set(items.map((i) => i.bookId))],
      statuses: [...new Set(items.map((i) => i.status))],
      recordedAt: earliest,
    });
  }
  return entries;
}
export function retainedMediaDocuments(state: State, entries = mediaEntries(state)): DocumentRef[] {
  const purged = new Set<string>();
  const replacements = new Set<string>();
  for (const e of entries) {
    if (e.record.deletedAt) purged.add(e.document.id);
    if (e.record.replacement) replacements.add(e.record.replacement.id);
  }
  return allMediaDocuments(state)
    .filter((d) => !purged.has(d.id) || replacements.has(d.id))
    .sort((a, b) => a.id.localeCompare(b.id));
}
export function canDiscardMedia(
  state: State,
  id: string,
  inbox = workspaceData(state).inbox,
  voided?: ReadonlySet<string>,
) {
  const items = inbox.filter((i) => i.documents.some((d) => d.id === id));
  const isVoided = voided
    ? (targetId: string) => voided.has(targetId)
    : (targetId: string) => state.voids.some((v) => v.targetId === targetId);
  return (
    items.length > 0 &&
    items.every((i) => i.status === "trashed" && i.transactionIds.every(isVoided))
  );
}
export function mediaCanRetire(record: MediaRecord) {
  return (
    !record.permanent &&
    !record.deletedAt &&
    (!!record.discardedAsJunk ||
      !!record.replacement ||
      !!(
        record.reviewedAt &&
        record.correctedText?.trim() &&
        !record.ocr?.warnings.some((w) => !/^Page \d+: OCR can misread/.test(w))
      ))
  );
}
export interface MediaValidationContext {
  docsById: Map<string, DocumentRef>;
  originalDocIds: Set<string>;
  recordsById: Map<string, MediaRecord>;
}
export function validateMediaValue(
  state: State,
  kind: "media" | "media-policy",
  value: unknown,
  ctx?: MediaValidationContext,
) {
  const v = object(value);
  timestamp(v.updatedAt);
  if (kind === "media-policy") {
    check(v.id === "media-policy", "Invalid media policy.");
    integer(v.autoDeleteDays, 0, 3650);
    return;
  }
  const original = ctx
    ? ctx.docsById.get(v.id as string)
    : allMediaDocuments(state).find((d) => d.id === v.id);
  check(
    original &&
      (ctx
        ? ctx.originalDocIds.has(v.id as string)
        : state.workspaceChanges.some(
            (c) => c.type === "intake" && c.value.documents.some((d) => d.id === v.id),
          )),
    "Choose an original inbox document.",
  );
  const previous = ctx
    ? (ctx.recordsById.get(original.id) ?? {
        id: original.id,
        permanent: false,
        updatedAt: "",
        reason: "",
      })
    : mediaRecord(state, original.id);
  check(typeof v.permanent === "boolean", "Choose document protection.");
  text(v.reason, "Maintenance reason", 1000, true);
  if (previous.deletedAt) {
    check(
      canonical(previous) === canonical(v),
      "This original was permanently deleted; its history is retained.",
    );
    return;
  }
  if (v.replacement !== undefined) {
    const replacement = validateDocument(v.replacement);
    check(
      replacement.id !== original.id &&
        replacement.location === original.location &&
        replacement.size < original.size,
      "Keep a separate, smaller replacement in the same store.",
    );
    const conflictingDoc = ctx
      ? ctx.docsById.get(replacement.id)
      : allMediaDocuments(state).find((d) => d.id === replacement.id);
    check(
      !conflictingDoc ||
        (!!previous.replacement && canonical(conflictingDoc) === canonical(replacement)),
      "Replacement ID already belongs to another file.",
    );
  }
  if (previous.replacement)
    check(
      canonical(previous.replacement) === canonical(v.replacement),
      "Keep the verified replacement and its history.",
    );
  if (v.ocr !== undefined) {
    const ocr = object(v.ocr);
    check(
      ocr.sourceId === original.id && ocr.sourceName === original.name,
      "OCR must identify its original source.",
    );
    text(ocr.text, "Extracted text", 100000, true);
    check(
      ["text", "pdf", "ocr", "unavailable"].includes(ocr.method as string),
      "Invalid extraction method.",
    );
    check(Array.isArray(ocr.warnings) && ocr.warnings.length <= 100, "Invalid OCR warnings.");
    for (const warning of ocr.warnings) text(warning, "Reading warning", 2000);
    check(
      ocr.pages === undefined || (Array.isArray(ocr.pages) && ocr.pages.length <= 20),
      "Invalid OCR pages.",
    );
    for (const page of (ocr.pages ?? []) as unknown[]) {
      const p = object(page);
      integer(p.page, 1, 100000);
      integer(p.textLength, 0, 100000);
      check(p.method === "pdf" || p.method === "ocr", "Invalid page method.");
    }
  }
  if (previous.ocr && v.ocr === undefined) check(false, "Keep saved extraction history.");
  if (v.correctedText !== undefined) {
    check(v.ocr, "Read the original before saving corrected text.");
    text(v.correctedText, "Corrected text", 100000, true);
  }
  if (v.reviewedAt !== undefined) {
    timestamp(v.reviewedAt);
    check(
      v.ocr && typeof v.correctedText === "string" && v.correctedText.trim(),
      "Review and save the corrected text first.",
    );
  }
  if (previous.reviewedAt && canonical(v.ocr) !== canonical(previous.ocr))
    check(!v.reviewedAt, "New OCR output needs another review.");
  if (v.discardedAsJunk !== undefined) {
    check(v.discardedAsJunk === true, "Invalid junk retirement flag.");
    if (v.retiredAt || v.deletedAt)
      check(
        canDiscardMedia(state, original.id),
        "Discard without a replacement requires all source items in inbox Trash with no active linked financial records.",
      );
  }
  if (v.retiredAt !== undefined) {
    timestamp(v.retiredAt);
    check(
      mediaCanRetire({ ...v, deletedAt: undefined } as unknown as MediaRecord),
      "Keep protected originals, or first verify a replacement / review complete OCR text.",
    );
  }
  if (v.deletedAt !== undefined) {
    timestamp(v.deletedAt);
    check(
      previous.retiredAt &&
        v.retiredAt === previous.retiredAt &&
        !previous.permanent &&
        !v.permanent &&
        mediaCanRetire(previous),
      "Review and retire the original before permanent deletion.",
    );
    check(
      canonical({
        ...v,
        deletedAt: undefined,
        updatedAt: previous.updatedAt,
        reason: previous.reason,
      }) === canonical({ ...previous, deletedAt: undefined }),
      "Do not change retained evidence while approving deletion.",
    );
  }
  if (v.permanent)
    check(!v.retiredAt && !v.deletedAt, "Restore the original before marking it Permanent.");
}
export type MediaOperation =
  | "protect"
  | "unprotect"
  | "optimize"
  | "ocr"
  | "review"
  | "retire"
  | "restore"
  | "delete";
export interface MediaRequest {
  operation: MediaOperation;
  ids: string[];
  slotId: string;
  expectedRevision: number;
  quality?: number;
  maxDimension?: number;
  correctedText?: string;
  confirm?: boolean;
  discardAsJunk?: boolean;
  retentionDays?: number;
  reviewVersion?: string;
  reason?: string;
}
export interface MediaJob {
  id: string;
  slotId: string;
  operation: MediaOperation;
  ids: string[];
  status: "queued" | "running" | "completed" | "cancelled" | "interrupted";
  startedAt: string;
  finishedAt?: string;
  current?: string;
  results: {
    id: string;
    name: string;
    outcome: "applied" | "skipped" | "failed";
    detail: string;
    reclaimedBytes?: number;
  }[];
}
export interface MediaStatus {
  slotId: string;
  workspaceRevision: number;
  entries: MediaEntry[];
  policy: MediaPolicy;
  policyActive: boolean;
  jobs: MediaJob[];
  capabilities: {
    image: boolean;
    video: boolean;
    videoMessage: string;
    ocr: boolean;
    cleanup: boolean;
  };
  usage: {
    measuredAt: string;
    originals: number;
    replacements: number;
    originalBytes: number;
    replacementBytes: number;
    trashBytes: number;
    textBytes: number;
    databaseBytes: number;
    otherManagedBytes: number;
    availableBytes?: number;
    storedFiles: number;
    missingFiles: number;
    reclaimedBytes: number;
    physicalBytes: number;
    byType: { type: string; count: number; bytes: number }[];
  };
}

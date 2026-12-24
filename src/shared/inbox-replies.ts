import { sha256 } from "@noble/hashes/sha2.js";
import { canonical, check, text, id, object, timestamp, DomainError } from "./validation.js";
import { intakeSource, type IntakeItem, type IntakeReply } from "./workspace.js";
import { documentDrafts } from "./document-transactions.js";
import { inboxTextLength, MAX_ANALYSIS_TEXT } from "./document-review.js";

export interface InboxReplyRequest {
  id: string;
  itemId: string;
  source: string;
  draftId: string;
  text: string;
}
/** Includes the current questions/plan so a reply cannot silently target newer work. */
export function inboxReplyKey(item: IntakeItem): string {
  return [
    ...sha256(
      new TextEncoder().encode(
        canonical({
          source: intakeSource(item),
          status: item.status,
          drafts: item.drafts,
          preparation: item.preparation,
        }),
      ),
    ),
  ]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
export function validateInboxReplyRequest(value: unknown): InboxReplyRequest {
  const v = object(value);
  const source = text(v.source, "Reply source", 64);
  check(/^[a-f0-9]{64}$/.test(source), "Invalid reply source.");
  const draftId = text(v.draftId, "Reply transaction", 100, true);
  if (draftId) id(draftId);
  return {
    id: id(v.id),
    itemId: id(v.itemId),
    source,
    draftId,
    text: text(v.text, "Reply", 2000).trim(),
  };
}
export function addInboxReply(
  item: IntakeItem,
  request: InboxReplyRequest,
  recordedAt: string,
): IntakeItem {
  check(item.id === request.itemId, "Reply belongs to another inbox item.");
  const existing = item.replies?.find((reply) => reply.id === request.id);
  if (existing) {
    check(
      existing.text === request.text && existing.draftId === request.draftId,
      "This reply ID already belongs to a different answer.",
    );
    return item;
  }
  if (inboxReplyKey(item) !== request.source)
    throw new DomainError(
      "This item changed while you wrote your reply. Review the current questions; your answer has been retained.",
      "conflict",
    );
  check(item.status === "new", "Return this item to Needs review before replying.");
  const draft = documentDrafts(item).find((d) => d.id === request.draftId);
  check(
    !request.draftId || (draft && !draft.transactionId),
    "Reply only to an unfinished entry, or to the whole document.",
  );
  check(
    (item.replies?.length ?? 0) < 20,
    "This item reached its 20-reply limit. Review the remaining work manually.",
  );
  check(
    inboxTextLength(item) + request.text.length <= MAX_ANALYSIS_TEXT,
    "Notes and replies exceed the 50,000-character reading limit. Shorten the answer or review manually.",
  );
  const reply: IntakeReply = {
    id: request.id,
    draftId: request.draftId,
    text: request.text,
    questions: [
      ...(request.draftId
        ? (draft?.proposal.questions ?? [])
        : (item.preparation?.questions ?? [])),
    ],
    recordedAt: timestamp(recordedAt),
  };
  const { preparation: _preparation, review: _review, ...rest } = item;
  return {
    ...rest,
    replies: [...(item.replies ?? []), reply],
    draftControl: { version: request.id, owner: "user" },
    ...(item.drafts
      ? {
          drafts: item.drafts.map((d) => {
            if (d.transactionId) return d;
            const { approval: _approval, ...pending } = d;
            return pending;
          }),
        }
      : {}),
  };
}

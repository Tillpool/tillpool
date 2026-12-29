import type { State } from "./domain.js";
import type { SecretaryMessage } from "./secretary-messages.js";
import { secretaryPreparationResult } from "./secretary-preparations.js";
import { workspaceData, type IntakeItem, type WorkspaceData } from "./workspace.js";

export interface SecretaryReplyIndex {
  inboxById: Map<string, IntakeItem>;
  latestReplyToIndex: Map<string, number>;
  latestItemMessageIndex: Map<string, number>;
  messageIndexById: Map<string, number>;
  sourceRepliesAtMessage: Map<string, Set<string>>;
}
export function buildSecretaryReplyIndex(
  state: State,
  data: WorkspaceData = workspaceData(state),
): SecretaryReplyIndex {
  const inboxById = new Map(data.inbox.map((i) => [i.id, i]));
  const latestReplyToIndex = new Map<string, number>();
  const latestItemMessageIndex = new Map<string, number>();
  const messageIndexById = new Map<string, number>();
  for (let i = 0; i < data.secretaryMessages.length; i++) {
    const m = data.secretaryMessages[i]!;
    messageIndexById.set(m.id, i);
    if (m.origin.replyTo) latestReplyToIndex.set(m.origin.replyTo, i);
    if (m.origin.itemId) latestItemMessageIndex.set(m.origin.itemId, i);
  }
  const sourceRepliesAtMessage = new Map<string, Set<string>>();
  const currentRepliesByItem = new Map<string, Set<string>>();
  for (const change of state.workspaceChanges) {
    if (change.type === "intake") {
      currentRepliesByItem.set(
        change.value.id,
        new Set((change.value.replies ?? []).map((reply) => reply.id)),
      );
    } else if (
      change.type === "secretary-message" &&
      !sourceRepliesAtMessage.has(change.value.id)
    ) {
      if (change.value.origin.itemId) {
        const snapshot = currentRepliesByItem.get(change.value.origin.itemId);
        sourceRepliesAtMessage.set(change.value.id, snapshot ? new Set(snapshot) : new Set());
      }
    }
  }
  return {
    inboxById,
    latestReplyToIndex,
    latestItemMessageIndex,
    messageIndexById,
    sourceRepliesAtMessage,
  };
}

/** Current attention is derived separately from immutable historical questions. */
export function secretaryMessageReplyState(
  state: State,
  message: SecretaryMessage,
  data: WorkspaceData = workspaceData(state),
  index?: SecretaryReplyIndex,
): "done" | "followed-up" | "needs-reply" | "update" {
  if (message.status === "done") return "done";
  const item = message.origin.itemId
    ? index
      ? index.inboxById.get(message.origin.itemId)
      : data.inbox.find((i) => i.id === message.origin.itemId)
    : undefined;
  if (item?.status === "archived" || item?.status === "trashed") return "done";
  if (index) {
    const position = index.messageIndexById.get(message.id) ?? -1;
    if (
      (index.latestReplyToIndex.get(message.id) ?? -1) > position ||
      (message.origin.itemId &&
        (index.latestItemMessageIndex.get(message.origin.itemId) ?? -1) > position)
    )
      return "followed-up";
    if (message.origin.itemId) {
      const earlierReplies = index.sourceRepliesAtMessage.get(message.id) ?? new Set<string>();
      if (item?.replies?.some((reply) => !earlierReplies.has(reply.id))) return "followed-up";
    }
    return message.needsReply ? "needs-reply" : "update";
  }
  const position = data.secretaryMessages.findIndex((m) => m.id === message.id);
  for (let i = position + 1; i < data.secretaryMessages.length; i++) {
    const m = data.secretaryMessages[i]!;
    if (
      m.origin.replyTo === message.id ||
      (message.origin.itemId && m.origin.itemId === message.origin.itemId)
    )
      return "followed-up";
  }
  if (message.origin.itemId) {
    const savedAt = state.workspaceChanges.findIndex(
      (change) => change.type === "secretary-message" && change.value.id === message.id,
    );
    let sourceAtQuestion: IntakeItem | undefined;
    for (let i = savedAt - 1; i >= 0; i--) {
      const change = state.workspaceChanges[i]!;
      if (change.type === "intake" && change.value.id === message.origin.itemId) {
        sourceAtQuestion = change.value;
        break;
      }
    }
    const earlierReplies = new Set((sourceAtQuestion?.replies ?? []).map((reply) => reply.id));
    if (item?.replies?.some((reply) => !earlierReplies.has(reply.id))) return "followed-up";
  }
  return message.needsReply ? "needs-reply" : "update";
}

export function secretaryMessageHasPendingForms(state: State, message: SecretaryMessage) {
  return (
    message.status !== "done" &&
    (message.preparations ?? []).some((preparation, index) =>
      ["pending", "stale", "unavailable"].includes(
        secretaryPreparationResult(state, message.id, index, preparation).status,
      ),
    )
  );
}

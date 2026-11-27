import type { State } from "./domain.js";
import type { SecretaryMessage } from "./secretary-messages.js";
import { secretaryPreparationResult } from "./secretary-preparations.js";
import { workspaceData, type WorkspaceData } from "./workspace.js";

/** Current attention is derived separately from immutable historical questions. */
export function secretaryMessageReplyState(
  state: State,
  message: SecretaryMessage,
  data: WorkspaceData = workspaceData(state),
): "done" | "followed-up" | "needs-reply" | "update" {
  if (message.status === "done") return "done";
  const item = message.origin.itemId
    ? data.inbox.find((i) => i.id === message.origin.itemId)
    : undefined;
  if (item?.status === "archived" || item?.status === "trashed") return "done";
  const position = data.secretaryMessages.findIndex((m) => m.id === message.id);
  const later = data.secretaryMessages.slice(position + 1);
  if (
    later.some(
      (m) =>
        m.origin.replyTo === message.id ||
        (message.origin.itemId && m.origin.itemId === message.origin.itemId),
    )
  )
    return "followed-up";
  if (message.origin.itemId) {
    const savedAt = state.workspaceChanges.findIndex(
      (change) => change.type === "secretary-message" && change.value.id === message.id,
    );
    const sourceAtQuestion = state.workspaceChanges
      .slice(0, savedAt)
      .reverse()
      .find((change) => change.type === "intake" && change.value.id === message.origin.itemId);
    const earlierReplies = new Set(
      sourceAtQuestion?.type === "intake"
        ? (sourceAtQuestion.value.replies ?? []).map((reply) => reply.id)
        : [],
    );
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

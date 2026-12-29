import type { State } from "./domain.js";
import type { SecretaryMessage } from "./secretary-messages.js";
import {
  buildSecretaryReplyIndex,
  secretaryMessageReplyState,
  type SecretaryReplyIndex,
} from "./secretary-attention.js";
import { secretaryPreparationResult } from "./secretary-preparations.js";
import { workspaceData } from "./workspace.js";

export interface SecretaryThread {
  id: string;
  messages: SecretaryMessage[];
  latest: SecretaryMessage;
  unread: number;
  questions: SecretaryMessage[];
  pendingForms: { message: SecretaryMessage; index: number; title: string }[];
  done: boolean;
}

/** Presentation groups include alternate branches and passes over the same source.
 * Agent context still follows only the explicitly selected reply ancestry. */
export function secretaryThreads(state: State): SecretaryThread[] {
  const data = workspaceData(state),
    messages = data.secretaryMessages;
  if (!messages.length) return [];
  const replyIndex = buildSecretaryReplyIndex(state, data),
    byId = replyIndex.messageIndexById,
    parents = messages.map((_, index) => index),
    sources = new Map<string, number>();
  function root(index: number): number {
    while (parents[index] !== index) {
      parents[index] = parents[parents[index]!]!;
      index = parents[index]!;
    }
    return index;
  }
  function join(left: number, right: number) {
    const a = root(left),
      b = root(right);
    parents[Math.max(a, b)] = Math.min(a, b);
  }
  messages.forEach((message, index) => {
    const reply = message.origin.replyTo && byId.get(message.origin.replyTo);
    if (typeof reply === "number") join(index, reply);
    if (message.origin.itemId) {
      const previous = sources.get(message.origin.itemId);
      if (previous !== undefined) join(index, previous);
      sources.set(message.origin.itemId, index);
    }
  });
  const groups = new Map<number, SecretaryMessage[]>();
  messages.forEach((message, index) => {
    const key = root(index);
    const list = groups.get(key);
    if (list) list.push(message);
    else groups.set(key, [message]);
  });
  return [...groups.values()]
    .map((members) => secretaryThread(state, members, data, replyIndex))
    .sort((a, b) => byId.get(b.latest.id)! - byId.get(a.latest.id)!);
}

export function secretaryThread(
  state: State,
  messages: SecretaryMessage[],
  data = workspaceData(state),
  replyIndex?: SecretaryReplyIndex,
): SecretaryThread {
  const latest = messages.at(-1)!;
  const replyStates = new Map(
    messages.map((m) => [m.id, secretaryMessageReplyState(state, m, data, replyIndex)]),
  );
  const questions = messages.filter((m) => replyStates.get(m.id) === "needs-reply");
  const pendingForms = messages.flatMap((message) =>
    message.status === "done"
      ? []
      : (message.preparations ?? []).flatMap((form, index) =>
          ["pending", "stale", "unavailable"].includes(
            secretaryPreparationResult(state, message.id, index, form).status,
          )
            ? [{ message, index, title: form.title }]
            : [],
        ),
  );
  const done = !questions.length && !pendingForms.length && replyStates.get(latest.id) === "done";
  return {
    id: messages[0]!.id,
    messages,
    latest,
    unread: done
      ? 0
      : messages.filter((m) => m.status === "unread" && replyStates.get(m.id) !== "done").length,
    questions,
    pendingForms,
    done,
  };
}

export function secretaryThreadMatches(thread: SecretaryThread, search: string) {
  const text = search.trim().toLowerCase();
  return thread.messages.some((m) =>
    `${m.title} ${m.body} ${m.origin.instructions}`.toLowerCase().includes(text),
  );
}

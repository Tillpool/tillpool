import type { State } from "./domain.js";
import type { SecretaryMessage } from "./secretary-messages.js";
import type { SecretaryQuestion } from "./secretary-questions.js";
import type { SecretaryRecordScope } from "./secretary-record-scope.js";
import {
  secretaryPreparationResult,
  type SecretaryPreparation,
  type SecretaryPreparationResult,
} from "./secretary-preparations.js";
import { check } from "./validation.js";
import { workspaceData } from "./workspace.js";

export const MAX_SECRETARY_CONVERSATION_MESSAGES = 20;
export const MAX_SECRETARY_CONVERSATION_CHARACTERS = 80000;
export interface SecretaryCorrespondence {
  replyTo: string;
  messages: {
    id: string;
    createdAt: string;
    title: string;
    body: string;
    questions: SecretaryQuestion[];
    userInstructions: string;
    bookId: string;
    matchText: string;
    recordScope?: SecretaryRecordScope;
    sourceItemId?: string;
    preparations: {
      index: number;
      proposal: SecretaryPreparation;
      result: SecretaryPreparationResult;
    }[];
  }[];
}

/** Only ancestors of the selected message belong to this branch of the conversation. */
export function secretaryConversation(
  messages: SecretaryMessage[],
  messageId: string,
): SecretaryMessage[] {
  const byId = new Map(messages.map((m) => [m.id, m]));
  const chain: SecretaryMessage[] = [],
    seen = new Set<string>();
  let current: string | undefined = messageId;
  while (current) {
    const message = byId.get(current);
    check(message, "The message is unavailable in this household.");
    check(!seen.has(current), "This conversation contains an invalid reply cycle.");
    seen.add(current);
    chain.push(message);
    current = message.origin.replyTo;
  }
  return chain.reverse();
}

/** Audit creation order chooses the newest descendant, including explicit alternate branches. */
export function secretaryLaterReplies(
  messages: SecretaryMessage[],
  messageId: string,
): SecretaryMessage[] {
  const children = new Map<string, string[]>();
  for (const m of messages)
    if (m.origin.replyTo)
      children.set(m.origin.replyTo, [...(children.get(m.origin.replyTo) ?? []), m.id]);
  const ids = new Set<string>([messageId]),
    queue = [messageId];
  for (let i = 0; i < queue.length; i++)
    for (const child of children.get(queue[i]!) ?? [])
      if (!ids.has(child)) {
        ids.add(child);
        queue.push(child);
      }
  return messages.filter((m) => m.id !== messageId && ids.has(m.id));
}

export function secretaryCorrespondence(
  state: State,
  messageId: string,
  allowedBookIds: string[],
): SecretaryCorrespondence {
  const chain = secretaryConversation(workspaceData(state).secretaryMessages, messageId);
  check(
    chain.length <= MAX_SECRETARY_CONVERSATION_MESSAGES,
    "This conversation is too long for one follow-up (20 messages maximum). Start a separate task and include the details you want to keep; no history was omitted.",
  );
  const correspondence = {
    replyTo: messageId,
    messages: chain.map((m) => ({
      id: m.id,
      createdAt: m.createdAt,
      title: m.title,
      body: m.body,
      questions: m.questions ?? [],
      userInstructions: m.origin.instructions,
      bookId: m.origin.bookId,
      matchText: m.origin.matchText,
      ...(m.origin.recordScope ? { recordScope: m.origin.recordScope } : {}),
      ...(m.origin.itemId ? { sourceItemId: m.origin.itemId } : {}),
      preparations: (m.preparations ?? []).map((proposal, index) => ({
        index,
        proposal,
        result: secretaryPreparationResult(state, m.id, index, proposal, allowedBookIds),
      })),
    })),
  };
  check(
    JSON.stringify(correspondence).length <= MAX_SECRETARY_CONVERSATION_CHARACTERS,
    "This conversation is too large for one follow-up (80,000 characters maximum). Start a separate task and include the details you want to keep; no history was omitted.",
  );
  return correspondence;
}

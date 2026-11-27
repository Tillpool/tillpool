import { secretaryConversation, secretaryLaterReplies } from "../shared/secretary-conversations.js";
import type { SecretaryMessage } from "../shared/secretary-messages.js";
import { routeHref } from "./routes.js";

export function SecretaryConversation({
  messages,
  selected,
}: {
  messages: SecretaryMessage[];
  selected: SecretaryMessage;
}) {
  const chain = secretaryConversation(messages, selected.id),
    later = secretaryLaterReplies(messages, selected.id);
  if (chain.length === 1 && !later.length) return null;
  const latest = later.at(-1);
  return (
    <section className="secretary-conversation" aria-label="Message conversation">
      {latest && (
        <div className="secretary-later-reply">
          <p>
            {later.length} later {later.length === 1 ? "message" : "messages"} in this conversation.
            Continue from the latest reply to keep its context.
          </p>
          <a
            className="text-button"
            href={routeHref({ page: "inbox", inboxTab: "messages", secretaryMessage: latest.id })}
          >
            Open latest reply
          </a>
        </div>
      )}
      <details>
        <summary>
          Conversation history · {chain.length} {chain.length === 1 ? "message" : "messages"}
        </summary>
        <ol>
          {chain.map((message, index) => (
            <li key={message.id}>
              <span className="quiet">
                {index === 0 ? "Original request" : `Follow-up ${index}`} ·{" "}
                {new Date(message.createdAt).toLocaleString()}
              </span>
              {message.id === selected.id ? (
                <strong>{message.title} · Current message</strong>
              ) : (
                <a
                  className="text-button"
                  href={routeHref({
                    page: "inbox",
                    inboxTab: "messages",
                    secretaryMessage: message.id,
                  })}
                >
                  {message.title}
                </a>
              )}
              <p className="secretary-instruction-preview">
                {message.origin.instructions.slice(0, 240)}
                {message.origin.instructions.length > 240 ? "…" : ""}
              </p>
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}

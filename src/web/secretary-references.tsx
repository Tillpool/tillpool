import { useMemo } from "react";
import { money, type State } from "../shared/domain.js";
import { transactionRecords } from "../shared/transactions.js";
import { SECRETARY_HELP_TOOLS, type SecretaryMessageLink } from "../shared/secretary-messages.js";
import type { IntakeItem } from "../shared/workspace.js";
import { PAGES, routeHref } from "./routes.js";

/** Current source details help inspect an answer without rewriting its retained message. */
export function SecretaryReferences({
  state,
  links,
  items,
  onOpen,
}: {
  state: State;
  links: SecretaryMessageLink[];
  items: IntakeItem[];
  onOpen: (id: string) => void;
}) {
  const hasTransactions = links.some((link) => link.kind === "transaction");
  const transactions = useMemo(
    () => new Map(hasTransactions ? transactionRecords(state).map((r) => [r.id, r]) : []),
    [state, hasTransactions],
  );
  if (!links.length) return null;
  const bookName = (id: string) => state.books.find((book) => book.id === id)?.name ?? id;
  return (
    <section className="secretary-references" aria-label="Message references">
      <h3>References</h3>
      <ul>
        {links.map((link) => {
          const key = `${link.kind}:${link.targetId}`;
          if (link.kind === "transaction") {
            const record = transactions.get(link.targetId);
            return (
              <li key={key}>
                {record ? (
                  <>
                    <a
                      className="text-button"
                      href={routeHref({ page: "transactions", record: record.id, activity: "all" })}
                    >
                      View transaction: {record.description}
                    </a>
                    <p>
                      {record.voided ? "Voided · " : ""}
                      {record.label} · {record.date}
                    </p>
                    <p>Full transaction amount: {money(record.cents)}</p>
                    <p>{record.bookIds.map(bookName).join(" · ")}</p>
                  </>
                ) : (
                  <>
                    <strong>Transaction unavailable</strong>
                    <p>Reference {link.targetId} is not in this workspace.</p>
                  </>
                )}
              </li>
            );
          }
          if (link.kind === "inbox") {
            const item = items.find((item) => item.id === link.targetId);
            const statuses = {
              new: "New",
              reviewed: "Reviewed",
              archived: "Archived",
              trashed: "In Trash",
            };
            return (
              <li key={key}>
                {item ? (
                  <>
                    <button type="button" className="text-button" onClick={() => onOpen(item.id)}>
                      Open inbox item: {item.title}
                    </button>
                    <p>
                      {statuses[item.status]} · {bookName(item.bookId)}
                    </p>
                    <p>Received {item.recordedAt.slice(0, 10)} UTC</p>
                  </>
                ) : (
                  <>
                    <strong>Inbox item unavailable</strong>
                    <p>Reference {link.targetId} is not in this workspace.</p>
                  </>
                )}
              </li>
            );
          }
          const tool = PAGES.find(
            (page) =>
              page.id === link.targetId && SECRETARY_HELP_TOOLS.some((id) => id === page.id),
          );
          return (
            <li key={key}>
              {tool ? (
                <>
                  <a className="text-button" href={routeHref({ page: tool.id })}>
                    {tool.label}
                  </a>
                  <p>{tool.description}</p>
                </>
              ) : (
                <strong>Tool unavailable</strong>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

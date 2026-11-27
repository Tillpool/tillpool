import { useMemo, useState } from "react";
import { money, type State } from "../shared/domain.js";
import { transactionRecords } from "../shared/transactions.js";
import { entryTemplate } from "../shared/everyday-entry.js";
import { RouteLink } from "./route-link.js";
import type { Route } from "./routes.js";
import "./entry.css";

export function EntrySaveFeedback({
  state,
  visit,
  id,
  busy,
  navigate,
  correct,
  dismiss,
}: {
  state: State;
  visit: number;
  id: string;
  busy: boolean;
  navigate: (route: Route) => void;
  correct: (id: string) => void;
  dismiss: () => void;
}) {
  const [savedOn] = useState(visit);
  const [openedOn, setOpenedOn] = useState<number | undefined>(visit);
  const record = useMemo(() => transactionRecords(state).find((r) => r.id === id), [state, id]);
  const template = entryTemplate(state, id);
  if (!record) return null;
  const accounts = record.accountIds.flatMap((id) => {
    const account = state.accounts.find((a) => a.id === id && a.paymentType);
    return account
      ? [`${state.books.find((b) => b.id === account.bookId)?.name} · ${account.name}`]
      : [];
  });
  return (
    <section className="alert success entry-save-feedback" aria-label="Saved entry">
      <details
        open={openedOn === visit}
        onToggle={(event) => setOpenedOn(event.currentTarget.open ? visit : undefined)}
      >
        <summary>
          <span role="status">
            {record.voided ? "Entry voided" : savedOn === visit ? "Saved" : "Last saved"}:{" "}
            {record.description} · {money(record.cents)}
            {record.type === "income"
              ? template?.bookId === "household"
                ? " income received"
                : " gross income"
              : ""}{" "}
          </span>
        </summary>
        <div className="entry-save-actions">
          <p>{accounts.join("; ")}</p>
          <RouteLink
            route={{ page: "transactions", record: id, activity: "all" }}
            navigate={navigate}
            disabled={busy}
          >
            View entry
          </RouteLink>
          {template && (
            <RouteLink
              route={{ page: template.kind, book: template.bookId, repeat: id }}
              navigate={navigate}
              disabled={busy}
            >
              Record another like this
            </RouteLink>
          )}
          {!record.voided && (
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => correct(id)}
            >
              Correct entry
            </button>
          )}
          <button type="button" className="text-button" onClick={dismiss}>
            Dismiss saved entry
          </button>
        </div>
      </details>
    </section>
  );
}

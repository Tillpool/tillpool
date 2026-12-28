import { Suspense, lazy, useMemo, type ReactNode } from "react";
import type { State } from "../shared/domain.js";
import { workspaceData } from "../shared/workspace.js";
import { documentDrafts } from "../shared/document-transactions.js";
import { RouteLink } from "./route-link.js";
import { Icon } from "./ui.js";
import { useSecretary } from "./secretary-context.js";
import "./inbox-overview.css";

const InboxOverviewSecretary = lazy(() =>
  import("./secretary-controls.js").then((module) => ({ default: module.InboxOverviewSecretary })),
);

export function InboxOverview({
  state,
  local,
  open,
  children,
}: {
  state: State;
  local: boolean;
  open: () => void;
  children?: ReactNode;
}) {
  const { enabled } = useSecretary();
  const { waiting, drafts, unread } = useMemo(() => {
    const data = workspaceData(state);
    let waitingCount = 0;
    let draftCount = 0;
    for (const item of data.inbox) {
      if (item.status === "new") waitingCount++;
      if (item.status !== "trashed") {
        for (const d of documentDrafts(item)) if (!d.transactionId) draftCount++;
      }
    }
    const unreadCount = local
      ? 0
      : data.secretaryMessages.filter((m) => m.status === "unread").length;
    return { waiting: waitingCount, drafts: draftCount, unread: unreadCount };
  }, [state, local]);
  return (
    <section className="panel inbox-overview" aria-labelledby="inbox-overview-title">
      <div className="secretary-heading">
        <div className="secretary-identity">
          <Icon kind={enabled ? "secretary" : "inbox"} size={26} />
          <div>
            <h2 id="inbox-overview-title">Inbox</h2>
            <p>
              {waiting ? `${waiting} new ${waiting === 1 ? "item" : "items"}` : "No new items"}
              {drafts
                ? ` · ${drafts} transaction ${drafts === 1 ? "draft" : "drafts"} to review`
                : ""}
            </p>
            <small className="inbox-overview-scope">All books · Current inbox</small>
          </div>
        </div>
        <button className="secondary" onClick={open}>
          Open inbox <Icon kind="arrow" size={16} />
        </button>
      </div>
      {!!unread && (
        <RouteLink route={{ page: "inbox", inboxTab: "messages" }}>
          {unread} unread Secretary {unread === 1 ? "message" : "messages"} →
        </RouteLink>
      )}
      {children}
      {enabled && (
        <Suspense fallback={null}>
          <InboxOverviewSecretary />
        </Suspense>
      )}
    </section>
  );
}

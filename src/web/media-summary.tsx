import { useMemo } from "react";
import type { State } from "../shared/domain.js";
import { mediaEntries, retainedMediaDocuments } from "../shared/media.js";
import { fileSize } from "./documents.js";
import { RouteLink } from "./route-link.js";
import { Icon } from "./ui.js";

export function MediaSummary({ state }: { state: State }) {
  const { count, bytes } = useMemo(() => {
    const entries = mediaEntries(state);
    const total = retainedMediaDocuments(state, entries).reduce(
      (n, document) => n + document.size,
      0,
    );
    return { count: entries.length, bytes: total };
  }, [state]);
  return (
    <div className="media-summary">
      <span>
        <Icon kind="storage" size={16} /> {count}{" "}
        {count === 1 ? "document original" : "document originals"} · {fileSize(bytes)} referenced
        files
      </span>
      <RouteLink route={{ page: "media" }}>
        Storage & media <Icon kind="arrow" size={14} />
      </RouteLink>
    </div>
  );
}

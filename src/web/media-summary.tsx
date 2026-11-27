import type { State } from "../shared/domain.js";
import { mediaEntries, retainedMediaDocuments } from "../shared/media.js";
import { fileSize } from "./documents.js";
import { RouteLink } from "./route-link.js";
import { Icon } from "./ui.js";

export function MediaSummary({ state }: { state: State }) {
  const entries = mediaEntries(state),
    bytes = retainedMediaDocuments(state).reduce((n, document) => n + document.size, 0);
  return (
    <div className="media-summary">
      <span>
        <Icon kind="storage" size={16} /> {entries.length}{" "}
        {entries.length === 1 ? "document original" : "document originals"} · {fileSize(bytes)}{" "}
        referenced files
      </span>
      <RouteLink route={{ page: "media" }}>
        Storage & media <Icon kind="arrow" size={14} />
      </RouteLink>
    </div>
  );
}

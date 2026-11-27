import type { State } from "../../src/shared/domain.js";

// Read-only Secretary work now appends messages. All other records and operations
// must still compare exactly, including balances, inbox sources, and their history.
export function withoutSecretaryFeedback(state: State): State {
  const ids = new Set(
    state.workspaceChanges.filter((c) => c.type === "secretary-message").map((c) => c.id),
  );
  return {
    ...state,
    revision: state.revision - ids.size,
    workspaceChanges: state.workspaceChanges.filter((c) => !ids.has(c.id)),
    operations: state.operations.filter((o) => !ids.has(o.id)),
  };
}

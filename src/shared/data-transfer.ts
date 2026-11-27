import type { State } from "./domain.js";
import { recoveryDocuments, remapRecoveryState } from "./recovery.js";
import { canonical } from "./validation.js";

/** All editions use the same portable records and recovery adapters. */
export type DataEdition = "browser" | "service" | "desktop";
export const DATA_EDITIONS: Record<DataEdition, string> = {
  browser: "Offline browser",
  service: "Hosted service",
  desktop: "Desktop",
};

export function transferSummary(state: State) {
  const documents = recoveryDocuments(state);
  return {
    id: state.id,
    name: state.name,
    revision: state.revision,
    books: state.books.length,
    entries: state.entries.length,
    changes: state.operations.length,
    files: documents.length,
    bytes: documents.reduce((sum, doc) => sum + doc.size, 0),
  };
}

/** Location remapping must not make unchanged history look like independent edits. */
export function compareTransfer(current: State | null, incoming: State) {
  if (!current) return { kind: "empty" as const, localOnly: 0, incomingOnly: 0 };
  if (current.id !== incoming.id)
    return {
      kind: "different" as const,
      localOnly: current.operations.length,
      incomingOnly: incoming.operations.length,
    };
  const local = remapRecoveryState(current, "browser"),
    next = remapRecoveryState(incoming, "browser");
  const localOperations = new Map(local.operations.map((op) => [op.id, op.fingerprint])),
    incomingOperations = new Map(next.operations.map((op) => [op.id, op.fingerprint]));
  return {
    kind: canonical(local) === canonical(next) ? ("same" as const) : ("changed" as const),
    localOnly: local.operations.filter((op) => incomingOperations.get(op.id) !== op.fingerprint)
      .length,
    incomingOnly: next.operations.filter((op) => localOperations.get(op.id) !== op.fingerprint)
      .length,
  };
}

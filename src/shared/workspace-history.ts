import { check, id, integer, object, text } from "./validation.js";

export interface WorkspaceCopy {
  slotId: string;
  summary: { name: string; revision: number; entries: number; businesses: number } | null;
}

/** Listing reads metadata only. Opening a copy still validates its entire financial history. */
export function summarizeWorkspace(slotId: string, value: unknown): WorkspaceCopy {
  try {
    const state = object(value);
    check(Array.isArray(state.entries) && Array.isArray(state.books), "Unreadable workspace.");
    return {
      slotId,
      summary: {
        name: text(state.name, "Workspace name"),
        revision: integer(state.revision, 1, Number.MAX_SAFE_INTEGER),
        entries: state.entries.length,
        businesses: state.books.filter((book) => object(book).kind === "business").length,
      },
    };
  } catch {
    return { slotId, summary: null };
  }
}

export function validateWorkspaceHistory(value: unknown): WorkspaceCopy[] {
  check(Array.isArray(value), "The retained workspace list could not be read. Try again.");
  return value.map((item) => {
    const row = object(item),
      slotId = id(row.slotId);
    if (row.summary === null) return { slotId, summary: null };
    const summary = object(row.summary);
    return {
      slotId,
      summary: {
        name: text(summary.name, "Workspace name"),
        revision: integer(summary.revision, 1, Number.MAX_SAFE_INTEGER),
        entries: integer(summary.entries, 0, Number.MAX_SAFE_INTEGER),
        businesses: integer(summary.businesses, 0, Number.MAX_SAFE_INTEGER),
      },
    };
  });
}

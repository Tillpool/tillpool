import type { Command, Setup, State, Workspace } from "./domain.js";
import type { WorkspaceCopy } from "./workspace-history.js";

export interface Storage {
  workspaceHistory?(): Promise<WorkspaceCopy[]>;
  readWorkspaceCopy?(slotId: string): Promise<Workspace>;
  otherDocumentReferences?(slotId: string, documentId: string): Promise<boolean>;
  /** Validate the captured workspace and retained references, then remove synchronously under a write transaction. */
  withDocumentDeletion?(workspace: Workspace, documentId: string, remove: () => number): number;
  load(): Promise<Workspace | null>;
  create(setup: Setup): Promise<Workspace>;
  execute(slotId: string, command: Command): Promise<Workspace>;
  restore(
    state: State,
    expectedSlot: string | null,
    expectedRevision: number | null,
    options?: { verifyDocuments: boolean },
  ): Promise<Workspace>;
}

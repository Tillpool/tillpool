import { mediaEntries, retainedMediaDocuments } from "../shared/media.js";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  applyValidatedCommand,
  createState,
  DomainError,
  validateState,
  validateStateSerialized,
  type Command,
  type Setup,
  type State,
  type Workspace,
} from "../shared/domain.js";
import { verifyCommandAttachments, verifyReceipts } from "../shared/backup.js";
import type { Storage } from "../shared/storage.js";
import { summarizeWorkspace, type WorkspaceCopy } from "../shared/workspace-history.js";
import { id } from "../shared/validation.js";

interface CachedActive {
  dataVersion: number;
  workspace: Workspace | null;
  stateJson: string;
  workspaceJson: string;
}

function makeWorkspaceJson(slotId: string, stateJson: string): string {
  return `{"slotId":${JSON.stringify(slotId)},"state":${stateJson}}`;
}

export class SQLiteStore implements Storage {
  private db: DatabaseSync;
  private stmtDataVersion: StatementSync;
  private stmtCurrent: StatementSync;
  private stmtOtherStates: StatementSync;
  private stmtHistory: StatementSync;
  private stmtReadCopy: StatementSync;
  private stmtInsertDataset: StatementSync;
  private stmtSetActive: StatementSync;
  private stmtUpdateDataset: StatementSync;
  private cached: CachedActive | null = null;
  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    if (path !== ":memory:") chmodSync(path, 0o600);
    this.db.exec(
      "PRAGMA journal_mode=DELETE; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS datasets (slot TEXT PRIMARY KEY, state TEXT NOT NULL); CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
    );
    this.stmtDataVersion = this.db.prepare("PRAGMA data_version");
    this.stmtCurrent = this.db.prepare(
      "SELECT d.slot, d.state FROM datasets d JOIN meta m ON m.value=d.slot WHERE m.key='active'",
    );
    this.stmtOtherStates = this.db.prepare("SELECT state FROM datasets WHERE slot != ?");
    this.stmtHistory = this.db.prepare(
      "SELECT slot,state FROM datasets WHERE slot != COALESCE((SELECT value FROM meta WHERE key='active'),'')",
    );
    this.stmtReadCopy = this.db.prepare(
      "SELECT state FROM datasets WHERE slot=? AND slot != COALESCE((SELECT value FROM meta WHERE key='active'),'')",
    );
    this.stmtInsertDataset = this.db.prepare("INSERT INTO datasets (slot,state) VALUES (?,?)");
    this.stmtSetActive = this.db.prepare(
      "INSERT INTO meta(key,value) VALUES ('active',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    );
    this.stmtUpdateDataset = this.db.prepare("UPDATE datasets SET state=? WHERE slot=?");
  }
  close() {
    this.cached = null;
    this.db.close();
  }
  private dataVersion(): number {
    return (this.stmtDataVersion.get() as { data_version: number }).data_version;
  }
  private readCached(): CachedActive {
    const version = this.dataVersion();
    if (this.cached && this.cached.dataVersion === version) return this.cached;
    const row = this.stmtCurrent.get() as { slot: string; state: string } | undefined;
    if (!row) {
      const entry: CachedActive = {
        dataVersion: version,
        workspace: null,
        stateJson: "",
        workspaceJson: "null",
      };
      this.cached = entry;
      return entry;
    }
    const validated = validateStateSerialized(JSON.parse(row.state));
    const entry: CachedActive = {
      dataVersion: version,
      workspace: { slotId: row.slot, state: validated.state },
      stateJson: validated.serialized,
      workspaceJson: makeWorkspaceJson(row.slot, validated.serialized),
    };
    this.cached = entry;
    return entry;
  }
  private current(): Workspace | null {
    return this.readCached().workspace;
  }
  private documentReferences(slotId: string, documentId: string) {
    const rows = this.stmtOtherStates.iterate(slotId);
    for (const row of rows) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(row.state as string);
      } catch {
        // Fail closed on unreadable retained copies so no needed original bytes are deleted.
        return true;
      }
      try {
        if (retainedMediaDocuments(validateState(parsed)).some((d) => d.id === documentId))
          return true;
      } catch {
        // Retained copies from older schema versions may not pass current validateState;
        // inspect their workspaceChanges directly so legacy copies neither block unrelated deletions nor lose needed files.
        const changes =
          parsed && typeof parsed === "object"
            ? (parsed as { workspaceChanges?: unknown }).workspaceChanges
            : undefined;
        if (!Array.isArray(changes)) return true;
        for (const change of changes) {
          if (!change || typeof change !== "object") continue;
          const entry = change as { type?: unknown; value?: Record<string, unknown> };
          if (entry.type === "intake" && Array.isArray(entry.value?.documents)) {
            if (
              entry.value.documents.some(
                (doc) =>
                  doc && typeof doc === "object" && (doc as { id?: unknown }).id === documentId,
              )
            )
              return true;
          } else if (entry.type === "media" && entry.value) {
            const replacement = entry.value.replacement as { id?: unknown } | undefined;
            if (entry.value.id === documentId || replacement?.id === documentId) return true;
          }
        }
      }
    }
    return false;
  }
  async otherDocumentReferences(slotId: string, documentId: string) {
    return this.documentReferences(slotId, documentId);
  }
  withDocumentDeletion(workspace: Workspace, documentId: string, remove: () => number) {
    return this.transaction(() => {
      const current = this.current();
      if (
        current?.slotId !== workspace.slotId ||
        current.state.revision !== workspace.state.revision
      )
        throw new DomainError("Workspace changed before deletion; original retained.", "conflict");
      if (this.documentReferences(current.slotId, documentId))
        throw new DomainError("Another saved workspace needs this original.");
      if (mediaEntries(current.state).some((e) => e.record.replacement?.id === documentId))
        throw new DomainError(
          "This file is retained as another document's replacement. Keep it as evidence.",
        );
      return remove();
    });
  }
  async load() {
    return this.current();
  }
  async loadWorkspaceJson() {
    const entry = this.readCached();
    if (!entry.workspace) return null;
    return {
      slotId: entry.workspace.slotId,
      revision: entry.workspace.state.revision,
      json: entry.workspaceJson,
    };
  }
  serializeWorkspace(workspace: Workspace): string | undefined {
    const cached = this.cached;
    if (
      cached?.workspace &&
      cached.workspace.slotId === workspace.slotId &&
      cached.workspace.state.revision === workspace.state.revision
    )
      return cached.workspaceJson;
    return undefined;
  }
  async workspaceHistory(): Promise<WorkspaceCopy[]> {
    const copies: WorkspaceCopy[] = [];
    const rows = this.stmtHistory.iterate();
    for (const row of rows) {
      const slotId = row.slot as string;
      try {
        copies.push(summarizeWorkspace(slotId, JSON.parse(row.state as string)));
      } catch {
        copies.push({ slotId, summary: null });
      }
    }
    return copies;
  }
  async readWorkspaceCopy(slotId: string): Promise<Workspace> {
    const row = this.stmtReadCopy.get(id(slotId));
    if (!row) throw new DomainError("This retained copy is unavailable. Refresh the list.");
    return { slotId, state: validateState(JSON.parse(row.state as string)) };
  }
  private transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.cached = null;
      try {
        if (this.db.isTransaction) this.db.exec("ROLLBACK");
      } catch {
        /* Preserve the root transaction error if SQLite already rolled back. */
      }
      throw error;
    }
  }
  private insert(state: State, stateJson: string): Workspace {
    const slotId = randomUUID();
    this.stmtInsertDataset.run(slotId, stateJson);
    this.stmtSetActive.run(slotId);
    return { slotId, state };
  }
  async create(setup: Setup) {
    const state = createState(setup, randomUUID(), new Date().toISOString());
    const stateJson = JSON.stringify(state);
    const workspace = this.transaction(() => {
      if (this.current())
        throw new DomainError("A household already exists. Refresh to open it.", "conflict");
      return this.insert(state, stateJson);
    });
    this.cached = {
      dataVersion: this.dataVersion(),
      workspace,
      stateJson,
      workspaceJson: makeWorkspaceJson(workspace.slotId, stateJson),
    };
    return workspace;
  }
  async execute(slotId: string, command: Command) {
    if (!command || typeof command !== "object") throw new DomainError("Invalid command.");
    const pre = this.readCached();
    if (!pre.workspace || pre.workspace.slotId !== slotId)
      throw new DomainError("Active workspace changed. Refresh before posting.", "conflict");
    if (
      pre.workspace.state.revision === (command as { expectedRevision?: unknown }).expectedRevision
    ) {
      await verifyCommandAttachments(command);
    }
    let nextStateJson = "";
    let unchanged = false;
    const workspace = this.transaction(() => {
      const current = this.readCached();
      if (!current.workspace || current.workspace.slotId !== slotId)
        throw new DomainError("Active workspace changed. Refresh before posting.", "conflict");
      const applied = applyValidatedCommand(current.workspace.state, command);
      if (applied.unchanged) {
        unchanged = true;
        nextStateJson = current.stateJson;
        return current.workspace;
      }
      nextStateJson = applied.serialized;
      this.stmtUpdateDataset.run(nextStateJson, slotId);
      return { slotId, state: applied.state };
    });
    if (!unchanged) {
      this.cached = {
        dataVersion: this.dataVersion(),
        workspace,
        stateJson: nextStateJson,
        workspaceJson: makeWorkspaceJson(slotId, nextStateJson),
      };
    }
    return workspace;
  }
  async restore(value: State, expectedSlot: string | null, expectedRevision: number | null) {
    const { state, serialized: stateJson } = validateStateSerialized(value);
    await verifyReceipts(state);
    const workspace = this.transaction(() => {
      const current = this.current();
      if (
        (current?.slotId ?? null) !== expectedSlot ||
        (current?.state.revision ?? null) !== expectedRevision
      )
        throw new DomainError("Active workspace changed. Refresh before restoring.", "conflict");
      return this.insert(state, stateJson);
    });
    this.cached = {
      dataVersion: this.dataVersion(),
      workspace,
      stateJson,
      workspaceJson: makeWorkspaceJson(workspace.slotId, stateJson),
    };
    return workspace;
  }
}

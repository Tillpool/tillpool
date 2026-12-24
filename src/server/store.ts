import { mediaEntries, retainedMediaDocuments } from "../shared/media.js";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  applyCommand,
  createState,
  DomainError,
  validateState,
  type Command,
  type Setup,
  type State,
  type Workspace,
} from "../shared/domain.js";
import { verifyReceipts } from "../shared/backup.js";
import type { Storage } from "../shared/storage.js";
import { summarizeWorkspace, type WorkspaceCopy } from "../shared/workspace-history.js";
import { id } from "../shared/validation.js";

export class SQLiteStore implements Storage {
  private db: DatabaseSync;
  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    if (path !== ":memory:") chmodSync(path, 0o600);
    this.db.exec(
      "PRAGMA journal_mode=DELETE; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS datasets (slot TEXT PRIMARY KEY, state TEXT NOT NULL); CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
    );
  }
  close() {
    this.db.close();
  }
  private current(): Workspace | null {
    const row = this.db
      .prepare(
        "SELECT d.slot, d.state FROM datasets d JOIN meta m ON m.value=d.slot WHERE m.key='active'",
      )
      .get() as { slot: string; state: string } | undefined;
    return row ? { slotId: row.slot, state: validateState(JSON.parse(row.state)) } : null;
  }
  private documentReferences(slotId: string, documentId: string) {
    const rows = this.db.prepare("SELECT state FROM datasets WHERE slot != ?").iterate(slotId);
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
  async workspaceHistory(): Promise<WorkspaceCopy[]> {
    const copies: WorkspaceCopy[] = [];
    const rows = this.db
      .prepare(
        "SELECT slot,state FROM datasets WHERE slot != COALESCE((SELECT value FROM meta WHERE key='active'),'')",
      )
      .iterate();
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
    const row = this.db
      .prepare(
        "SELECT state FROM datasets WHERE slot=? AND slot != COALESCE((SELECT value FROM meta WHERE key='active'),'')",
      )
      .get(id(slotId));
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
      try {
        if (this.db.isTransaction) this.db.exec("ROLLBACK");
      } catch {
        /* Preserve the root transaction error if SQLite already rolled back. */
      }
      throw error;
    }
  }
  private insert(state: State): Workspace {
    const slotId = randomUUID();
    this.db
      .prepare("INSERT INTO datasets (slot,state) VALUES (?,?)")
      .run(slotId, JSON.stringify(state));
    this.db
      .prepare(
        "INSERT INTO meta(key,value) VALUES ('active',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      )
      .run(slotId);
    return { slotId, state };
  }
  async create(setup: Setup) {
    const state = createState(setup, randomUUID(), new Date().toISOString());
    return this.transaction(() => {
      if (this.current())
        throw new DomainError("A household already exists. Refresh to open it.", "conflict");
      return this.insert(state);
    });
  }
  async execute(slotId: string, command: Command) {
    if (!command || typeof command !== "object") throw new DomainError("Invalid command.");
    if (
      command.type === "import-file" ||
      command.type === "import-review" ||
      command.type === "document-entry" ||
      ((command.type === "purchase" ||
        command.type === "income" ||
        command.type === "household-income" ||
        command.type === "personal-expense") &&
        command.payload?.receipt)
    ) {
      const current = this.current();
      if (!current || current.slotId !== slotId)
        throw new DomainError("Active workspace changed. Refresh before posting.", "conflict");
      await verifyReceipts(applyCommand(current.state, command));
    }
    return this.transaction(() => {
      const current = this.current();
      if (!current || current.slotId !== slotId)
        throw new DomainError("Active workspace changed. Refresh before posting.", "conflict");
      const state = applyCommand(current.state, command);
      this.db
        .prepare("UPDATE datasets SET state=? WHERE slot=?")
        .run(JSON.stringify(state), slotId);
      return { slotId, state };
    });
  }
  async restore(value: State, expectedSlot: string | null, expectedRevision: number | null) {
    const state = validateState(value);
    await verifyReceipts(state);
    return this.transaction(() => {
      const current = this.current();
      if (
        (current?.slotId ?? null) !== expectedSlot ||
        (current?.state.revision ?? null) !== expectedRevision
      )
        throw new DomainError("Active workspace changed. Refresh before restoring.", "conflict");
      return this.insert(state);
    });
  }
}

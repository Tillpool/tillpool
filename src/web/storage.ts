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
import {
  summarizeWorkspace,
  validateWorkspaceHistory,
  type WorkspaceCopy,
} from "../shared/workspace-history.js";
import { id } from "../shared/validation.js";

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
function done(t: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error ?? new Error("Storage transaction aborted."));
  });
}
export class BrowserStorage implements Storage {
  private db?: Promise<IDBDatabase>;
  private openDb() {
    return (this.db ??= new Promise((resolve, reject) => {
      const r = indexedDB.open("tillpool-v1", 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore("datasets", { keyPath: "slotId" });
        r.result.createObjectStore("meta");
      };
      r.onsuccess = () => {
        r.result.onversionchange = () => {
          this.db = undefined;
          r.result.close();
        };
        resolve(r.result);
      };
      r.onerror = () => {
        this.db = undefined;
        reject(r.error);
      };
      r.onblocked = () => {
        this.db = undefined;
        reject(new Error("Close other Tillpool tabs to open local storage."));
      };
    }));
  }
  async load(): Promise<Workspace | null> {
    const workspace = await this.readSnapshot(async (t) => {
      const slot = (await request(t.objectStore("meta").get("active"))) as string | undefined;
      return slot
        ? (((await request(t.objectStore("datasets").get(slot))) as Workspace | undefined) ?? null)
        : null;
    });
    if (workspace) workspace.state = validateState(workspace.state);
    return workspace;
  }
  private async readSnapshot<T>(reader: (transaction: IDBTransaction) => Promise<T>): Promise<T> {
    const db = await this.openDb(),
      t = db.transaction(["datasets", "meta"], "readonly"),
      completion = done(t);
    try {
      const result = await reader(t);
      await completion;
      return result;
    } catch (cause) {
      await completion.catch(() => {});
      throw cause;
    }
  }
  async workspaceHistory(): Promise<WorkspaceCopy[]> {
    return this.readSnapshot(async (t) => {
      const active = await request(t.objectStore("meta").get("active"));
      return new Promise<WorkspaceCopy[]>((resolve, reject) => {
        const result: WorkspaceCopy[] = [];
        const cursor = t.objectStore("datasets").openCursor();
        cursor.onerror = () => reject(cursor.error);
        cursor.onsuccess = () => {
          const next = cursor.result;
          if (!next) return resolve(result);
          const slotId = String(next.primaryKey);
          if (slotId !== active) result.push(summarizeWorkspace(slotId, next.value?.state));
          next.continue();
        };
      });
    });
  }
  async readWorkspaceCopy(slotId: string): Promise<Workspace> {
    id(slotId);
    const { active, copy } = await this.readSnapshot(async (t) => {
      const active = await request(t.objectStore("meta").get("active"));
      const copy = (await request(t.objectStore("datasets").get(slotId))) as Workspace | undefined;
      return { active, copy };
    });
    if (!copy || active === slotId)
      throw new DomainError("This retained copy is unavailable. Refresh the list.");
    return { slotId, state: validateState(copy.state) };
  }
  private async write(
    expectedSlot: string | null,
    transform: (current: Workspace | null) => Workspace,
  ): Promise<Workspace> {
    const db = await this.openDb(),
      t = db.transaction(["datasets", "meta"], "readwrite"),
      completion = done(t);
    // All awaits below are IndexedDB requests: keep the transaction alive.
    try {
      const slot = (await request(t.objectStore("meta").get("active"))) as string | undefined;
      if ((slot ?? null) !== expectedSlot)
        throw new DomainError("Active workspace changed. Refresh before posting.", "conflict");
      const current = slot
        ? ((await request(t.objectStore("datasets").get(slot))) as Workspace)
        : null;
      const next = transform(current);
      t.objectStore("datasets").put(next);
      t.objectStore("meta").put(next.slotId, "active");
      await completion;
      return next;
    } catch (error) {
      try {
        t.abort();
      } catch {
        /* Already completed. */
      }
      await completion.catch(() => {});
      throw error;
    }
  }
  async create(setup: Setup) {
    const state = createState(setup, crypto.randomUUID(), new Date().toISOString());
    return this.write(null, () => ({ slotId: crypto.randomUUID(), state }));
  }
  async execute(slotId: string, command: Command) {
    const current = await this.load();
    if (!current || current.slotId !== slotId)
      throw new DomainError("Active workspace changed. Refresh before posting.", "conflict");
    await verifyReceipts(applyCommand(current.state, command));
    return this.write(slotId, (latest) => {
      if (!latest) throw new DomainError("Create a household first.");
      return { slotId, state: applyCommand(latest.state, command) };
    });
  }
  async restore(value: State, expectedSlot: string | null, expectedRevision: number | null) {
    const state = validateState(value);
    await verifyReceipts(state);
    return this.write(expectedSlot, (current) => {
      if ((current?.state.revision ?? null) !== expectedRevision)
        throw new DomainError(
          "Records changed. Refresh and preview the backup again before restoring.",
          "conflict",
        );
      return { slotId: crypto.randomUUID(), state };
    });
  }
}
export class AuthenticationError extends Error {}
export class ServiceStorage implements Storage {
  private async call(path: string, body?: unknown): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(`/api/${path}`, {
        credentials: "same-origin",
        cache: "no-store",
        ...(body === undefined
          ? {}
          : {
              method: "POST",
              headers: { "Content-Type": "application/json", "X-Tillpool-Request": "1" },
              body: JSON.stringify(body),
            }),
      });
    } catch {
      throw new Error(
        "Could not reach the service. Keep your draft and retry; a saved retry will not post twice.",
      );
    }
    if (response.status === 401) {
      let message = "Unlock the service with its access key.";
      try {
        const parsed = (await response.json()) as { error?: unknown };
        if (typeof parsed?.error === "string" && parsed.error.trim()) message = parsed.error;
      } catch {
        /* Fall back to generic unlock prompt on non-JSON 401. */
      }
      throw new AuthenticationError(message);
    }
    let result: unknown;
    try {
      result = await response.json();
    } catch {
      throw new Error(
        "The service response could not be read. Keep your draft and retry to confirm whether it was saved.",
      );
    }
    if (!response.ok)
      throw new DomainError(
        result &&
          typeof result === "object" &&
          "error" in result &&
          typeof result.error === "string"
          ? result.error
          : "Request failed. Keep your draft and retry.",
        response.status === 409 ? "conflict" : "invalid",
      );
    return result;
  }
  private workspace(value: unknown): Workspace {
    if (
      !value ||
      typeof value !== "object" ||
      !("slotId" in value) ||
      !("state" in value) ||
      typeof value.slotId !== "string" ||
      !/^[a-zA-Z0-9._:-]{1,100}$/.test(value.slotId)
    )
      throw new Error(
        "The service returned invalid records. Keep your draft and refresh before retrying.",
      );
    return { slotId: value.slotId, state: validateState(value.state) };
  }
  async login(key: string) {
    await this.call("login", { key });
  }
  async logout() {
    await this.call("logout", {});
  }
  async load() {
    const value = await this.call("workspace");
    return value === null ? null : this.workspace(value);
  }
  async workspaceHistory() {
    return validateWorkspaceHistory(await this.call("workspace-history"));
  }
  async readWorkspaceCopy(slotId: string) {
    const copy = this.workspace(
      await this.call(`workspace-history/${encodeURIComponent(id(slotId))}`),
    );
    if (copy.slotId !== slotId)
      throw new Error("The service returned a different retained copy. Refresh the list.");
    return copy;
  }
  async create(setup: Setup) {
    return this.workspace(await this.call("create", { setup }));
  }
  async execute(slotId: string, command: Command) {
    return this.workspace(await this.call("command", { slotId, command }));
  }
  async restore(
    state: State,
    expectedSlot: string | null,
    expectedRevision: number | null,
    options?: { verifyDocuments: boolean },
  ) {
    return this.workspace(
      await this.call("restore", { state, expectedSlot, expectedRevision, ...options }),
    );
  }
}

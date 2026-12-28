import { checkPrivateDirectory } from "./private-directory.js";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Storage } from "../shared/storage.js";
import type { DocumentRef } from "../shared/workspace.js";
import { canonical, check } from "../shared/validation.js";
import { DocumentStore } from "./documents.js";
import { createWorkingDirectory } from "./working-directories.js";
import {
  exportRecovery,
  prepareRecovery,
  type RecoverySink,
  type PreparedRecovery,
} from "../shared/recovery.js";

export const nativeRecoveryHash = () => {
  const hash = createHash("sha256");
  return {
    update: (bytes: Uint8Array) => hash.update(bytes),
    digest: () => hash.digest(),
  };
};
export interface RecoverySettings {
  enabled: boolean;
  intervalHours: number;
  retention: number;
  directory: string;
  hasPassphrase: boolean;
}
interface PrivateConfig {
  owner: string;
  enabled: boolean;
  intervalHours: number;
  retention: number;
  directory: string;
  passphrase: string;
  lastSuccessfulAt: string | null;
}
export interface RecoveryStatus extends RecoverySettings {
  running: boolean;
  lastSuccessfulAt: string | null;
  lastError: string | null;
  nextBackupAt: string | null;
}
/** Owns recovery configuration, temporary staging and scheduled files; never activates a ledger. */
export class RecoveryService {
  private config!: PrivateConfig;
  private ready: Promise<void>;
  private queue: Promise<unknown> = Promise.resolve();
  private timer?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private running = false;
  private lastError: string | null = null;
  private next: number | null = null;
  private configPath: string;
  constructor(
    private storage: Pick<Storage, "load">,
    private documents: DocumentStore,
    private dataDirectory: string,
    private webRoot?: string,
  ) {
    this.dataDirectory = resolve(dataDirectory);
    this.configPath = join(this.dataDirectory, "recovery-config.json");
    this.ready = this.initialize();
  }
  private async initialize() {
    await mkdir(this.dataDirectory, { recursive: true, mode: 0o700 });
    try {
      this.config = JSON.parse(await readFile(this.configPath, "utf8"));
      this.validate(this.config);
      check(/^[a-f0-9-]{36}$/.test(this.config.owner), "Invalid recovery configuration owner.");
      check(
        this.config.lastSuccessfulAt === null ||
          Number.isFinite(Date.parse(this.config.lastSuccessfulAt)),
        "Invalid recovery timestamp.",
      );
      await chmod(this.configPath, 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      this.config = {
        owner: randomUUID(),
        enabled: false,
        intervalHours: 24,
        retention: 7,
        directory: "",
        passphrase: "",
        lastSuccessfulAt: null,
      };
      await this.persist(this.config);
    }
    if (this.config.directory && this.webRoot !== undefined)
      await checkPrivateDirectory(this.config.directory, this.webRoot);
    this.schedule();
  }
  private validate(config: PrivateConfig) {
    check(typeof config.enabled === "boolean", "Choose whether scheduled backups are enabled.");
    check(
      Number.isInteger(config.intervalHours) &&
        config.intervalHours >= 1 &&
        config.intervalHours <= 168,
      "Choose a backup interval from 1 to 168 hours.",
    );
    check(
      Number.isInteger(config.retention) && config.retention >= 1 && config.retention <= 365,
      "Keep between 1 and 365 backups.",
    );
    check(
      typeof config.directory === "string" &&
        config.directory.length <= 4000 &&
        (!config.directory || isAbsolute(config.directory)),
      "Use an absolute backup directory on the server.",
    );
    check(
      typeof config.passphrase === "string" &&
        (config.passphrase.length === 0 ||
          (config.passphrase.length >= 12 && config.passphrase.length <= 1024)),
      "Use a backup passphrase of 12 to 1024 characters.",
    );
    check(
      !config.enabled || (!!config.directory && !!config.passphrase),
      "Set a directory and passphrase before enabling scheduled backups.",
    );
  }
  private async persist(config: PrivateConfig) {
    const temporary = `${this.configPath}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify(config), { flag: "wx", mode: 0o600 });
      await rename(temporary, this.configPath);
    } finally {
      await rm(temporary, { force: true });
    }
  }
  private async exclusive<T>(fn: () => Promise<T>) {
    check(!this.stopped, "The recovery service is stopping.");
    await this.ready;
    const job = this.queue.then(fn);
    this.queue = job.catch(() => {});
    return job;
  }
  async status(): Promise<RecoveryStatus> {
    await this.ready;
    return {
      enabled: this.config.enabled,
      intervalHours: this.config.intervalHours,
      retention: this.config.retention,
      directory: this.config.directory,
      hasPassphrase: !!this.config.passphrase,
      running: this.running,
      lastSuccessfulAt: this.config.lastSuccessfulAt,
      lastError: this.lastError,
      nextBackupAt: this.next === null ? null : new Date(this.next).toISOString(),
    };
  }
  /** Omitted passphrase preserves the secret; empty string clears it when disabled. */
  async configure(
    update: Partial<Omit<RecoverySettings, "hasPassphrase">> & { passphrase?: string },
  ) {
    return this.exclusive(async () => {
      const allowed = ["enabled", "intervalHours", "retention", "directory", "passphrase"];
      check(
        Object.keys(update).every((key) => allowed.includes(key)),
        "Unknown recovery setting.",
      );
      const config = { ...this.config, ...update };
      this.validate(config);
      if (config.directory && this.webRoot !== undefined)
        await checkPrivateDirectory(config.directory, this.webRoot);
      if (config.enabled) await this.backupDirectory(config.directory);
      await this.persist(config);
      this.config = config;
      this.schedule();
      return this.status();
    });
  }
  private async backupDirectory(directory: string) {
    check(isAbsolute(directory), "Use an absolute backup directory.");
    directory = resolve(directory);
    if (this.webRoot !== undefined) await checkPrivateDirectory(directory, this.webRoot);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const destination = await realpath(directory);
    const documentRoot = await realpath((await this.documents.settings()).directory);
    const withinDocuments = relative(documentRoot, destination);
    check(
      destination !== (await realpath(this.dataDirectory)) &&
        withinDocuments !== "" &&
        (withinDocuments === ".." ||
          withinDocuments.startsWith(`..${sep}`) ||
          isAbsolute(withinDocuments)),
      "Choose a backup directory separate from the document directory and service data root.",
    );
    return destination;
  }
  async *export(passphrase: string, progress?: (message: string) => void) {
    await this.ready;
    const workspace = await this.storage.load();
    check(workspace, "Create or restore a workspace before exporting recovery.");
    yield* exportRecovery(
      workspace.state,
      passphrase,
      async (doc) => {
        const original = await this.documents.download(doc.id);
        try {
          check(
            canonical({ ...original.doc, location: "server" }) ===
              canonical({ ...doc, location: "server" }),
            `Original metadata mismatch: ${doc.name}`,
          );
          return original.stream;
        } catch (error) {
          original.stream.destroy();
          throw error;
        }
      },
      { hash: nativeRecoveryHash, progress },
    );
  }
  /** Private temporary files retain verified bytes without publishing an active catalog. */
  async prepare(source: AsyncIterable<Uint8Array>, passphrase: string): Promise<PreparedRecovery> {
    await this.ready;
    const directory = await createWorkingDirectory(this.dataDirectory, "recovery-stage");
    const staged: { doc: DocumentRef; path: string }[] = [];
    const handles = new Set<Awaited<ReturnType<typeof open>>>();
    let sequence = 0;
    const cleanup = async () => {
      for (const file of handles) await file.close().catch(() => {});
      handles.clear();
      await rm(directory, { recursive: true, force: true });
    };
    const sink: RecoverySink = {
      begin: async (doc) => {
        const path = join(directory, `${sequence++}.blob`);
        const file = await open(path, "wx", 0o600);
        handles.add(file);
        return {
          write: async (bytes) => {
            await file.writeFile(bytes);
          },
          finish: async () => {
            await file.close();
            handles.delete(file);
            staged.push({ doc, path });
          },
        };
      },
      commit: async () => {
        for (const { doc, path } of staged) {
          const stream = createReadStream(path);
          try {
            const start = await this.documents.start(doc);
            let offset = 0;
            // Compare all bytes on ID reuse, including already completed originals.
            for await (const bytes of stream) {
              for (let consumed = 0; consumed < bytes.length;) {
                // Verify the retained prefix separately before extending a partial upload.
                const end = Math.min(
                  bytes.length,
                  offset < start.offset ? consumed + start.offset - offset : bytes.length,
                );
                const chunk = bytes.subarray(consumed, end);
                await this.documents.append(doc.id, offset, chunk);
                offset += chunk.length;
                consumed = end;
              }
            }
            await this.documents.finish(doc.id);
          } finally {
            stream.destroy();
          }
        }
        await cleanup();
      },
      abort: cleanup,
    };
    return prepareRecovery(source, passphrase, sink, "server", { hash: nativeRecoveryHash });
  }
  /** Uses saved user-supplied secret. Also available while recurrence is disabled. */
  async backupNow(): Promise<string> {
    return this.exclusive(async () => {
      check(
        this.config.directory && this.config.passphrase,
        "Configure a backup directory and passphrase first.",
      );
      this.running = true;
      this.lastError = null;
      let part: string | undefined;
      try {
        const root = await this.backupDirectory(this.config.directory);
        const name = `tillpool-recovery-${this.config.owner}-${Date.now()}-${randomUUID()}.tillrec`;
        const final = join(root, name);
        part = `${final}.part`;
        const file = await open(part, "wx", 0o600);
        try {
          for await (const bytes of this.export(this.config.passphrase))
            await file.writeFile(bytes);
          await file.sync();
        } finally {
          await file.close();
        }
        const validation = await prepareRecovery(
          createReadStream(part),
          this.config.passphrase,
          {
            async begin() {
              return { async write() {}, async finish() {} };
            },
            async commit() {},
            async abort() {},
          },
          "server",
          { hash: nativeRecoveryHash },
        );
        await validation.discard();
        await rename(part, final);
        part = undefined;
        this.config.lastSuccessfulAt = new Date().toISOString();
        await this.persist(this.config);
        // Only our exact generated regular-file names, never folders or other services' files.
        const pattern = new RegExp(
          `^tillpool-recovery-${this.config.owner}-[0-9]+-[a-f0-9-]{36}\\.tillrec$`,
        );
        const candidates = [];
        for (const entry of await readdir(root)) {
          if (!pattern.test(entry)) continue;
          const path = join(root, entry),
            metadata = await lstat(path);
          if (metadata.isFile()) candidates.push({ path, modified: metadata.mtimeMs });
        }
        candidates.sort((a, b) =>
          a.path === final
            ? -1
            : b.path === final
              ? 1
              : b.modified - a.modified || b.path.localeCompare(a.path),
        );
        for (const old of candidates.slice(this.config.retention)) {
          if (old.path !== final) await rm(old.path);
        }
        return final;
      } catch (error) {
        this.lastError = error instanceof Error ? error.message : "Scheduled backup failed.";
        throw error;
      } finally {
        if (part) await rm(part, { force: true });
        this.running = false;
        this.schedule();
      }
    });
  }
  private schedule() {
    if (this.timer) clearTimeout(this.timer);
    this.next = null;
    if (this.stopped || !this.config.enabled) return;
    const interval = this.config.intervalHours * 3600000;
    // Failure retries after a full interval, avoiding an immediate retry loop.
    this.next = Math.max(
      Date.now(),
      (this.config.lastSuccessfulAt ? Date.parse(this.config.lastSuccessfulAt) : Date.now()) +
        interval,
    );
    if (this.lastError) this.next = Date.now() + interval;
    this.timer = setTimeout(
      () => {
        void this.backupNow().catch(() => {});
      },
      Math.max(1, this.next - Date.now()),
    );
    this.timer.unref();
  }
  /** Stop admission and timers, then drain accepted work before storage is closed. */
  async close() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.next = null;
    // Initialization can fail during startup; the owner must still be able to close.
    await this.ready.catch(() => {});
    await this.queue;
  }
}

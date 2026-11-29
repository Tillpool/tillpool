import { checkPrivateDirectory } from "./private-directory.js";
import { createHash } from "node:crypto";
import { constants, createReadStream, unlinkSync } from "node:fs";
import {
  mkdir,
  readFile,
  writeFile,
  rename,
  stat,
  open,
  copyFile,
  readdir,
  rm,
  chmod,
  statfs,
  lstat,
} from "node:fs/promises";
import { resolve, join, isAbsolute } from "node:path";
import { canonical, check, id, integer, text } from "../shared/validation.js";
import { validateDocument, MAX_DOCUMENT_BYTES, type DocumentRef } from "../shared/workspace.js";
export const DOCUMENT_CHUNK_BYTES = 4 * 1024 * 1024;
export class DocumentStore {
  private root = "";
  private queue: Promise<unknown> = Promise.resolve();
  private ready: Promise<void>;
  private portableNames = false;
  constructor(
    private configPath: string,
    defaultRoot: string,
    private lockedRoot?: string,
    portableNames?: boolean,
    private webRoot?: string,
  ) {
    this.ready = (async () => {
      let storedNames: boolean | undefined;
      try {
        const config = JSON.parse(await readFile(configPath, "utf8"));
        this.root = resolve(text(config.directory, "Document directory", 4000));
        check(
          config.fileNames === undefined || config.fileNames === "sha256",
          "Unsupported document filename layout.",
        );
        storedNames = config.fileNames === "sha256";
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        this.root = resolve(defaultRoot);
      }
      if (lockedRoot) this.root = resolve(lockedRoot);
      if (this.webRoot !== undefined) await checkPrivateDirectory(this.root, this.webRoot);
      await mkdir(this.root, { recursive: true, mode: 0o700 });
      check(
        portableNames === undefined || storedNames === undefined || portableNames === storedNames,
        "Document filename layout differs. Export a complete backup with the original installation and restore into an empty desktop profile.",
      );
      this.portableNames = storedNames ?? portableNames ?? false;
      if (storedNames === undefined && this.portableNames) {
        check(
          !(await readdir(this.root)).some((name) => /\.(blob|json|part)$/.test(name)),
          "Portable document storage requires an empty directory. Existing files were left unchanged; restore a complete backup into an empty desktop profile.",
        );
        await writeFile(configPath, JSON.stringify({ directory: this.root, fileNames: "sha256" }), {
          flag: "wx",
          mode: 0o600,
        });
      }
    })();
  }
  private async exclusive<T>(fn: () => Promise<T>): Promise<T> {
    await this.ready;
    const job = this.queue.then(fn);
    this.queue = job.catch(() => {});
    return job;
  }
  async settings() {
    await this.ready;
    return {
      directory: this.root,
      adminLocked: !!this.lockedRoot,
      maxFileBytes: MAX_DOCUMENT_BYTES,
      chunkBytes: DOCUMENT_CHUNK_BYTES,
    };
  }
  async configure(directory: unknown) {
    return this.exclusive(async () => {
      check(
        !this.lockedRoot,
        "The administrator set the document directory. Change --documents and restart the service to reconfigure it.",
      );
      const destination = text(directory, "Document directory", 4000);
      check(isAbsolute(destination), "Use an absolute directory path on the server.");
      const next = resolve(destination);
      check(next !== this.root, "Choose a different document directory.");
      if (this.webRoot !== undefined) await checkPrivateDirectory(next, this.webRoot);
      await mkdir(next, { recursive: true, mode: 0o700 });
      check((await readdir(next)).length === 0, "Choose an empty document directory.");
      const files = (await readdir(this.root)).filter((name) =>
        /^[a-zA-Z0-9-]+\.(blob|json|part)$/.test(name),
      );
      // Copy and verify before changing the durable pointer. Keep the previous directory intact.
      for (const name of files) {
        check(
          (await lstat(join(this.root, name))).isFile(),
          "Document storage contains a non-regular file.",
        );
        await copyFile(join(this.root, name), join(next, name), constants.COPYFILE_EXCL);
        await chmod(join(next, name), 0o600);
        check(
          (await this.hash(join(next, name))) === (await this.hash(join(this.root, name))),
          "Document copy verification failed. Original directory remains active.",
        );
      }
      await writeFile(
        `${this.configPath}.tmp`,
        JSON.stringify({ directory: next, ...(this.portableNames ? { fileNames: "sha256" } : {}) }),
        {
          mode: 0o600,
        },
      );
      await rename(`${this.configPath}.tmp`, this.configPath);
      this.root = next;
      return this.settings();
    });
  }
  private key(value: unknown): string {
    const key = id(value);
    check(/^[a-zA-Z0-9-]{1,100}$/.test(key), "Invalid document ID.");
    return key;
  }
  private file(key: string, suffix: string) {
    const validated = this.key(key);
    const filename = this.portableNames
      ? createHash("sha256").update(validated).digest("hex")
      : validated;
    return join(this.root, `${filename}.${suffix}`);
  }
  private async metadata(key: string): Promise<DocumentRef> {
    return validateDocument(JSON.parse(await readFile(this.file(key, "json"), "utf8")));
  }
  async start(value: unknown) {
    return this.exclusive(async () => {
      const doc = validateDocument(value);
      this.key(doc.id);
      check(doc.location === "server", "Choose server document storage.");
      try {
        const previous = await this.metadata(doc.id);
        check(
          canonical(previous) === canonical(doc),
          "Document ID already belongs to another file.",
        );
        const complete = await this.complete(doc.id);
        // Recover a start interrupted after metadata creation but before the empty part file.
        if (!complete) {
          const part = await open(this.file(doc.id, "part"), "a", 0o600);
          await part.close();
        }
        return {
          offset: complete ? doc.size : (await stat(this.file(doc.id, "part"))).size,
          complete,
        };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      await writeFile(this.file(doc.id, "json"), JSON.stringify(doc), { flag: "wx", mode: 0o600 });
      await writeFile(this.file(doc.id, "part"), new Uint8Array(), { flag: "wx", mode: 0o600 });
      return { offset: 0, complete: false };
    });
  }
  private async complete(key: string) {
    try {
      await stat(this.file(key, "blob"));
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return false;
    }
  }
  async append(key: string, offset: number, bytes: Uint8Array) {
    return this.exclusive(async () => {
      integer(offset, 0, MAX_DOCUMENT_BYTES);
      check(
        bytes.length > 0 && bytes.length <= DOCUMENT_CHUNK_BYTES,
        "Upload a chunk of at most 4 MB.",
      );
      const doc = await this.metadata(key);
      check(offset + bytes.length <= doc.size, "Chunk exceeds the declared document size.");
      const complete = await this.complete(key),
        path = this.file(key, complete ? "blob" : "part");
      const current = (await stat(path)).size;
      check(offset <= current, "Upload is missing an earlier chunk.");
      if (offset < current || complete) {
        check(offset + bytes.length <= current, "Chunk overlaps an incomplete upload boundary.");
        const file = await open(path, "r");
        try {
          const existing = Buffer.alloc(bytes.length);
          const read = await file.read(existing, 0, bytes.length, offset);
          check(
            read.bytesRead === bytes.length && existing.equals(bytes),
            "Retried chunk differs from the original bytes.",
          );
        } finally {
          await file.close();
        }
      } else {
        const file = await open(path, "a");
        try {
          await file.writeFile(bytes);
        } finally {
          await file.close();
        }
      }
      return { offset: (await stat(path)).size };
    });
  }
  private async hash(path: string) {
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    return hash.digest("hex");
  }
  async finish(key: string) {
    return this.exclusive(async () => {
      const doc = await this.metadata(key);
      if (await this.complete(key)) return doc;
      check((await stat(this.file(key, "part"))).size === doc.size, "Upload is incomplete.");
      check(
        (await this.hash(this.file(key, "part"))) === doc.sha256,
        "Document checksum failed. Choose the original file and retry with a new upload.",
      );
      await rename(this.file(key, "part"), this.file(key, "blob"));
      return doc;
    });
  }
  async verify(doc: DocumentRef) {
    return this.exclusive(async () => {
      check(
        doc.location === "server" &&
          canonical(await this.metadata(doc.id)) === canonical(doc) &&
          (await this.complete(doc.id)),
        `Missing uploaded document: ${doc.name}`,
      );
    });
  }
  /** Keep cleanup and storage moves out until the verified workspace has activated. */
  async withVerifiedDocuments<T>(documents: DocumentRef[], activate: () => Promise<T>): Promise<T> {
    return this.exclusive(async () => {
      for (const doc of documents) {
        let verified = false;
        try {
          const path = this.file(doc.id, "blob"),
            info = await lstat(path);
          verified =
            doc.location === "server" &&
            canonical(await this.metadata(doc.id)) === canonical(doc) &&
            info.isFile() &&
            info.size === doc.size &&
            (await this.hash(path)) === doc.sha256;
        } catch {
          // Report the source name without disclosing private filesystem paths.
        }
        check(
          verified,
          `Retained document unavailable or changed: ${doc.name}. Verify the complete recovery again before activating.`,
        );
      }
      return activate();
    });
  }
  async download(key: string) {
    return this.exclusive(async () => {
      const doc = await this.metadata(this.key(key));
      check(await this.complete(key), "Document upload is incomplete.");
      const path = this.file(key, "blob");
      check((await stat(path)).size === doc.size, "Document size changed on disk.");
      // Open under the same lock so a subsequent configuration change cannot redirect this download.
      return { doc, stream: createReadStream(path) };
    });
  }
  async inventory() {
    return this.exclusive(async () => {
      const files: { id: string; bytes: number }[] = [];
      let otherBytes = 0;
      for (const name of await readdir(this.root)) {
        if (!/^[a-zA-Z0-9-]+\.(blob|json|part)$/.test(name)) continue;
        const info = await lstat(join(this.root, name));
        if (!info.isFile()) continue;
        if (name.endsWith(".blob")) {
          const originalId = this.portableNames
            ? validateDocument(
                JSON.parse(await readFile(join(this.root, `${name.slice(0, -5)}.json`), "utf8")),
              ).id
            : name.slice(0, -5);
          check(
            this.file(originalId, "blob") === join(this.root, name),
            "Document filename does not match its metadata.",
          );
          files.push({ id: originalId, bytes: info.size });
        } else otherBytes += info.size;
      }
      const fs = await statfs(this.root).catch(() => null);
      return { files, otherBytes, availableBytes: fs ? fs.bavail * fs.bsize : undefined };
    });
  }
  async purge(doc: DocumentRef, authorize: (remove: () => number) => Promise<number>) {
    return this.exclusive(async () => {
      const actual = await this.metadata(doc.id);
      check(canonical(actual) === canonical(doc), "Document metadata changed; deletion stopped.");
      const path = this.file(doc.id, "blob");
      try {
        check(
          (await lstat(path)).isFile() && (await this.hash(path)) === doc.sha256,
          "Original changed; deletion stopped.",
        );
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
        throw error;
      }
      return authorize(() => {
        // The caller must hold its workspace transaction through this synchronous removal.
        unlinkSync(path);
        // Retain immutable metadata to reject ID reuse and explain deliberate deletion.
        return doc.size;
      });
    });
  }
  async cancel(key: string) {
    return this.exclusive(async () => {
      this.key(key);
      check(!(await this.complete(key)), "Completed documents are retained as evidence.");
      await rm(this.file(key, "part"), { force: true });
      await rm(this.file(key, "json"), { force: true });
    });
  }
}

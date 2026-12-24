import { sha256 } from "@noble/hashes/sha2.js";
import { MAX_DOCUMENT_BYTES, validateDocument, type DocumentRef } from "../shared/workspace.js";
import { DomainError, canonical, check } from "../shared/validation.js";
import { AuthenticationError } from "./storage.js";
const CHUNK = 4 * 1024 * 1024;
export function fileSize(bytes: number) {
  return bytes < 1024
    ? `${bytes} B`
    : bytes >= 1024 * 1024 * 1024
      ? `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`
      : bytes >= 1024 * 1024
        ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
        : `${Math.max(1, Math.ceil(bytes / 1024))} KB`;
}
export async function hashFile(
  file: Blob,
  onProgress?: (fraction: number) => void,
): Promise<string> {
  const hash = sha256.create();
  for (let offset = 0; offset < file.size; offset += CHUNK) {
    hash.update(new Uint8Array(await file.slice(offset, offset + CHUNK).arrayBuffer()));
    onProgress?.(Math.min(1, (offset + CHUNK) / file.size));
  }
  return Array.from(hash.digest(), (b) => b.toString(16).padStart(2, "0")).join("");
}
interface DirectoryHandle {
  name: string;
  isSameEntry(other: DirectoryHandle): Promise<boolean>;
  requestPermission(options: { mode: "readwrite" }): Promise<string>;
  getFileHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<{
    getFile(): Promise<File>;
    createWritable(): Promise<{
      write(data: Blob | Uint8Array): Promise<void>;
      close(): Promise<void>;
      abort(): Promise<void>;
    }>;
  }>;
}
const picker = () =>
  (
    window as unknown as {
      showDirectoryPicker?: (options: { mode: "readwrite" }) => Promise<DirectoryHandle>;
    }
  ).showDirectoryPicker;
function request<T>(r: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
let database: Promise<IDBDatabase> | undefined;
function openDatabase() {
  return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open("tillpool-documents-v1", 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore("files");
      r.result.createObjectStore("meta");
    };
    r.onsuccess = () => {
      r.result.onversionchange = () => {
        database = undefined;
        r.result.close();
      };
      resolve(r.result);
    };
    r.onerror = () => {
      database = undefined;
      reject(r.error);
    };
    r.onblocked = () => {
      database = undefined;
      reject(new Error("Close other tabs to open document storage."));
    };
  }));
}
async function get<T>(store: string, key: string): Promise<T | undefined> {
  const d = await openDatabase();
  return request(d.transaction(store).objectStore(store).get(key)) as Promise<T | undefined>;
}
async function put(store: string, key: string, value: unknown) {
  const d = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const t = d.transaction(store, "readwrite");
    t.objectStore(store).put(value, key);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}
/** Detach filesystem-backed File snapshots before their source can be removed. */
async function saveBrowserOriginal(file: File, key: string) {
  const parts: Blob[] = [],
    temporaryKeys: string[] = [],
    prefix = `recovery-copy:${crypto.randomUUID()}:`;
  try {
    for (let offset = 0; offset < file.size; offset += CHUNK) {
      const temporary = `${prefix}${offset}`;
      temporaryKeys.push(temporary);
      // Persist each independent buffer, then retain its storage-backed Blob handle.
      // Keeping slices of the source File would still depend on OPFS staging.
      await put(
        "files",
        temporary,
        new Blob([await file.slice(offset, offset + CHUNK).arrayBuffer()]),
      );
      const stored = await get<Blob>("files", temporary);
      check(stored, "Document copy could not be read from browser storage.");
      parts.push(stored);
    }
    await put("files", key, new File(parts, file.name, { type: file.type }));
  } finally {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction("files", "readwrite");
      for (const temporary of temporaryKeys) transaction.objectStore("files").delete(temporary);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }
}
let localQueue: Promise<unknown> = Promise.resolve();
function localWrite<T>(work: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request("tillpool-document-storage", work);
  const result = localQueue.then(work, work);
  localQueue = result.catch(() => {});
  return result;
}
async function rememberDocument(doc: DocumentRef) {
  const d = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const t = d.transaction("meta", "readwrite"),
      store = t.objectStore("meta");
    const r = store.get("catalog");
    r.onsuccess = () => {
      const catalog = (r.result ?? []) as DocumentRef[];
      store.put([...catalog.filter((item) => item.id !== doc.id), doc], "catalog");
    };
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}
async function setDirectory(directory: DirectoryHandle) {
  const d = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const t = d.transaction("meta", "readwrite"),
      store = t.objectStore("meta");
    store.put(directory, "directory");
    store.put("directory", "mode");
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}
async function api(path: string, value?: unknown, bytes?: Blob): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, {
      credentials: "same-origin",
      cache: "no-store",
      ...(value === undefined && !bytes
        ? {}
        : {
            method: "POST",
            headers: {
              "X-Tillpool-Request": "1",
              "Content-Type": bytes ? "application/octet-stream" : "application/json",
            },
            body: bytes ?? JSON.stringify(value),
          }),
    });
  } catch {
    throw new Error("Could not reach the document service. Keep your files selected and retry.");
  }
  if (response.status === 401)
    throw new AuthenticationError("Unlock the service to use document storage.");
  let result: unknown;
  try {
    result = await response.json();
  } catch {
    throw new Error(
      "The document service response could not be read. Keep your files selected and retry.",
    );
  }
  if (!response.ok)
    throw new DomainError(
      (result as { error?: string }).error ??
        "Document request failed. Keep your files selected and retry.",
    );
  return result;
}
export interface DocumentSettings {
  directory: string;
  adminLocked: boolean;
  maxFileBytes: number;
  chunkBytes: number;
  folderAvailable?: boolean;
  usingBrowser?: boolean;
}
export class DocumentStorage {
  constructor(public local: boolean) {}
  async settings(): Promise<DocumentSettings> {
    if (!this.local) return api("document-storage") as Promise<DocumentSettings>;
    const directory = await get<DirectoryHandle>("meta", "directory"),
      mode = await get<string>("meta", "mode");
    return {
      directory:
        mode === "directory" && directory ? directory.name : "This browser's document storage",
      adminLocked: false,
      maxFileBytes: MAX_DOCUMENT_BYTES,
      chunkBytes: CHUNK,
      folderAvailable: !!picker() && !!navigator.locks,
      usingBrowser: mode !== "directory",
    };
  }
  async configure(directory: string) {
    check(!this.local, "Use Choose local folder for this device.");
    return api("document-storage", { directory });
  }
  async chooseDirectory() {
    const pick = picker();
    check(
      pick,
      "This browser cannot choose local folders. Browser storage is available; a desktop browser supporting folder access can use a local directory.",
    );
    // Ask while the user's click still supplies a browser activation.
    check(navigator.locks, "Folder storage requires a browser supporting shared storage locks.");
    const next = await pick({ mode: "readwrite" });
    return localWrite(async () => {
      const previous = await get<DirectoryHandle>("meta", "directory");
      const catalog = (await get<DocumentRef[]>("meta", "catalog")) ?? [];
      if (previous)
        for (const ref of catalog.filter((r) => r.location === "directory")) {
          check(
            (await previous.requestPermission({ mode: "readwrite" })) === "granted",
            "Allow access to the previous folder to copy existing documents.",
          );
          const original = await (await previous.getFileHandle(`${ref.id}.blob`)).getFile();
          check((await hashFile(original)) === ref.sha256, `Original checksum failed: ${ref.name}`);
          try {
            const existing = await (await next.getFileHandle(`${ref.id}.blob`)).getFile();
            check(
              (await hashFile(existing)) === ref.sha256,
              `The selected folder contains a different file for ${ref.name}. Choose another folder.`,
            );
            continue;
          } catch (error) {
            if ((error as DOMException).name !== "NotFoundError") throw error;
          }
          await this.writeDirectory(next, ref.id, original);
          const copied = await (await next.getFileHandle(`${ref.id}.blob`)).getFile();
          check((await hashFile(copied)) === ref.sha256, `Copy verification failed: ${ref.name}`);
        }
      await setDirectory(next);
      return this.settings();
    });
  }
  async useBrowser() {
    await localWrite(() => put("meta", "mode", "browser"));
  }
  private async writeDirectory(directory: DirectoryHandle, key: string, file: Blob) {
    check(
      (await directory.requestPermission({ mode: "readwrite" })) === "granted",
      "Allow read/write access to the document folder.",
    );
    const writable = await (
      await directory.getFileHandle(`${key}.blob`, { create: true })
    ).createWritable();
    try {
      for (let offset = 0; offset < file.size; offset += CHUNK)
        await writable.write(file.slice(offset, offset + CHUNK));
      await writable.close();
    } catch (error) {
      await writable.abort().catch(() => {});
      throw error;
    }
  }
  async save(
    file: File,
    key: string,
    onProgress?: (message: string) => void,
  ): Promise<DocumentRef> {
    check(
      file.size > 0 && file.size <= MAX_DOCUMENT_BYTES,
      "Choose a nonempty document of at most 1 GB.",
    );
    const sha = await hashFile(file, (n) =>
      onProgress?.(`Checking ${file.name}: ${Math.round(n * 100)}%`),
    );
    return this.local
      ? localWrite(() => this.savePrepared(file, key, sha, onProgress))
      : this.savePrepared(file, key, sha, onProgress);
  }
  private async savePrepared(
    file: File,
    key: string,
    sha: string,
    onProgress?: (message: string) => void,
  ): Promise<DocumentRef> {
    const settings = await this.settings(),
      location = this.local ? (settings.usingBrowser ? "browser" : "directory") : "server";
    const doc = validateDocument({
      id: key,
      storageKey: key,
      name: file.name,
      type: file.type || "application/octet-stream",
      size: file.size,
      sha256: sha,
      location,
    });
    if (!this.local) {
      const start = (await api("documents/start", { document: doc })) as {
        offset: number;
        complete: boolean;
      };
      for (let offset = start.offset; offset < file.size && !start.complete; offset += CHUNK) {
        onProgress?.(`Uploading ${file.name}: ${Math.round((offset / file.size) * 100)}%`);
        await api(
          `documents/${key}/chunk?offset=${offset}`,
          undefined,
          file.slice(offset, offset + CHUNK),
        );
      }
      return validateDocument(await api(`documents/${key}/finish`, {}));
    }
    if (location === "directory") {
      const directory = await get<DirectoryHandle>("meta", "directory");
      check(directory, "Choose a document folder.");
      await this.writeDirectory(directory, key, file);
    } else await saveBrowserOriginal(file, key);
    await rememberDocument(doc);
    return doc;
  }
  async recoveryLocation(): Promise<DocumentRef["location"]> {
    return this.local ? ((await this.settings()).usingBrowser ? "browser" : "directory") : "server";
  }
  /** Capture the actual folder handle, since names alone do not identify a chosen folder. */
  async recoveryDestination() {
    const local = this.local;
    const settings = await this.settings();
    const location = local ? (settings.usingBrowser ? "browser" : "directory") : "server";
    const directory =
      location === "directory" ? await get<DirectoryHandle>("meta", "directory") : undefined;
    const verify = async () => {
      const current = await this.settings();
      check(
        this.local === local &&
          (await this.recoveryLocation()) === location &&
          current.directory === settings.directory,
        "Document destination changed. Verify the recovery bundle again with current storage settings.",
      );
      if (directory) {
        const selected = await get<DirectoryHandle>("meta", "directory");
        check(
          selected && (await directory.isSameEntry(selected)),
          "Document folder changed. Verify the recovery bundle again with the selected folder.",
        );
      }
    };
    await verify();
    return { location: location as DocumentRef["location"], verify };
  }
  /** Publish verified recovery evidence without the ordinary upload API's replacement semantics. */
  async publishRecovery(
    file: File,
    ref: DocumentRef,
    destinationLocation: DocumentRef["location"] = ref.location,
    verifyDestination?: () => Promise<void>,
  ): Promise<DocumentRef> {
    const doc = validateDocument({ ...ref, location: destinationLocation });
    check(
      file.name === doc.name && file.type === doc.type && file.size === doc.size,
      "Recovery original metadata does not match its document reference.",
    );
    check((await hashFile(file)) === doc.sha256, `Recovery original checksum failed: ${doc.name}`);
    const target = await this.recoveryDestination();
    const verify = async () => {
      await target.verify();
      await verifyDestination?.();
      check(
        target.location === destinationLocation,
        "Document destination changed. Verify the recovery bundle again with current storage settings.",
      );
    };
    const publish = async () => {
      await verify();
      if (!this.local) {
        const start = (await api("documents/start", { document: doc })) as { offset: number };
        // Replay every byte, including completed IDs and partial uploads, to verify immutable reuse.
        for (let offset = 0; offset < file.size;) {
          // A staged service restore may have left a prefix shorter than our upload chunk.
          const end = Math.min(
            file.size,
            offset + CHUNK,
            offset < start.offset ? start.offset : file.size,
          );
          await verify();
          await api(
            `documents/${encodeURIComponent(doc.id)}/chunk?offset=${offset}`,
            undefined,
            file.slice(offset, end),
          );
          offset = end;
        }
        await verify();
        const actual = validateDocument(
          await api(`documents/${encodeURIComponent(doc.id)}/finish`, {}),
        );
        check(canonical(actual) === canonical(doc), "Published document metadata changed.");
        await verify();
        return actual;
      }
      const previous = ((await get<DocumentRef[]>("meta", "catalog")) ?? []).find(
        (item) => item.id === doc.id,
      );
      check(
        !previous || canonical({ ...previous, location: doc.location }) === canonical(doc),
        "Document ID already belongs to another file.",
      );
      let existing: Blob | undefined;
      const directory =
        doc.location === "directory" ? await get<DirectoryHandle>("meta", "directory") : undefined;
      if (doc.location === "directory") {
        check(directory, "Choose a document folder.");
        check(
          (await directory.requestPermission({ mode: "readwrite" })) === "granted",
          "Allow read/write access to the document folder.",
        );
        try {
          existing = await (await directory.getFileHandle(`${doc.id}.blob`)).getFile();
        } catch (error) {
          if ((error as DOMException).name !== "NotFoundError") throw error;
        }
      } else existing = await get<Blob>("files", doc.id);
      if (existing) {
        check(
          existing.size === doc.size && (await hashFile(existing)) === doc.sha256,
          "Document ID already contains different original bytes.",
        );
        for (let offset = 0; offset < file.size; offset += CHUNK) {
          const a = new Uint8Array(await existing.slice(offset, offset + CHUNK).arrayBuffer());
          const b = new Uint8Array(await file.slice(offset, offset + CHUNK).arrayBuffer());
          check(
            a.every((value, index) => value === b[index]),
            "Document ID already contains different original bytes.",
          );
        }
      } else if (directory) await this.writeDirectory(directory, doc.id, file);
      else await saveBrowserOriginal(file, doc.id);
      await rememberDocument(doc);
      await verify();
      return doc;
    };
    if (!this.local) return publish();
    check(
      navigator.locks,
      "Safe recovery publication requires a browser supporting shared storage locks.",
    );
    // Call the unlocked implementation directly: save() would acquire this same lock again.
    return localWrite(publish);
  }
  async read(ref: DocumentRef): Promise<Blob> {
    if (!this.local) {
      let response: Response;
      try {
        response = await fetch(`/api/documents/${encodeURIComponent(ref.id)}`, {
          credentials: "same-origin",
          cache: "no-store",
        });
      } catch {
        throw new Error("Could not reach the document service. Check your connection and retry.");
      }
      if (response.status === 401)
        throw new AuthenticationError("Unlock the service to open documents.");
      if (!response.ok)
        throw new Error(
          "Document is unavailable in this service. Restore its original document storage directory.",
        );
      const blob = await response.blob();
      check(
        blob.size === ref.size && (await hashFile(blob)) === ref.sha256,
        "Document integrity check failed.",
      );
      return blob;
    }
    let blob: Blob | undefined;
    if (ref.location === "directory") {
      const directory = await get<DirectoryHandle>("meta", "directory");
      check(directory, "Reconnect the original document folder in Document storage settings.");
      check(
        (await directory.requestPermission({ mode: "readwrite" })) === "granted",
        "Allow access to the document folder.",
      );
      blob = await (await directory.getFileHandle(`${ref.id}.blob`)).getFile();
    } else blob = await get<Blob>("files", ref.id);
    check(
      blob && blob.size === ref.size,
      "Document unavailable. Restore the original files along with your ledger backup.",
    );
    check((await hashFile(blob)) === ref.sha256, "Document integrity check failed.");
    return blob;
  }
  async download(ref: DocumentRef) {
    if (!this.local) {
      await api("document-storage");
      const a = document.createElement("a");
      a.href = `/api/documents/${encodeURIComponent(ref.id)}`;
      a.download = ref.name;
      a.click();
      return;
    }
    const blob = await this.read(ref),
      url = URL.createObjectURL(blob),
      a = document.createElement("a");
    a.href = url;
    a.download = ref.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}

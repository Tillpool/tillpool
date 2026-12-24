import { randomUUID } from "node:crypto";
import { lstat, open, rename, rm, type FileHandle } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

const WINDOWS_RESERVED = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i;

function sanitizeExportBase(raw: string) {
  const leaf = basename(raw.replaceAll("\\", "/"))
    // Control characters and platform filename metacharacters cannot enter a save suggestion.
    // oxlint-disable-next-line eslint/no-control-regex
    .replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, "_")
    .replace(/[. ]+$/g, "")
    .trim();
  if (!leaf || leaf === "." || leaf === ".." || WINDOWS_RESERVED.test(leaf)) return null;
  return leaf;
}

export function exportName(value: unknown) {
  if (typeof value !== "string" || value.length > 240 || !value.trim())
    throw new Error("Invalid export filename.");
  const sanitized = sanitizeExportBase(value);
  if (!sanitized) throw new Error("Invalid export filename.");
  return sanitized;
}

export function safeDownloadName(value: unknown) {
  if (typeof value !== "string") return "tillpool-download";
  const trimmed = value.trim().slice(0, 240);
  return sanitizeExportBase(trimmed) ?? "tillpool-download";
}
async function identity(path: string) {
  try {
    const stat = await lstat(path, { bigint: true });
    return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}`;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
/** A single bounded stream; publish only complete files and never remove the user's destination. */
export class FileExport {
  private active?: {
    token: string;
    path: string;
    temporary: string;
    original: string | null;
    handle: FileHandle;
  };
  private queue: Promise<unknown> = Promise.resolve();
  private ordered<T>(action: () => Promise<T>): Promise<T> {
    const result = this.queue.then(action);
    this.queue = result.catch(() => {});
    return result;
  }
  begin(path: string) {
    return this.ordered(async () => {
      if (this.active) throw new Error("An export is already open.");
      const temporary = join(dirname(path), `.tillpool-${randomUUID()}.part`);
      const original = await identity(path);
      const handle = await open(temporary, "wx", 0o600);
      const token = randomUUID();
      this.active = { token, path, temporary, original, handle };
      return token;
    });
  }
  write(token: unknown, bytes: unknown) {
    return this.ordered(async () => {
      const current = this.get(token);
      if (!(bytes instanceof Uint8Array) || bytes.byteLength > 1024 * 1024)
        throw new Error("Invalid export chunk.");
      let offset = 0;
      while (offset < bytes.length)
        offset += (await current.handle.write(bytes, offset, bytes.length - offset)).bytesWritten;
    });
  }
  finish(token: unknown) {
    return this.ordered(async () => {
      const current = this.get(token);
      try {
        await current.handle.sync();
        await current.handle.close();
        if ((await identity(current.path)) !== current.original)
          throw new Error("The destination changed while exporting. Save to a new file.");
        await rename(current.temporary, current.path);
      } finally {
        await this.discard(current);
      }
    });
  }
  abort(token?: unknown) {
    return this.ordered(async () => {
      if (!this.active) return;
      const current = token === undefined ? this.active : this.get(token);
      await this.discard(current);
    });
  }
  private async discard(current: NonNullable<FileExport["active"]>) {
    try {
      await current.handle.close();
    } finally {
      this.active = undefined;
      await rm(current.temporary, { force: true });
    }
  }
  private get(token: unknown) {
    if (!this.active || typeof token !== "string" || token !== this.active.token)
      throw new Error("Export is not open.");
    return this.active;
  }
}

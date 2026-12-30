import {
  DomainError,
  MAX_RECEIPT_BYTES,
  MAX_STATE_BYTES,
  validateReceipt,
  validateState,
  type Command,
  type Receipt,
  type State,
} from "./domain.js";
import { bytesToHex, utf8Bytes } from "./validation.js";
let cachedAsciiDecoder: TextDecoder | undefined;
let cachedB64Bytes: Uint8Array | undefined;
function getAsciiDecoder() {
  return (cachedAsciiDecoder ??= new TextDecoder("ascii"));
}
function getB64Bytes() {
  return (cachedB64Bytes ??= utf8Bytes(
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/",
  ));
}
const ITERATIONS = 600000;
export function toBase64(bytes: Uint8Array): string {
  const len = bytes.length;
  if (len === 0) return "";
  const b64 = getB64Bytes();
  const out = new Uint8Array(Math.ceil(len / 3) * 4);
  let i = 0;
  let j = 0;
  for (; i + 2 < len; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    out[j++] = b64[n >>> 18]!;
    out[j++] = b64[(n >>> 12) & 63]!;
    out[j++] = b64[(n >>> 6) & 63]!;
    out[j++] = b64[n & 63]!;
  }
  if (i < len) {
    const n = (bytes[i]! << 16) | (i + 1 < len ? bytes[i + 1]! << 8 : 0);
    out[j++] = b64[n >>> 18]!;
    out[j++] = b64[(n >>> 12) & 63]!;
    out[j++] = i + 1 < len ? b64[(n >>> 6) & 63]! : 61;
    out[j++] = 61;
  }
  return getAsciiDecoder().decode(out);
}
export function fromBase64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const len = bin.length;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export async function checksum(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
}
export async function makeReceipt(
  file: { name: string; type: string; size?: number; arrayBuffer(): Promise<ArrayBuffer> },
  id: string,
): Promise<Receipt> {
  if (
    file.size !== undefined &&
    (!Number.isSafeInteger(file.size) || file.size < 1 || file.size > MAX_RECEIPT_BYTES)
  )
    throw new DomainError("Choose a nonempty evidence file no larger than 2 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length < 1 || bytes.length > MAX_RECEIPT_BYTES)
    throw new DomainError("Choose a nonempty evidence file no larger than 2 MB.");
  return validateReceipt({
    id,
    name: file.name,
    type: file.type || "application/octet-stream",
    size: bytes.length,
    sha256: await checksum(bytes),
    data: toBase64(bytes),
  });
}
async function verifyInBatches<T>(
  items: readonly T[],
  batchSize: number,
  verify: (item: T) => Promise<void>,
): Promise<void> {
  for (let i = 0; i < items.length; i += batchSize) {
    const end = Math.min(i + batchSize, items.length);
    const promises: Promise<void>[] = [];
    for (let j = i; j < end; j++) promises.push(verify(items[j]!));
    const results = await Promise.allSettled(promises);
    for (const r of results) if (r.status === "rejected") throw r.reason;
  }
}
export async function verifyReceipts(state: State): Promise<void> {
  await verifyInBatches(state.imports, 8, async (source) => {
    if ((await checksum(utf8Bytes(source.sourceText))) !== source.sha256)
      throw new DomainError(`CSV checksum failed: ${source.fileName}`);
  });
  await verifyInBatches(state.receipts, 8, async (r) => {
    if ((await checksum(fromBase64(r.data))) !== r.sha256)
      throw new DomainError(`Receipt checksum failed: ${r.name}`);
  });
}
/** Verify only newly supplied CSV or receipt bytes on a live command before persisting. */
export async function verifyCommandAttachments(command: Command): Promise<void> {
  if (!command || typeof command !== "object") return;
  const raw = command as { type?: unknown; payload?: unknown };
  const payload =
    raw.payload && typeof raw.payload === "object"
      ? (raw.payload as Record<string, unknown>)
      : null;
  if (!payload) return;
  if (raw.type === "import-file") {
    if (typeof payload.sourceText === "string" && typeof payload.sha256 === "string") {
      if ((await checksum(utf8Bytes(payload.sourceText))) !== payload.sha256)
        throw new DomainError(
          `CSV checksum failed: ${typeof payload.fileName === "string" ? payload.fileName : ""}`,
        );
    }
    return;
  }
  let rawReceipt: unknown;
  if (
    raw.type === "purchase" ||
    raw.type === "income" ||
    raw.type === "household-income" ||
    raw.type === "personal-expense"
  ) {
    rawReceipt = payload.receipt;
  } else if (raw.type === "document-entry") {
    const entry =
      payload.entry && typeof payload.entry === "object"
        ? (payload.entry as { payload?: unknown })
        : null;
    const entryPayload =
      entry?.payload && typeof entry.payload === "object"
        ? (entry.payload as Record<string, unknown>)
        : null;
    rawReceipt = entryPayload?.receipt;
  }
  if (!rawReceipt) return;
  const r = validateReceipt(rawReceipt);
  if ((await checksum(fromBase64(r.data))) !== r.sha256)
    throw new DomainError(`Receipt checksum failed: ${r.name}`);
}
async function key(
  password: string,
  salt: Uint8Array<ArrayBuffer>,
  usage: KeyUsage[],
): Promise<CryptoKey> {
  if (password.length < 12 || password.length > 1024)
    throw new DomainError("Use a backup passphrase with at least 12 characters.");
  const material = await crypto.subtle.importKey("raw", utf8Bytes(password), "PBKDF2", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: ITERATIONS, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    usage,
  );
}
export async function encryptBackup(state: State, password: string): Promise<string> {
  state = validateState(state);
  await verifyReceipts(state);
  const salt = crypto.getRandomValues(new Uint8Array(16)),
    iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: utf8Bytes("tillpool-backup:1") },
    await key(password, salt, ["encrypt"]),
    utf8Bytes(JSON.stringify(state)),
  );
  return JSON.stringify(
    {
      format: "tillpool-encrypted-backup",
      version: 1,
      algorithm: "AES-256-GCM",
      kdf: "PBKDF2-SHA256",
      iterations: ITERATIONS,
      salt: toBase64(salt),
      iv: toBase64(iv),
      data: toBase64(new Uint8Array(data)),
    },
    null,
    2,
  );
}
export async function decryptBackup(input: string, password: string): Promise<State> {
  if (input.length > MAX_STATE_BYTES * 2)
    throw new DomainError("Backup is too large for this slice.");
  let e: Record<string, unknown>;
  try {
    e = JSON.parse(input) as Record<string, unknown>;
  } catch {
    throw new DomainError("Choose a Tillpool encrypted backup file.");
  }
  if (
    !e ||
    e.format !== "tillpool-encrypted-backup" ||
    e.version !== 1 ||
    e.algorithm !== "AES-256-GCM" ||
    e.kdf !== "PBKDF2-SHA256" ||
    e.iterations !== ITERATIONS ||
    typeof e.salt !== "string" ||
    typeof e.iv !== "string" ||
    typeof e.data !== "string"
  )
    throw new DomainError("Unsupported backup format.");
  let clear: ArrayBuffer;
  try {
    const salt = fromBase64(e.salt),
      iv = fromBase64(e.iv);
    if (salt.length !== 16 || iv.length !== 12) throw new Error("Invalid encryption parameters");
    clear = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: utf8Bytes("tillpool-backup:1") },
      await key(password, salt, ["decrypt"]),
      fromBase64(e.data),
    );
  } catch {
    throw new DomainError("Could not unlock backup. Check the passphrase and file integrity.");
  }
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(clear));
  } catch {
    throw new DomainError("Backup contents are not valid.");
  }
  const state = validateState(value);
  await verifyReceipts(state);
  return state;
}

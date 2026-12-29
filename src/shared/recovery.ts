import { DomainError, MAX_STATE_BYTES, validateState, type State } from "./domain.js";
import { verifyReceipts } from "./backup.js";
import { inboxApprovalKey } from "./inbox-approval.js";
import { bytesToHex, canonical, check } from "./validation.js";
import { retainedMediaDocuments } from "./media.js";
import { intakeSource, type DocumentRef, type IntakeItem } from "./workspace.js";

export const RECOVERY_CHUNK_BYTES = 1024 * 1024;
const MAGIC = new TextEncoder().encode("FINREC03");
const HEADER_BYTES = 32;
const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { fatal: true });
export interface RecoveryHash {
  update(bytes: Uint8Array): unknown;
  digest(): Uint8Array;
}
export type RecoveryHashFactory = () => RecoveryHash;
export type RecoverySource = (document: DocumentRef) => Promise<AsyncIterable<Uint8Array>>;
export interface RecoverySink {
  /** Writes must remain isolated from active document storage until commit. */
  begin(document: DocumentRef): Promise<{
    write(bytes: Uint8Array): Promise<void>;
    finish(): Promise<void>;
  }>;
  commit(): Promise<void>;
  /** Remove only this restore's temporary files. Safe after partial commit. */
  abort(): Promise<void>;
}
export interface PreparedRecovery {
  state: State;
  documents: DocumentRef[];
  /** Call after explicit confirmation, before Storage.restore with captured concurrency guards. */
  commitDocuments(): Promise<void>;
  discard(): Promise<void>;
}
export interface RecoveryOptions {
  hash: RecoveryHashFactory;
  progress?: (message: string) => void;
}
function hex(bytes: Uint8Array): string {
  return bytesToHex(bytes);
}
/** Includes historical intake versions, even when a document is no longer in the current inbox. */
export function recoveryDocuments(state: State): DocumentRef[] {
  // Exports use locale-independent code-unit order; imports authenticate each document ID.
  return retainedMediaDocuments(state).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
/** Only storage locations and their corresponding command identities change. */
export function remapRecoveryState(
  value: State,
  location: DocumentRef["location"],
  prevalidated = false,
): State {
  const state = structuredClone(prevalidated ? value : validateState(value));
  const opsById = new Map(state.operations.map((op) => [op.id, op]));
  const previous = new Map<string, IntakeItem>();
  for (const change of state.workspaceChanges) {
    if (change.type === "media") {
      if (change.value.replacement) change.value.replacement.location = location;
      const operation = opsById.get(change.id);
      check(operation, "Missing media operation.");
      operation.fingerprint = canonical({
        type: "workspace-change",
        payload: { kind: change.type, value: change.value },
      });
      continue;
    }
    if (change.type !== "intake") continue;
    const validApprovals = new Set<string>();
    for (const draft of change.value.drafts ?? [])
      if (draft.approval?.key === inboxApprovalKey(change.value, draft.proposal))
        validApprovals.add(draft.id);
    for (const doc of change.value.documents) doc.location = location;
    for (const draft of change.value.drafts ?? [])
      if (draft.approval && validApprovals.has(draft.id))
        draft.approval.key = inboxApprovalKey(change.value, draft.proposal);
    const operation = opsById.get(change.id);
    check(operation, "Missing intake operation.");
    if (change.documentCommand) {
      const source = previous.get(change.value.id);
      check(source, "Missing original document entry source.");
      change.documentCommand.source = intakeSource(source);
      operation.fingerprint = canonical({
        type: "document-entry",
        payload: change.documentCommand,
      });
    } else
      operation.fingerprint = canonical({
        type: "workspace-change",
        payload: { kind: change.type, value: change.value },
      });
    previous.set(change.value.id, change.value);
  }
  return validateState(state);
}
async function derive(password: string, header: Uint8Array<ArrayBuffer>, usage: KeyUsage[]) {
  check(
    password.length >= 12 && password.length <= 1024,
    "Use a recovery passphrase of 12 to 1024 characters.",
  );
  const material = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: header.slice(8, 24), iterations: 600000, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    usage,
  );
}
function parameters(
  header: Uint8Array<ArrayBuffer>,
  prefix: Uint8Array<ArrayBuffer>,
  index: number,
) {
  const iv = new Uint8Array(12);
  iv.set(header.subarray(24));
  new DataView(iv.buffer).setUint32(8, index);
  const additionalData = new Uint8Array(HEADER_BYTES + prefix.length);
  additionalData.set(header);
  additionalData.set(prefix, HEADER_BYTES);
  return { name: "AES-GCM", iv, additionalData, tagLength: 128 };
}
/** Normalizes arbitrarily sized source chunks without buffering an entire original. */
async function* chunks(source: AsyncIterable<Uint8Array>) {
  let pending = new Uint8Array(RECOVERY_CHUNK_BYTES),
    used = 0;
  for await (const bytes of source) {
    for (let offset = 0; offset < bytes.length;) {
      const count = Math.min(pending.length - used, bytes.length - offset);
      pending.set(bytes.subarray(offset, offset + count), used);
      offset += count;
      used += count;
      if (used === pending.length) {
        yield pending;
        pending = new Uint8Array(RECOVERY_CHUNK_BYTES);
        used = 0;
      }
    }
  }
  if (used) yield pending.slice(0, used);
}
export async function* exportRecovery(
  value: State,
  password: string,
  source: RecoverySource,
  options: RecoveryOptions,
): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const state = validateState(structuredClone(value));
  await verifyReceipts(state);
  const docs = recoveryDocuments(state);
  const header = new Uint8Array(HEADER_BYTES);
  header.set(MAGIC);
  crypto.getRandomValues(header.subarray(8));
  const key = await derive(password, header, ["encrypt"]);
  let index = 0,
    total = 0;
  async function frame(type: number, clear: Uint8Array<ArrayBuffer>) {
    check(index < 0xffffffff, "Recovery bundle contains too many frames.");
    const prefix = new Uint8Array(9);
    const view = new DataView(prefix.buffer);
    view.setUint32(0, clear.length + 16);
    prefix[4] = type;
    view.setUint32(5, index);
    const encrypted = new Uint8Array(
      await crypto.subtle.encrypt(parameters(header, prefix, index++), key, clear),
    );
    const result = new Uint8Array(prefix.length + encrypted.length);
    result.set(prefix);
    result.set(encrypted, prefix.length);
    return result;
  }
  yield header;
  const ledger = enc.encode(JSON.stringify(state));
  for (let offset = 0; offset < ledger.length; offset += RECOVERY_CHUNK_BYTES)
    yield await frame(1, ledger.slice(offset, offset + RECOVERY_CHUNK_BYTES));
  yield await frame(4, new Uint8Array());
  for (const doc of docs) {
    options.progress?.(`Backing up ${doc.name}`);
    yield await frame(5, enc.encode(doc.id));
    let size = 0;
    const hash = options.hash();
    for await (const bytes of chunks(await source(doc))) {
      size += bytes.length;
      check(size <= doc.size, `Original size mismatch: ${doc.name}`);
      hash.update(bytes);
      yield await frame(2, bytes);
    }
    check(
      size === doc.size && hex(hash.digest()) === doc.sha256,
      `Original missing or corrupt: ${doc.name}`,
    );
    total += size;
  }
  yield await frame(
    3,
    enc.encode(JSON.stringify({ documents: docs.length, bytes: total, frames: index })),
  );
}
class Reader {
  private iterator: AsyncIterator<Uint8Array>;
  private pending: Uint8Array = new Uint8Array(0);
  private offset = 0;
  constructor(source: AsyncIterable<Uint8Array>) {
    this.iterator = source[Symbol.asyncIterator]();
  }
  async read(size: number, eof = false): Promise<Uint8Array<ArrayBuffer> | null> {
    const result = new Uint8Array(size);
    let used = 0;
    while (used < size) {
      if (this.offset === this.pending.length) {
        const next = await this.iterator.next();
        if (next.done) {
          check(
            eof && used === 0,
            "Recovery bundle is truncated; its authenticated footer is required.",
          );
          return null;
        }
        this.pending = next.value;
        this.offset = 0;
        if (!this.pending.length) continue;
      }
      const count = Math.min(size - used, this.pending.length - this.offset);
      result.set(this.pending.subarray(this.offset, this.offset + count), used);
      used += count;
      this.offset += count;
    }
    return result;
  }
  async close() {
    await this.iterator.return?.();
  }
}
/** Never activates ledger or originals. Any parse/authentication failure aborts the staging sink. */
export async function prepareRecovery(
  source: AsyncIterable<Uint8Array>,
  password: string,
  sink: RecoverySink,
  location: DocumentRef["location"],
  options: RecoveryOptions,
): Promise<PreparedRecovery> {
  const reader = new Reader(source);
  try {
    const header = (await reader.read(HEADER_BYTES))!;
    check(
      MAGIC.every((byte, i) => header[i] === byte),
      "Unsupported recovery format. Choose a complete Tillpool FINREC03 recovery bundle.",
    );
    const key = await derive(password, header, ["decrypt"]);
    let index = 0;
    async function frame() {
      const prefix = (await reader.read(9))!;
      const view = new DataView(prefix.buffer);
      const length = view.getUint32(0);
      check(
        index < 0xffffffff &&
          length >= 16 &&
          length <= RECOVERY_CHUNK_BYTES + 16 &&
          view.getUint32(5) === index,
        "Invalid recovery frame length or sequence.",
      );
      const encrypted = (await reader.read(length))!;
      let clear: Uint8Array<ArrayBuffer>;
      try {
        clear = new Uint8Array(
          await crypto.subtle.decrypt(parameters(header, prefix, index), key, encrypted),
        );
      } catch {
        throw new DomainError(
          "Could not unlock recovery bundle. Check the passphrase and file integrity.",
        );
      }
      index++;
      return { type: prefix[4], clear };
    }
    const ledger: Uint8Array<ArrayBuffer>[] = [];
    let ledgerSize = 0;
    for (;;) {
      const next = await frame();
      if (next.type === 4) {
        check(next.clear.length === 0 && ledgerSize > 0, "Invalid ledger terminator.");
        break;
      }
      check(next.type === 1 && next.clear.length > 0, "Missing recovery ledger.");
      ledgerSize += next.clear.length;
      check(ledgerSize <= MAX_STATE_BYTES, "Recovery ledger is too large.");
      ledger.push(next.clear);
    }
    const bytes = new Uint8Array(ledgerSize);
    let position = 0;
    for (const part of ledger) {
      bytes.set(part, position);
      position += part.length;
    }
    let parsedLedger: unknown;
    try {
      parsedLedger = JSON.parse(dec.decode(bytes));
    } catch {
      throw new DomainError("Invalid recovery ledger JSON.");
    }
    const original = validateState(parsedLedger);
    await verifyReceipts(original);
    recoveryDocuments(original);
    const state = remapRecoveryState(original, location, true);
    const documents = recoveryDocuments(state);
    let total = 0;
    const remaining = new Map(documents.map((doc) => [doc.id, doc]));
    for (let file = 0; file < documents.length; file++) {
      const metadata = await frame();
      check(metadata.type === 5 && metadata.clear.length > 0, "Missing recovery document ID.");
      let docId: string;
      try {
        docId = dec.decode(metadata.clear);
      } catch {
        throw new DomainError("Invalid recovery document metadata.");
      }
      const doc = remaining.get(docId);
      check(doc, "Duplicate or unknown recovery document ID.");
      options.progress?.(`Verifying ${doc.name}`);
      const writer = await sink.begin(doc),
        hash = options.hash();
      let size = 0;
      while (size < doc.size) {
        const next = await frame();
        check(
          next.type === 2 && next.clear.length > 0 && size + next.clear.length <= doc.size,
          `Invalid document frames: ${doc.name}`,
        );
        size += next.clear.length;
        hash.update(next.clear);
        await writer.write(next.clear);
      }
      check(hex(hash.digest()) === doc.sha256, `Original checksum failed: ${doc.name}`);
      await writer.finish();
      remaining.delete(doc.id);
      total += size;
    }
    const footerIndex = index,
      footer = await frame();
    let footerText: string;
    try {
      footerText = dec.decode(footer.clear);
    } catch {
      throw new DomainError("Invalid or missing recovery footer.");
    }
    check(
      footer.type === 3 &&
        footerText ===
          JSON.stringify({ documents: documents.length, bytes: total, frames: footerIndex }),
      "Invalid or missing recovery footer.",
    );
    check((await reader.read(1, true)) === null, "Extra data after recovery footer.");
    let lifecycle: "prepared" | "committing" | "committed" | "discarded" = "prepared";
    let publication: Promise<void> | undefined;
    let disposal: Promise<void> | undefined;
    return {
      state,
      documents,
      async commitDocuments() {
        check(lifecycle === "prepared", "Recovery is no longer awaiting activation.");
        lifecycle = "committing";
        publication = Promise.resolve().then(() => sink.commit());
        try {
          await publication;
          if (!disposal) lifecycle = "committed";
        } catch (error) {
          if (!disposal) lifecycle = "prepared";
          throw error;
        }
      },
      discard() {
        if (disposal) return disposal;
        lifecycle = "discarded";
        disposal = (async () => {
          await publication?.catch(() => {});
          await sink.abort();
        })();
        return disposal;
      },
    };
  } catch (error) {
    await sink.abort().catch(() => {});
    throw error;
  } finally {
    await reader.close().catch(() => {});
  }
}

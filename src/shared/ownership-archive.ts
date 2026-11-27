import { fromBase64, verifyReceipts } from "./backup.js";
import { validateState, type State } from "./domain.js";
import { EXPORT_TYPES, exportCsv } from "./exports.js";
import { recoveryDocuments, type RecoveryOptions, type RecoverySource } from "./recovery.js";
import { streamTarArchive, type TarMember } from "./tar.js";
import { check, timestamp } from "./validation.js";

const encoder = new TextEncoder();
const json = (value: unknown) => encoder.encode(JSON.stringify(value, null, 2) + "\n");
const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
const packedSize = (size: number) => 512 + Math.ceil(size / 512) * 512;
const fileName = (prefix: string, index: number, name: string) =>
  `${prefix}/${String(index + 1).padStart(6, "0")}-${
    name
      .normalize("NFKD")
      .replace(/[^a-zA-Z0-9._-]/g, "_")
      .slice(0, 60) || "file"
  }`;

/** Open, documented export independent of browsers, Node, or a future desktop host. */
export function createOwnershipArchive(
  value: State,
  source: RecoverySource,
  options: RecoveryOptions,
  createdAt = new Date().toISOString(),
) {
  const state = validateState(structuredClone(value));
  timestamp(createdAt);
  const members: {
    path: string;
    size: number;
    kind: string;
    sha256: string;
    id?: string;
    originalName?: string;
    mediaType?: string;
    content?: Uint8Array<ArrayBuffer>;
    document?: ReturnType<typeof recoveryDocuments>[number];
  }[] = [];
  function textFile(path: string, content: Uint8Array<ArrayBuffer>, kind: string) {
    members.push({ path, size: content.length, kind, sha256: "0".repeat(64), content });
  }
  textFile(
    "README.txt",
    encoder.encode(
      "Tillpool open data archive\n\n" +
        "UNENCRYPTED private financial data. Store and share with care.\n\n" +
        "workspace.json contains the complete current workspace, including all books, years, audit history, tax facts, source text, embedded receipts and intentional media deletion history. Money uses exact decimal strings; fields ending in Cents are integer cents in USD. csv/ contains every standard CSV view without book or date filters; these overlap and must not be added together. CSV text cells are protected against spreadsheet formulas. The JSON preserves the original values.\n\n" +
        "documents/ contains every retained external original and replacement referenced by this workspace, including historical versions. receipts/ extracts embedded evidence; imports/ extracts original bank statement text. These duplicate data in workspace.json. manifest.json maps safe archive paths to original filenames, IDs, byte lengths, media types and SHA-256 checksums. Intentionally purged bytes cannot be exported; their audit history remains in workspace.json. Missing or damaged retained files fail the export.\n\n" +
        "Open with a standard TAR extractor, JSON reader or spreadsheet. manifest.json checksums cover every other file, not the manifest itself. They detect changes, not authenticity. This archive needs no Tillpool account or provider. It contains no service access keys, host configuration, browser preferences, inactive workspace copies or Secretary runtime settings/reports.\n\n" +
        "To move or restore a workspace in Tillpool, use a complete encrypted .tillrec bundle instead. This open archive is for independent access and other tools; it is not an import format. JSON schema versions remain explicit and no automatic old-format conversion is promised.\n",
    ),
    "readme",
  );
  textFile("workspace.json", json(state), "workspace");
  for (const type of EXPORT_TYPES)
    textFile(`csv/${type}.csv`, encoder.encode(exportCsv(state, type)), "csv");
  for (const [index, receipt] of state.receipts.entries()) {
    const content = fromBase64(receipt.data);
    members.push({
      path: fileName("receipts", index, receipt.name),
      size: content.length,
      kind: "receipt",
      sha256: receipt.sha256,
      id: receipt.id,
      originalName: receipt.name,
      mediaType: receipt.type,
      content,
    });
  }
  for (const [index, batch] of state.imports.entries()) {
    const content = encoder.encode(batch.sourceText);
    members.push({
      path: fileName("imports", index, batch.fileName),
      size: content.length,
      kind: "import",
      sha256: batch.sha256,
      id: batch.id,
      originalName: batch.fileName,
      mediaType: "text/plain;charset=utf-8",
      content,
    });
  }
  for (const [index, doc] of recoveryDocuments(state).entries())
    members.push({
      path: fileName("documents", index, doc.name),
      size: doc.size,
      kind: "document",
      sha256: doc.sha256,
      id: doc.id,
      originalName: doc.name,
      mediaType: doc.type,
      document: doc,
    });

  const manifest = {
    format: "tillpool-open-archive",
    version: 1,
    createdAt,
    workspace: {
      id: state.id,
      name: state.name,
      revision: state.revision,
      schemaVersion: state.schemaVersion,
      currency: state.currency,
    },
    members: members.map(({ content: _content, document: _document, ...metadata }) => metadata),
  };
  const estimatedBytes =
    members.reduce((sum, member) => sum + packedSize(member.size), 1024) +
    packedSize(json(manifest).length);
  async function* archiveMembers(): AsyncGenerator<TarMember> {
    await verifyReceipts(state);
    for (const [index, member] of members.entries()) {
      options.progress?.(`Exporting ${member.originalName ?? member.path}`);
      const content = (async function* () {
        const hash = options.hash();
        const input = member.document
          ? await source(member.document)
          : (async function* () {
              yield member.content!;
            })();
        for await (const bytes of input) {
          hash.update(bytes);
          yield bytes;
        }
        const digest = hex(hash.digest());
        if (member.kind === "document" || member.kind === "receipt" || member.kind === "import")
          check(digest === member.sha256, `Original missing or corrupt: ${member.originalName}`);
        manifest.members[index]!.sha256 = digest;
      })();
      yield { name: member.path, size: member.size, content };
    }
    const bytes = json(manifest);
    yield {
      name: "manifest.json",
      size: bytes.length,
      content: (async function* () {
        yield bytes;
      })(),
    };
  }
  return { estimatedBytes, stream: streamTarArchive(archiveMembers()) };
}

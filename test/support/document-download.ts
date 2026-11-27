import { buffer } from "node:stream/consumers";
import { finished } from "node:stream/promises";
import type { DocumentStore } from "../../src/server/documents.js";

/** Consume and close fixture downloads before their backing files can be removed. */
export async function readDocumentDownload(documents: DocumentStore, id: string) {
  const { doc, stream } = await documents.download(id);
  const bytes = await buffer(stream);
  await finished(stream);
  return { doc, bytes };
}

export const MAX_ANALYSIS_BYTES = 50 * 1024 * 1024;
export const MAX_ANALYSIS_TEXT = 50000;

export interface ExtractedDocument {
  sourceId: string;
  sourceName: string;
  text: string;
  method: "text" | "pdf" | "ocr" | "unavailable";
  warnings: string[];
  pages?: { page: number; method: "pdf" | "ocr"; textLength: number }[];
}

export function isTextDocument(ref: { type: string; name: string }): boolean {
  return (
    ["text/plain", "text/csv", "text/tab-separated-values", "text/markdown"].includes(ref.type) ||
    (!ref.type && /\.(txt|csv|tsv|md)$/i.test(ref.name))
  );
}

/** Read at most 200 KB, enough for 50,000 UTF-8 characters; retain original elsewhere. */
export async function readTextDocument(
  ref: { id: string; name: string; type: string; size: number },
  blob: Blob,
): Promise<ExtractedDocument> {
  if (ref.size > MAX_ANALYSIS_BYTES || blob.size > MAX_ANALYSIS_BYTES)
    throw new Error("Document analysis is limited to 50 MB per file.");
  if (!isTextDocument(ref))
    return {
      sourceId: ref.id,
      sourceName: ref.name,
      text: "",
      method: "unavailable",
      warnings: [
        "This format needs a supported self-hosted extractor. Paste text to review it locally.",
      ],
    };
  const text = await blob.slice(0, MAX_ANALYSIS_TEXT * 4 + 4).text();
  return {
    sourceId: ref.id,
    sourceName: ref.name,
    text: text.slice(0, MAX_ANALYSIS_TEXT),
    method: "text",
    warnings:
      text.length > MAX_ANALYSIS_TEXT || blob.size > MAX_ANALYSIS_TEXT * 4 + 4
        ? ["Text was limited to 50,000 characters; review the original for omitted content."]
        : [],
  };
}

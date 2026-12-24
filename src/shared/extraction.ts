import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist/types/src/display/api.js";
import {
  MAX_ANALYSIS_BYTES,
  MAX_ANALYSIS_TEXT,
  isTextDocument,
  readTextDocument,
  type ExtractedDocument,
} from "./document-review.js";
import type { DocumentRef } from "./workspace.js";

export const MAX_PDF_PAGES = 20;
export const MAX_IMAGE_PIXELS = 12_000_000;
export interface ExtractionProgress {
  stage: string;
  page: number;
  pages: number;
  progress: number;
}
export interface ExtractionOptions {
  signal?: AbortSignal;
  progress?: (value: ExtractionProgress) => void;
}
export interface ExtractionTools {
  pdf: (bytes: Uint8Array) => Promise<PDFDocumentProxy>;
  render: (page: PDFPageProxy, scale: number) => Promise<Uint8Array>;
  recognize: (bytes: Uint8Array, report: (progress: number) => void) => Promise<string>;
}
export function documentFormat(
  ref: Pick<DocumentRef, "type" | "name">,
): "text" | "pdf" | "image" | "unsupported" {
  if (isTextDocument(ref)) return "text";
  if (ref.type === "application/pdf" || (!ref.type && /\.pdf$/i.test(ref.name))) return "pdf";
  if (
    ["image/png", "image/jpeg"].includes(ref.type) ||
    (!ref.type && /\.(png|jpe?g)$/i.test(ref.name))
  )
    return "image";
  return "unsupported";
}
/** Inspect dimensions before handing compressed images to a decoder. PNG and JPEG only. */
export function imageDimensions(bytes: Uint8Array): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    bytes.length >= 24 &&
    view.getUint32(0) === 0x89504e47 &&
    view.getUint32(4) === 0x0d0a1a0a &&
    view.getUint32(12) === 0x49484452
  ) {
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (bytes.length >= 4 && view.getUint16(0) === 0xffd8) {
    let offset = 2;
    while (offset < bytes.length) {
      if (bytes[offset++] !== 0xff) break;
      while (offset < bytes.length && bytes[offset] === 0xff) offset++;
      if (offset >= bytes.length) break;
      const marker = bytes[offset++]!;
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
      if (offset + 2 > bytes.length) break;
      const length = view.getUint16(offset);
      if (length < 2 || offset + length > bytes.length) break;
      if ([0xc0, 0xc1, 0xc2].includes(marker) && length >= 7)
        return { width: view.getUint16(offset + 5), height: view.getUint16(offset + 3) };
      offset += length;
    }
  }
  throw new Error("Use a valid PNG or JPEG image, or a PDF.");
}
export async function extractDocument(
  ref: DocumentRef,
  blob: Blob,
  tools: ExtractionTools,
  options: ExtractionOptions = {},
): Promise<ExtractedDocument> {
  if (ref.size > MAX_ANALYSIS_BYTES || blob.size > MAX_ANALYSIS_BYTES)
    throw new Error("Document reading is limited to 50 MB per file. The original remains stored.");
  options.signal?.throwIfAborted();
  const format = documentFormat(ref);
  if (format === "text") return readTextDocument(ref, blob);
  const result: ExtractedDocument = {
    sourceId: ref.id,
    sourceName: ref.name,
    text: "",
    method: "unavailable",
    warnings: [],
    pages: [],
  };
  if (format === "unsupported") {
    result.warnings.push(
      "Automatic reading supports text, PDF, PNG and JPEG. Open this original or paste its text into notes.",
    );
    return result;
  }
  let pdf: PDFDocumentProxy | undefined;
  let readingPage = 1;
  try {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (format === "pdf") pdf = await tools.pdf(bytes);
    const pages = pdf ? Math.min(pdf.numPages, MAX_PDF_PAGES) : 1;
    if (pdf && pdf.numPages > pages)
      result.warnings.push(
        `Only the first ${pages} of ${pdf.numPages} pages were read. Review the remaining pages in the original.`,
      );
    const texts: string[] = [];
    let usedChars = 0;
    for (let number = 1; number <= pages; number++) {
      const separator = texts.length ? 1 : 0;
      const remaining = MAX_ANALYSIS_TEXT - usedChars - separator;
      if (remaining <= 0) {
        result.warnings.push(
          "Text was limited to 50,000 characters. Review omitted content in the original.",
        );
        break;
      }
      options.signal?.throwIfAborted();
      readingPage = number;
      let text = "",
        method: "pdf" | "ocr" = "ocr";
      const report = (stage: string, progress = 0) =>
        options.progress?.({ stage, page: number, pages, progress });
      report("Reading page");
      const page = pdf ? await pdf.getPage(number) : undefined;
      try {
        if (page) {
          const content = await page.getTextContent();
          text = content.items
            .map((i) => ("str" in i ? i.str + (i.hasEOL ? "\n" : " ") : ""))
            .join("")
            .trim();
          if (text.replace(/\s/g, "").length >= 8) method = "pdf";
        }
        if (method === "ocr") {
          let image: Uint8Array = bytes;
          if (page) {
            const base = page.getViewport({ scale: 1 });
            if (!Number.isFinite(base.width * base.height) || base.width <= 0 || base.height <= 0)
              throw new Error("Invalid PDF page dimensions.");
            const scale = Math.min(2, Math.sqrt(MAX_IMAGE_PIXELS / (base.width * base.height)));
            const renderWidth = Math.ceil(base.width * scale),
              renderHeight = Math.ceil(base.height * scale);
            if (
              scale < 0.25 ||
              renderWidth < 1 ||
              renderHeight < 1 ||
              renderWidth > 16384 ||
              renderHeight > 16384 ||
              renderWidth * renderHeight > MAX_IMAGE_PIXELS
            )
              throw new Error("PDF page dimensions exceed the reading limit.");
            image = await tools.render(page, scale);
          } else {
            const { width, height } = imageDimensions(bytes);
            if (!width || !height || width * height > MAX_IMAGE_PIXELS)
              throw new Error(
                "Images must contain at most 12 million pixels. Resize a copy for reading.",
              );
          }
          options.signal?.throwIfAborted();
          text = await tools.recognize(image, (n) => report("Recognizing text", n));
        }
        text = text.replace(/\f/g, "\n").replace(/\r\n/g, "\n").trim();
        const slice = text.slice(0, remaining);
        texts.push(slice);
        usedChars += separator + slice.length;
        result.pages!.push({ page: number, method, textLength: slice.length });
        // Keep the completed prefix usable even if a later page cannot be decoded.
        result.text = texts.join("\f");
        result.method = result.pages!.some((p) => p.method === "ocr") ? "ocr" : "pdf";
        if (!text)
          result.warnings.push(
            `Page ${number}: no readable text found. Compare with the original.`,
          );
        if (method === "ocr")
          result.warnings.push(
            `Page ${number}: OCR can misread names, dates and amounts. Check the original.`,
          );
        report("Page complete", 1);
        if (text.length > remaining) {
          result.warnings.push(
            "Text was limited to 50,000 characters. Review omitted content in the original.",
          );
          break;
        }
      } finally {
        page?.cleanup();
      }
    }
  } catch (error) {
    options.signal?.throwIfAborted();
    if (result.pages!.length)
      result.warnings.push(
        `Reading stopped on page ${readingPage}. Completed page text is retained. Review this and all remaining pages in the original.`,
      );
    result.warnings.push(
      error instanceof Error && /million pixels|dimensions exceed|valid PNG/.test(error.message)
        ? error.message
        : result.pages!.length
          ? "This page may be damaged, encrypted or unsupported. Open the original or paste the missing text into notes."
          : "Could not read this document. It may be damaged, encrypted or unsupported. Open the original or paste text into notes.",
    );
  } finally {
    await pdf?.loadingTask.destroy();
  }
  return result;
}

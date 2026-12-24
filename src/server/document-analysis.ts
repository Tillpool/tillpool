import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { createWorker, type Worker } from "tesseract.js";
import {
  extractDocument,
  MAX_PDF_PAGES,
  MAX_IMAGE_PIXELS,
  documentFormat,
  type ExtractionOptions,
  type ExtractionTools,
} from "../shared/extraction.js";
import { MAX_ANALYSIS_BYTES, MAX_ANALYSIS_TEXT } from "../shared/document-review.js";
import type { DocumentRef } from "../shared/workspace.js";
import { analyzeDocumentInThread } from "./document-analysis-process.js";
const require = createRequire(import.meta.url);
export async function documentAnalysisCapabilities() {
  return {
    text: true,
    pdf: true,
    ocr: true,
    maxInputBytes: MAX_ANALYSIS_BYTES,
    maxTextCharacters: MAX_ANALYSIS_TEXT,
    maxPages: MAX_PDF_PAGES,
    languages: ["eng"],
    processing: "self-hosted" as const,
  };
}
/** Used inside the bounded server child process. No network, external executables or CDNs. */
export async function analyzeDocument(
  ref: DocumentRef,
  blob: Blob,
  options: ExtractionOptions = {},
) {
  // PDF.js intentionally excludes Electron utility processes from its Node adapter.
  // A Node thread supplies that adapter without changing Electron's process identity.
  if (
    process.versions.electron &&
    (process as NodeJS.Process & { type?: string }).type === "utility" &&
    documentFormat(ref) === "pdf"
  )
    return analyzeDocumentInThread(ref, blob, options);
  let worker: Worker | undefined;
  let report: (progress: number) => void = () => {};
  const abort = () => {
    void worker?.terminate();
  };
  options.signal?.addEventListener("abort", abort, { once: true });
  const tools: ExtractionTools = {
    pdf: async (bytes) => {
      const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
      const root = dirname(require.resolve("pdfjs-dist/package.json"));
      return getDocument({
        data: bytes,
        useSystemFonts: false,
        maxImageSize: MAX_IMAGE_PIXELS,
        wasmUrl: `${join(root, "wasm")}/`,
        iccUrl: `${join(root, "iccs")}/`,
        cMapUrl: `${join(root, "cmaps")}/`,
        cMapPacked: true,
        standardFontDataUrl: `${join(root, "standard_fonts")}/`,
      }).promise;
    },
    render: async (page, scale) => {
      const { createCanvas } = await import("@napi-rs/canvas");
      const viewport = page.getViewport({ scale });
      const width = Math.ceil(viewport.width),
        height = Math.ceil(viewport.height);
      if (
        !Number.isFinite(width) ||
        !Number.isFinite(height) ||
        width < 1 ||
        height < 1 ||
        width > 16384 ||
        height > 16384 ||
        width * height > MAX_IMAGE_PIXELS
      )
        throw new Error("PDF page dimensions exceed the reading limit.");
      const canvas = createCanvas(width, height);
      await page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport }).promise;
      return new Uint8Array(canvas.toBuffer("image/png"));
    },
    recognize: async (bytes, progress) => {
      report = progress;
      if (!worker)
        worker = await createWorker("eng", 1, {
          langPath: join(dirname(require.resolve("@tesseract.js-data/eng")), "4.0.0"),
          cacheMethod: "none",
          logger: (m) => {
            if (m.status === "recognizing text") report(m.progress);
          },
        });
      options.signal?.throwIfAborted();
      return (await worker.recognize(Buffer.from(bytes))).data.text;
    },
  };
  try {
    return await extractDocument(ref, blob, tools, options);
  } finally {
    options.signal?.removeEventListener("abort", abort);
    await worker?.terminate();
  }
}

import { createWorker, type Worker } from "tesseract.js";
import { getDocument, GlobalWorkerOptions } from "pdfjs-dist";
import pdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { extractDocument, MAX_IMAGE_PIXELS, type ExtractionOptions } from "../shared/extraction.js";
import { DomainError } from "../shared/validation.js";
import type { DocumentRef } from "../shared/workspace.js";
// PDF.js defaults assume a window/document. This adapter runs in an owner worker.
class WorkerCanvasFactory {
  create(width: number, height: number) {
    const canvas = new OffscreenCanvas(width, height);
    return { canvas, context: canvas.getContext("2d")! };
  }
  reset(target: { canvas: OffscreenCanvas }, width: number, height: number) {
    target.canvas.width = width;
    target.canvas.height = height;
  }
  destroy(target: {
    canvas: OffscreenCanvas | null;
    context: OffscreenCanvasRenderingContext2D | null;
  }) {
    if (target.canvas) target.canvas.width = target.canvas.height = 0;
    target.canvas = null;
    target.context = null;
  }
  getNoAlphaContext(canvas: OffscreenCanvas) {
    return canvas.getContext("2d", { alpha: false });
  }
}
/** Lazy imported by the review panel; all models and workers come from this installation. */
async function analyze(
  ref: DocumentRef,
  blob: Blob,
  base: string,
  options: ExtractionOptions = {},
) {
  let worker: Worker | undefined;
  let parser: globalThis.Worker | undefined;
  let report: (progress: number) => void = () => {};
  const abort = () => {
    void worker?.terminate();
  };
  options.signal?.addEventListener("abort", abort, { once: true });
  try {
    return await extractDocument(
      ref,
      blob,
      {
        pdf: (bytes) => {
          parser = new globalThis.Worker(pdfWorker, { type: "module" });
          GlobalWorkerOptions.workerPort = parser;
          return getDocument({
            data: bytes,
            useSystemFonts: false,
            useWorkerFetch: true,
            disableWorkerRendering: true,
            disableFontFace: true,
            CanvasFactory: WorkerCanvasFactory,
            maxImageSize: MAX_IMAGE_PIXELS,
            wasmUrl: `${base}wasm/`,
            iccUrl: `${base}iccs/`,
            cMapUrl: `${base}cmaps/`,
            cMapPacked: true,
            standardFontDataUrl: `${base}standard_fonts/`,
          }).promise;
        },
        render: async (page, scale) => {
          const viewport = page.getViewport({ scale }),
            canvas = new OffscreenCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          try {
            await page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport }).promise;
            const image = await canvas.convertToBlob({ type: "image/png" });
            return new Uint8Array(await image.arrayBuffer());
          } finally {
            canvas.width = 0;
            canvas.height = 0;
          }
        },
        recognize: async (bytes, progress) => {
          report = progress;
          if (!worker)
            worker = await createWorker("eng", 1, {
              workerPath: `${base}worker.min.js`,
              corePath: `${base}tesseract-core-lstm.wasm.js`,
              langPath: base,
              workerBlobURL: false,
              cacheMethod: "none",
              logger: (m) => {
                if (m.status === "recognizing text") report(m.progress);
              },
            });
          options.signal?.throwIfAborted();
          return (await worker.recognize(new Blob([Uint8Array.from(bytes)]))).data.text;
        },
      },
      options,
    );
  } finally {
    options.signal?.removeEventListener("abort", abort);
    await worker?.terminate();
    parser?.terminate();
  }
}

self.onmessage = async (event: MessageEvent<{ ref: DocumentRef; blob: Blob; base: string }>) => {
  try {
    const result = await analyze(event.data.ref, event.data.blob, event.data.base, {
      progress: (progress) => self.postMessage({ progress }),
    });
    self.postMessage({ result });
  } catch (error) {
    const known =
      error instanceof DomainError ||
      (error instanceof Error &&
        /50 MB|reading limit|too large|exceeds|encrypted|password|unsupported/i.test(
          error.message,
        ));
    self.postMessage({
      error: known
        ? error.message
        : "Local document reading failed. Check the cached app files or try the server version.",
    });
  }
};

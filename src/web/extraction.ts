import type { ExtractionOptions, ExtractionProgress } from "../shared/extraction.js";
import type { ExtractedDocument } from "../shared/document-review.js";
import type { DocumentRef } from "../shared/workspace.js";
/** A dedicated owner worker makes cancellation/deadlines independent of engine promises. */
export function analyzeLocalDocument(
  ref: DocumentRef,
  blob: Blob,
  options: ExtractionOptions = {},
): Promise<ExtractedDocument> {
  return new Promise((resolve, reject) => {
    options.signal?.throwIfAborted();
    const worker = new Worker(new URL("./extraction-worker.ts", import.meta.url), {
      type: "module",
    });
    const cleanup = () => {
      clearTimeout(timeout);
      options.signal?.removeEventListener("abort", abort);
      worker.terminate();
    };
    const abort = () => {
      cleanup();
      reject(new DOMException("Document reading cancelled.", "AbortError"));
    };
    const timeout = setTimeout(() => {
      cleanup();
      reject(
        new Error(
          "Local reading exceeded two minutes. Try a smaller copy or use the server version.",
        ),
      );
    }, 120000);
    options.signal?.addEventListener("abort", abort, { once: true });
    worker.onmessage = (
      event: MessageEvent<{
        progress?: ExtractionProgress;
        result?: ExtractedDocument;
        error?: string;
      }>,
    ) => {
      if (event.data.progress) options.progress?.(event.data.progress);
      if (event.data.result) {
        cleanup();
        resolve(event.data.result);
      }
      if (event.data.error) {
        cleanup();
        reject(new Error(event.data.error));
      }
    };
    worker.onerror = () => {
      cleanup();
      reject(
        new Error(
          "Local document reader could not load. Check the cached app files or use the server version.",
        ),
      );
    };
    worker.postMessage({ ref, blob, base: new URL("./ocr/", document.baseURI).href });
    if (options.signal?.aborted) abort();
  });
}

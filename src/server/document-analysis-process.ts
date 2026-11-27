import { Worker } from "node:worker_threads";
import { MAX_ANALYSIS_BYTES } from "../shared/document-review.js";
import type { ExtractionOptions } from "../shared/extraction.js";
import type { ExtractedDocument } from "../shared/document-review.js";
import type { DocumentRef } from "../shared/workspace.js";

/** Owned by the bounded parser process, including its cancellation/shutdown deadline. */
export async function analyzeDocumentInThread(
  ref: DocumentRef,
  blob: Blob,
  options: ExtractionOptions = {},
): Promise<ExtractedDocument> {
  if (ref.size > MAX_ANALYSIS_BYTES || blob.size > MAX_ANALYSIS_BYTES)
    throw new Error("Document reading is limited to 50 MB per file. The original remains stored.");
  options.signal?.throwIfAborted();
  const bytes = await blob.arrayBuffer();
  options.signal?.throwIfAborted();
  const worker = new Worker(new URL("./document-analysis-thread.js", import.meta.url), {
    workerData: { ref, bytes },
    transferList: [bytes],
    resourceLimits: { maxOldGenerationSizeMb: 384 },
  });
  let abort: (() => void) | undefined;
  try {
    return await new Promise<ExtractedDocument>((resolve, reject) => {
      abort = () =>
        reject(options.signal?.reason ?? new DOMException("Reading stopped.", "AbortError"));
      options.signal?.addEventListener("abort", abort, { once: true });
      worker.on("message", (message) => {
        try {
          if (message.progress) options.progress?.(message.progress);
          else if (message.result) resolve(message.result);
          else reject(new Error("Document reading failed in its worker."));
        } catch (error) {
          reject(error);
        }
      });
      worker.once("error", reject);
      worker.once("exit", () =>
        reject(new Error("Document reading worker stopped before completing.")),
      );
      if (options.signal?.aborted) abort();
    });
  } finally {
    if (abort) options.signal?.removeEventListener("abort", abort);
    await worker.terminate();
  }
}

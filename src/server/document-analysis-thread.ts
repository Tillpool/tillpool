import { parentPort, workerData } from "node:worker_threads";
import { analyzeDocument } from "./document-analysis.js";
import type { DocumentRef } from "../shared/workspace.js";

const parent = parentPort;
if (!parent) throw new Error("Document reading requires its private thread transport.");
const { ref, bytes } = workerData as { ref: DocumentRef; bytes: ArrayBuffer };
try {
  const result = await analyzeDocument(ref, new Blob([bytes]), {
    progress: (progress) => parent.postMessage({ progress }),
  });
  parent.postMessage({ result });
} catch {
  parent.postMessage({ error: "Document reading failed in its worker." });
} finally {
  parent.close();
}

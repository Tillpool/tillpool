import { readFile } from "node:fs/promises";
import { analyzeDocument } from "./document-analysis.js";
import type { DocumentRef } from "../shared/workspace.js";
import { jobAbortSignal, sendJobMessage } from "./job-process.js";
const signal = jobAbortSignal();
const [path, metadata] = process.argv.slice(2);
try {
  if (!path || !metadata) throw new Error("Missing document input.");
  const ref = JSON.parse(metadata) as DocumentRef;
  const bytes = await readFile(path, { signal });
  const result = await analyzeDocument(ref, new Blob([bytes]), {
    signal,
    progress: (progress) => sendJobMessage({ progress }),
  });
  sendJobMessage({ result }, () => process.exit(0));
} catch {
  sendJobMessage(
    { error: "Document reading failed. Try a smaller copy or review the original manually." },
    () => process.exit(1),
  );
}

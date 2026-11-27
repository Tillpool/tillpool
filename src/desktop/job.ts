import { jobAbortSignal } from "../server/job-process.js";

// Listen before loading parsers/native modules; cancellation can arrive during startup.
jobAbortSignal();
// Only the trusted parent chooses these two bundled entry points.
const kind = process.argv[2];
if (kind !== "analysis" && kind !== "media") throw new Error("Unsupported desktop job.");
process.argv.splice(2, 1);
await import(kind === "analysis" ? "../server/analysis-worker.js" : "../server/media-worker.js");

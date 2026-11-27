import { createHash } from "node:crypto";
import type { IntakeItem } from "../shared/workspace.js";
import type { AgentSettings } from "../shared/analysis.js";
import type { SecretaryReport, SecretaryAdmission } from "../shared/secretary.js";
import { MAX_ANALYSIS_BYTES, inboxTextLength } from "../shared/document-review.js";
import { documentFormat } from "../shared/extraction.js";

/** Admission is a forecast, separate from the independent reader/runner deadlines. */
export function estimateSecretaryDuration(
  item: IntakeItem,
  needsAgent: boolean,
  settings: AgentSettings,
  reports: SecretaryReport[],
  now: Date,
): SecretaryAdmission {
  const types = item.documents.map((d) =>
    d.size > MAX_ANALYSIS_BYTES ? "unavailable" : documentFormat(d),
  );
  const bytes = item.documents.reduce((sum, d) => sum + d.size, 0);
  const size =
    bytes <= 64000
      ? "tiny"
      : bytes <= 1024 * 1024
        ? "small"
        : bytes <= 5 * 1024 * 1024
          ? "medium"
          : "large";
  const length = inboxTextLength(item) >= 16000 ? "long" : "short";
  const key = createHash("sha256")
    .update(
      JSON.stringify([
        types.sort(),
        size,
        length,
        needsAgent ? settings : null,
        item.instructions?.expenseApproval === "auto" ||
          item.instructions?.incomeApproval === "auto",
      ]),
    )
    .digest("hex");
  if (!needsAgent && !types.length) return { key, estimatedMs: 1000, sampleCount: 0 };
  const readerMs = Math.min(
    300000,
    types.reduce(
      (sum, type) =>
        sum + { text: 10000, pdf: 90000, image: 60000, unsupported: 1000, unavailable: 1000 }[type],
      0,
    ) * (size === "large" ? 2 : 1),
  );
  const readable = types.some((type) => !["unsupported", "unavailable"].includes(type));
  const approvalMs =
    item.instructions?.expenseApproval === "auto" || item.instructions?.incomeApproval === "auto"
      ? 45000
      : 0;
  const agentMs = (needsAgent ? (readable || length === "long" ? 60000 : 30000) : 0) + approvalMs;
  const limit =
    5000 + (types.length ? 300000 : 0) + (needsAgent ? 300000 : 0) + (approvalMs ? 600000 : 0);
  const durations = reports
    .filter(
      (r) =>
        r.admission?.key === key &&
        r.finishedAt &&
        r.outcome !== "interrupted" &&
        Date.parse(r.startedAt) >= now.getTime() - 7 * 86400000 &&
        Date.parse(r.startedAt) <= now.getTime(),
    )
    .slice(0, 20)
    .map((r) => ({
      ms: Date.parse(r.finishedAt!) - Date.parse(r.startedAt),
      failed: r.outcome === "failed",
    }))
    .filter(({ ms, failed }) => !failed || ms >= 5000 + readerMs + agentMs)
    .map(({ ms }) => ms)
    .filter((ms) => Number.isFinite(ms) && ms >= 0)
    .sort((a, b) => a - b);
  // Keep the slowest recent sample in a small history; p90 after ten observations.
  const p90 = durations[Math.max(0, Math.ceil(durations.length * 0.9) - 1)];
  return {
    key,
    estimatedMs: Math.min(
      limit,
      p90 === undefined ? 5000 + readerMs + agentMs : Math.max(15000, Math.ceil(p90 * 1.5) + 5000),
    ),
    sampleCount: durations.length,
  };
}

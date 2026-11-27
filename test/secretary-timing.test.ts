import { defaultAgentSettings } from "../src/shared/analysis.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { estimateSecretaryDuration } from "../src/server/secretary-timing.js";
import type { IntakeItem } from "../src/shared/workspace.js";
import type { SecretaryReport } from "../src/shared/secretary.js";

const now = new Date("2026-10-19T12:00:00Z");
const settings = {
  ...defaultAgentSettings(),
  runner: "codex" as const,
  model: "gpt-6-luna",
  profile: "",
  reasoning: "high",
};
const item: IntakeItem = {
  id: "i",
  title: "Note",
  text: "A short note",
  kind: "other",
  bookId: "",
  personId: "",
  documents: [],
  status: "new",
  transactionIds: [],
  recordedAt: now.toISOString(),
};
const estimate = (value = item, reports: SecretaryReport[] = [], config = settings) =>
  estimateSecretaryDuration(value, true, config, reports, now);
const report = (durationMs: number, patch: Partial<SecretaryReport> = {}): SecretaryReport => ({
  id: "r",
  itemId: "i",
  title: "Note",
  fingerprint: "f",
  startedAt: new Date(now.getTime() - durationMs).toISOString(),
  finishedAt: now.toISOString(),
  outcome: "skipped",
  method: "agent",
  summary: "Needs review",
  warnings: [],
  admission: estimate(),
  ...patch,
});
test("Secretary forecasts quick notes and text separately from larger OCR work, rather than reserving full deadlines", () => {
  assert.equal(estimate().estimatedMs, 35000);
  const doc = {
    id: "d",
    name: "receipt.txt",
    type: "text/plain",
    size: 100,
    sha256: "0".repeat(64),
    location: "server" as const,
    storageKey: "d",
  };
  const text = { ...item, documents: [doc] };
  const image = { ...item, documents: [{ ...doc, name: "receipt.png", type: "image/png" }] };
  assert.equal(estimate(text).estimatedMs, 75000);
  assert(estimate(image).estimatedMs > estimate(text).estimatedMs);
  assert(
    estimate({
      ...item,
      documents: [
        {
          ...doc,
          name: "original.docx",
          type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        },
      ],
    }).estimatedMs < estimate(image).estimatedMs,
  );
  assert(
    estimate({ ...image, documents: [{ ...image.documents[0]!, size: 100 * 1024 * 1024 }] })
      .estimatedMs < estimate(image).estimatedMs,
  );
  assert(
    estimate({ ...image, documents: [{ ...image.documents[0]!, size: 10 * 1024 * 1024 }] })
      .estimatedMs > estimate(image).estimatedMs,
  );
  assert.notEqual(estimate({ ...item, text: "a".repeat(20000) }).key, estimate().key);
  assert.equal(estimateSecretaryDuration(item, false, settings, [], now).estimatedMs, 1000);
});
test("Secretary forecasts learn recent matching jobs with a safety floor and preserve slower observations", () => {
  assert.equal(estimate(item, [report(2000)]).estimatedMs, 15000);
  assert.equal(estimate(item, [report(90000)]).estimatedMs, 140000);
  assert.equal(estimate(item, [report(2000), report(90000)]).estimatedMs, 140000);
  assert.equal(estimate(item, [report(2000)]).sampleCount, 1);
  assert.equal(estimate(item, [report(300000, { outcome: "failed" })]).estimatedMs, 305000);
  // Early configuration errors are not evidence that successful inference will be fast.
  assert.equal(estimate(item, [report(100, { outcome: "failed" })]).sampleCount, 0);
});
test("Secretary forecasts isolate model settings, workload sizes and stale/interrupted histories", () => {
  const history = [report(2000)];
  for (const value of [
    estimate(item, history, { ...settings, reasoning: "medium" }),
    estimate({ ...item, text: "a".repeat(20000) }, history),
    estimate(item, [report(2000, { outcome: "interrupted" })]),
    estimate(item, [
      report(2000, { startedAt: "2026-09-01T00:00:00Z", finishedAt: "2026-09-01T00:00:02Z" }),
    ]),
    estimate(item, [report(2000, { finishedAt: "invalid" })]),
  ])
    assert.equal(value.sampleCount, 0);
  assert.equal(
    estimate(
      item,
      Array.from({ length: 30 }, () => report(2000)),
    ).sampleCount,
    20,
  );
});

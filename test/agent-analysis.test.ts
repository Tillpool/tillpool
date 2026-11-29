import { defaultAgentSettings } from "../src/shared/analysis.js";
import { fakeRunner } from "./support/fake-runner.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { runAgent, type RunnerConfig } from "../src/server/agent-runner.js";
import { runProcess } from "../src/server/analysis-process.js";
import { validateAgentFindings, validateAgentSettings } from "../src/shared/analysis.js";
import type { ExtractedDocument } from "../src/shared/document-review.js";
const sources: ExtractedDocument[] = [
  {
    sourceId: "notes:inbox",
    sourceName: "Original notes",
    text: "Merchant: Acme\nDate: 2026-10-19\nTotal: $42.00",
    method: "text",
    warnings: [],
  },
];
const response = {
  summary: "A receipt for review.",
  questions: ["Which category applies?"],
  candidates: [
    {
      field: "amount",
      value: "42.00",
      sourceId: "notes:inbox",
      page: 1,
      line: 3,
      snippet: "Total: $42.00",
      uncertainty: "Confirm this is the final charge.",
    },
  ],
};

test("both host CLI adapters enforce restrictions and return source-validated suggestions", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tillpool-agent-test-"));
  try {
    for (const runner of ["codex", "opencode"] as const) {
      const executable = await fakeRunner(directory, runner);
      const config: RunnerConfig = {
        settings: {
          ...defaultAgentSettings(),
          runner,
          model: runner === "opencode" ? "local/model" : "host-model",
          profile: "",
        },
        executables: { [runner]: executable },
      };
      const result = await runAgent(
        config,
        sources,
        "Synthetic receipt",
        "test-job",
        new AbortController().signal,
      );
      assert.equal(result.candidates[0]?.value, "42.00");
      assert.match(result.candidates[0]!.uncertainty, /test-job/);
      assert.equal(result.questions.length, 1);
      for (const behavior of ["bad-json", "bad-evidence", "fail"]) {
        config.executables![runner] = await fakeRunner(directory, runner, behavior);
        await assert.rejects(
          runAgent(config, sources, "Synthetic", "test", new AbortController().signal),
          /JSON|evidence|Runner failed/,
        );
      }
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
test("agent contract rejects malformed values, fabricated evidence, unsupported fields and commands in settings", () => {
  assert.equal(validateAgentFindings(response, sources, "stub").candidates.length, 1);
  const change = (patch: object) => ({
    ...response,
    candidates: [{ ...response.candidates[0], ...patch }],
  });
  for (const patch of [
    { sourceId: "different" },
    { snippet: "invented" },
    { value: "-42.00" },
    { value: "1e3" },
    { value: "0.00" },
    { field: "command" },
    { field: "date", value: "2026-02-31" },
  ])
    assert.throws(() => validateAgentFindings(change(patch), sources, "stub"));
  const relocated = validateAgentFindings(change({ page: 2, line: 99 }), sources, "stub")
    .candidates[0]!;
  assert.equal(relocated.source.page, 1);
  assert.equal(relocated.source.line, 3);
  assert.throws(() => validateAgentFindings({ ...response, command: "execute" }, sources, "stub"));
  assert.throws(() =>
    validateAgentSettings({
      ...defaultAgentSettings(),
      runner: "codex",
      model: "--bad $(command)",
      profile: "",
    }),
  );
  assert.throws(() =>
    validateAgentSettings({
      ...defaultAgentSettings(),
      runner: "codex",
      model: "",
      profile: "../../path",
    }),
  );
});
test("bounded processes enforce output limits, timeouts and cancellation without shell interpretation", async () => {
  const cwd = tmpdir();
  await assert.rejects(runProcess("unresolved-runner", [], { cwd }), /absolute host path/);
  assert.equal(
    await runProcess(
      process.execPath,
      ["-e", "process.stdout.write(process.argv[1])", "$(not-a-command)"],
      { cwd },
    ),
    "$(not-a-command)",
  );
  await assert.rejects(
    runProcess(process.execPath, ["-e", "process.stdout.write('x'.repeat(10000))"], {
      cwd,
      maxBytes: 100,
    }),
    /output exceeded/,
  );
  await assert.rejects(
    runProcess(process.execPath, ["-e", "setInterval(()=>{},1000)"], { cwd, timeoutMs: 100 }),
    /time limit/,
  );
  const controller = new AbortController(),
    pending = runProcess(process.execPath, ["-e", "setInterval(()=>{},1000)"], {
      cwd,
      signal: controller.signal,
    });
  controller.abort();
  await assert.rejects(pending, /cancelled/);
});

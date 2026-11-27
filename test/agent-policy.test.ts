import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { DatabaseSync } from "node:sqlite";
import {
  defaultAgentSettings,
  validateAgentSettings,
  type AgentSettings,
} from "../src/shared/analysis.js";
import {
  defaultModelPolicies,
  modelUseCase,
  selectAgentModel,
  LONG_DOCUMENT_CHARACTERS,
} from "../src/shared/agent-policy.js";
import { intakeDraft } from "../src/shared/secretary.js";
import { AnalysisService } from "../src/server/analysis-service.js";
import { SecretaryService } from "../src/server/secretary.js";
import { defaultSecretarySettings } from "../src/shared/secretary.js";
import { SQLiteStore } from "../src/server/store.js";
import { DocumentStore } from "../src/server/documents.js";
import { listRunnerModels } from "../src/server/agent-models.js";
import { fakeRunner } from "./support/fake-runner.js";
import { workspaceData, type IntakeItem } from "../src/shared/workspace.js";

const settings: AgentSettings = {
  ...defaultAgentSettings(),
  runner: "codex",
  model: "expensive-default",
};
test("Task policies favor a listed Luna for high volume, preserve explicit choices, and never escalate silently", () => {
  assert.equal(modelUseCase(false, LONG_DOCUMENT_CHARACTERS - 1), "review");
  assert.equal(modelUseCase(true, 100), "secretary");
  assert.equal(modelUseCase(true, LONG_DOCUMENT_CHARACTERS), "long-document");
  assert.equal(selectAgentModel(settings, "review", 50).model, "expensive-default");
  const catalog = {
    runner: "codex" as const,
    profile: "",
    models: [{ id: "gpt-6-luna", name: "Luna", reasoningEfforts: ["low", "medium"] }],
  };
  const economy = selectAgentModel(settings, "secretary", 50, catalog);
  assert.equal(economy.model, "gpt-6-luna");
  assert.equal(economy.reasoning, "medium");
  for (const [efforts, expected] of [
    [["medium", "high", "xhigh"], "high"],
    [["low", "high", "max"], "high"],
    [["xhigh", "max"], "xhigh"],
    [["low", "max"], ""],
  ] as const) {
    assert.equal(
      selectAgentModel(settings, "secretary", 50, {
        ...catalog,
        models: [{ ...catalog.models[0]!, reasoningEfforts: [...efforts] }],
      }).reasoning,
      expected,
    );
  }
  const allEfforts = {
    ...catalog,
    models: [{ ...catalog.models[0]!, reasoningEfforts: ["medium", "high", "xhigh"] }],
  };
  assert.equal(selectAgentModel(settings, "long-document", 20000, allEfforts).reasoning, "medium");
  const explicit = defaultModelPolicies();
  explicit.secretary.reasoning = "medium";
  assert.equal(
    selectAgentModel({ ...settings, tasks: explicit }, "secretary", 50, allEfforts).reasoning,
    "medium",
  );
  const providers = {
    runner: "opencode" as const,
    profile: "",
    models: [
      { id: "openai/gpt-6-luna", name: "OpenAI" },
      { id: "opencode/gpt-6-luna", name: "OpenCode" },
    ],
  };
  assert.equal(
    selectAgentModel(
      { ...settings, runner: "opencode", model: "opencode/other" },
      "secretary",
      50,
      providers,
    ).model,
    "opencode/gpt-6-luna",
  );
  assert.equal(
    selectAgentModel({ ...settings, runner: "opencode", model: "" }, "secretary", 50, providers)
      .model,
    "openai/gpt-6-luna",
  );
  assert.throws(() => selectAgentModel(settings, "secretary", 50), /No provider call/);
  assert.throws(
    () => selectAgentModel(settings, "secretary", 50, { ...catalog, error: "Unavailable" }),
    /No provider call/,
  );
  assert.throws(
    () =>
      selectAgentModel(settings, "secretary", 50, {
        ...catalog,
        models: [...catalog.models, { id: "other/gpt-6-luna", name: "Other" }],
      }),
    /No provider call/,
  );
  const tasks = defaultModelPolicies();
  tasks.secretary = { mode: "custom", model: "local/receipt-v2", reasoning: "brief" };
  assert.equal(
    selectAgentModel({ ...settings, tasks }, "secretary", 50, catalog).model,
    "local/receipt-v2",
  );
  tasks.secretary = { mode: "default", model: "", reasoning: "medium" };
  assert.equal(selectAgentModel({ ...settings, tasks }, "secretary", 50).reasoning, "medium");
});
test("Model policy validation requires complete current settings and rejects argument injection and missing custom models", () => {
  assert.deepEqual(validateAgentSettings(settings), settings);
  const value = { ...settings, tasks: defaultModelPolicies(), reasoning: "low" };
  assert.deepEqual(validateAgentSettings(value), value);
  for (const patch of [
    { reasoning: undefined },
    { tasks: undefined },
    ...Object.keys(value.tasks).map((key) => ({ tasks: { ...value.tasks, [key]: undefined } })),
    { reasoning: "--model=other" },
    { tasks: { ...value.tasks, secretary: { mode: "custom", model: "", reasoning: "" } } },
    { tasks: { ...value.tasks, secretary: { mode: "custom", model: "$(bad)", reasoning: "low" } } },
    {
      tasks: {
        ...value.tasks,
        secretary: { mode: "default", model: "", reasoning: 'low"; echo bad' },
      },
    },
    { tasks: { ...value.tasks, unknown: value.tasks.review } },
  ])
    assert.throws(() => validateAgentSettings({ ...value, ...patch }));
});
test("Both client catalogs expose supported reasoning settings without exposing other provider metadata", async () => {
  const data = await mkdtemp(join(tmpdir(), "tillpool-effort-catalog-"));
  try {
    for (const runner of ["codex", "opencode"] as const) {
      const executable = await fakeRunner(data, runner, "model-routing");
      const catalog = await listRunnerModels({
        settings: { ...defaultAgentSettings(), runner },
        executables: { [runner]: executable },
      });
      const luna = catalog.models.find((model) => model.id.endsWith("gpt-6-luna"));
      assert(luna);
      assert.deepEqual(luna.reasoningEfforts, ["low", "medium", "high"]);
      assert.deepEqual(Object.keys(luna).sort(), ["id", "name", "reasoningEfforts"]);
    }
  } finally {
    await rm(data, { recursive: true, force: true });
  }
});
async function fixture(runner: "codex" | "opencode", behavior: string) {
  const data = await mkdtemp(join(tmpdir(), "tillpool-model-routing-"));
  const store = new SQLiteStore(":memory:");
  const documents = new DocumentStore(join(data, "documents.json"), join(data, "documents"));
  const settings: AgentSettings = {
    ...defaultAgentSettings(),
    runner,
    model: runner === "codex" ? "host-model" : "openai/host-model",
    profile: "",
    reasoning: "high",
  };
  await writeFile(
    join(data, "analysis-settings.json"),
    JSON.stringify({
      settings,
      executables: { [runner]: await fakeRunner(data, runner, behavior) },
    }),
  );
  const service = new AnalysisService(store, documents, data);
  await store.create({
    name: "Synthetic routing household",
    people: ["Alex"],
    businesses: [],

    mainBalance: "0",
    mainCardBalance: "0",
  });
  const add = async (id: string, extra = "") => {
    const item: IntakeItem = {
      id,
      title: "Receipt",
      text:
        "Merchant: Stationery Co\nDate: 2026-10-19\nTotal: $42.00\nReceipt reference: Office purchase" +
        extra,
      kind: "expense",
      bookId: "household",
      personId: "",
      documents: [],
      status: "new",
      transactionIds: [],
      recordedAt: "2026-10-19T12:00:00.000Z",
    };
    const w = (await store.load())!;
    await store.execute(w.slotId, {
      id: crypto.randomUUID(),
      type: "workspace-change",
      expectedRevision: w.state.revision,
      payload: { kind: "intake", value: item },
    });
    return item;
  };
  return {
    data,
    store,
    service,
    settings,
    add,
    close: async () => {
      service.close();
      store.close();
      await rm(data, { recursive: true, force: true });
    },
  };
}
async function terminal(service: AnalysisService, id: string) {
  for (let n = 0; n < 400; n++) {
    const job = await service.get(id);
    if (!["queued", "running"].includes(job.status)) return job;
    await setTimeout(25);
  }
  throw new Error("Synthetic routing job did not finish");
}
test("Real job queues route both adapters by task, keep settings snapshots, and retain model provenance after restart", async () => {
  for (const runner of ["codex", "opencode"] as const) {
    const f = await fixture(runner, "model-routing");
    let reopened: AnalysisService | undefined;
    try {
      const item = await f.add("inbox"),
        state = (await f.store.load())!.state;
      const context = { books: [], people: [], prefill: intakeDraft(item, state) };
      const secretary = await f.service.processSecretary(item.id, "agent", undefined, context);
      assert.equal(secretary.status, "completed", secretary.error);
      assert.equal(secretary.modelSelection?.useCase, "secretary");
      assert.match(secretary.runner!, /gpt-6-luna \/ high/);
      const queued = await f.service.start({
        itemId: item.id,
        mode: "agent",
        model: "untrusted-override",
        useCase: "secretary",
      });
      await assert.rejects(
        f.service.configure({ ...f.settings, model: "changed" }),
        /Wait for active/,
      );
      const manual = await terminal(f.service, queued.id);
      assert.equal(manual.status, "completed", manual.error);
      assert.equal(manual.modelSelection?.useCase, "review");
      assert.equal(manual.modelSelection?.model, f.settings.model);
      assert.equal(manual.modelSelection?.reasoning, "high");
      const long = await f.add("long", "\nContext " + "document text ".repeat(1500));
      const large = await terminal(
        f.service,
        (await f.service.start({ itemId: long.id, mode: "agent" })).id,
      );
      assert.equal(large.status, "completed", large.error);
      assert.equal(large.modelSelection?.useCase, "long-document");
      assert.match(large.runner!, /gpt-6-luna \/ medium/);
      const tasks = defaultModelPolicies();
      tasks.secretary = { mode: "custom", model: "local/receipt-v2", reasoning: "medium" };
      await f.service.configure({ ...f.settings, tasks });
      const custom = await f.service.processSecretary(item.id, "agent", undefined, context);
      assert.equal(custom.modelSelection?.model, "local/receipt-v2");
      assert.equal(custom.modelSelection?.reasoning, "medium");
      const calls = (await readFile(join(f.data, `${runner}-calls.jsonl`), "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      assert.deepEqual(
        calls.map((c) => c.reasoning),
        ["high", "high", "medium", "medium"],
      );
      assert.equal(calls[3].model, "local/receipt-v2");
      const db = new DatabaseSync(join(f.data, "analysis.sqlite"));
      const snapshot = JSON.parse(
        (db.prepare("SELECT payload FROM jobs WHERE id=?").get(manual.id) as { payload: string })
          .payload,
      ).runnerConfig;
      db.close();
      assert.equal(snapshot.settings.model, f.settings.model);
      assert.deepEqual(snapshot.settings.tasks, f.settings.tasks);
      assert.equal((await f.store.load())!.state.entries.length, 0);
      f.service.close();
      reopened = new AnalysisService(
        f.store,
        new DocumentStore(join(f.data, "documents.json"), join(f.data, "documents")),
        f.data,
      );
      assert.equal((await reopened.get(custom.id)).modelSelection?.model, "local/receipt-v2");
      assert.deepEqual(reopened.status().settings.tasks, tasks);
    } finally {
      reopened?.close();
      await f.close();
    }
  }
});
test("An unavailable economy model makes no inference call and Secretary reports retain useful source fields", async () => {
  const f = await fixture("codex", "valid");
  const secretary = new SecretaryService(f.store, f.service, f.data, () => new Date(), false);
  try {
    await f.add("inbox");
    await secretary.configure({
      settings: { ...defaultSecretarySettings(), enabled: true, mode: "continuous" },
      revision: 0,
    });
    await secretary.tick();
    const status = await secretary.status(),
      detail = await secretary.reportDetails(status.reports[0]!.id);
    assert.equal(detail.outcome, "failed");
    assert.match(detail.summary, /No provider call was made/);
    assert(detail.agentJobId);
    assert.equal(detail.drafts?.[0]?.amount, "42.00");
    assert.equal("draft" in detail, false);
    const partial = workspaceData((await f.store.load())!.state).inbox[0]!;
    assert.equal(partial.drafts?.[0]?.proposal.amount, "42.00");
    assert.equal(intakeDraft(partial, (await f.store.load())!.state).amount, "42.00");
    assert.equal(
      workspaceData((await f.store.load())!.state).inbox[0]!.drafts?.[0]?.proposal.payee,
      "Stationery Co",
    );
    await assert.rejects(readFile(join(f.data, "codex-calls.jsonl")), { code: "ENOENT" });
    assert.equal(status.pending, 0);
  } finally {
    secretary.close();
    await f.close();
  }
});

test("New settings have independent complete policies and preserve the CLI default model", () => {
  const first = defaultAgentSettings(),
    second = defaultAgentSettings();
  first.tasks.secretary.mode = "custom";
  assert.equal(second.tasks.secretary.mode, "economy");
  const selected = selectAgentModel(
    { ...second, runner: "codex", reasoning: "high" },
    "review",
    50,
  );
  assert.equal(selected.model, "");
  assert.equal(selected.reasoning, "high");
});

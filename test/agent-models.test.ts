import { defaultAgentSettings } from "../src/shared/analysis.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listRunnerModels } from "../src/server/agent-models.js";
import { AnalysisService } from "../src/server/analysis-service.js";
import { appServer } from "../src/server/http.js";
import { DocumentStore } from "../src/server/documents.js";
import { SQLiteStore } from "../src/server/store.js";
import { fakeRunner } from "./support/fake-runner.js";

test("runner catalogs include configured models, page Codex responses, and filter hidden or invalid IDs", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tillpool-model-catalog-test-"));
  try {
    for (const runner of ["codex", "opencode"] as const) {
      const executable = await fakeRunner(directory, runner);
      const catalog = await listRunnerModels({
        settings: {
          ...defaultAgentSettings(),
          runner,
          profile: runner === "codex" ? "receipt-profile" : "",
          model: "",
        },
        executables: { [runner]: executable },
      });
      assert.equal(catalog.runner, runner);
      assert.deepEqual(
        new Set(catalog.models.map((model) => model.id)),
        new Set(
          runner === "codex"
            ? ["host-model", "local/receipt-v2"]
            : ["local/receipt-v2", "openai/host-model"],
        ),
      );
      if (runner === "codex") assert.equal(catalog.models[1]!.name, "Local receipt model");
    }
    assert.deepEqual(
      await listRunnerModels({
        settings: { ...defaultAgentSettings(), runner: "disabled", profile: "", model: "" },
      }),
      { runner: "disabled", profile: "", models: [] },
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("model discovery rejects broken protocols and never exposes raw runner errors", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tillpool-model-errors-"));
  try {
    for (const behavior of [
      "catalog-rpc-error",
      "catalog-invalid",
      "catalog-early",
      "catalog-loop",
    ]) {
      const executable = await fakeRunner(directory, "codex", behavior);
      await assert.rejects(
        listRunnerModels({
          settings: { ...defaultAgentSettings(), runner: "codex", profile: "", model: "" },
          executables: { codex: executable },
        }),
        (error: Error) =>
          /unrecognized model list/.test(error.message) &&
          !error.message.includes("private-provider-secret"),
      );
    }
    const executable = await fakeRunner(directory, "opencode", "catalog-fail");
    await assert.rejects(
      listRunnerModels({
        settings: { ...defaultAgentSettings(), runner: "opencode", profile: "", model: "" },
        executables: { opencode: executable },
      }),
      (error: Error) =>
        /Runner failed/.test(error.message) && !error.message.includes("private-provider-secret"),
    );
    const hanging = await fakeRunner(directory, "codex", "catalog-hang");
    await assert.rejects(
      listRunnerModels(
        {
          settings: { ...defaultAgentSettings(), runner: "codex", profile: "", model: "" },
          executables: { codex: hanging },
        },
        AbortSignal.timeout(500),
      ),
      /cancelled/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("model catalog API authenticates and uses unsaved runner choices without changing configuration or records", async () => {
  const data = await mkdtemp(join(tmpdir(), "tillpool-model-http-"));
  const store = new SQLiteStore(":memory:");
  const documents = new DocumentStore(join(data, "documents.json"), join(data, "documents"));
  const saved = { ...defaultAgentSettings(), runner: "disabled", model: "", profile: "" };
  await writeFile(
    join(data, "analysis-settings.json"),
    JSON.stringify({
      settings: saved,
      executables: {
        codex: await fakeRunner(data, "codex"),
        opencode: await fakeRunner(data, "opencode"),
      },
    }),
  );
  const service = new AnalysisService(store, documents, data);
  const server = appServer(
    store,
    "synthetic-model-key",
    data,
    undefined,
    undefined,
    documents,
    undefined,
    service,
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`,
    headers = { "Content-Type": "application/json", "X-Tillpool-Request": "1" };
  const value = {
    ...defaultAgentSettings(),
    runner: "codex",
    profile: "receipt-profile",
    model: "",
  };
  try {
    const post = (auth: Record<string, string>, body: unknown) =>
      fetch(`${base}/api/analysis/models`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify(body),
      });
    assert.equal((await post(headers, value)).status, 401);
    const login = await fetch(`${base}/api/login`, {
      method: "POST",
      headers,
      body: JSON.stringify({ key: "synthetic-model-key" }),
    });
    const auth = { ...headers, Cookie: login.headers.get("set-cookie")!.split(";")[0]! };
    assert.equal((await post({ ...auth, Origin: "https://other.example" }, value)).status, 403);
    assert.equal((await post(auth, { ...value, profile: "../../invalid" })).status, 400);
    await store.create({
      name: "Synthetic model test household",

      mainBalance: "2500.00",
      mainCardBalance: "100.00",
      people: ["Alex"],
      businesses: [],
    });
    const before = JSON.stringify(await store.load());
    const response = await post(auth, { ...value, executables: { codex: "/etc/passwd" } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal((await response.json()).models.length, 2);
    assert.deepEqual(service.status().settings, saved);
    assert.equal(JSON.stringify(await store.load()), before);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    service.close();
    store.close();
    await rm(data, { recursive: true, force: true });
  }
});

test("catalog requests deduplicate, stay bounded and cancel when the service closes", async () => {
  const data = await mkdtemp(join(tmpdir(), "tillpool-model-concurrency-"));
  const store = new SQLiteStore(":memory:");
  const documents = new DocumentStore(join(data, "documents.json"), join(data, "documents"));
  await writeFile(
    join(data, "analysis-settings.json"),
    JSON.stringify({
      settings: { ...defaultAgentSettings(), runner: "disabled", model: "", profile: "" },
      executables: { codex: await fakeRunner(data, "codex", "catalog-hang") },
    }),
  );
  const service = new AnalysisService(store, documents, data);
  const settings = { ...defaultAgentSettings(), runner: "codex", model: "", profile: "" };
  const first = service.models(settings),
    duplicate = service.models(settings),
    second = service.models({ ...settings, profile: "receipt-profile" });
  try {
    await assert.rejects(
      service.models({ ...settings, profile: "third-profile" }),
      /already loading/,
    );
  } finally {
    service.close();
  }
  try {
    const results = await Promise.all([first, duplicate, second]);
    assert.deepEqual(results[0], results[1]);
    for (const result of results) assert.match(result.error ?? "", /abort|cancelled/i);
  } finally {
    store.close();
    await rm(data, { recursive: true, force: true });
  }
});

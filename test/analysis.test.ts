import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { AGENT_USE_CASES, defaultAgentSettings } from "../src/shared/analysis.js";
import { AnalysisService, inboxFingerprint } from "../src/server/analysis-service.js";
import { DocumentStore } from "../src/server/documents.js";
import { SQLiteStore } from "../src/server/store.js";
import type { IntakeItem } from "../src/shared/workspace.js";

test("analysis settings persist one complete shape and reject incomplete installed settings", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tillpool-analysis-settings-"));
  const store = new SQLiteStore(":memory:");
  const documents = new DocumentStore(
    join(directory, "documents.json"),
    join(directory, "documents"),
  );
  let service: AnalysisService | undefined;
  try {
    service = new AnalysisService(store, documents, directory);
    assert.deepEqual(service.status().settings, defaultAgentSettings());
    const settings = defaultAgentSettings();
    settings.model = "local/model";
    settings.reasoning = "high";
    settings.tasks.secretary = { mode: "custom", model: "local/receipt", reasoning: "medium" };
    await service.configure(settings);
    service.close();
    service = undefined;
    const path = join(directory, "analysis-settings.json");
    assert.deepEqual(JSON.parse(await readFile(path, "utf8")).settings, settings);
    service = new AnalysisService(store, documents, directory);
    assert.deepEqual(service.status().settings, settings);
    service.close();
    service = undefined;
    for (const incomplete of [
      { ...settings, reasoning: undefined },
      { ...settings, tasks: undefined },
      ...AGENT_USE_CASES.map((key) => ({
        ...settings,
        tasks: { ...settings.tasks, [key]: undefined },
      })),
    ]) {
      await writeFile(path, JSON.stringify({ settings: incomplete }));
      assert.throws(
        () => new AnalysisService(store, documents, directory),
        /Invalid analysis-settings/,
      );
    }
  } finally {
    service?.close();
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("restart interrupts current queued and running agent jobs without replaying them", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tillpool-analysis-interrupted-"));
  const store = new SQLiteStore(":memory:");
  const documents = new DocumentStore(
    join(directory, "documents.json"),
    join(directory, "documents"),
  );
  let service: AnalysisService | undefined;
  try {
    let workspace = await store.create({
      name: "Synthetic interrupted analysis",
      people: [],
      businesses: [],

      mainBalance: "0",
      mainCardBalance: "0",
    });
    const item: IntakeItem = {
      id: "source",
      title: "Synthetic receipt",
      text: "Total: $42.00",
      kind: "expense",
      bookId: "household",
      personId: "",
      status: "new",
      transactionIds: [],
      documents: [],
      recordedAt: new Date().toISOString(),
    };
    workspace = await store.execute(workspace.slotId, {
      id: "source",
      expectedRevision: workspace.state.revision,
      type: "workspace-change",
      payload: { kind: "intake", value: item },
    });
    service = new AnalysisService(store, documents, directory);
    service.close();
    service = undefined;
    const db = new DatabaseSync(join(directory, "analysis.sqlite"));
    try {
      for (const status of ["queued", "running"]) {
        const job = {
          id: status,
          itemId: item.id,
          mode: "agent",
          status,
          createdAt: new Date().toISOString(),
          stage: "Asking host agent",
        };
        db.prepare("INSERT INTO jobs VALUES (?,?)").run(
          status,
          JSON.stringify({
            workspace: workspace.slotId,
            hash: inboxFingerprint(item, workspace.state),
            runnerConfig: { settings: { ...defaultAgentSettings(), runner: "codex" } },
            job,
          }),
        );
      }
    } finally {
      db.close();
    }
    service = new AnalysisService(store, documents, directory);
    assert.equal(service.isBusy(), false);
    for (const id of ["queued", "running"]) {
      const job = await service.get(id);
      assert.equal(job.status, "interrupted");
      assert.match(job.error!, /Service restarted/);
      assert.ok(job.finishedAt);
      assert.equal(job.modelSelection, undefined);
      assert.equal(job.result, undefined);
    }
  } finally {
    service?.close();
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
});

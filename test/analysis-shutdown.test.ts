import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AnalysisService } from "../src/server/analysis-service.js";
import { DocumentStore } from "../src/server/documents.js";
import { SQLiteStore } from "../src/server/store.js";
import { defaultAgentSettings } from "../src/shared/analysis.js";

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), "tillpool-analysis-stop-"));
  const store = new SQLiteStore(":memory:");
  let workspace = await store.create({
    name: "Synthetic shutdown",
    mainBalance: "0",
    mainCardBalance: "0",
    people: [],
    businesses: [],
  });
  workspace = await store.execute(workspace.slotId, {
    id: "synthetic-source",
    expectedRevision: workspace.state.revision,
    type: "workspace-change",
    payload: {
      kind: "intake",
      value: {
        id: "source",
        title: "Synthetic source",
        text: "Synthetic receipt notes",
        kind: "expense",
        bookId: "household",
        personId: "",
        documents: [],
        status: "new",
        recordedAt: "2026-11-16T00:00:00.000Z",
        transactionIds: [],
      },
    },
  });
  const service = new AnalysisService(
    store,
    new DocumentStore(join(directory, "documents.json"), join(directory, "documents")),
    directory,
  );
  return {
    directory,
    store,
    workspace,
    service,
    async close() {
      service.close();
      store.close();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

for (const operation of ["reading", "settings", "runner check"])
  test(`closed analysis rejects a new ${operation} without side effects`, async () => {
    const f = await fixture();
    try {
      f.service.close();
      const request =
        operation === "reading"
          ? f.service.start({ itemId: "source", mode: "extract" })
          : operation === "settings"
            ? f.service.configure(defaultAgentSettings())
            : f.service.checkRunner();
      await assert.rejects(request, /service is stopping/);
      assert.equal(f.service.isBusy(), false);
      assert.equal(existsSync(join(f.directory, "analysis-settings.json")), false);
      assert.deepEqual(await f.store.load(), f.workspace);
    } finally {
      await f.close();
    }
  });

test("analysis closing during source authorization cannot leave a stranded queued job", async (context) => {
  const f = await fixture();
  let enter!: () => void, release!: () => void;
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const load = f.store.load.bind(f.store);
  const mocked = context.mock.method(f.store, "load", async () => {
    enter();
    await gate;
    return load();
  });
  const request = f.service.start({ itemId: "source", mode: "extract" });
  void request.catch(() => {});
  try {
    await entered;
    f.service.close();
    release();
    await assert.rejects(request, /service is stopping/);
    assert.equal(f.service.isBusy(), false, "no queued job can remain without a worker");
    mocked.mock.restore();
    assert.deepEqual(await f.store.load(), f.workspace);
  } finally {
    release();
    await request.catch(() => {});
    await f.close();
  }
});

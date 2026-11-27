import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { AnalysisService } from "../src/server/analysis-service.js";
import { DocumentStore } from "../src/server/documents.js";
import { SQLiteStore } from "../src/server/store.js";
import { workspaceData, type IntakeItem } from "../src/shared/workspace.js";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}
async function idle(service: AnalysisService) {
  for (let attempt = 0; service.isBusy() && attempt < 300; attempt++) await setTimeout(10);
  assert.equal(service.isBusy(), false, "cancelled work must release the running slot");
}
async function fixture() {
  const data = await mkdtemp(join(tmpdir(), "tillpool-stale-jobs-")),
    store = new SQLiteStore(":memory:"),
    documents = new DocumentStore(join(data, "documents.json"), join(data, "documents")),
    service = new AnalysisService(store, documents, data);
  await store.create({
    name: "Synthetic stale analysis",

    mainBalance: "0",
    mainCardBalance: "0",
    people: [],
    businesses: [],
  });
  const add = async (value: IntakeItem) => {
    const w = (await store.load())!;
    return store.execute(w.slotId, {
      id: crypto.randomUUID(),
      expectedRevision: w.state.revision,
      type: "workspace-change",
      payload: { kind: "intake", value },
    });
  };
  return {
    store,
    documents,
    service,
    add,
    close: async () => {
      service.close();
      store.close();
      await rm(data, { recursive: true, force: true });
    },
  };
}
const item = (id: string): IntakeItem => ({
  id,
  title: "Synthetic receipt",
  text: "Total: $42.00",
  kind: "expense",
  bookId: "household",
  personId: "",
  status: "new",
  transactionIds: [],
  recordedAt: "2026-10-19T12:00:00.000Z",
  documents: [],
});

for (const status of ["queued", "running"] as const)
  for (const edit of ["notes", "instructions"] as const)
    test(`an unfinished stale ${status} job remains visible and cancellable after editing ${edit}`, async () => {
      const f = await fixture(),
        entered = deferred(),
        release = deferred();
      let downloads = 0;
      f.documents.verify = async () => {
        entered.resolve();
        await release.promise;
      };
      f.documents.download = async () => {
        downloads++;
        throw new Error("Cancelled reader continued");
      };
      try {
        const blocker = {
          ...item("reading"),
          documents: [
            {
              id: "synthetic",
              storageKey: "synthetic",
              name: "receipt.txt",
              type: "text/plain",
              size: 1,
              sha256: "0".repeat(64),
              location: "server" as const,
            },
          ],
        };
        await f.add(blocker);
        const running = await f.service.start({ itemId: blocker.id, mode: "extract" });
        await entered.promise;
        const source = status === "running" ? blocker : item("queued");
        if (status === "queued") await f.add(source);
        const job =
          status === "running"
            ? running
            : await f.service.start({ itemId: source.id, mode: "extract" });
        assert.equal(job.status, status);
        const changed = {
          ...source,
          ...(edit === "notes"
            ? { text: "Total: $45.00" }
            : {
                instructions: {
                  text: "Check the receipt",
                  revisionMode: "suggest" as const,
                  targetIds: [],
                },
              }),
        };
        await f.add(changed);
        const history = await f.service.list(source.id);
        assert.equal(history.length, 1, "reopening the item must rediscover its active stale job");
        assert.equal(history[0]!.staleSource, true);
        assert.equal(history[0]!.result, undefined);
        const polled = await f.service.get(job.id);
        assert.equal(polled.status, status);
        assert.equal(polled.staleSource, true);
        assert.equal(polled.result, undefined);
        await assert.rejects(
          f.service.start({ itemId: source.id, mode: "extract" }),
          /active analysis/,
        );
        const cancelled = await f.service.cancel(job.id);
        assert.equal(cancelled.status, "cancelled");
        assert.equal(cancelled.result, undefined);
        await assert.rejects(f.service.get(job.id), /earlier source/);
        if (status === "queued") {
          assert.equal((await f.service.get(running.id)).status, "running");
          await f.service.cancel(running.id);
        }
        f.documents.verify = async () => {
          throw new Error("Synthetic unreadable original");
        };
        const replacement = await f.service.start({ itemId: source.id, mode: "extract" });
        assert.equal(
          replacement.status,
          "queued",
          "cancellation releases admission before reader cleanup",
        );
        release.resolve();
        await idle(f.service);
        assert.equal(downloads, 0, "abort must stop extraction after the pending verification");
        assert.equal((await f.service.get(replacement.id)).status, "completed");
      } finally {
        release.resolve();
        await idle(f.service);
        await f.close();
      }
    });

test("stale completed results stay protected and cancellation never returns their contents", async () => {
  const f = await fixture();
  try {
    const source = item("source");
    await f.add(source);
    const job = await f.service.start({ itemId: source.id, mode: "extract" });
    await idle(f.service);
    assert.ok((await f.service.get(job.id)).result);
    assert.equal((await f.service.cancel(job.id)).result, undefined);
    await f.add({ ...source, text: "Changed original notes" });
    assert.deepEqual(await f.service.list(source.id), []);
    await assert.rejects(f.service.get(job.id), /earlier source/);
    const cancelled = await f.service.cancel(job.id);
    assert.equal(cancelled.result, undefined);
    assert.equal(cancelled.staleSource, true);
    await assert.rejects(f.service.get(job.id), /earlier source/);
  } finally {
    await f.close();
  }
});

test("unfinished stale jobs remain inaccessible to a different active workspace", async () => {
  const f = await fixture(),
    entered = deferred(),
    release = deferred();
  f.documents.verify = async () => {
    entered.resolve();
    await release.promise;
  };
  try {
    const source = {
      ...item("source"),
      documents: [
        {
          id: "synthetic",
          storageKey: "synthetic",
          name: "receipt.txt",
          type: "text/plain",
          size: 1,
          sha256: "0".repeat(64),
          location: "server" as const,
        },
      ],
    };
    await f.add(source);
    const running = await f.service.start({ itemId: source.id, mode: "extract" });
    await entered.promise;
    await f.add(item("queued"));
    const queued = await f.service.start({ itemId: "queued", mode: "extract" });
    await f.add({ ...source, text: "Changed notes" });
    const w = (await f.store.load())!;
    await f.store.restore(w.state, w.slotId, w.state.revision);
    assert.notEqual((await f.store.load())!.slotId, w.slotId);
    for (const job of [running, queued]) {
      assert.deepEqual(await f.service.list(job.itemId), []);
      await assert.rejects(f.service.get(job.id), /earlier source|workspace/);
      await assert.rejects(f.service.cancel(job.id), /earlier source|workspace/);
      assert.ok(["running", "queued"].includes(job.status));
    }
    release.resolve();
    await idle(f.service);
    const unchanged = (await f.store.load())!;
    assert.deepEqual(workspaceData(unchanged.state).inbox, workspaceData(w.state).inbox);
    for (const job of [running, queued]) assert.equal(job.status, "failed");
  } finally {
    release.resolve();
    await idle(f.service);
    await f.close();
  }
});

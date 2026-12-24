import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { BrowserStorage } from "../src/web/storage.js";

/** Request/cursor-driven IDB fixture with isolated writes and aborts; no browser storage is used. */
function databaseFixture(context: TestContext, blocked = false) {
  const datasets = new Map<string, any>(),
    meta = new Map<string, any>();
  let failNextRead = false,
    finishBlocked = () => {},
    opened = 0,
    discarded = 0;
  const db = {
    close() {},
    transaction(_stores: string[], mode: string) {
      const writes = mode === "readwrite";
      const values = { datasets: new Map(datasets), meta: new Map(meta) };
      let pending = 0,
        finished = false;
      const t: any = {
        error: null,
        abort() {
          if (finished) return;
          finished = true;
          queueMicrotask(() => t.onabort?.());
        },
        objectStore(name: "datasets" | "meta") {
          function schedule(request: any, read: () => unknown) {
            pending++;
            queueMicrotask(() => {
              if (!writes && failNextRead) {
                failNextRead = false;
                t.error = request.error = new Error("Synthetic IndexedDB read failure");
                request.onerror?.();
                t.abort();
              } else if (!finished) {
                request.result = read();
                request.onsuccess?.();
              }
              pending--;
              finish();
            });
          }
          function read(value: () => unknown) {
            const request: any = {};
            schedule(request, value);
            return request;
          }
          return {
            get(key: string) {
              return read(() => structuredClone(values[name].get(key)));
            },
            put(value: any, key?: string) {
              return read(() => values[name].set(key ?? value.slotId, structuredClone(value)));
            },
            openCursor() {
              const rows = [...values[name].entries()];
              let index = 0;
              const request: any = {};
              function next() {
                schedule(request, () => {
                  const row = rows[index++];
                  return row
                    ? { primaryKey: row[0], value: structuredClone(row[1]), continue: next }
                    : null;
                });
              }
              next();
              return request;
            },
          };
        },
      };
      function finish() {
        setImmediate(() => {
          if (finished || pending) return;
          finished = true;
          if (writes) {
            for (const [name, target] of [
              ["datasets", datasets],
              ["meta", meta],
            ] as const) {
              target.clear();
              for (const [key, value] of values[name]) target.set(key, value);
            }
          }
          t.oncomplete?.();
        });
      }
      finish();
      return t;
    },
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  Object.defineProperty(globalThis, "indexedDB", {
    configurable: true,
    value: {
      open() {
        opened++;
        const request: any = { result: db };
        if (blocked && opened === 1) {
          request.result = { close: () => discarded++ };
          finishBlocked = () => request.onsuccess?.();
          queueMicrotask(() => request.onblocked?.());
        } else queueMicrotask(() => request.onsuccess?.());
        return request;
      },
    },
  });
  context.after(() => {
    if (previous) Object.defineProperty(globalThis, "indexedDB", previous);
    else delete (globalThis as unknown as Record<string, unknown>).indexedDB;
  });
  return {
    datasets,
    meta,
    finishBlocked() {
      finishBlocked();
      return { opened, discarded };
    },
    failRead() {
      failNextRead = true;
    },
  };
}
const setup = {
  people: ["Alex", "Sam"],
  businesses: [
    { name: "Studio", owner: "Alex", balance: "0", cardBalance: "0" },
    { name: "Workshop", owner: "Sam", balance: "0", cardBalance: "0" },
  ],

  name: "Local household",

  mainBalance: "300",
  mainCardBalance: "0",
  openingDate: "2026-01-01",
};

test("browser retained history reads copies without activation and restores into fresh slots", async (context) => {
  const db = databaseFixture(context),
    storage = new BrowserStorage();
  const created = await storage.create(setup);
  const posted = await storage.execute(created.slotId, {
    id: "local-expense",
    expectedRevision: created.state.revision,
    type: "personal-expense",
    payload: {
      date: "2026-10-28",
      amount: "42",
      payee: "Local Shop",
      category: "Other personal expense",
      memo: "",
      fundingAccountId: "household.bank",
    },
  });
  assert.deepEqual(await storage.workspaceHistory(), []);
  await assert.rejects(storage.readWorkspaceCopy(created.slotId), /unavailable/);
  const restored = await storage.restore(created.state, posted.slotId, posted.state.revision);
  const snapshot = structuredClone([...db.datasets]);
  assert.deepEqual(await storage.workspaceHistory(), [
    {
      slotId: posted.slotId,
      summary: {
        name: "Local household",
        revision: posted.state.revision,
        entries: posted.state.entries.length,
        businesses: 2,
      },
    },
  ]);
  const copy = await storage.readWorkspaceCopy(posted.slotId);
  assert.deepEqual(copy, posted);
  copy.state.name = "Unsaved inspection";
  assert.deepEqual([...db.datasets], snapshot);
  assert.deepEqual(await storage.load(), restored);
  await assert.rejects(
    storage.restore(posted.state, posted.slotId, posted.state.revision),
    /changed/,
  );
  const recovered = await storage.restore(posted.state, restored.slotId, restored.state.revision);
  assert.ok(![created.slotId, restored.slotId].includes(recovered.slotId));
  assert.deepEqual(recovered.state, posted.state);
  assert.equal(db.datasets.size, 3);
  assert.deepEqual(await storage.readWorkspaceCopy(posted.slotId), posted);
  await assert.rejects(storage.readWorkspaceCopy(recovered.slotId), /unavailable/);
  await assert.rejects(storage.readWorkspaceCopy("missing-copy"), /unavailable/);
  await assert.rejects(storage.readWorkspaceCopy("bad copy"), /Invalid record ID/);
});

test("browser history contains unreadable snapshots and propagates failed reads without writes", async (context) => {
  const db = databaseFixture(context),
    storage = new BrowserStorage();
  const created = await storage.create(setup);
  const current = await storage.restore(created.state, created.slotId, created.state.revision);
  db.datasets.set("broken-copy", { slotId: "broken-copy", state: {} });
  const rows = await storage.workspaceHistory();
  assert.deepEqual(
    rows.find((row) => row.slotId === "broken-copy"),
    { slotId: "broken-copy", summary: null },
  );
  assert.ok(rows.some((row) => row.slotId === created.slotId && row.summary));
  await assert.rejects(storage.readWorkspaceCopy("broken-copy"));
  const before = structuredClone([...db.datasets]);
  db.failRead();
  await assert.rejects(storage.workspaceHistory(), /Synthetic IndexedDB/);
  db.failRead();
  await assert.rejects(storage.readWorkspaceCopy(created.slotId), /Synthetic IndexedDB/);
  db.failRead();
  await assert.rejects(storage.load(), /Synthetic IndexedDB/);
  assert.deepEqual([...db.datasets], before);
  assert.deepEqual(await storage.load(), current);
});

test("retained browser copies preserve the full valid household name", async (context) => {
  databaseFixture(context);
  const storage = new BrowserStorage(),
    name = "Household records ".padEnd(140, "x");
  const original = await storage.create({ ...setup, name });
  const current = await storage.restore(original.state, original.slotId, original.state.revision);
  assert.equal((await storage.workspaceHistory())[0]?.summary?.name, name);
  assert.equal((await storage.readWorkspaceCopy(original.slotId)).state.name, name);
  assert.deepEqual(await storage.load(), current);
});

test("a late database open after a blocked request closes without replacing the live retry", async (context) => {
  const db = databaseFixture(context, true),
    storage = new BrowserStorage();
  await assert.rejects(storage.load(), /Close other Tillpool tabs/);
  const created = await storage.create(setup);
  assert.deepEqual(db.finishBlocked(), { opened: 2, discarded: 1 });
  assert.deepEqual(await storage.load(), created);
});

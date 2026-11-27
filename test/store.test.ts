import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQLiteStore } from "../src/server/store.js";
import { DatabaseSync } from "node:sqlite";
const setup = {
  people: ["Alex", "Sam"],
  businesses: [
    { name: "Game studio", owner: "Alex", balance: "0", cardBalance: "0" },
    { name: "Craft shop", owner: "Sam", balance: "0", cardBalance: "0" },
  ],

  name: "Our household",

  mainBalance: "300",
  mainCardBalance: "0",
};
const command = {
  id: "expense-one",
  expectedRevision: 1,
  type: "purchase" as const,
  payload: {
    bookId: "business-a" as const,
    date: "2026-10-12",
    payee: "Supplies",
    total: "80",
    businessPercent: "100",
    category: "Supplies" as const,
    fundingAccountId: "household.bank",
    memo: "",
  },
};
test("SQLite survives restart, rejects stale writes and restores atomically into a new slot", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tillpool-store-"));
  let store = new SQLiteStore(join(directory, "data.sqlite"));
  try {
    const created = await store.create(setup),
      posted = await store.execute(created.slotId, command);
    assert.deepEqual(await store.execute(created.slotId, command), posted);
    await assert.rejects(
      store.execute(created.slotId, { ...command, id: "stale-command" }),
      /changed/,
    );
    assert.deepEqual(await store.load(), posted);
    store.close();
    store = new SQLiteStore(join(directory, "data.sqlite"));
    assert.deepEqual(await store.load(), posted);
    const invalid = structuredClone(posted.state);
    invalid.entries.pop();
    await assert.rejects(store.restore(invalid, posted.slotId, posted.state.revision));
    assert.deepEqual(await store.load(), posted);
    await assert.rejects(store.restore(posted.state, posted.slotId, 1), /workspace changed/);
    assert.deepEqual(await store.load(), posted);
    const restored = await store.restore(posted.state, posted.slotId, posted.state.revision);
    assert.notEqual(restored.slotId, posted.slotId);
    assert.deepEqual(restored.state, posted.state);
    await assert.rejects(
      store.execute(posted.slotId, { ...command, id: "old-tab", expectedRevision: 2 }),
      /workspace changed/,
    );
    await assert.rejects(
      store.restore(posted.state, posted.slotId, posted.state.revision),
      /workspace changed/,
    );
    assert.deepEqual(await store.load(), restored);
  } finally {
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
});
test("simultaneous commands admit one revision and malformed receipts leave no writes", async () => {
  const store = new SQLiteStore(":memory:");
  try {
    const w = await store.create(setup);
    const results = await Promise.allSettled([
      store.execute(w.slotId, command),
      store.execute(w.slotId, { ...command, id: "different-command" }),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    const current = (await store.load())!;
    await assert.rejects(
      store.execute(w.slotId, {
        ...command,
        expectedRevision: 2,
        id: "bad-receipt",
        payload: {
          ...command.payload,
          receipt: {
            id: "receipt",
            name: "bad.txt",
            type: "text/plain",
            size: 1,
            data: "YQ==",
            sha256: "0".repeat(64),
          },
        },
      }),
      /checksum/,
    );
    assert.deepEqual(await store.load(), current);
  } finally {
    store.close();
  }
});

test("retained workspace inspection is read-only and recovery creates fresh isolated slots", async () => {
  const store = new SQLiteStore(":memory:");
  try {
    const original = await store.create(setup);
    const posted = await store.execute(original.slotId, command);
    assert.deepEqual(await store.workspaceHistory(), []);
    await assert.rejects(store.readWorkspaceCopy(original.slotId), /unavailable/);
    const current = await store.restore(original.state, posted.slotId, posted.state.revision);
    const copies = await store.workspaceHistory();
    assert.deepEqual(copies, [
      {
        slotId: original.slotId,
        summary: {
          name: posted.state.name,
          revision: posted.state.revision,
          entries: posted.state.entries.length,
          businesses: 2,
        },
      },
    ]);
    const preview = await store.readWorkspaceCopy(original.slotId);
    assert.deepEqual(preview, posted);
    preview.state.name = "Unsaved inspection";
    assert.equal((await store.readWorkspaceCopy(original.slotId)).state.name, posted.state.name);
    assert.deepEqual(await store.load(), current);
    const changed = await store.execute(current.slotId, { ...command, id: "after-preview" });
    await assert.rejects(
      store.restore(posted.state, current.slotId, current.state.revision),
      /changed/,
    );
    assert.deepEqual(await store.load(), changed);
    const recovered = await store.restore(posted.state, changed.slotId, changed.state.revision);
    assert.ok(![original.slotId, current.slotId].includes(recovered.slotId));
    assert.deepEqual(recovered.state, posted.state);
    assert.deepEqual(await store.readWorkspaceCopy(original.slotId), posted);
    assert.deepEqual(await store.readWorkspaceCopy(current.slotId), changed);
    await assert.rejects(
      store.execute(original.slotId, { ...command, id: "old-job", expectedRevision: 2 }),
      /changed/,
    );
    await assert.rejects(store.readWorkspaceCopy(recovered.slotId), /unavailable/);
    await assert.rejects(store.readWorkspaceCopy("missing-copy"), /unavailable/);
    await assert.rejects(store.readWorkspaceCopy("invalid copy"), /Invalid record ID/);
  } finally {
    store.close();
  }
});

test("unreadable retained copies do not hide usable history or change the active workspace", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tillpool-history-corrupt-"));
  const path = join(directory, "data.sqlite"),
    store = new SQLiteStore(path);
  const db = new DatabaseSync(path);
  try {
    const created = await store.create(setup);
    const current = await store.restore(created.state, created.slotId, created.state.revision);
    db.prepare("INSERT INTO datasets(slot,state) VALUES (?,?)").run("broken-json", "{broken");
    db.prepare("INSERT INTO datasets(slot,state) VALUES (?,?)").run("broken-shape", "{}");
    const corrupt = structuredClone(created.state);
    corrupt.entries.pop();
    db.prepare("INSERT INTO datasets(slot,state) VALUES (?,?)").run(
      "broken-history",
      JSON.stringify(corrupt),
    );
    const copies = await store.workspaceHistory();
    assert.ok(copies.some((row) => row.slotId === created.slotId && row.summary));
    assert.deepEqual(
      copies.find((row) => row.slotId === "broken-json"),
      { slotId: "broken-json", summary: null },
    );
    assert.deepEqual(
      copies.find((row) => row.slotId === "broken-shape"),
      { slotId: "broken-shape", summary: null },
    );
    await assert.rejects(store.readWorkspaceCopy("broken-json"));
    await assert.rejects(store.readWorkspaceCopy("broken-history"));
    assert.deepEqual(await store.load(), current);
    assert.equal(db.prepare("SELECT count(*) AS count FROM datasets").get()!.count, 5);
  } finally {
    db.close();
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("retained service copies preserve the full valid household name", async () => {
  const store = new SQLiteStore(":memory:");
  const name = "Household and business records ".padEnd(140, "x");
  try {
    const original = await store.create({ ...setup, name });
    const current = await store.restore(original.state, original.slotId, original.state.revision);
    const rows = await store.workspaceHistory();
    assert.equal(rows[0]?.summary?.name, name);
    const { validateWorkspaceHistory } = await import("../src/shared/workspace-history.js");
    assert.deepEqual(validateWorkspaceHistory(rows), rows);
    assert.equal((await store.readWorkspaceCopy(original.slotId)).state.name, name);
    assert.deepEqual(await store.load(), current);
  } finally {
    store.close();
  }
});

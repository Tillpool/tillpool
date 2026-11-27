import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { ServiceStorage, AuthenticationError } from "../src/web/storage.js";
import { validateState, type Command } from "../src/shared/domain.js";

test("service responses validate workspace records for every financial operation", async () => {
  const original = globalThis.fetch;
  const raw = JSON.parse(await readFile("test/fixtures/current-state.json", "utf8"));
  const state = validateState(raw),
    storage = new ServiceStorage();
  const command: Command = {
    id: "test-void",
    expectedRevision: state.revision,
    type: "void",
    payload: { targetId: "v2-income", reason: "Test", recordedAt: "2026-10-13T12:00:00.000Z" },
  };
  try {
    globalThis.fetch = async () => Response.json({ slotId: "slot-1", state: raw });
    assert.deepEqual(await storage.load(), { slotId: "slot-1", state });
    assert.deepEqual(await storage.execute("slot-1", command), { slotId: "slot-1", state });
    globalThis.fetch = async () => Response.json(null);
    assert.equal(await storage.load(), null);
    await assert.rejects(storage.execute("slot-1", command), /invalid records/);
    await assert.rejects(storage.restore(state, "slot-1", state.revision), /invalid records/);
    await assert.rejects(
      storage.create({
        people: ["A", "B"],
        businesses: [
          { name: "A", owner: "A", balance: "0", cardBalance: "0" },
          { name: "B", owner: "B", balance: "0", cardBalance: "0" },
        ],

        name: "A",

        mainBalance: "0",
        mainCardBalance: "0",
      }),
      /invalid records/,
    );
    globalThis.fetch = async () => Response.json({ slotId: "invalid slot", state: raw });
    await assert.rejects(storage.load(), /invalid records/);
    for (const schemaVersion of [...Array.from({ length: 14 }, (_, i) => i + 1), 16]) {
      globalThis.fetch = async () =>
        Response.json({ slotId: "slot-1", state: { ...raw, schemaVersion } });
      await assert.rejects(storage.load(), /Unsupported/);
      await assert.rejects(storage.execute("slot-1", command), /Unsupported/);
      await assert.rejects(storage.restore(state, "slot-1", state.revision), /Unsupported/);
    }
    const broken = structuredClone(raw);
    broken.entries.pop();
    globalThis.fetch = async () => Response.json({ slotId: "slot-1", state: broken });
    await assert.rejects(storage.load(), /Incomplete/);
  } finally {
    globalThis.fetch = original;
  }
});
test("network failures and non-JSON gateway responses retain a retryable unknown commit outcome", async () => {
  const original = globalThis.fetch,
    storage = new ServiceStorage();
  try {
    globalThis.fetch = async () => {
      throw new TypeError("Failed to fetch");
    };
    await assert.rejects(storage.load(), /Keep your draft and retry/);
    globalThis.fetch = async () =>
      new Response("<html>Gateway unavailable</html>", { status: 502 });
    await assert.rejects(storage.load(), /confirm whether it was saved/);
    globalThis.fetch = async () => Response.json(null, { status: 500 });
    await assert.rejects(storage.load(), /Request failed/);
    globalThis.fetch = async () => new Response("Locked", { status: 401 });
    await assert.rejects(storage.load(), AuthenticationError);
  } finally {
    globalThis.fetch = original;
  }
});

test("retained workspace service reads validate metadata, source identity and financial history", async () => {
  const original = globalThis.fetch,
    storage = new ServiceStorage();
  const state = validateState(
    JSON.parse(await readFile("test/fixtures/current-state.json", "utf8")),
  );
  const rows = [
    {
      slotId: "copy-1",
      summary: {
        name: state.name,
        revision: state.revision,
        entries: state.entries.length,
        businesses: 2,
      },
    },
    { slotId: "copy-2", summary: null },
  ];
  try {
    globalThis.fetch = async (url, options) => {
      assert.equal(String(url), "/api/workspace-history");
      assert.equal(options?.cache, "no-store");
      return Response.json(rows);
    };
    assert.deepEqual(await storage.workspaceHistory(), rows);
    globalThis.fetch = async () => Response.json([{ ...rows[0], slotId: "invalid copy" }]);
    await assert.rejects(storage.workspaceHistory(), /Invalid record ID/);
    globalThis.fetch = async () =>
      Response.json([{ slotId: "copy-1", summary: { ...rows[0]!.summary, entries: -1 } }]);
    await assert.rejects(storage.workspaceHistory(), /Invalid record number/);
    globalThis.fetch = async (url) => {
      assert.equal(String(url), "/api/workspace-history/copy-1");
      return Response.json({ slotId: "copy-1", state });
    };
    assert.deepEqual(await storage.readWorkspaceCopy("copy-1"), { slotId: "copy-1", state });
    globalThis.fetch = async (url) => {
      assert.equal(String(url), "/api/workspace-history/copy%3A1");
      return Response.json({ slotId: "copy:1", state });
    };
    assert.deepEqual(await storage.readWorkspaceCopy("copy:1"), { slotId: "copy:1", state });
    globalThis.fetch = async () => Response.json({ slotId: "different-copy", state });
    await assert.rejects(storage.readWorkspaceCopy("copy-1"), /different retained copy/);
    const broken = structuredClone(state);
    broken.entries.pop();
    globalThis.fetch = async () => Response.json({ slotId: "copy-1", state: broken });
    await assert.rejects(storage.readWorkspaceCopy("copy-1"));
    globalThis.fetch = async () => new Response("Locked", { status: 401 });
    await assert.rejects(storage.workspaceHistory(), AuthenticationError);
    await assert.rejects(storage.readWorkspaceCopy("copy-1"), AuthenticationError);
  } finally {
    globalThis.fetch = original;
  }
});

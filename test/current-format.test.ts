import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import {
  validateState,
  accountBalance,
  createState,
  type Setup,
  type Command,
  type State,
} from "../src/shared/domain.js";
import { checksum, decryptBackup, encryptBackup } from "../src/shared/backup.js";
import { applyCommand } from "../src/shared/domain.js";
import { paymentType } from "../src/shared/accounts.js";
import { canonical } from "../src/shared/validation.js";
import { SQLiteStore } from "../src/server/store.js";
import { appServer } from "../src/server/http.js";

const fixture = async (): Promise<State> =>
  JSON.parse(await readFile("test/fixtures/current-state.json", "utf8"));
const unsupportedVersions: unknown[] = [
  ...Array.from({ length: 15 }, (_, version) => version),
  16,
  999,
  Number.MAX_SAFE_INTEGER,
  -1,
  15.5,
  "15",
  null,
  undefined,
];

test("new workspaces require explicit member and business lists", () => {
  const setup: Setup = {
    name: "Household",
    people: ["Alex"],
    businesses: [],
    mainBalance: "100",
    mainCardBalance: "0",
  };
  const current = createState(setup, "setup", "2026-01-01T00:00:00.000Z");
  assert.equal(current.books.length, 1);
  assert.deepEqual(
    current.people.map((p) => p.id),
    ["person-1"],
  );
  for (const key of ["people", "businesses"] as const) {
    const incomplete = { ...setup } as Partial<Setup>;
    delete incomplete[key];
    assert.throws(
      () => createState(incomplete as Setup, "setup", current.createdAt),
      /household members|initial businesses/,
    );
  }
  const multi = createState(
    {
      ...setup,
      businesses: Array.from({ length: 4 }, (_, i) => ({
        name: `Business ${i + 1}`,
        owner: "Alex",
        balance: "0",
        cardBalance: "0",
      })),
    },
    "multi",
    current.createdAt,
  );
  assert.equal(multi.books.length, 5);
  assert.equal(multi.people.length, 1);
});

test("the current synthetic snapshot and persisted backup retain exact records and balances", async () => {
  const original = await fixture();
  const before = structuredClone(original);
  const state = validateState(original);
  assert.equal(state.schemaVersion, 15);
  assert.strictEqual(state, original);
  assert.deepEqual(state, before);
  assert.equal(state.accounts.length, 21);
  assert.equal(accountBalance(state, "business-a.expense"), 6500n);
  assert.equal(accountBalance(state, "business-a.owner-due"), 5000n);
  assert.equal(accountBalance(state, "household.card"), 7000n);
  const persisted = await readFile("test/fixtures/current-backup.tillpool", "utf8");
  assert.equal(JSON.parse(persisted).iterations, 600000);
  assert.deepEqual(await decryptBackup(persisted, "current fixture passphrase"), before);
  assert.deepEqual(
    await decryptBackup(
      await encryptBackup(state, "current export passphrase"),
      "current export passphrase",
    ),
    before,
  );
});

test("all older and unsupported schema stamps fail without normalizing the input", async () => {
  const current = await fixture();
  for (const schemaVersion of unsupportedVersions) {
    const value = { ...structuredClone(current), schemaVersion };
    const before = structuredClone(value);
    assert.throws(() => validateState(value), /Unsupported dataset version/);
    assert.deepEqual(value, before);
  }
  assert.throws(() => validateState({ ...current, currency: "EUR" }), /Unsupported/);
});

test("every current collection and opening date is mandatory and never synthesized", async () => {
  const current = await fixture();
  const collections = Object.keys(current).filter((key) =>
    Array.isArray(current[key as keyof State]),
  );
  assert.equal(collections.length, 20);
  for (const key of collections)
    for (const missing of [undefined, null, {}]) {
      const value: Record<string, unknown> = { ...structuredClone(current) };
      if (missing === undefined) delete value[key];
      else value[key] = missing;
      const before = structuredClone(value);
      assert.throws(() => validateState(value), new RegExp(`Invalid ${key} collection`));
      assert.deepEqual(value, before);
    }
  const value: Record<string, unknown> = { ...structuredClone(current) };
  delete value.openingDate;
  assert.throws(() => validateState(value), /date/i);
  assert.equal(Object.hasOwn(value, "openingDate"), false);
});

test("saved payment accounts and repayments require explicit metadata and source routes", async () => {
  const current = await fixture();
  for (const key of ["paymentType", "baseName", "openingDate", "openingCents"] as const) {
    const value = structuredClone(current);
    delete value.accounts.find((a) => a.id === "business-a.bank")![key];
    assert.throws(() => validateState(value));
  }
  for (const account of current.accounts.filter((a) => a.paymentType)) {
    const withoutRole = { ...account };
    delete withoutRole.paymentType;
    assert.equal(paymentType(withoutRole), undefined);
  }
  const value = structuredClone(current);
  delete (value.repayments[0] as Partial<State["repayments"][number]>).sourceAccountId;
  assert.throws(() => validateState(value), /bank\/card account/);
});

test("current SQLite reads, exports, restore and retries preserve history and atomic writes", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tillpool-current-"));
  const path = join(directory, "ledger.sqlite");
  let store = new SQLiteStore(path);
  const raw = new DatabaseSync(path);
  try {
    const original = await readFile("test/fixtures/current-state.json", "utf8");
    raw.prepare("INSERT INTO datasets(slot,state) VALUES (?,?)").run("current-slot", original);
    raw.prepare("INSERT INTO meta(key,value) VALUES ('active',?)").run("current-slot");
    const current = (await store.load())!;
    const stored = () =>
      raw.prepare("SELECT state FROM datasets WHERE slot='current-slot'").get()!.state;
    assert.equal(current.state.schemaVersion, 15);
    assert.equal(stored(), original);
    const command: Extract<Command, { type: "income" }> = {
      id: "new-income",
      expectedRevision: current.state.revision,
      type: "income",
      payload: {
        bookId: "business-a",
        date: "2026-10-12",
        payer: "New client",
        gross: "100",
        fees: "5",
        category: "Services",
        channel: "Client invoice",
        reference: "",
        memo: "",
        destinationAccountId: "business-a.bank",
      },
    };
    await assert.rejects(
      store.execute(current.slotId, { ...command, expectedRevision: current.state.revision - 1 }),
      /Records changed/,
    );
    assert.equal(stored(), original);
    const bad = structuredClone(command);
    bad.payload.receipt = {
      id: "bad-evidence",
      name: "bad.txt",
      type: "text/plain",
      size: 1,
      data: "YQ==",
      sha256: "0".repeat(64),
    };
    await assert.rejects(store.execute(current.slotId, bad), /checksum/);
    assert.equal(stored(), original);
    const result = await store.execute(current.slotId, command);
    assert.equal(result.state.revision, current.state.revision + 1);
    assert.deepEqual(
      result.state.entries.slice(0, current.state.entries.length),
      current.state.entries,
    );
    assert.deepEqual(result.state.receipts, current.state.receipts);
    assert.deepEqual(await store.execute(current.slotId, command), result);
    assert.equal(JSON.parse(stored() as string).schemaVersion, 15);
    store.close();
    store = new SQLiteStore(path);
    assert.deepEqual(await store.load(), result);
    const decoded = await decryptBackup(
      await encryptBackup(result.state, "current SQLite passphrase"),
      "current SQLite passphrase",
    );
    const restored = await store.restore(decoded, result.slotId, result.state.revision);
    assert.notEqual(restored.slotId, result.slotId);
    assert.deepEqual((await store.load())!.state, result.state);
    assert.deepEqual((await store.readWorkspaceCopy(result.slotId)).state, result.state);
  } finally {
    raw.close();
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("SQLite rejects old or incomplete active, retained and restore records without rewriting them", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tillpool-format-boundary-"));
  const path = join(directory, "ledger.sqlite");
  const store = new SQLiteStore(path);
  const raw = new DatabaseSync(path);
  try {
    const current = await fixture();
    for (const schemaVersion of unsupportedVersions.filter((v) => v !== undefined)) {
      const state = { ...current, schemaVersion };
      const original = JSON.stringify(state);
      raw
        .prepare("INSERT OR REPLACE INTO datasets(slot,state) VALUES (?,?)")
        .run("rejected-slot", original);
      raw
        .prepare("INSERT OR REPLACE INTO meta(key,value) VALUES ('active',?)")
        .run("rejected-slot");
      await assert.rejects(store.load(), /Unsupported/);
      await assert.rejects(
        store.restore(state as State, "rejected-slot", current.revision),
        /Unsupported/,
      );
      raw.prepare("DELETE FROM meta WHERE key='active'").run();
      await assert.rejects(store.readWorkspaceCopy("rejected-slot"), /Unsupported/);
      assert.equal(
        raw.prepare("SELECT state FROM datasets WHERE slot='rejected-slot'").get()!.state,
        original,
      );
    }
    const incomplete = { ...current } as Partial<State>;
    delete incomplete.imports;
    await assert.rejects(
      store.restore(incomplete as State, null, null),
      /Invalid imports collection/,
    );
    assert.equal(await store.load(), null);
  } finally {
    raw.close();
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("HTTP reads and restore accept only complete current records", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tillpool-current-http-"));
  const store = new SQLiteStore(":memory:");
  const key = "synthetic-current-format-key";
  const server = appServer(store, key, directory);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}`;
    const headers = { "Content-Type": "application/json", "X-Tillpool-Request": "1" };
    const login = await fetch(`${base}/api/login`, {
      method: "POST",
      headers,
      body: JSON.stringify({ key }),
    });
    assert.equal(login.status, 200);
    const auth = { ...headers, Cookie: login.headers.get("set-cookie")!.split(";")[0]! };
    const state = await fixture();
    const restore = await fetch(`${base}/api/restore`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ state, expectedSlot: null, expectedRevision: null }),
    });
    assert.equal(restore.status, 200);
    const current = await restore.json();
    assert.deepEqual(current.state, state);
    assert.deepEqual(
      await (await fetch(`${base}/api/workspace`, { headers: auth })).json(),
      current,
    );
    const incomplete = { ...state } as Partial<State>;
    delete incomplete.people;
    for (const rejected of [
      ...Array.from({ length: 14 }, (_, i) => ({ ...state, schemaVersion: i + 1 })),
      { ...state, schemaVersion: 16 },
      incomplete,
    ]) {
      const response = await fetch(`${base}/api/restore`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({
          state: rejected,
          expectedSlot: current.slotId,
          expectedRevision: state.revision,
        }),
      });
      assert.equal(response.status, 400);
      await response.arrayBuffer();
      assert.deepEqual(await store.load(), current);
    }
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("stored import matches obey the same statement date boundary as new commands", async () => {
  let state = await fixture();
  const sourceText = "Date,Description,Amount\n2026-10-11,Repayment,10.00";
  state = applyCommand(state, {
    id: "current-import",
    expectedRevision: state.revision,
    type: "import-file",
    payload: {
      accountId: "household.card",
      fileName: "current.csv",
      sourceText,
      sha256: await checksum(new TextEncoder().encode(sourceText)),
      mapping: {
        delimiter: ",",
        dateColumn: 0,
        descriptionColumn: 1,
        idColumn: null,
        amountColumn: 2,
        increaseColumn: 2,
        decreaseColumn: 2,
        dateFormat: "iso",
        amountMode: "signed",
        sign: "decrease-positive",
      },
      recordedAt: "2026-10-13T12:00:00.000Z",
    },
  });
  const command: Extract<Command, { type: "import-review" }> = {
    id: "current-match",
    expectedRevision: state.revision,
    type: "import-review",
    payload: {
      batchId: "current-import",
      actions: [{ rowIndex: 1, action: "match", entryId: "legacy-repayment.household" }],
      recordedAt: "2026-10-13T12:00:00.000Z",
    },
  };
  assert.throws(() => applyCommand(state, command), /after the statement row/);
  state.importResolutions.push({
    id: command.id,
    ...command.payload,
    actions: [{ rowIndex: 1, action: "match", entryId: "legacy-repayment.household" }],
  });
  state.operations.push({
    id: command.id,
    fingerprint: canonical({ type: command.type, payload: command.payload }),
  });
  state.revision++;
  assert.throws(() => validateState(state), /Imported match/);
  assert.throws(() => applyCommand(state, command), /Imported match/);
  await assert.rejects(encryptBackup(state, "current import passphrase"), /Imported match/);
  const store = new SQLiteStore(":memory:");
  try {
    await assert.rejects(store.restore(state, null, null), /Imported match/);
    assert.equal(await store.load(), null);
  } finally {
    store.close();
  }
});

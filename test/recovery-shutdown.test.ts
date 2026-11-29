import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { SQLiteStore } from "../src/server/store.js";
import { DocumentStore } from "../src/server/documents.js";
import { RecoveryService } from "../src/server/recovery.js";
import { startService } from "../src/server/runtime.js";
import { MemorySessions } from "../src/server/sessions.js";

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

for (const fail of [false, true])
  test(`recovery shutdown drains accepted work before storage closes (${fail ? "failed" : "successful"} backup)`, async () => {
    const directory = await mkdtemp(join(tmpdir(), "tillpool-recovery-shutdown-"));
    const store = new SQLiteStore(join(directory, "ledger.sqlite"));
    const documents = new DocumentStore(
      join(directory, "documents.json"),
      join(directory, "documents"),
    );
    const started = gate(),
      release = gate();
    let outstanding: Promise<unknown> = Promise.resolve();
    const recovery = new RecoveryService(
      {
        load: async () => {
          started.resolve();
          await release.promise;
          if (fail) throw new Error("Synthetic backup read failure");
          return store.load();
        },
      },
      documents,
      directory,
    );
    try {
      const original = await store.create({
        name: "Synthetic shutdown",
        mainBalance: "12.34",
        mainCardBalance: "0",
        people: [],
        businesses: [],
      });
      const backups = join(directory, "backups");
      await recovery.configure({
        enabled: true,
        directory: backups,
        passphrase: "synthetic shutdown passphrase",
      });
      const backup = recovery.backupNow();
      const result = fail ? assert.rejects(backup, /Synthetic backup read failure/) : backup;
      await started.promise;
      const accepted = recovery.configure({ retention: 3 });
      outstanding = Promise.allSettled([result, accepted]);
      let stopped = false;
      const closing = Promise.resolve(recovery.close()).then(() => {
        stopped = true;
      });
      await setImmediate();
      assert.equal(stopped, false, "shutdown must wait for the active backup");
      await assert.rejects(recovery.backupNow(), /stopping/);
      await assert.rejects(recovery.configure({ retention: 1 }), /stopping/);
      release.resolve();
      await result;
      await closing;
      await accepted;
      assert.equal(stopped, true);
      const status = await recovery.status();
      assert.equal(status.running, false);
      assert.equal(status.nextBackupAt, null);
      assert.equal(status.retention, 3, "previously accepted configuration must finish");
      assert.equal(!!status.lastSuccessfulAt, !fail);
      assert.equal(
        await readdir(backups).then((files) => files.filter((f) => f.endsWith(".part")).length),
        0,
      );
      assert.equal(
        await readdir(backups).then((files) => files.filter((f) => f.endsWith(".tillrec")).length),
        fail ? 0 : 1,
      );
      assert.deepEqual(await store.load(), original);
      await recovery.close();
    } finally {
      release.resolve();
      await outstanding;
      await recovery.close();
      store.close();
      await rm(directory, { recursive: true, force: true });
    }
  });

test("recovery shutdown during initialization prevents new work and timer activation", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tillpool-recovery-early-stop-"));
  const store = new SQLiteStore(join(directory, "ledger.sqlite"));
  const recovery = new RecoveryService(
    store,
    new DocumentStore(join(directory, "documents.json"), join(directory, "documents")),
    directory,
  );
  try {
    await recovery.close();
    await assert.rejects(recovery.configure({ retention: 1 }), /stopping/);
    await assert.rejects(recovery.backupNow(), /stopping/);
    assert.equal((await recovery.status()).nextBackupAt, null);
  } finally {
    await recovery.close();
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("owned runtime waits for a background backup before closing its ledger", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "tillpool-runtime-backup-stop-"));
  const started = gate(),
    release = gate();
  const statuses = context.mock.method(RecoveryService.prototype, "status");
  const originalExport = RecoveryService.prototype.export;
  context.mock.method(
    RecoveryService.prototype,
    "export",
    async function* (this: RecoveryService, passphrase: string) {
      started.resolve();
      await release.promise;
      yield* originalExport.call(this, passphrase);
    },
  );
  let runtime: Awaited<ReturnType<typeof startService>> | undefined;
  let backup: Promise<unknown> = Promise.resolve();
  try {
    runtime = await startService({
      data: join(directory, "data"),
      webRoot: join(directory, "web"),
      accessKey: "synthetic-key",
      sessions: new MemorySessions(),
    });
    const recovery = statuses.mock.calls[0]?.this as RecoveryService | undefined;
    assert.ok(recovery);
    // The service owns this store; a separate handle only seeds disposable records.
    const seed = new SQLiteStore(join(directory, "data/ledger.sqlite"));
    const original = await seed.create({
      name: "Synthetic runtime",
      mainBalance: "12.34",
      mainCardBalance: "0",
      people: [],
      businesses: [],
    });
    seed.close();
    await recovery.configure({
      directory: join(directory, "backups"),
      passphrase: "synthetic runtime passphrase",
    });
    backup = recovery.backupNow();
    // Attach a handler immediately so a regression cannot leave an unhandled rejection.
    void backup.catch(() => {});
    await started.promise;
    let stopped = false;
    const closing = runtime.close().then(() => {
      stopped = true;
    });
    await setImmediate();
    assert.equal(stopped, false);
    release.resolve();
    await backup;
    await closing;
    assert.ok((await recovery.status()).lastSuccessfulAt);
    const reopened = new SQLiteStore(join(directory, "data/ledger.sqlite"));
    try {
      assert.deepEqual(await reopened.load(), original);
    } finally {
      reopened.close();
    }
  } finally {
    release.resolve();
    await backup.catch(() => {});
    await runtime?.close();
    await rm(directory, { recursive: true, force: true });
  }
});

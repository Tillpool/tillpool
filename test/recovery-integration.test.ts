import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appServer } from "../src/server/http.js";
import { SQLiteStore } from "../src/server/store.js";
import { DocumentStore } from "../src/server/documents.js";
import { RecoveryService } from "../src/server/recovery.js";
import { DocumentStorage, hashFile } from "../src/web/documents.js";
import { createDocumentRecoverySink } from "../src/web/recovery-client.js";
import type { DocumentRef } from "../src/shared/workspace.js";

const setup = {
  people: ["Alex", "Sam"],
  businesses: [
    { name: "Studio", owner: "Alex", balance: "0", cardBalance: "0" },
    { name: "Shop", owner: "Sam", balance: "0", cardBalance: "0" },
  ],

  name: "Recovery home",

  mainBalance: "0",
  mainCardBalance: "0",
};
const passphrase = "private recovery integration passphrase";

test("recovery HTTP routes require cookie authentication and same-origin writes; private settings survive restart", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "tillpool-recovery-http-"));
  const store = new SQLiteStore(join(root, "ledger.sqlite"));
  const documents = new DocumentStore(join(root, "documents.json"), join(root, "documents"));
  let recovery = new RecoveryService(store, documents, root);
  let server = appServer(
    store,
    "test-service-key",
    root,
    undefined,
    undefined,
    documents,
    recovery,
  );
  async function listen() {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    return `http://127.0.0.1:${address.port}`;
  }
  async function stop() {
    recovery.close();
    server.close();
    await once(server, "close");
  }
  let base = await listen();
  const jsonHeaders = { "Content-Type": "application/json", "X-Tillpool-Request": "1" };
  const login = async () => {
    const response = await fetch(`${base}/api/login`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ key: "test-service-key" }),
    });
    assert.equal(response.status, 200);
    return { ...jsonHeaders, Cookie: response.headers.get("set-cookie")!.split(";")[0]! };
  };
  try {
    for (const path of ["status", "settings", "backup-now"]) {
      const response = await fetch(
        `${base}/api/recovery/${path}`,
        path === "status"
          ? {}
          : {
              method: "POST",
              headers: jsonHeaders,
              body: "{}",
            },
      );
      assert.equal(response.status, 401);
    }
    let headers = await login();
    const post = (path: string, value: unknown, extra = {}) =>
      fetch(`${base}/api/recovery/${path}`, {
        method: "POST",
        headers: { ...headers, ...extra },
        body: JSON.stringify(value),
      });
    const initial = await (await fetch(`${base}/api/recovery/status`, { headers })).json();
    assert.equal(initial.enabled, false);
    assert.equal(initial.hasPassphrase, false);
    assert.equal(initial.nextBackupAt, null);
    assert.equal((await post("backup-now", {})).status, 400);
    assert.equal((await post("settings", { enabled: true })).status, 400);
    assert.equal((await post("settings", { directory: "relative" })).status, 400);
    assert.equal((await post("settings", { owner: "injected" })).status, 400);
    assert.equal((await post("settings", {}, { Origin: "https://foreign.test" })).status, 403);
    assert.equal((await post("settings", {}, { "X-Tillpool-Request": "0" })).status, 403);
    assert.equal(
      (await fetch(`${base}/api/recovery/status`, { headers, method: "PUT" })).status,
      405,
    );
    const configured = await post("settings", {
      enabled: true,
      directory: join(root, "backups"),
      passphrase,
      intervalHours: 3,
      retention: 2,
    });
    assert.equal(configured.status, 200);
    const settings = await configured.json();
    assert.equal(settings.hasPassphrase, true);
    assert.ok(settings.nextBackupAt);
    assert.equal("passphrase" in settings, false);
    assert.equal("owner" in settings, false);
    assert.equal(JSON.stringify(settings).includes(passphrase), false);
    // Windows inherits the user profile ACL; POSIX mode bits do not represent its ACL.
    if (process.platform !== "win32")
      assert.equal((await stat(join(root, "recovery-config.json"))).mode & 0o777, 0o600);
    await store.create(setup);
    const originalFetch = fetch;
    context.mock.method(
      globalThis,
      "fetch",
      (input: string | URL | Request, init?: RequestInit) => {
        if (typeof input === "string" && input.startsWith("/api/")) {
          const auth = new Headers(init?.headers);
          auth.set("Cookie", headers.Cookie);
          return originalFetch(`${base}${input}`, { ...init, headers: auth });
        }
        return originalFetch(input, init);
      },
    );
    const client = new DocumentStorage(false);
    const file = new File([new Uint8Array([1, 3, 5])], "receipt.pdf", { type: "application/pdf" });
    const ref: DocumentRef = {
      id: "http-original",
      storageKey: "http-original",
      name: file.name,
      type: file.type,
      size: file.size,
      sha256: await hashFile(file),
      location: "server",
    };
    // A partial 2-byte prefix exercises recovery resume across a smaller staging boundary.
    await documents.start(ref);
    await documents.append(ref.id, 0, new Uint8Array([1, 3]));
    assert.deepEqual(await client.publishRecovery(file, ref), ref);
    assert.deepEqual(await client.publishRecovery(file, ref), ref);
    const renamed = new File([file], "changed.pdf", { type: file.type });
    await assert.rejects(
      client.publishRecovery(renamed, { ...ref, name: renamed.name }),
      /another file/,
    );
    const originalPath = join(root, "documents", `${ref.id}.blob`);
    await writeFile(originalPath, new Uint8Array([9, 9, 9]));
    await assert.rejects(client.publishRecovery(file, ref), /differs/);
    assert.deepEqual(await readFile(originalPath), Buffer.from([9, 9, 9]));
    const target = await client.recoveryDestination();
    await documents.configure(join(root, "moved-documents"));
    await assert.rejects(
      client.publishRecovery(file, ref, "server", target.verify),
      /destination changed/,
    );

    const backup = await post("backup-now", {});
    assert.equal(backup.status, 200);
    const saved = await backup.json();
    assert.ok(saved.lastSuccessfulAt);
    assert.equal(JSON.stringify(saved).includes(passphrase), false);
    const files = await readdir(join(root, "backups"));
    assert.equal(files.length, 1);
    assert.match(files[0]!, /\.tillrec$/);
    assert.equal(
      (await readFile(join(root, "backups", files[0]!))).includes(Buffer.from(passphrase)),
      false,
    );
    const bundle = await readFile(join(root, "backups", files[0]!));
    assert.equal(bundle.subarray(0, 8).toString(), "FINREC03");
    for (const format of ["FINREC01", "FINREC02"]) {
      const unsupported = Buffer.from(bundle);
      unsupported.write(format);
      await assert.rejects(
        recovery.prepare(
          (async function* () {
            yield unsupported;
          })(),
          passphrase,
        ),
        /Unsupported recovery format/,
      );
      assert.equal(
        (await readdir(root)).some((name) => name.startsWith("recovery-stage-")),
        false,
      );
    }
    await stop();
    recovery = new RecoveryService(store, documents, root);
    server = appServer(store, "test-service-key", root, undefined, undefined, documents, recovery);
    base = await listen();
    headers = await login();
    const restarted = await (await fetch(`${base}/api/recovery/status`, { headers })).json();
    assert.equal(restarted.enabled, true);
    assert.equal(restarted.hasPassphrase, true);
    assert.equal(restarted.lastSuccessfulAt, saved.lastSuccessfulAt);
    assert.ok(restarted.nextBackupAt);
    assert.equal((await post("settings", { enabled: false, passphrase: "" })).status, 200);
    assert.equal((await post("backup-now", {})).status, 400);
  } finally {
    await stop();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("invalid persisted recovery configuration fails service startup visibly", async () => {
  const root = await mkdtemp(join(tmpdir(), "tillpool-recovery-startup-"));
  try {
    await writeFile(join(root, "recovery-config.json"), "{broken config");
    const result = spawnSync(process.execPath, ["build/src/server/main.js", "--data", root], {
      encoding: "utf8",
      timeout: 10000,
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /SyntaxError/);
    assert.doesNotMatch(result.stdout, /listening/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

/** Minimal asynchronous IDB fixture: exercises the actual publication and catalog transactions. */
function documentDatabase() {
  const files = new Map<string, unknown>(),
    meta = new Map<string, unknown>();
  const db = {
    transaction(name: string) {
      const values = name === "files" ? files : meta;
      const transaction = {
        oncomplete: undefined as undefined | (() => void),
        objectStore() {
          return {
            get(key: string) {
              const request = {
                result: undefined as unknown,
                onsuccess: undefined as undefined | (() => void),
              };
              queueMicrotask(() => {
                request.result = values.get(key);
                request.onsuccess?.();
                queueMicrotask(() => transaction.oncomplete?.());
              });
              return request;
            },
            put(value: unknown, key: string) {
              values.set(key, value);
              queueMicrotask(() => transaction.oncomplete?.());
            },
            delete(key: string) {
              values.delete(key);
              queueMicrotask(() => transaction.oncomplete?.());
            },
          };
        },
      };
      return transaction;
    },
  };
  return {
    files,
    meta,
    indexedDB: {
      open() {
        const request = { result: db, onsuccess: undefined as undefined | (() => void) };
        queueMicrotask(() => request.onsuccess?.());
        return request;
      },
    },
  };
}

test("browser recovery publication is immutable, serializes races, and pins the selected folder", async (context) => {
  const fixture = documentDatabase();
  function install(object: object, name: string, value: unknown) {
    const previous = Object.getOwnPropertyDescriptor(object, name);
    Object.defineProperty(object, name, { configurable: true, value });
    context.after(() => {
      if (previous) Object.defineProperty(object, name, previous);
      else Reflect.deleteProperty(object, name);
    });
  }
  install(globalThis, "indexedDB", fixture.indexedDB);
  install(globalThis, "window", {});
  let queue: Promise<unknown> = Promise.resolve();
  let locked = false;
  install(navigator, "locks", {
    request: async (_name: string, work: () => Promise<unknown>) => {
      const job = queue.then(async () => {
        assert.equal(locked, false, "publication must not acquire a nested lock");
        locked = true;
        try {
          return await work();
        } finally {
          locked = false;
        }
      });
      queue = job.catch(() => {});
      return job;
    },
  } as unknown as LockManager);
  const documents = new DocumentStorage(true);
  const file = new File([new Uint8Array([1, 2, 3])], "receipt.pdf", { type: "application/pdf" });
  const ref: DocumentRef = {
    id: "recovered-original",
    storageKey: "recovered-original",
    name: file.name,
    type: file.type,
    size: file.size,
    sha256: await hashFile(file),
    location: "browser",
  };
  assert.equal(await documents.recoveryLocation(), "browser");
  assert.deepEqual(await documents.publishRecovery(file, ref), ref);
  const retained = fixture.files.get(ref.id);
  assert.deepEqual(await documents.publishRecovery(file, ref), ref);
  assert.equal(fixture.files.get(ref.id), retained, "identical IDs must not rewrite files");
  await assert.rejects(
    documents.publishRecovery(file, { ...ref, name: "renamed.pdf" }),
    /metadata/,
  );
  const renamed = new File([file], "renamed.pdf", { type: file.type });
  await assert.rejects(
    documents.publishRecovery(renamed, { ...ref, name: renamed.name }),
    /another file/,
  );
  await assert.rejects(
    documents.publishRecovery(file, { ...ref, sha256: "0".repeat(64) }),
    /checksum/,
  );
  fixture.files.set(ref.id, new Blob([new Uint8Array([9, 9, 9])]));
  await assert.rejects(documents.publishRecovery(file, ref), /different original bytes/);
  assert.equal(await (fixture.files.get(ref.id) as Blob).text(), "\t\t\t");
  fixture.files.delete(ref.id);
  fixture.meta.set("catalog", []);
  const other = new File([new Uint8Array([4, 5, 6])], file.name, { type: file.type });
  const raced = await Promise.allSettled([
    documents.publishRecovery(file, ref),
    documents.publishRecovery(other, { ...ref, sha256: await hashFile(other) }),
  ]);
  assert.equal(raced.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(await hashFile(fixture.files.get(ref.id) as Blob), ref.sha256);

  function folder() {
    const originals = new Map<string, File>();
    let writes = 0;
    const handle = {
      name: "Same folder name",
      requestPermission: async () => "granted",
      isSameEntry: async (other: unknown) => other === handle,
      getFileHandle: async (name: string, options?: { create?: boolean }) => {
        if (!originals.has(name) && !options?.create)
          throw new DOMException("Missing", "NotFoundError");
        return {
          getFile: async () => originals.get(name)!,
          createWritable: async () => {
            const parts: BlobPart[] = [];
            return {
              write: async (part: BlobPart) => {
                parts.push(part);
              },
              close: async () => {
                writes++;
                originals.set(name, new File(parts, name));
              },
              abort: async () => {},
            };
          },
        };
      },
    };
    return { handle, originals, writes: () => writes };
  }
  const first = folder(),
    second = folder();
  fixture.meta.set("directory", first.handle);
  fixture.meta.set("mode", "directory");
  const target = await documents.recoveryDestination();
  const directoryRef = { ...ref, location: "directory" as const };
  assert.equal(target.location, "directory");
  assert.deepEqual(
    await documents.publishRecovery(file, directoryRef, "directory", target.verify),
    directoryRef,
  );
  assert.equal(first.writes(), 1);
  await documents.publishRecovery(file, directoryRef);
  assert.equal(first.writes(), 1);
  // Same name, different selected folder must invalidate the pending preview.
  fixture.meta.set("directory", second.handle);
  await assert.rejects(target.verify(), /folder changed/);
  await assert.rejects(
    documents.publishRecovery(file, directoryRef, "directory", target.verify),
    /folder changed/,
  );
  assert.equal(second.writes(), 0);
  second.originals.set(`${ref.id}.blob`, new File(["bad"], `${ref.id}.blob`));
  await assert.rejects(documents.publishRecovery(file, directoryRef), /different original bytes/);
  assert.equal(second.writes(), 0);
  fixture.meta.set("mode", "browser");
  await assert.rejects(documents.publishRecovery(file, directoryRef), /destination changed/);

  // A File snapshot may become unreadable when its OPFS staging source is removed.
  let sourceRemoved = false;
  class StagedFile extends File {
    override slice(start?: number, end?: number, contentType?: string) {
      if (sourceRemoved) throw new Error("Staging source removed");
      return super.slice(start, end, contentType);
    }
  }
  const stagedFile = new StagedFile([new Uint8Array(4 * 1024 * 1024 + 3).fill(73)], "large.bin", {
    type: "application/octet-stream",
  });
  const detachedRef: DocumentRef = {
    ...ref,
    id: "detached-large-original",
    storageKey: "detached-large-original",
    name: stagedFile.name,
    type: stagedFile.type,
    size: stagedFile.size,
    sha256: await hashFile(stagedFile),
  };
  await documents.publishRecovery(stagedFile, detachedRef);
  sourceRemoved = true;
  assert.equal(await hashFile(await documents.read(detachedRef)), detachedRef.sha256);
  assert.equal(
    [...fixture.files.keys()].some((key) => key.startsWith("recovery-copy:")),
    false,
  );

  const staging = folder();
  let removed = 0;
  install(navigator, "storage", {
    getDirectory: async () => ({
      getDirectoryHandle: async () => staging.handle,
      removeEntry: async () => {
        removed++;
      },
    }),
  });
  const stagedRef = { ...ref, id: "staged-original", storageKey: "staged-original" };
  const sink = await createDocumentRecoverySink(documents, "browser");
  const writer = await sink.begin(stagedRef);
  await writer.write(new Uint8Array([1, 2, 3]));
  await writer.finish();
  assert.equal(fixture.files.has(stagedRef.id), false, "preview must not publish originals");
  await sink.commit();
  assert.equal(await hashFile(fixture.files.get(stagedRef.id) as Blob), stagedRef.sha256);
  assert.equal(removed, 1);
  // Even a document-free preview must reject target changes before ledger activation.
  const emptySink = await createDocumentRecoverySink(documents, "browser");
  fixture.meta.set("mode", "directory");
  await assert.rejects(emptySink.commit(), /destination changed/);
  await emptySink.abort();
  assert.equal(removed, 1);
  fixture.meta.set("mode", "browser");
  install(navigator, "storage", {});
  const noStorage = await createDocumentRecoverySink(documents, "browser");
  await noStorage.commit();
  await noStorage.abort();
  const originalWithoutStorage = await createDocumentRecoverySink(documents, "browser");
  await assert.rejects(originalWithoutStorage.begin(stagedRef), /Streaming restore requires/);
  await originalWithoutStorage.abort();
});

test("separate-installation restore drill preserves records and originals with rollback", async () => {
  const root = await mkdtemp(join(tmpdir(), "tillpool-restore-drill-"));
  const installs = await Promise.all(
    ["source", "target"].map(async (name) => {
      const directory = join(root, name);
      const store = new SQLiteStore(join(directory, "ledger.sqlite"));
      const documents = new DocumentStore(
        join(directory, "documents.json"),
        join(directory, "documents"),
      );
      return {
        directory,
        store,
        documents,
        recovery: new RecoveryService(store, documents, directory),
      };
    }),
  );
  const [source, target] = installs;
  assert.ok(source && target);
  try {
    let workspace = await source.store.create(setup);
    const bytes = new TextEncoder().encode("Synthetic original for independent restore drill\n");
    const { createHash } = await import("node:crypto");
    const ref: DocumentRef = {
      id: "drill-original",
      storageKey: "drill-original",
      name: "synthetic.txt",
      size: bytes.length,
      type: "text/plain",
      sha256: createHash("sha256").update(bytes).digest("hex"),
      location: "server",
    };
    await source.documents.start(ref);
    await source.documents.append(ref.id, 0, bytes);
    await source.documents.finish(ref.id);
    workspace = await source.store.execute(workspace.slotId, {
      id: "drill-inbox-operation",
      expectedRevision: workspace.state.revision,
      type: "workspace-change",
      payload: {
        kind: "intake",
        value: {
          id: "drill-inbox",
          title: "Synthetic restore evidence",
          text: "No household data",
          kind: "other",
          bookId: "",
          personId: "",
          recordedAt: "2026-10-30T00:00:00Z",
          status: "new",
          transactionIds: [],
          documents: [ref],
        },
      },
    });
    const checkpoint = await target.store.create({
      ...setup,
      name: "Disposable rollback checkpoint",
    });
    const chunks: Uint8Array[] = [];
    for await (const chunk of source.recovery.export(passphrase)) chunks.push(chunk);
    const bundle = Buffer.concat(chunks);
    const stream = (value = bundle) =>
      (async function* () {
        yield value;
      })();
    await assert.rejects(target.recovery.prepare(stream(), "wrong passphrase"));
    const corrupt = Buffer.from(bundle);
    corrupt[corrupt.length - 1] = corrupt[corrupt.length - 1]! ^ 1;
    await assert.rejects(target.recovery.prepare(stream(corrupt), passphrase));
    assert.deepEqual(await target.store.load(), checkpoint);
    const prepared = await target.recovery.prepare(stream(), passphrase);
    assert.deepEqual(prepared.state, workspace.state);
    await prepared.commitDocuments();
    const restored = await target.store.restore(
      prepared.state,
      checkpoint.slotId,
      checkpoint.state.revision,
    );
    assert.deepEqual(restored.state, workspace.state);
    assert.deepEqual(
      await readFile(join(target.directory, "documents", `${ref.id}.blob`)),
      Buffer.from(bytes),
    );
    assert.deepEqual(await source.store.load(), workspace);
    assert.equal((await target.store.workspaceHistory()).length, 1);
    const rollback = await target.store.readWorkspaceCopy(checkpoint.slotId);
    const reverted = await target.store.restore(
      rollback.state,
      restored.slotId,
      restored.state.revision,
    );
    assert.deepEqual(reverted.state, checkpoint.state);
    assert.equal((await target.store.workspaceHistory()).length, 2);
  } finally {
    for (const i of installs) {
      i.recovery.close();
      i.store.close();
    }
    await rm(root, { recursive: true, force: true });
  }
});

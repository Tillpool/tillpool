import { defaultAgentSettings } from "../src/shared/analysis.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm, writeFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { DatabaseSync } from "node:sqlite";
import { appServer } from "../src/server/http.js";
import { AnalysisService } from "../src/server/analysis-service.js";
import { SQLiteStore } from "../src/server/store.js";
import { DocumentStore } from "../src/server/documents.js";
import type { AnalysisJob } from "../src/shared/analysis.js";
import type { IntakeItem, DocumentRef } from "../src/shared/workspace.js";
import { fakeRunner } from "./support/fake-runner.js";
async function terminal(service: AnalysisService, id: string) {
  for (let attempt = 0; attempt < 300; attempt++) {
    const job = await service.get(id);
    if (!["running", "queued"].includes(job.status)) return job;
    await setTimeout(25);
  }
  throw new Error("Synthetic job did not finish within its test deadline.");
}
test("analysis jobs authenticate, read trusted sources in a child, retain results, and never change the ledger", async () => {
  const data = await mkdtemp(join(tmpdir(), "tillpool-jobs-http-")),
    store = new SQLiteStore(":memory:"),
    documents = new DocumentStore(join(data, "documents.json"), join(data, "documents"));
  const executable = await fakeRunner(data, "codex");
  await writeFile(
    join(data, "analysis-settings.json"),
    JSON.stringify({
      settings: { ...defaultAgentSettings(), runner: "codex", model: "", profile: "" },
      executables: { codex: executable },
    }),
  );
  let service = new AnalysisService(store, documents, data);
  const server = appServer(
    store,
    "synthetic-test-key",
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
  try {
    assert.equal((await fetch(`${base}/api/analysis/settings`)).status, 401);
    assert.equal(
      (
        await fetch(`${base}/api/analysis/jobs`, {
          method: "POST",
          headers,
          body: JSON.stringify({ itemId: "inbox", mode: "extract" }),
        })
      ).status,
      401,
    );
    const login = await fetch(`${base}/api/login`, {
      method: "POST",
      headers,
      body: JSON.stringify({ key: "synthetic-test-key" }),
    });
    const auth = { ...headers, Cookie: login.headers.get("set-cookie")!.split(";")[0]! };
    const post = (path: string, value: unknown) =>
      fetch(`${base}/api/analysis/${path}`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify(value),
      });
    const bytes = Buffer.from("Merchant: Acme\nDate: 2026-10-19\nTotal: $42.00"),
      ref: DocumentRef = {
        id: "trusted-receipt",
        storageKey: "trusted-receipt",
        name: "receipt.txt",
        type: "text/plain",
        size: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        location: "server",
      };
    await documents.start(ref);
    await documents.append(ref.id, 0, bytes);
    await documents.finish(ref.id);
    let workspace = await store.create({
      name: "Synthetic household",

      mainBalance: "0",
      mainCardBalance: "0",
      people: ["Alex"],
      businesses: [],
    });
    const item: IntakeItem = {
      id: "inbox",
      title: "Receipt",
      text: bytes.toString(),
      kind: "expense",
      bookId: "household",
      personId: "",
      documents: [ref],
      status: "new",
      recordedAt: "2026-10-19T00:00:00.000Z",
      transactionIds: [],
    };
    workspace = await store.execute(workspace.slotId, {
      id: "source",
      expectedRevision: workspace.state.revision,
      type: "workspace-change",
      payload: { kind: "intake", value: item },
    });
    const before = JSON.stringify(await store.load());
    assert.equal(
      (await post("jobs", { itemId: "missing", mode: "extract", path: "/etc/passwd" })).status,
      400,
    );
    assert.equal((await post("jobs", { itemId: item.id, mode: "agent" })).status, 400);
    assert.equal(
      (
        await fetch(`${base}/api/analysis/jobs`, {
          method: "POST",
          headers: { ...auth, Origin: "https://unrelated.example" },
          body: JSON.stringify({ itemId: item.id, mode: "extract" }),
        })
      ).status,
      403,
    );
    const start = await post("jobs", { itemId: item.id, mode: "extract", path: "/etc/passwd" });
    assert.equal(start.status, 202);
    const job = (await start.json()) as AnalysisJob,
      complete = await terminal(service, job.id);
    assert.equal(complete.status, "completed", complete.error);
    assert.equal(complete.result?.documents[0]?.text, bytes.toString());
    const get = await fetch(`${base}/api/analysis/jobs/${job.id}`, { headers: auth });
    assert.equal(get.status, 200);
    assert.equal(get.headers.get("cache-control"), "no-store");
    const agentStart = await post("jobs", { itemId: item.id, mode: "agent", extractionId: job.id });
    assert.equal(agentStart.status, 202);
    const agent = await terminal(service, ((await agentStart.json()) as AnalysisJob).id);
    assert.equal(agent.status, "completed", agent.error);
    assert.equal(agent.result?.agent?.candidates[0]?.value, "42.00");
    const simultaneous = await Promise.allSettled([
      service.start({ itemId: item.id, mode: "agent", extractionId: job.id }),
      service.start({ itemId: item.id, mode: "agent", extractionId: job.id }),
    ]);
    assert.equal(simultaneous.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(simultaneous.filter((result) => result.status === "rejected").length, 1);
    for (const result of simultaneous)
      if (result.status === "fulfilled") await terminal(service, result.value.id);
    assert.equal(JSON.stringify(await store.load()), before);
    const configured = await post("settings", {
      ...defaultAgentSettings(),
      runner: "codex",
      model: "host-model",
      profile: "",
      executables: { codex: "/etc/passwd" },
    });
    assert.equal(configured.status, 200);
    assert.equal((await configured.json()).executable, executable);
    // Windows inherits the user profile ACL instead of POSIX permission bits.
    if (process.platform !== "win32") {
      assert.equal((await stat(join(data, "analysis.sqlite"))).mode & 0o777, 0o600);
      assert.equal((await stat(join(data, "analysis-settings.json"))).mode & 0o777, 0o600);
    }
    service.close();
    service = new AnalysisService(store, documents, data);
    assert.equal((await service.get(agent.id)).result?.agent?.candidates.length, 1);
    workspace = await store.execute(workspace.slotId, {
      id: "marked-reviewed",
      expectedRevision: workspace.state.revision,
      type: "workspace-change",
      payload: { kind: "intake", value: { ...item, status: "reviewed" } },
    });
    assert.equal((await service.get(job.id)).status, "completed");
    workspace = await store.execute(workspace.slotId, {
      id: "changed-source",
      expectedRevision: workspace.state.revision,
      type: "workspace-change",
      payload: { kind: "intake", value: { ...item, text: "Different original notes" } },
    });
    await assert.rejects(service.get(job.id), /earlier source/);
    assert.equal((await service.list(item.id)).length, 0);
    const restarted = await service.start({ itemId: item.id, mode: "extract" });
    await terminal(service, restarted.id);
    const db = new DatabaseSync(join(data, "analysis.sqlite"));
    const row = db.prepare("SELECT payload FROM jobs WHERE id=?").get(restarted.id) as {
      payload: string;
    };
    const unfinished = JSON.parse(row.payload);
    unfinished.job.id = "interrupted";
    unfinished.job.status = "running";
    db.prepare("INSERT INTO jobs VALUES (?, ?)").run("interrupted", JSON.stringify(unfinished));
    db.close();
    service.close();
    service = new AnalysisService(store, documents, data);
    assert.equal((await service.get("interrupted")).status, "interrupted");
  } finally {
    server.close();
    await once(server, "close");
    service.close();
    store.close();
    await rm(data, { recursive: true, force: true });
  }
});
for (const damage of ["truncated", "same-size corruption"])
  test(`a damaged attachment preserves other reading results without swallowing cancellation: ${damage}`, async () => {
    const data = await mkdtemp(join(tmpdir(), "tillpool-reading-partial-")),
      store = new SQLiteStore(":memory:"),
      documents = new DocumentStore(join(data, "documents.json"), join(data, "documents")),
      service = new AnalysisService(store, documents, data);
    try {
      const refs: DocumentRef[] = [];
      for (const id of ["first", "damaged", "last"]) {
        const bytes = Buffer.from(`Merchant: ${id}\nTotal: $42.00`),
          ref: DocumentRef = {
            id,
            storageKey: id,
            name: `${id}.txt`,
            type: "text/plain",
            size: bytes.length,
            sha256: createHash("sha256").update(bytes).digest("hex"),
            location: "server",
          };
        await documents.start(ref);
        await documents.append(id, 0, bytes);
        await documents.finish(id);
        refs.push(ref);
      }
      await writeFile(
        join(data, "documents", "damaged.blob"),
        damage === "truncated" ? "damaged" : new Uint8Array(refs[1]!.size),
      );
      let w = await store.create({
        name: "Partial reading",

        mainBalance: "0",
        mainCardBalance: "0",
        people: [],
        businesses: [],
      });
      w = await store.execute(w.slotId, {
        id: "add-source",
        expectedRevision: w.state.revision,
        type: "workspace-change",
        payload: {
          kind: "intake",
          value: {
            id: "source",
            title: "Several attachments",
            text: "Keep every original for review.",
            kind: "expense",
            bookId: "household",
            personId: "",
            documents: refs,
            status: "new",
            recordedAt: "2026-10-20T12:00:00.000Z",
            transactionIds: [],
          },
        },
      });
      const job = await service.start({ itemId: "source", mode: "extract" });
      const complete = await terminal(service, job.id);
      assert.equal(complete.status, "completed", complete.error);
      assert.deepEqual(
        complete.result?.documents.map((d) => d.sourceId),
        refs.map((d) => d.id),
      );
      assert.match(complete.result!.documents[0]!.text, /Merchant: first/);
      assert.match(complete.result!.documents[2]!.text, /Merchant: last/);
      assert.equal(complete.result!.documents[1]!.method, "unavailable");
      assert.equal(complete.result!.documents[1]!.text, "");
      assert.match(complete.result!.documents[1]!.warnings.join(" "), /could not|unable/i);
      assert.deepEqual(
        await store.load(),
        w,
        "reading never changes financial records or evidence",
      );

      const verify = documents.verify.bind(documents);
      let entered!: () => void, release!: () => void;
      const verifying = new Promise<void>((resolve) => (entered = resolve));
      const gate = new Promise<void>((resolve) => (release = resolve));
      documents.verify = async (ref) => {
        entered();
        await gate;
        return verify(ref);
      };
      const cancelled = await service.start({ itemId: "source", mode: "extract" });
      await verifying;
      try {
        assert.equal((await service.cancel(cancelled.id)).status, "cancelled");
      } finally {
        release();
      }
      for (let attempt = 0; service.isBusy() && attempt < 300; attempt++) await setTimeout(10);
      assert.equal(service.isBusy(), false);
      assert.equal((await service.get(cancelled.id)).result, undefined);
    } finally {
      service.close();
      store.close();
      await rm(data, { recursive: true, force: true });
    }
  });
test("running agent cancellation and queue admission are bounded", async () => {
  const data = await mkdtemp(join(tmpdir(), "tillpool-job-cancel-")),
    store = new SQLiteStore(":memory:"),
    documents = new DocumentStore(join(data, "documents.json"), join(data, "documents"));
  const executable = await fakeRunner(data, "opencode", "hang");
  await writeFile(
    join(data, "analysis-settings.json"),
    JSON.stringify({
      settings: { ...defaultAgentSettings(), runner: "opencode", model: "", profile: "" },
      executables: { opencode: executable },
    }),
  );
  const service = new AnalysisService(store, documents, data);
  try {
    let workspace = await store.create({
      name: "Test",

      mainBalance: "0",
      mainCardBalance: "0",
      people: [],
      businesses: [],
    });
    for (let i = 0; i < 5; i++)
      workspace = await store.execute(workspace.slotId, {
        id: `source-${i}`,
        expectedRevision: workspace.state.revision,
        type: "workspace-change",
        payload: {
          kind: "intake",
          value: {
            id: `item-${i}`,
            title: "Notes",
            text: "Total: $42.00",
            kind: "expense",
            bookId: "household",
            personId: "",
            documents: [],
            status: "new",
            transactionIds: [],
            recordedAt: "2026-10-19T00:00:00.000Z",
          },
        },
      });
    const jobs = [];
    for (let i = 0; i < 4; i++)
      jobs.push(await service.start({ itemId: `item-${i}`, mode: "agent" }));
    await assert.rejects(service.start({ itemId: "item-4", mode: "agent" }), /queue is full/);
    await assert.rejects(
      service.configure({ ...defaultAgentSettings(), runner: "disabled", model: "", profile: "" }),
      /active analysis/,
    );
    for (const job of jobs) assert.equal((await service.cancel(job.id)).status, "cancelled");
    await setTimeout(100);
    assert.equal((await service.get(jobs[0]!.id)).result, undefined);
  } finally {
    service.close();
    store.close();
    // Windows releases executable mappings asynchronously after cancellation.
    await rm(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

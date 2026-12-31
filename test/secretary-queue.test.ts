import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { SecretaryService } from "../src/server/secretary.js";
import { SQLiteStore } from "../src/server/store.js";
import { defaultSecretarySettings } from "../src/shared/secretary.js";
import { defaultAgentSettings } from "../src/shared/analysis.js";
import { createState } from "../src/shared/domain.js";
import type { SecretaryTaskContext, SecretaryTaskRequest } from "../src/shared/secretary-tasks.js";
import { workspaceData } from "../src/shared/workspace.js";
import {
  secretaryQueueOccurrence,
  validateSecretaryQueueSubmission,
  type SecretaryQueuedTask,
} from "../src/shared/secretary-queue.js";

const request = {
  instructions: "Review records and leave a message. Make no changes.",
  bookId: "household",
  matchText: "",
  allowTrash: false,
  allowVoid: false,
};
const setup = {
  name: "Synthetic scheduled review",
  mainBalance: "1000",
  mainCardBalance: "0",
  openingDate: "2026-01-01",
  people: ["Alex"],
  businesses: [],
};
const repeat = {
  kind: "repeat" as const,
  frequency: "daily" as const,
  startDate: "2026-01-01",
  time: "01:30",
  timeZone: "America/Chicago",
  day: 0,
};
function job(timing: SecretaryQueuedTask["timing"] = repeat): SecretaryQueuedTask {
  return {
    id: "review",
    revision: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    request,
    timing,
    state: "active",
  };
}
test("review schedules use local calendar dates, run once across DST and do not replay missed days", () => {
  const j = job();
  assert.equal(secretaryQueueOccurrence(j, new Date("2026-11-01T06:29:00Z")), undefined);
  assert.equal(secretaryQueueOccurrence(j, new Date("2026-11-01T06:30:00Z")), "2026-11-01");
  j.lastRun = {
    id: "first-hour",
    occurrence: "2026-11-01",
    startedAt: "2026-11-01T06:30:00.000Z",
    outcome: "completed",
    summary: "Reviewed",
  };
  assert.equal(secretaryQueueOccurrence(j, new Date("2026-11-01T07:30:00Z")), undefined);
  assert.equal(secretaryQueueOccurrence(j, new Date("2026-11-09T14:00:00Z")), "2026-11-09");
  const spring = job({ ...repeat, time: "02:30" });
  assert.equal(secretaryQueueOccurrence(spring, new Date("2026-03-08T07:59:00Z")), undefined);
  assert.equal(secretaryQueueOccurrence(spring, new Date("2026-03-08T08:00:00Z")), "2026-03-08");
  spring.state = "paused";
  assert.equal(secretaryQueueOccurrence(spring, new Date("2026-03-08T08:00:00Z")), undefined);
});
test("one-time, weekly and clamped monthly reviews use explicit eligibility without catch-up storms", () => {
  const once = job({ kind: "once", at: "2026-11-03T15:00:00.000Z" });
  assert.equal(secretaryQueueOccurrence(once, new Date("2026-11-03T14:59:59Z")), undefined);
  assert.equal(secretaryQueueOccurrence(once, new Date("2026-11-05T15:00:00Z")), "once");
  const weekly = job({ ...repeat, frequency: "weekly", day: 2, time: "09:00" });
  assert.equal(secretaryQueueOccurrence(weekly, new Date("2026-11-03T15:00:00Z")), "2026-11-03");
  assert.equal(secretaryQueueOccurrence(weekly, new Date("2026-11-04T15:00:00Z")), undefined);
  const monthly = job({ ...repeat, frequency: "monthly", day: 31, time: "09:00" });
  assert.equal(secretaryQueueOccurrence(monthly, new Date("2026-02-28T15:00:00Z")), "2026-02-28");
  assert.equal(secretaryQueueOccurrence(monthly, new Date("2026-03-30T14:00:00Z")), undefined);
  assert.equal(secretaryQueueOccurrence(monthly, new Date("2026-03-31T14:00:00Z")), "2026-03-31");
});
test("queue admission rejects durable financial grants, unsupported work and invalid schedules", () => {
  const valid = { id: "review", request, timing: { kind: "available" } };
  assert.equal(validateSecretaryQueueSubmission(valid).id, "review");
  for (const changed of [
    { allowTrash: true },
    { allowVoid: true },
    { allowMedia: true },
    { allowMediaRetire: true },
    { allowMediaDelete: true },
    { permissionMode: "auto" },
    { entries: { personId: "" } },
    { followUpOf: "earlier" },
    { requestId: "nested" },
  ])
    assert.throws(() =>
      validateSecretaryQueueSubmission({ ...valid, request: { ...request, ...changed } }),
    );
  for (const timing of [
    { ...repeat, timeZone: "not/a-zone" },
    { kind: "available", timeZone: "not/a-zone" },
    { ...repeat, frequency: ["monthly"], day: 1 },
    { ...repeat, time: "24:00" },
    { ...repeat, frequency: "weekly", day: 7 },
    { ...repeat, frequency: "monthly", day: 0 },
    { ...repeat, startDate: "2026-02-30" },
    { kind: "once", at: "2026-11-03" },
  ])
    assert.throws(() => validateSecretaryQueueSubmission({ ...valid, timing }));
  assert.throws(
    () =>
      validateSecretaryQueueSubmission({
        ...valid,
        request: { ...request, replyTo: "old-message" },
        timing: repeat,
      }),
    /separate task/,
  );
});
async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "tillpool-queue-test-")),
    store = new SQLiteStore(join(dir, "ledger.sqlite"));
  await store.create(setup);
  let calls = 0,
    busy = false,
    gate: Promise<void> | undefined,
    now = new Date("2026-11-03T15:00:00Z");
  const contexts: SecretaryTaskContext[] = [];
  const analysis = {
    isBusy: () => busy,
    status: () => ({ settings: { ...defaultAgentSettings(), runner: "codex" as const } }),
    processSecretary: async () => {
      throw Error("No synthetic inbox processing expected");
    },
    processInstruction: async (_request: SecretaryTaskRequest, context: SecretaryTaskContext) => {
      calls++;
      contexts.push(context);
      await gate;
      return {
        runner: "synthetic",
        decision: {
          summary: "Review finished",
          actions: [],
          message: {
            title: "Scheduled review ready",
            body: "Synthetic review complete. No records changed.",
            needsReply: false,
            links: [],
          },
        },
      };
    },
  };
  const create = () => new SecretaryService(store, analysis as never, dir, () => now, false);
  let service = create();
  await service.configure({
    revision: 0,
    settings: { ...defaultSecretarySettings(), enabled: true, mode: "off" },
  });
  return {
    dir,
    store,
    contexts,
    get service() {
      return service;
    },
    get calls() {
      return calls;
    },
    setBusy(value: boolean) {
      busy = value;
    },
    setGate(value: Promise<void> | undefined) {
      gate = value;
    },
    setNow(value: string) {
      now = new Date(value);
    },
    restart() {
      service.close();
      service = create();
    },
    async close() {
      service.close();
      store.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
test("queued work persists while busy, deduplicates lost responses and starts once with fresh scoped records", async () => {
  const f = await fixture();
  try {
    const submission = {
      id: "queued",
      request: { ...request, recordScope: { from: "2026-11-01", to: "2026-11-30" } },
      timing: { kind: "available" },
    };
    f.setBusy(true);
    await f.service.enqueue(submission);
    await f.service.tick();
    assert.equal(f.calls, 0);
    f.restart();
    await f.service.enqueue(submission);
    assert.equal((await f.service.status()).queuedTasks!.length, 1);
    await assert.rejects(
      f.service.enqueue({
        ...submission,
        request: { ...request, instructions: "Different review" },
      }),
      /already used/,
    );
    const before = (await f.store.load())!;
    await f.store.execute(before.slotId, {
      id: "fresh-expense",
      expectedRevision: before.state.revision,
      type: "personal-expense",
      payload: {
        date: "2026-11-03",
        amount: "10",
        payee: "Synthetic",
        category: "Other personal expense",
        fundingAccountId: "household.bank",
        memo: "",
      },
    });
    const finances = JSON.stringify((await f.store.load())!.state.householdTransactions);
    f.setBusy(false);
    await f.service.tick();
    await f.service.tick();
    const status = await f.service.status();
    assert.equal(f.calls, 1);
    assert.deepEqual(f.contexts[0]!.scheduledReview, {
      asOf: "2026-11-03T15:00:00.000Z",
      localDate: "2026-11-03",
      timeZone: "UTC",
      occurrence: "once",
    });
    assert.equal(status.queuedTasks![0]!.state, "completed");
    assert.equal(status.queuedTasks![0]!.lastRun!.outcome, "completed");
    assert.equal(status.instructionReports![0]!.coverage.transactions, 1);
    assert.equal(status.instructionReports![0]!.queuedTaskId, "queued");
    assert.equal(
      workspaceData((await f.store.load())!.state).secretaryMessages[0]!.origin.queueId,
      "queued",
    );
    assert.equal(workspaceData((await f.store.load())!.state).secretaryMessages.length, 1);
    assert.equal(JSON.stringify((await f.store.load())!.state.householdTransactions), finances);
    f.restart();
    await f.service.enqueue(submission);
    await f.service.tick();
    assert.equal(f.calls, 1);
  } finally {
    await f.close();
  }
});
test("queue pause/cancel controls are revision checked and survive a running review finishing", async () => {
  const f = await fixture();
  let finish!: () => void;
  try {
    await f.service.enqueue({ id: "repeat", request, timing: repeat });
    await f.service.changeQueuedTask({ id: "repeat", revision: 0, action: "pause" });
    await f.service.tick();
    assert.equal(f.calls, 0);
    await assert.rejects(
      f.service.changeQueuedTask({ id: "repeat", revision: 0, action: "resume" }),
      /another tab/,
    );
    await f.service.changeQueuedTask({ id: "repeat", revision: 1, action: "resume" });
    f.setGate(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    const running = f.service.tick();
    for (let n = 0; n < 100 && !f.calls; n++) await new Promise((r) => setImmediate(r));
    const job = (await f.service.status()).queuedTasks![0]!;
    assert.equal(job.lastRun!.outcome, "running");
    await f.service.changeQueuedTask({ id: job.id, revision: job.revision, action: "cancel" });
    finish();
    await running;
    f.setNow("2026-11-04T15:00:00Z");
    await f.service.tick();
    assert.equal(f.calls, 1);
    assert.equal((await f.service.status()).queuedTasks![0]!.state, "cancelled");
  } finally {
    finish?.();
    await f.close();
  }
});
test("global pause/disable and workspace replacement prevent queued admissions", async () => {
  const f = await fixture();
  try {
    await f.service.enqueue({ id: "old-workspace", request, timing: { kind: "available" } });
    await f.service.session({ revision: (await f.service.status()).revision, action: "stop" });
    await f.service.tick();
    assert.equal(f.calls, 0);
    await f.service.configure({
      revision: (await f.service.status()).revision,
      settings: { ...defaultSecretarySettings(), enabled: false },
    });
    await f.service.tick();
    assert.equal(f.calls, 0);
    const old = (await f.store.load())!;
    await f.store.restore(
      createState(setup, "restored", "2026-11-03T15:00:00.000Z"),
      old.slotId,
      old.state.revision,
    );
    await f.service.configure({
      revision: 0,
      settings: { ...defaultSecretarySettings(), enabled: true, mode: "off" },
    });
    assert.equal((await f.service.status()).queuedTasks!.length, 0);
    await f.service.tick();
    assert.equal(f.calls, 0);
    await assert.rejects(
      f.service.changeQueuedTask({ id: "old-workspace", revision: 0, action: "resume" }),
      /unavailable/,
    );
  } finally {
    await f.close();
  }
});
test("restart consumes an interrupted occurrence without replay and preflight failures retain feedback", async () => {
  const f = await fixture();
  try {
    await f.service.enqueue({ id: "interrupted", request, timing: { kind: "available" } });
    const workspace = (await f.store.load())!.slotId;
    f.service.close();
    const db = new DatabaseSync(join(f.dir, "secretary.sqlite"));
    const row = db
      .prepare("SELECT payload FROM queued_tasks WHERE workspace=? AND id=?")
      .get(workspace, "interrupted") as { payload: string };
    const queued = JSON.parse(row.payload) as SecretaryQueuedTask;
    queued.lastRun = {
      id: "interrupted-run",
      occurrence: "once",
      outcome: "running",
      startedAt: "2026-11-03T15:00:00.000Z",
      summary: "Starting",
    };
    db.prepare("UPDATE queued_tasks SET payload=? WHERE workspace=? AND id=?").run(
      JSON.stringify(queued),
      workspace,
      queued.id,
    );
    db.close();
    f.restart();
    await f.service.tick();
    assert.equal(f.calls, 0);
    assert.equal((await f.service.status()).queuedTasks![0]!.lastRun!.outcome, "interrupted");
    await f.service.enqueue({ id: "too-large-later", request, timing: { kind: "available" } });
    const w = (await f.store.load())!;
    for (let n = 0; n < 5; n++)
      await f.store.execute(w.slotId, {
        id: `large-${n}`,
        expectedRevision: w.state.revision + n,
        type: "workspace-change",
        payload: {
          kind: "intake",
          value: {
            id: `large-${n}`,
            title: "Synthetic large note",
            text: "x".repeat(45000),
            kind: "other",
            bookId: "household",
            personId: "",
            documents: [],
            status: "reviewed",
            recordedAt: "2026-11-03T15:00:00.000Z",
            transactionIds: [],
          },
        },
      });
    await f.service.tick();
    const failed = (await f.service.status()).queuedTasks!.find((j) => j.id === "too-large-later")!;
    assert.equal(failed.lastRun!.outcome, "failed");
    assert.match(failed.lastRun!.summary, /Too many records/);
    assert(failed.lastRun!.messageId);
    assert.equal(f.calls, 0);
  } finally {
    await f.close();
  }
});

test("a one-time review can only be paused or cancelled before admission", async () => {
  const f = await fixture();
  let finish!: () => void;
  f.setGate(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  let work: Promise<void> | undefined;
  try {
    await f.service.enqueue({ id: "once", request, timing: { kind: "available" } });
    work = f.service.tick();
    for (let n = 0; n < 100 && !f.calls; n++) await new Promise((r) => setImmediate(r));
    const running = (await f.service.status()).queuedTasks![0]!;
    assert.equal(running.lastRun?.outcome, "running");
    for (const action of ["pause", "cancel"])
      await assert.rejects(
        f.service.changeQueuedTask({ id: running.id, revision: running.revision, action }),
        /already started/,
      );
    finish();
    await work;
    assert.equal((await f.service.status()).queuedTasks![0]!.state, "completed");
    assert.equal(f.calls, 1);
  } finally {
    finish();
    await work;
    await f.close();
  }
});

test("restart recovers an already saved review result only for its exact run", async () => {
  const f = await fixture();
  try {
    await f.service.enqueue({ id: "review", request, timing: { kind: "available" } });
    await f.service.tick();
    const finished = (await f.service.status()).queuedTasks![0]!;
    const workspace = (await f.store.load())!.slotId;
    assert(finished.lastRun?.messageId);
    for (const scenario of ["saved", "stranded", "mismatched"]) {
      await f.service.close();
      const db = new DatabaseSync(join(f.dir, "secretary.sqlite"));
      try {
        const { id, occurrence, startedAt, reportId } = finished.lastRun;
        const stale = {
          ...finished,
          state: "paused",
          lastRun:
            scenario === "stranded"
              ? finished.lastRun
              : {
                  id: scenario === "mismatched" ? "other-run" : id,
                  occurrence,
                  startedAt,
                  reportId,
                  outcome: "running",
                  summary: "Starting",
                },
        };
        db.prepare("UPDATE queued_tasks SET payload=? WHERE workspace=? AND id=?").run(
          JSON.stringify(stale),
          workspace,
          finished.id,
        );
      } finally {
        db.close();
      }
      f.restart();
      await f.service.tick();
      const recovered = (await f.service.status()).queuedTasks![0]!;
      if (scenario !== "mismatched") assert.deepEqual(recovered.lastRun, finished.lastRun);
      else {
        assert.equal(recovered.lastRun?.outcome, "interrupted");
        assert.equal(recovered.lastRun?.messageId, undefined);
        assert.equal(recovered.lastRun?.reportId, undefined);
      }
      assert.equal(recovered.state, "completed");
      assert.equal(f.calls, 1);
      assert.equal(workspaceData((await f.store.load())!.state).secretaryMessages.length, 1);
    }
  } finally {
    await f.close();
  }
});

test("an older schedule cancelled today remains among the latest 20 closed reviews", async () => {
  const f = await fixture();
  try {
    await f.service.enqueue({ id: "old", request, timing: repeat });
    for (let i = 0; i < 20; i++) {
      const id = "new-" + i;
      await f.service.enqueue({ id, request, timing: repeat });
      await f.service.changeQueuedTask({ id, revision: 0, action: "cancel" });
    }
    f.setNow("2026-11-04T04:00:00Z");
    await f.service.changeQueuedTask({ id: "old", revision: 0, action: "cancel" });
    const jobs = (await f.service.status()).queuedTasks!;
    assert.equal(jobs.length, 20);
    assert.equal(jobs[0]!.id, "old");
    assert.equal(f.calls, 0);
  } finally {
    await f.close();
  }
});

test("one-time execution and retry use the submitted review zone across midnight UTC", async () => {
  const f = await fixture();
  try {
    const at = "2026-11-04T04:00:00.000Z";
    const timing = { kind: "once", at, timeZone: "America/Chicago" };
    const submission = { id: "local", request, timing };
    await f.service.enqueue(submission);
    await f.service.tick();
    assert.equal(f.calls, 0);
    f.restart();
    await assert.rejects(
      f.service.enqueue({ ...submission, timing: { ...timing, timeZone: "UTC" } }),
      /already used/,
    );
    f.setNow(at);
    await f.service.tick();
    await f.service.enqueue(submission);
    await f.service.tick();
    assert.equal(f.calls, 1);
    assert.deepEqual(f.contexts[0]!.scheduledReview, {
      asOf: at,
      occurrence: "once",
      timeZone: "America/Chicago",
      localDate: "2026-11-03",
    });
  } finally {
    await f.close();
  }
});

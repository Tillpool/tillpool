import { defaultAgentSettings } from "../src/shared/analysis.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Command } from "../src/shared/domain.js";
import { SQLiteStore } from "../src/server/store.js";
import { DocumentStore } from "../src/server/documents.js";
import { AnalysisService } from "../src/server/analysis-service.js";
import { secretaryTaskContext, type SecretaryTaskRequest } from "../src/shared/secretary-tasks.js";
import { workspaceData, type IntakeItem } from "../src/shared/workspace.js";
import { fakeRunner } from "./support/fake-runner.js";

for (const runner of ["codex", "opencode"] as const)
  test(`${runner} tax reviews reuse current inbox readings, reject stale/other-workspace readings and prefer saved OCR`, async () => {
    const directory = await mkdtemp(join(tmpdir(), "tillpool-tax-readings-")),
      store = new SQLiteStore(join(directory, "ledger.sqlite")),
      documents = new DocumentStore(
        join(directory, "documents.json"),
        join(directory, "documents"),
      );
    const executable = await fakeRunner(directory, runner, "tax-review");
    await writeFile(
      join(directory, "analysis-settings.json"),
      JSON.stringify({
        settings: {
          ...defaultAgentSettings(),
          ...defaultAgentSettings(),
          runner,
          model: "synthetic",
          profile: "",
          reasoning: "high",
          tasks: Object.fromEntries(
            ["review", "secretary", "long-document", "permission-generation", "approval"].map(
              (k) => [k, { mode: "default", model: "", reasoning: "high" }],
            ),
          ),
        },
        executables: { [runner]: executable },
      }),
    );
    const service = new AnalysisService(store, documents, directory);
    try {
      await store.create({
        name: "Synthetic tax readings",

        mainBalance: "0",
        mainCardBalance: "0",
        people: [],
        businesses: [],
      });
      const bytes = Buffer.from("Synthetic rental statement: rent $100.01; fee $5.02; net $94.99");
      const ref = {
        id: "statement",
        name: "statement.txt",
        type: "text/plain",
        size: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        storageKey: "statement",
        location: "server" as const,
      };
      await documents.start(ref);
      await documents.append(ref.id, 0, bytes);
      await documents.finish(ref.id);
      let item: IntakeItem = {
        id: "inbox",
        title: "Synthetic rental statement",
        text: "Review this statement",
        kind: "other",
        bookId: "household",
        personId: "",
        documents: [ref],
        status: "new",
        recordedAt: new Date().toISOString(),
        transactionIds: [],
      };
      const post = async (kind: "intake" | "media", value: unknown) => {
        const w = (await store.load())!;
        return store.execute(w.slotId, {
          id: crypto.randomUUID(),
          expectedRevision: w.state.revision,
          type: "workspace-change",
          payload: { kind, value },
        } as Command);
      };
      await post("intake", item);
      const extract = async () => {
        const job = await service.start({ itemId: item.id, mode: "extract" });
        const deadline = Date.now() + 10000;
        while (service.isBusy()) {
          assert(Date.now() < deadline);
          await new Promise((r) => setTimeout(r, 10));
        }
        assert.equal((await service.get(job.id)).status, "completed");
      };
      const request: SecretaryTaskRequest = {
        instructions: "Review the tax evidence",
        bookId: "",
        matchText: "",
        allowTrash: false,
        allowVoid: false,
        taxReview: { year: 2026, activityId: "" },
      };
      const context = async () => {
        const w = (await store.load())!;
        return { ...secretaryTaskContext(w.state, request), workspaceId: w.slotId };
      };
      await extract();
      const before = (await store.load())!.state;
      assert.equal((await service.processInstruction(request, await context())).readingCount, 1);
      assert.deepEqual((await store.load())!.state, before);
      item = { ...item, text: "Changed notes invalidate cached source analysis" };
      await post("intake", item);
      assert.equal((await service.processInstruction(request, await context())).readingCount, 0);
      await extract();
      assert.equal((await service.processInstruction(request, await context())).readingCount, 1);
      await post("media", {
        id: ref.id,
        permanent: true,
        updatedAt: new Date().toISOString(),
        reason: "Corrected reading",
        ocr: {
          sourceId: ref.id,
          sourceName: ref.name,
          text: "Unchecked OCR",
          method: "text",
          warnings: [],
        },
        correctedText: "Human-corrected statement",
        reviewedAt: new Date().toISOString(),
      });
      await extract();
      assert.equal(
        (await service.processInstruction(request, await context())).readingCount,
        0,
        "saved reviewed text wins over a cached extraction",
      );
      const staleContext = await context(),
        w = (await store.load())!;
      await store.restore(w.state, w.slotId, w.state.revision);
      await assert.rejects(service.processInstruction(request, staleContext), /Records changed/);
      assert.equal((await service.processInstruction(request, await context())).readingCount, 0);
      assert.equal(workspaceData((await store.load())!.state).inbox[0]!.text, item.text);
    } finally {
      service.close();
      store.close();
      await rm(directory, { recursive: true, force: true });
    }
  });

import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  resolveAgentEvidence,
  sourceContainsAmount,
  calculatedAmount,
  validateAmountCalculation,
} from "../src/shared/agent-evidence.js";
import {
  inboxApprovalKey,
  validateInboxApproval,
  buildInboxApprovalPrompt,
} from "../src/shared/inbox-approval.js";
import { validateAgentFindings, defaultAgentSettings } from "../src/shared/analysis.js";
import { workspaceData, type IntakeItem } from "../src/shared/workspace.js";
import { defaultSecretarySettings } from "../src/shared/secretary.js";
import { secretaryNewEntry } from "../src/shared/document-transactions.js";
import { validateState, accountBalance } from "../src/shared/domain.js";
import { encryptBackup, decryptBackup } from "../src/shared/backup.js";
import { SQLiteStore } from "../src/server/store.js";
import { DocumentStore } from "../src/server/documents.js";
import { AnalysisService } from "../src/server/analysis-service.js";
import { SecretaryService } from "../src/server/secretary.js";
import { fakeRunner } from "./support/fake-runner.js";
import type { ExtractedDocument } from "../src/shared/document-review.js";
const source: ExtractedDocument = {
  sourceId: "notes:unique-item",
  sourceName: "Original inbox notes",
  method: "text",
  warnings: [],
  text: "Amazon purchases (USD)\nOrder A | 2026-10-19\nSupplies: 40.00\nOrder subtotal: 100.00\nOrder tax: 8.25",
};
const quote = (snippet: string) => ({ sourceId: source.sourceId, page: 1, line: 99, snippet });
const rawCalculation = {
  operation: "allocate-tax",
  explanation: "Allocate actual tax to selected supplies only.",
  inputs: [
    { value: "40.00", ...quote("Supplies: 40.00") },
    { value: "100.00", ...quote("Order subtotal: 100.00") },
    { value: "8.25", ...quote("Order tax: 8.25") },
  ],
};
test("evidence relocation accepts unique original quotes and whitespace/wrapping but rejects inventions and ambiguity", () => {
  assert.equal(resolveAgentEvidence(quote("Order tax: 8.25"), [source]).line, 5);
  const wrapped = { ...source, text: "Header\nOrder   tax:\n8.25\nFooter" };
  const fixed = resolveAgentEvidence(quote("Order tax: 8.25"), [wrapped]);
  assert.equal(fixed.line, 2);
  assert.equal(fixed.snippet, "Order   tax:\n8.25");
  assert.throws(() => resolveAgentEvidence(quote("Tax: 9.00"), [source]), /uniquely matched/);
  assert.throws(
    () =>
      resolveAgentEvidence(quote("Order tax: 8.25"), [
        { ...source, text: source.text + "\nOrder tax: 8.25" },
      ]),
    /uniquely matched/,
  );
  assert.throws(
    () => resolveAgentEvidence({ ...quote("Order tax: 8.25"), sourceId: "other" }, [source]),
    /unavailable source/,
  );
});
test("calculations require actual operands, exact-cent results and a supported positive calculation", () => {
  assert(!sourceContainsAmount("Malformed 1,00.00", "100.00"));
  assert(!sourceContainsAmount("Credit: -$40.00", "40.00"));
  assert(sourceContainsAmount("Subtotal: $1,000.00", "1000.00"));
  assert.throws(() => sourceContainsAmount("anything", "(a+)+$"));
  const calc = validateAmountCalculation(rawCalculation, [source]);
  assert.equal(calculatedAmount(calc), "43.30");
  const finding = {
    field: "amount",
    value: "43.30",
    ...quote("Supplies: 40.00"),
    calculation: rawCalculation,
    uncertainty: "",
  };
  const response = { summary: "Supplies plus allocated tax", questions: [], candidates: [finding] };
  assert.equal(
    validateAgentFindings(response, [source], "stub").candidates[0]!.calculation!.inputs[2]!.source
      .line,
    5,
  );
  assert.throws(
    () =>
      validateAgentFindings(
        { ...response, candidates: [{ ...finding, value: "43.31" }] },
        [source],
        "stub",
      ),
    /arithmetic/,
  );
  assert.throws(
    () =>
      validateAmountCalculation(
        {
          ...rawCalculation,
          inputs: [
            { ...rawCalculation.inputs[0], value: "41.00" },
            ...rawCalculation.inputs.slice(1),
          ],
        },
        [source],
      ),
    /literal source/,
  );
  assert.throws(
    () =>
      calculatedAmount({ ...calc, operation: "sum", inputs: [calc.inputs[0]!, calc.inputs[0]!] }),
    /same source amount twice/,
  );
  assert.equal(
    calculatedAmount({ ...calc, operation: "sum", inputs: [calc.inputs[0]!, calc.inputs[2]!] }),
    "48.25",
  );
  assert.equal(
    calculatedAmount({
      ...calc,
      operation: "difference",
      inputs: [calc.inputs[1]!, calc.inputs[0]!],
    }),
    "60.00",
  );
  assert.throws(
    () =>
      calculatedAmount({
        ...calc,
        operation: "difference",
        inputs: [calc.inputs[0]!, calc.inputs[1]!],
      }),
    /positive/,
  );
  const tiny = { ...source, text: "Selected: 0.01\nOrder: 0.02\nTax: 0.01" };
  assert.equal(
    calculatedAmount(
      validateAmountCalculation(
        {
          operation: "allocate-tax",
          explanation: "Exact half-cent rounds up.",
          inputs: [
            { value: "0.01", ...quote("Selected: 0.01") },
            { value: "0.02", ...quote("Order: 0.02") },
            { value: "0.01", ...quote("Tax: 0.01") },
          ],
        },
        [tiny],
      ),
    ),
    "0.02",
  );
});

for (const runner of ["codex", "opencode"] as const)
  for (const outcome of ["approve", "deny", "partial", "mixed", "unavailable", "stale"] as const)
    test(`${runner} inbox pipeline ${outcome}: real restricted adapters preserve computed evidence, approval audit and recovery`, async () => {
      const directory = await mkdtemp(join(tmpdir(), "tillpool-inbox-calculation-"));
      const store = new SQLiteStore(join(directory, "ledger.sqlite"));
      const documents = new DocumentStore(
        join(directory, "documents.json"),
        join(directory, "documents"),
      );
      const executable = await fakeRunner(directory, runner, "secretary-inbox-calculation");
      const settings = defaultAgentSettings();
      settings.runner = runner;
      settings.model = "synthetic";
      settings.reasoning = "high";
      for (const policy of Object.values(settings.tasks)) {
        policy.mode = "default";
        policy.model = "";
        policy.reasoning = "high";
      }
      await writeFile(
        join(directory, "analysis-settings.json"),
        JSON.stringify({ settings, executables: { [runner]: executable } }),
        { mode: 0o600 },
      );
      const analysis = new AnalysisService(store, documents, directory);
      const secretary = new SecretaryService(store, analysis, directory, () => new Date(), false);
      try {
        let w = await store.create({
          name: "Synthetic order household",
          people: ["Alex"],
          businesses: [{ name: "Studio", owner: "Alex", balance: "0", cardBalance: "0" }],
          mainBalance: "1000",
          mainCardBalance: "0",
        });
        const book = w.state.books.find((b) => b.id !== "household")!;
        const item: IntakeItem = {
          id: "unique-item",
          title: "Grouped supplies",
          text:
            source.text +
            (outcome === "partial" || outcome === "mixed" ? "\nMissing tax" : "") +
            (outcome === "mixed" ? "\nOther completed purchase: Cafe | 2026-10-20 | 12.00" : ""),
          kind: "expense",
          bookId: book.id,
          personId: "",
          documents: [],
          status: "new",
          recordedAt: new Date().toISOString(),
          transactionIds: [],
          instructions: {
            text:
              outcome === "deny"
                ? "Decline this filing until tax treatment is confirmed."
                : outcome === "unavailable"
                  ? "Approval unavailable; record the selected supplies only with independent review."
                  : "Record the selected supplies for Studio. Prices are pre-tax; allocate the actual stated order tax. Other order items are personal.",
            revisionMode: "suggest",
            targetIds: [],
            expenseAccountId: "household.bank",
            expenseApproval: "auto",
          },
        };
        if (outcome === "approve") {
          const bytes = Buffer.from(
            "Synthetic invoice supporting Order A. The copied purchase list is in the note. This is not another payment.",
          );
          const document = {
            id: "supporting-invoice",
            storageKey: "supporting-invoice",
            name: "invoice.txt",
            type: "text/plain",
            size: bytes.length,
            sha256: createHash("sha256").update(bytes).digest("hex"),
            location: "server" as const,
          };
          await documents.start(document);
          await documents.append(document.id, 0, bytes);
          await documents.finish(document.id);
          item.documents = [document];
        }
        w = await store.execute(w.slotId, {
          id: "add",
          expectedRevision: w.state.revision,
          type: "workspace-change",
          payload: { kind: "intake", value: item },
        });
        await analysis.configure(settings);
        await secretary.configure({
          revision: (await secretary.status()).revision,
          settings: { ...defaultSecretarySettings(), enabled: true, mode: "continuous" },
        });
        if (outcome === "stale") {
          const approve = analysis.approveInbox.bind(analysis);
          analysis.approveInbox = async (input) => {
            const result = await approve(input);
            const current = (await store.load())!;
            await store.execute(current.slotId, {
              id: "edit-during-approval",
              expectedRevision: current.state.revision,
              type: "workspace-change",
              payload: {
                kind: "intake",
                value: { ...item, text: item.text + "\nUser changed this source." },
              },
            });
            return result;
          };
        }
        await secretary.tick();
        w = (await store.load())!;
        const current = workspaceData(w.state).inbox[0]!;
        const report = await secretary.reportDetails((await secretary.status()).reports[0]!.id);
        if (outcome === "stale") {
          assert.equal(report.outcome, "failed");
          assert.equal(w.state.purchases.length, 0);
          assert(current.text.endsWith("User changed this source."));
          assert.equal(current.drafts, undefined);
          validateState(w.state);
          return;
        }
        assert.notEqual(report.outcome, "failed", JSON.stringify(report));
        assert.equal(current.drafts!.length, outcome === "mixed" ? 2 : 1);
        assert.equal(current.drafts![0]!.proposal.amount, "43.30");
        assert.equal(
          current.drafts![0]!.proposal.reviewedCandidates.find((c) => c.field === "amount")!
            .calculation!.inputs.length,
          3,
        );
        assert.equal(
          w.state.purchases.length,
          outcome === "approve" || outcome === "mixed" ? 1 : 0,
          JSON.stringify(report),
        );
        assert.equal(
          accountBalance(w.state, "household.bank"),
          outcome === "approve" ? 95670n : outcome === "mixed" ? 98800n : 100000n,
        );
        assert.equal(current.status, outcome === "approve" ? "reviewed" : "new");
        if (outcome === "partial" || outcome === "mixed") {
          assert.equal(current.drafts![0]!.proposal.date, "");
          assert(report.warnings.some((w) => w.includes("retained")));
          if (outcome === "mixed") {
            assert.deepEqual(
              report.entries!.map((e) => e.result),
              ["needs-review", "filed"],
            );
            assert.equal(
              report.filingApproval!.decision.decisions[0]!.draftId,
              current.drafts![1]!.id,
            );
            assert.equal(report.filingApproval!.decision.decisions[0]!.approved, true);
            assert.equal(current.drafts![1]!.proposal.amount, "12.00");
          } else assert.equal(report.filingApproval, undefined);
        } else if (outcome === "unavailable") {
          assert.equal(report.filingApproval, undefined);
          assert(report.warnings.some((w) => w.includes("approval unavailable")));
          assert.throws(
            () => secretaryNewEntry(w.state, current, current.drafts![0]!.proposal),
            /independent agent approval/,
          );
        } else {
          assert.equal(
            report.filingApproval!.decision.decisions[0]!.approved,
            outcome === "approve",
          );
          assert.match(report.filingApproval!.runner, new RegExp(runner));
          if (outcome === "deny")
            assert.match(current.drafts![0]!.proposal.questions![0]!, /Confirm whether/);
        }
        if (outcome === "approve") {
          const draft = current.drafts![0]!;
          assert.equal(draft.approval!.key, inboxApprovalKey(current, draft.proposal));
          assert.throws(
            () =>
              secretaryNewEntry(
                w.state,
                { ...current, text: current.text + " changed" },
                { ...draft.proposal, date: "2026-10-20" },
              ),
            /independent agent approval/,
          );
        }
        if (item.documents.length) {
          assert.equal(current.documents[0]!.sha256, item.documents[0]!.sha256);
          await documents.verify(item.documents[0]!);
        }
        validateState(w.state);
        assert.deepEqual(
          await decryptBackup(
            await encryptBackup(w.state, "synthetic inbox passphrase"),
            "synthetic inbox passphrase",
          ),
          w.state,
        );
        await secretary.tick();
        assert.equal(
          (await store.load())!.state.purchases.length,
          outcome === "approve" || outcome === "mixed" ? 1 : 0,
        );
        const input = {
          instructions: item.instructions!.text,
          book: { id: book.id, name: book.name },
          account: { id: "household.bank", name: "Main checking" },
          sources: [source],
          drafts: [current.drafts![0]!.proposal],
        };
        assert.throws(
          () =>
            validateInboxApproval(
              {
                summary: "Wrong",
                decisions: [{ draftId: "outside", approved: true, reason: "No" }],
              },
              input,
            ),
          /changed or duplicated/,
        );
        assert.match(buildInboxApprovalPrompt(input), /Never invent a tax rate/);
      } finally {
        secretary.close();
        analysis.close();
        store.close();
        await rm(directory, { recursive: true, force: true });
      }
    });

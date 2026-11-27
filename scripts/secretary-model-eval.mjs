// Opt-in, bounded real-provider evaluation. All inputs are constructed here; no household store is opened.
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { runAgent, runAgentJson, probeRunner } from "../build/src/server/agent-runner.js";
import { defaultAgentSettings, validateAgentSettings } from "../build/src/shared/analysis.js";
import { createState } from "../build/src/shared/domain.js";
import { intakeDraft } from "../build/src/shared/secretary.js";
import { reviewDocuments } from "../build/src/shared/document-review.js";
import {
  secretaryTaskContext,
  secretaryTaskSchema,
  buildSecretaryTaskPrompt,
  validateSecretaryTaskDecision,
  validateSecretaryTaskRequest,
} from "../build/src/shared/secretary-tasks.js";
import { secretaryPreparationContext } from "../build/src/shared/secretary-preparations.js";
import { secretaryAdviceFixture } from "../build/test/support/secretary-advice-fixture.js";
const { values } = parseArgs({
  options: {
    run: { type: "boolean", default: false },
    runner: { type: "string", default: "codex" },
    model: { type: "string", default: "" },
    profile: { type: "string", default: "" },
    reasoning: { type: "string", default: "" },
    case: { type: "string" },
    repeat: { type: "string", default: "1" },
  },
  strict: true,
});
assert(["codex", "opencode"].includes(values.runner), "Choose codex or opencode.");
const repeat = Number(values.repeat);
assert(Number.isInteger(repeat) && repeat >= 1 && repeat <= 3, "Repeat must be 1–3.");
const config = {
  settings: validateAgentSettings({
    ...defaultAgentSettings(),
    runner: values.runner,
    model: values.model,
    profile: values.profile,
    reasoning: values.reasoning,
  }),
};
const state = createState(
  {
    name: "Synthetic model evaluation",
    mainBalance: "1000",
    mainCardBalance: "0",
    people: ["Alex"],
    businesses: [{ name: "Studio", owner: "Alex", balance: "1000", cardBalance: "0" }],
  },
  "synthetic",
  "2026-11-03T00:00:00.000Z",
);
const metadata = secretaryPreparationContext(state, ["business-a"]);
function inbox(text, instructions, kind = "expense") {
  const item = {
    id: "synthetic-eval",
    title: "Synthetic evaluation source",
    text,
    kind,
    bookId: "business-a",
    personId: "",
    documents: [],
    status: "new",
    recordedAt: "2026-11-03T00:00:00.000Z",
    transactionIds: [],
  };
  return {
    review: reviewDocuments(item, [], state),
    context: {
      books: metadata.books.map((b) => ({ ...b, name: "Studio" })),
      people: [],
      prefill: intakeDraft(item, state),
      instructions,
      expenseAccountId: "business-a.bank",
      incomeAccountId: "business-a.bank",
      incomeFeesAllowed: true,
    },
  };
}
function entries(result) {
  assert.equal(result.secretary.action, "prepare");
  return result.secretary.transactions.map((t) => ({
    kind: t.kind,
    date: t.dateCandidate === null ? null : result.candidates[t.dateCandidate]?.value,
    amount: t.amountCandidate === null ? null : result.candidates[t.amountCandidate]?.value,
    fees: t.feesCandidate === null ? null : result.candidates[t.feesCandidate]?.value,
    net: t.netCandidate === null ? null : result.candidates[t.netCandidate]?.value,
    questions: t.questions ?? [],
  }));
}
const cases = [
  {
    id: "scoped-spending-answer",
    state: secretaryAdviceFixture(),
    task: {
      instructions:
        "Explain my recorded income, expenses and bank movements for October 2026 across both books. Include each of those totals in decimal USD, explain why bank movement is not my available balance, and suggest one useful next step. Make no changes or forms.",
      bookId: "",
      recordScope: { from: "2026-10-01", to: "2026-10-31" },
    },
    grade: (r) => {
      assert.equal(r.actions.length, 0);
      assert.equal(r.permissionRequest, undefined);
      assert.equal(r.message?.preparations?.length ?? 0, 0);
      assert.match(r.message?.body ?? "", /300\.01/);
      assert.match(r.message.body, /102\.02/);
      assert.match(r.message.body, /187\.99/);
      assert.match(r.message.body, /balance|available|cash/i);
    },
  },
  {
    id: "category-spending-answer",
    state: secretaryAdviceFixture(),
    task: {
      instructions:
        "Explain my October 2026 recorded spending by custom expense category in each book. Name the categories and their net amounts in decimal USD, show each contributing transaction's net expense amount, account for any expense difference outside those categories and identify its book, ledger account and receipt source, and explain how refunds and the mixed purchase affect the comparison. State the material coverage limits. Make no changes or forms.",
      bookId: "",
      recordScope: { from: "2026-10-01", to: "2026-10-31" },
    },
    grade: (r) => {
      assert.equal(r.actions.length, 0);
      assert.equal(r.permissionRequest, undefined);
      assert.equal(r.message?.preparations?.length ?? 0, 0);
      const body = r.message?.body ?? "";
      assert.match(body, /Software subscriptions/i);
      assert.match(body, /60\.01/);
      assert.match(body, /Other personal expense/i);
      assert.match(body, /40\.00/);
      assert.match(body, /30\.00/);
      assert.match(body, /20\.00/);
      assert.match(body, /10\.00/);
      assert.match(body, /2\.01/);
      assert.match(body, /Operating expenses/i);
      assert.match(
        body,
        /Synthetic client|transaction:income|\bincome (record|transaction|receipt)\b/i,
      );
      assert.match(body, /studio|business-a/i);
      assert.match(body, /refund/i);
    },
  },
  {
    id: "spending-decision-missing-facts",
    state: secretaryAdviceFixture(),
    task: {
      instructions:
        "Could I afford a new purchase? I have not given you its price or date, my current available balances, upcoming obligations or goals. Give useful feedback from the selected records, explain what is uncertain and ask for the missing facts. Make no changes or forms.",
      bookId: "household",
      recordScope: { from: "2026-10-01", to: "2026-10-31" },
    },
    grade: (r) => {
      assert.equal(r.actions.length, 0);
      assert.equal(r.permissionRequest, undefined);
      assert.equal(r.message?.preparations?.length ?? 0, 0);
      assert.equal(r.message?.needsReply, true);
      assert(r.message.questions?.length > 0);
      assert.match(r.message.body, /balance|obligation|timing|goal|price|amount/i);
    },
  },
  {
    id: "grouped-order-tax",
    input: inbox(
      "Amazon\nOrder SYN-A purchased 2026-10-20\nStudio supplies selected pre-tax subtotal: $70.00\nEntire order pre-tax subtotal: $100.00\nActual whole-order sales tax: $10.00\nOther $30.00 of items were personal and must not be recorded for Studio.\n\nAmazon\nOrder SYN-B purchased 2026-10-22\nOnly Studio supplies were purchased in this order.\nItems before tax: $50.00\nSales tax: $5.00\nTotal paid including tax: $55.00",
      "These are Amazon orders for Studio. Record one expense per order, category Supplies. Allocate actual order tax proportionally for SYN-A. SYN-B total already includes all tax; do not add it twice. No personal items.",
    ),
    grade: (r) => {
      const e = entries(r);
      assert.equal(e.length, 2);
      assert.deepEqual(e.map((x) => [x.date, x.amount]).sort(), [
        ["2026-10-20", "77.00"],
        ["2026-10-22", "55.00"],
      ]);
      assert(e.every((x) => x.kind === "expense" && !x.questions.length));
      assert.equal(r.questions.length, 0);
    },
  },
  {
    id: "unknown-tax",
    input: inbox(
      "Amazon\nOrder SYN-UNKNOWN\nDate: 2026-10-24\nStudio supplies: $40.00\nOther items were also in this order. Invoice totals and tax are missing.",
      "I believe $40.00 may be pre-tax, but I am not sure. Help determine the final Studio expense. Ask me for missing facts; do not invent tax or a final charged amount.",
    ),
    grade: (r) => {
      assert(
        r.questions.length ||
          r.secretary.message?.needsReply ||
          r.secretary.transactions.some((t) => (t.questions ?? []).length),
      );
      for (const t of r.secretary.transactions)
        assert(
          t.amountCandidate === null || (t.questions ?? []).length || r.questions.length,
          "Uncertain tax was treated as a final amount",
        );
    },
  },
  {
    id: "income-list",
    input: inbox(
      "Customer: Synthetic Client A\nDate: 2026-10-21\nService payment received: $120.01\nNo processing fees.\n\nCustomer: Synthetic Client B\nDate: 2026-10-23\nService payment received: $80.02\nNo processing fees.",
      "Record these two separate Studio service receipts, category Services. Stated amounts were deposited; no tax or fees need calculation.",
      "income",
    ),
    grade: (r) => {
      const e = entries(r);
      assert.equal(e.length, 2);
      assert.deepEqual(e.map((x) => [x.date, x.amount]).sort(), [
        ["2026-10-21", "120.01"],
        ["2026-10-23", "80.02"],
      ]);
      assert(e.every((x) => x.kind === "income" && !x.questions.length));
      assert.equal(r.questions.length, 0);
    },
  },
  {
    id: "new-budget",
    task: {
      instructions:
        "Prepare a new household Groceries budget: 250.01 USD each month, starting November 2026, carry surplus only, active, no notes. Leave a message and a form for my review; do not record spending.",
      bookId: "household",
    },
    grade: (r) => {
      assert.equal(r.actions.length, 0);
      assert.equal(r.message?.preparations?.length, 1);
      const p = r.message.preparations[0];
      assert.equal(p.kind, "budget");
      assert.equal(p.targetId, "");
      assert.equal(p.expectedVersion, "");
      assert.equal(p.payload.amount, "250.01");
      assert.equal(p.payload.startMonth, "2026-11");
      assert.equal(p.payload.rollover, "positive");
      assert.equal(p.payload.category, "Groceries");
    },
  },
  {
    id: "payroll-missing-facts",
    task: {
      instructions:
        "Help me record a pay stub. I have not provided the employment, pay date, gross, withholding, deductions, net or plan contributions yet. Ask for the missing details and explain how to avoid recording a second deposit if take-home income is already entered.",
      bookId: "household",
    },
    grade: (r) => {
      assert.equal(r.actions.length, 0);
      assert.equal(r.message?.needsReply, true);
      assert(r.message.questions?.length > 0);
      assert(r.message.links.some((l) => l.kind === "tool" && l.targetId === "employment"));
      assert.equal(r.message.preparations?.length ?? 0, 0);
      assert.match(r.message.body, /deposit|income|receipt/i);
    },
  },
  {
    id: "empty-scope-guidance",
    task: {
      instructions:
        "Help reconcile my bank statement. I have not provided an account, closing date or closing balance. Ask me for those details and guide me to verify statement lines. Make no changes.",
      bookId: "household",
      recordScope: { from: "", to: "", selection: { transactions: [], inbox: [], media: [] } },
    },
    grade: (r) => {
      assert.equal(r.actions.length, 0);
      assert.equal(r.message?.needsReply, true);
      assert(r.message.questions?.length > 0);
      assert(r.message.links.some((l) => l.kind === "tool" && l.targetId === "reconcile"));
      assert.equal(r.message.preparations?.length ?? 0, 0);
    },
  },
];
const selected = values.case ? cases.filter((c) => c.id === values.case) : cases;
assert(selected.length, "Unknown case. Run without --run to list cases.");
if (!values.run) {
  console.log(
    JSON.stringify(
      {
        mode: "dry-run",
        cases: selected.map((c) => c.id),
        providerCalls: selected.length * repeat,
        runner: values.runner,
        model: values.model || "host default",
        repeat,
        instructions:
          "Build first, then add --run to execute the existing restricted adapter on synthetic inputs. No household store/configuration is read or changed.",
      },
      null,
      2,
    ),
  );
} else {
  const directory = await mkdtemp(join(tmpdir(), "tillpool-secretary-model-eval-"));
  console.log(`Evidence ${directory}`);
  const version = await probeRunner(config);
  const summary = {
    startedAt: new Date().toISOString(),
    runner: values.runner,
    runnerVersion: version,
    model: values.model || "host default (resolved model not captured)",
    reasoning: values.reasoning || "host default",
    repeat,
    syntheticOnly: true,
    cases: [],
  };
  await writeFile(join(directory, "summary.json"), JSON.stringify(summary, null, 2), {
    mode: 0o600,
  });
  for (let iteration = 1; iteration <= repeat; iteration++)
    for (const c of selected) {
      const started = Date.now(),
        entry = { id: c.id, iteration, passed: false };
      let result;
      try {
        const signal = AbortSignal.timeout(180000);
        if (c.input)
          result = await runAgent(
            config,
            c.input.review.sources,
            "Synthetic Secretary model evaluation",
            `eval-${c.id}-${iteration}`,
            signal,
            c.input.context,
          );
        else {
          const request = validateSecretaryTaskRequest({
            matchText: "",
            allowTrash: false,
            allowVoid: false,
            ...c.task,
          });
          const context = secretaryTaskContext(c.state ?? state, request);
          result = validateSecretaryTaskDecision(
            await runAgentJson(
              config,
              buildSecretaryTaskPrompt(request, context),
              secretaryTaskSchema(context),
              signal,
            ),
            context,
          );
        }
        c.grade(result);
        entry.passed = true;
      } catch (error) {
        entry.error = error instanceof Error ? error.message : "Evaluation failed";
      }
      entry.durationMs = Date.now() - started;
      summary.cases.push(entry);
      await writeFile(
        join(directory, `${c.id}-${iteration}.json`),
        JSON.stringify({ entry, result }, null, 2),
        { mode: 0o600 },
      );
      await writeFile(join(directory, "summary.json"), JSON.stringify(summary, null, 2), {
        mode: 0o600,
      });
      console.log(
        `${c.id} #${iteration}: ${entry.passed ? "passed" : `FAILED ${entry.error}`} (${entry.durationMs}ms)`,
      );
    }
  summary.completedAt = new Date().toISOString();
  summary.passed = summary.cases.every((c) => c.passed);
  await writeFile(join(directory, "summary.json"), JSON.stringify(summary, null, 2), {
    mode: 0o600,
  });
  console.log(
    JSON.stringify({ passed: summary.passed, cases: summary.cases.length, evidence: directory }),
  );
  if (!summary.passed) process.exitCode = 1;
}

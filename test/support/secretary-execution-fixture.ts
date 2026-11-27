import { applyCommand, createState, type Command, type State } from "../../src/shared/domain.js";
import {
  secretaryPreparationContext,
  type SecretaryPreparation,
} from "../../src/shared/secretary-preparations.js";
import type { SecretaryMessage } from "../../src/shared/secretary-messages.js";
import { createHash } from "node:crypto";
import { decimal } from "../../src/shared/money.js";

export const executionAt = "2026-11-16T12:00:00.000Z";
export function executionFixture() {
  let state = createState(
    {
      name: "Synthetic Secretary execution",
      mainBalance: "1000",
      mainCardBalance: "0",
      openingDate: "2026-01-01",
      people: ["Alex"],
      businesses: [],
    },
    "synthetic-execution",
    executionAt,
  );
  const save = (command: Omit<Command, "expectedRevision">) => {
    state = applyCommand(state, { ...command, expectedRevision: state.revision } as Command);
  };
  save({
    id: "expense",
    type: "personal-expense",
    payload: {
      date: "2026-11-01",
      amount: "20.01",
      payee: "Synthetic shop",
      category: "Other personal expense",
      memo: "Original memo",
      fundingAccountId: "household.bank",
    },
  });
  save({
    id: "salary",
    type: "household-income",
    payload: {
      date: "2026-11-02",
      amount: "2700",
      payer: "Synthetic employer",
      category: "Other household income",
      memo: "Salary",
      recipient: "person-1",
      reference: "Salary receipt",
      destinationAccountId: "household.bank",
    },
  });
  save({
    id: "job-op",
    type: "workspace-change",
    payload: {
      kind: "employment",
      value: {
        id: "job",
        personId: "person-1",
        employer: "Synthetic employer",
        title: "Engineer",
        startDate: "2026-01-01",
        endDate: "",
        annualGross: "100000",
        frequency: "biweekly",
        notes: "",
      },
    },
  });
  save({
    id: "benefit-op",
    type: "workspace-change",
    payload: {
      kind: "benefit",
      value: {
        id: "benefit",
        personId: "person-1",
        employmentId: "job",
        name: "Synthetic savings plan",
        kind: "401k",
        year: 2026,
        employeeGoal: "10000",
        combinedLimit: "",
        annualEligiblePay: "100000",
        matchPercent: "50",
        matchCapPercent: "6",
        notes: "",
      },
    },
  });
  save({
    id: "source-op",
    type: "workspace-change",
    payload: {
      kind: "intake",
      value: {
        id: "source",
        title: "Synthetic receipt and correction instructions",
        text: "Reclassify the shop purchase; do not change its amount or account.",
        bookId: "household",
        personId: "",
        kind: "expense",
        status: "new",
        recordedAt: executionAt,
        transactionIds: [],
        documents: [
          {
            id: "receipt-doc",
            name: "Synthetic receipt.txt",
            type: "text/plain",
            size: 4,
            sha256: createHash("sha256").update("test").digest("hex"),
            location: "browser",
            storageKey: "receipt-doc",
          },
        ],
      },
    },
  });
  const sourceText =
    "Date,Description,Amount,ID\n2026-11-03,Synthetic shop,-20.01,shop\n2026-11-03,Synthetic employer,2700,salary\n2026-11-04,Unknown line,-5,unknown";
  save({
    id: "statement",
    type: "import-file",
    payload: {
      accountId: "household.bank",
      fileName: "Synthetic statement.csv",
      sourceText,
      sha256: createHash("sha256").update(sourceText).digest("hex"),
      mapping: {
        delimiter: ",",
        dateColumn: 0,
        descriptionColumn: 1,
        amountColumn: 2,
        increaseColumn: 2,
        decreaseColumn: 3,
        idColumn: 3,
        dateFormat: "iso",
        amountMode: "signed",
        sign: "increase-positive",
      },
      recordedAt: executionAt,
    },
  });
  return state;
}
export function statementReviewFixture() {
  let state = executionFixture();
  state = applyCommand(state, {
    id: "reviewed-shop",
    expectedRevision: state.revision,
    type: "import-review",
    payload: {
      batchId: "statement",
      actions: [
        {
          action: "match",
          rowIndex: 1,
          entryId: state.entries.find((e) => e.linkId === "expense")!.id,
        },
      ],
      recordedAt: executionAt,
    },
  });
  const sourceText = [
    "Date,Description,Amount,ID",
    "2026-11-03,Synthetic duplicate shop,-20.01,shop",
    "2026-11-03,Synthetic conflicting shop,-21.01,shop",
    "not-a-date,Synthetic rejected date,-3,invalid-date",
    "2026-11-05,Synthetic rejected amount,invalid,invalid-amount",
    "2026-11-06,Synthetic confirmed nonfinancial line,-1,irrelevant",
  ].join("\n");
  return applyCommand(state, {
    id: "statement-review",
    expectedRevision: state.revision,
    type: "import-file",
    payload: {
      accountId: "household.bank",
      fileName: "Synthetic statement exceptions.csv",
      sourceText,
      sha256: createHash("sha256").update(sourceText).digest("hex"),
      mapping: state.imports[0]!.mapping,
      recordedAt: executionAt,
    },
  });
}
export function statementReviewPreparations(
  state: State,
): Extract<SecretaryPreparation, { kind: "statement-skip" }>[] {
  return secretaryPreparationContext(state, ["household"])
    .statementRows.filter((r) => r.batchId === "statement-review")
    .map((r) => ({
      kind: "statement-skip",
      title: `Review exception CSV row ${r.rowIndex + 1}`,
      expectedVersion: r.version,
      payload: {
        bookId: "household",
        date: r.date,
        amount: r.error ? "" : decimal(BigInt(r.amount)),
        accountId: r.accountId,
        batchId: r.batchId,
        rowIndex: r.rowIndex,
        reason:
          r.status === "duplicate"
            ? "Duplicate source ID is already linked to the original purchase."
            : r.status === "conflict"
              ? "User confirmed this conflicting duplicate is superseded by the original statement."
              : r.status === "rejected"
                ? "User confirmed the malformed row will be replaced by a corrected import."
                : "User confirmed this source line is informational, not an account movement.",
      },
    }));
}
export function executionPreparations(state: State): SecretaryPreparation[] {
  const context = secretaryPreparationContext(state, ["household"], ["expense", "salary"], "", [
    "source",
  ]);
  const target = context.correctionTargets.find((t) => t.id === "expense")!,
    source = context.sources[0]!;
  return [
    {
      kind: "budget",
      title: "Plan monthly spending",
      targetId: "",
      expectedVersion: "",
      payload: {
        bookId: "household",
        category: "Other personal expense",
        amount: "200",
        startMonth: "2026-11",
        rollover: "none",
        archived: false,
        notes: "Synthetic plan",
      },
    },
    {
      kind: "paycheck",
      title: "Record pay stub",
      payload: {
        bookId: "household",
        employmentId: "job",
        date: "2026-11-02",
        gross: "4000",
        withholding: "800",
        deductions: "100",
        amount: "2700",
        transactionId: "salary",
        notes: "Synthetic pay stub",
        contributions: [{ benefitId: "benefit", employee: "400", employer: "200" }],
      },
    },
    {
      kind: "receipt-link",
      title: "Attach receipt to purchase",
      expectedVersion: target.version,
      expectedSourceVersion: source.version,
      payload: {
        bookId: "household",
        itemId: "source",
        targetId: "expense",
        date: target.date,
        amount: target.amount,
      },
    },
    ...context.statementRows.slice(0, 2).map((row) => ({
      kind: "statement-match" as const,
      title: `Match statement CSV row ${row.rowIndex + 1}`,
      expectedVersion: row.version,
      payload: {
        bookId: "household",
        date: row.date,
        amount: row.rowIndex === 1 ? "-20.01" : "2700",
        accountId: row.accountId,
        batchId: row.batchId,
        rowIndex: row.rowIndex,
        entryId: row.candidates[0]!.entryId,
      },
    })),
    {
      kind: "correction",
      title: "Correct purchase category",
      expectedVersion: target.version,
      expectedSourceVersion: source.version,
      payload: {
        bookId: "household",
        itemId: "source",
        targetId: target.id,
        date: target.date,
        amount: target.amount,
        payee: target.payee,
        category: "Groceries",
        memo: target.memo,
        reason: "Correct the recorded category",
      },
    },
    {
      kind: "statement-close",
      title: "Prepare statement close",
      expectedVersion: context.statementAccounts.find((a) => a.accountId === "household.bank")!
        .version,
      payload: {
        bookId: "household",
        accountId: "household.bank",
        date: "2026-11-30",
        amount: "3679.99",
        entryIds: context.statementMovements
          .filter((e) => e.accountId === "household.bank")
          .map((e) => e.entryId),
      },
    },
  ];
}
export function retainExecutionMessage(
  state: State,
  preparations = executionPreparations(state),
  id = "execution-message",
  replyTo?: string,
) {
  const message: SecretaryMessage = {
    id,
    title: "Ready for your review",
    body: "Review these independent bookkeeping steps. The unknown statement line needs clarification.",
    needsReply: true,
    questions: [
      {
        id: "unknown-line",
        label: "What was the unknown statement payment?",
        type: "text",
        hint: "Identify the $5 payment before recording it.",
        options: [],
      },
    ],
    links: [],
    preparations,
    createdAt: executionAt,
    status: "unread",
    origin: {
      kind: "task",
      id: "execution-task",
      instructions: "Complete these synthetic bookkeeping tasks using the supplied records.",
      bookId: "household",
      matchText: "",
      ...(replyTo ? { replyTo } : {}),
    },
  };
  return applyCommand(state, {
    id: `retain-${id}`,
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: { kind: "secretary-message", value: message },
  });
}

import { parseMoney } from "./money.js";
import { applyCommand, voidFor, type Command, type State } from "./domain.js";
import { workspaceData, intakeSource } from "./workspace.js";
import { secretaryBudgetValue } from "./secretary-budgets.js";
import { secretarySettlementCommand } from "./secretary-settlements.js";
import {
  secretaryPreparationContext,
  secretaryPreparationId,
  secretaryPreparationTargets,
  checkSecretaryPreparationScope,
} from "./secretary-preparations.js";
import { revisionTarget } from "./document-transactions.js";
import { check } from "./validation.js";
import { secretaryRecordInScope } from "./secretary-record-scope.js";

/** Explicit human approval resolves immutable proposals from storage, never from model prose.
 * Ordinary commands retain the same operation IDs as individual forms across reload/retry.
 * No task or auto-permission grant calls this financial execution boundary. */
export function secretaryPreparationCommand(
  state: State,
  messageId: string,
  index: number,
  recordedAt: string,
): Command | undefined {
  const message = workspaceData(state).secretaryMessages.find((m) => m.id === messageId);
  const prepared = message?.preparations?.[index];
  check(message && prepared, "Choose a retained prepared item.");
  const operationId = secretaryPreparationId(messageId, index);
  if (state.operations.some((o) => o.id === operationId)) return;
  check(
    prepared.kind !== "statement-close",
    "Finish statement reconciliation in the Reconcile tool after checking its lines.",
  );
  const books = state.books
    .filter((b) => !message.origin.bookId || b.id === message.origin.bookId)
    .map((b) => b.id);
  if (prepared.kind === "statement-match" || prepared.kind === "statement-skip")
    check(
      (!!prepared.payload.date ||
        (!message.origin.recordScope?.from && !message.origin.recordScope?.to)) &&
        secretaryRecordInScope(
          message.origin.recordScope,
          "transactions",
          "",
          prepared.payload.date,
        ),
      "The prepared statement row is outside the original task scope.",
    );
  const targets = secretaryPreparationTargets(prepared, state);
  if (prepared.kind === "statement-match") {
    const entry = state.entries.find((e) => e.id === prepared.payload.entryId);
    check(
      entry &&
        books.includes(entry.bookId) &&
        secretaryRecordInScope(
          message.origin.recordScope,
          "transactions",
          entry.linkId,
          entry.date,
        ),
      "The prepared transaction is outside the original task scope.",
    );
  } else {
    for (const target of targets) {
      const entries = state.entries.filter((e) => e.linkId === target);
      check(
        entries.length &&
          entries.every((e) => books.includes(e.bookId)) &&
          secretaryRecordInScope(
            message.origin.recordScope,
            "transactions",
            target,
            entries[0]!.date,
          ),
        "The prepared transaction is outside the original task scope.",
      );
    }
  }
  const sources =
    prepared.kind === "receipt-link" || prepared.kind === "correction"
      ? [prepared.payload.itemId]
      : [];
  for (const source of sources) {
    const item = workspaceData(state).inbox.find((i) => i.id === source);
    check(
      item &&
        secretaryRecordInScope(
          message.origin.recordScope,
          "inbox",
          source,
          item.recordedAt.slice(0, 10),
        ),
      "The prepared source is outside the original task scope.",
    );
  }
  checkSecretaryPreparationScope(
    prepared,
    secretaryPreparationContext(state, books, targets, "", sources),
  );
  const base = { id: operationId, expectedRevision: state.revision };
  if (prepared.kind === "budget")
    return {
      ...base,
      type: "finance-change",
      payload: {
        kind: "category-budget",
        value: { ...secretaryBudgetValue(prepared, operationId) },
      },
    };
  if (prepared.kind === "reimbursement" || prepared.kind === "invoice-payment")
    return secretarySettlementCommand(prepared, operationId, state.revision);
  if (prepared.kind === "transfer") return { ...base, type: "transfer", payload: prepared.payload };
  if (prepared.kind === "refund") {
    const { bookId: _book, ...value } = prepared.payload;
    return {
      ...base,
      type: "finance-change",
      payload: { kind: "refund", value: { ...value, id: operationId } },
    };
  }
  if (prepared.kind === "recurring" || prepared.kind === "recurring-edit")
    return {
      ...base,
      type: "workspace-change",
      payload: {
        kind: "recurring",
        value: {
          ...prepared.payload,
          id: prepared.kind === "recurring-edit" ? prepared.targetId : operationId,
          status: prepared.kind === "recurring-edit" ? prepared.payload.status : "active",
        },
      },
    };
  if (prepared.kind === "paycheck") {
    const { bookId: _book, amount, ...value } = prepared.payload;
    return {
      ...base,
      type: "portfolio-change",
      payload: {
        kind: "paycheck",
        value: { ...value, id: operationId, net: amount, voided: false },
      },
    };
  }
  if (prepared.kind === "statement-match" || prepared.kind === "statement-skip")
    return {
      ...base,
      type: "import-review",
      payload: {
        batchId: prepared.payload.batchId,
        actions: [
          prepared.kind === "statement-match"
            ? {
                action: "match",
                rowIndex: prepared.payload.rowIndex,
                entryId: prepared.payload.entryId,
              }
            : {
                action: "skip",
                rowIndex: prepared.payload.rowIndex,
                reason: prepared.payload.reason,
              },
        ],
        recordedAt,
      },
    };
  const item = workspaceData(state).inbox.find((i) => i.id === prepared.payload.itemId)!;
  if (prepared.kind === "receipt-link")
    return {
      ...base,
      type: "workspace-change",
      payload: {
        kind: "intake",
        value: { ...item, transactionIds: [...item.transactionIds, prepared.payload.targetId] },
      },
    };
  const target = revisionTarget(state, prepared.payload.targetId)!;
  return {
    ...base,
    type: "document-entry",
    payload: {
      itemId: item.id,
      source: intakeSource(item),
      draftId: operationId,
      recordedAt,
      actor: "user",
      proposal: {
        draftId: operationId,
        kind: target.kind,
        bookId: target.bookId,
        personId: target.personId,
        payee: prepared.payload.payee,
        date: prepared.payload.date,
        amount: prepared.payload.amount,
        category: prepared.payload.category,
        memo: prepared.payload.memo,
        sourceItemId: item.id,
        documentIds: item.documents.map((d) => d.id),
        originalNotes: item.text,
        reviewedCandidates: [],
        revision: {
          targetId: target.id,
          expectedRecord: target.expectedRecord,
          reason: prepared.payload.reason,
        },
      },
    },
  };
}

export interface SecretaryExecutionResult {
  saved: number[];
  skipped: number[];
  blocked: { index: number; reason: string }[];
  stopped: boolean;
}
/** Independent invalid proposals wait; a failed/uncertain write stops further submissions.
 * A retry starts from fresh durable state and skips every already completed operation. */
export async function executeSecretaryPreparations(
  state: State,
  messageId: string,
  indices: number[],
  recordedAt: string,
  submit: (command: Command) => Promise<boolean>,
): Promise<SecretaryExecutionResult> {
  check(
    indices.length > 0 && indices.length <= 12 && new Set(indices).size === indices.length,
    "Choose distinct prepared items (at most twelve).",
  );
  const result: SecretaryExecutionResult = { saved: [], skipped: [], blocked: [], stopped: false };
  const approved = indices.map((index) => {
    try {
      return { index, command: secretaryPreparationCommand(state, messageId, index, recordedAt) };
    } catch (error) {
      result.blocked.push({
        index,
        reason: error instanceof Error ? error.message : "Review this item again.",
      });
      return { index, command: undefined, blocked: true };
    }
  });
  let current = state;
  for (const plan of approved) {
    const { index } = plan;
    if (plan.blocked) continue;
    let command = plan.command,
      next: State;
    try {
      if (!command) {
        result.skipped.push(index);
        continue;
      }
      command = { ...command, expectedRevision: current.revision };
      const message = workspaceData(current).secretaryMessages.find((m) => m.id === messageId)!;
      const proposal = message.preparations![index]!;
      const books = current.books
        .filter((b) => !message.origin.bookId || b.id === message.origin.bookId)
        .map((b) => b.id);
      // Source links are additive, including two approved links to the same document.
      // Only this batch's successful writes enter current; an external change conflicts
      // at the store revision boundary and stops the batch.
      if (command.type === "workspace-change" && command.payload.kind === "intake") {
        const value = command.payload.value;
        const item = workspaceData(current).inbox.find((i) => i.id === value.id);
        check(item, "The receipt source is unavailable.");
        if (proposal.kind === "receipt-link") {
          check(
            !voidFor(current, proposal.payload.targetId),
            "The linked transaction is no longer active.",
          );
          check(
            !item.transactionIds.includes(proposal.payload.targetId),
            "This receipt is already linked to that transaction.",
          );
        }
        command = {
          ...command,
          payload: {
            kind: "intake",
            value: {
              ...item,
              transactionIds: [
                ...new Set([...item.transactionIds, ...command.payload.value.transactionIds]),
              ],
            },
          },
        };
      }
      if (command.type === "workspace-change" && command.payload.kind === "recurring") {
        const value = command.payload.value;
        check(
          !workspaceData(current).recurring.some(
            (r) =>
              r.id !== value.id &&
              r.bookId === value.bookId &&
              r.payee === value.payee &&
              r.accountId === value.accountId &&
              r.frequency === value.frequency &&
              r.nextDate === value.nextDate &&
              parseMoney(r.amount) === parseMoney(value.amount) &&
              r.status !== "cancelled",
          ),
          "A matching recurring schedule already exists. Inspect it before adding another.",
        );
      }
      if (
        proposal.kind === "paycheck" ||
        proposal.kind === "recurring-edit" ||
        proposal.kind === "budget" ||
        proposal.kind === "refund" ||
        proposal.kind === "reimbursement" ||
        proposal.kind === "invoice-payment"
      )
        checkSecretaryPreparationScope(
          proposal,
          secretaryPreparationContext(
            current,
            books,
            secretaryPreparationTargets(proposal, current),
          ),
        );
      next = applyCommand(current, command);
    } catch (error) {
      result.blocked.push({
        index,
        reason: error instanceof Error ? error.message : "Review this item again.",
      });
      continue;
    }
    try {
      if (!(await submit(command))) {
        result.stopped = true;
        break;
      }
    } catch {
      result.stopped = true;
      break;
    }
    current = next;
    result.saved.push(index);
  }
  return result;
}

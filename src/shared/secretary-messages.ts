import {
  SECRETARY_PREPARATIONS_SCHEMA,
  MAX_SECRETARY_PREPARATIONS,
} from "./secretary-preparation-schema.js";
import {
  checkSecretaryPreparationScope,
  validateSecretaryPreparation,
  type SecretaryPreparation,
  type SecretaryPreparationContext,
} from "./secretary-preparations.js";
import { secretarySettlementTargets } from "./secretary-settlements.js";
import { SECRETARY_WORKFLOW_HELP } from "./secretary-workflow-help.js";
import type { State } from "./domain.js";
import {
  validateSecretaryRecordScope,
  type SecretaryRecordScope,
} from "./secretary-record-scope.js";
import { canonical, check, id, object, text, timestamp } from "./validation.js";
import {
  validateSecretaryQuestions,
  SECRETARY_QUESTIONS_SCHEMA,
  type SecretaryQuestion,
} from "./secretary-questions.js";

export const SECRETARY_HELP_TOOLS = [
  "overview",
  "inbox",
  "income",
  "expense",
  "accounts",
  "configuration",
  "budgets",
  "transfer",
  "refunds",
  "recurring",
  "receivables",
  "reconcile",
  "employment",
  "monthly-review",
  "taxes",
  "imports",
  "ownership",
  "shared",
  "wealth",
] as const;
export interface SecretaryMessageLink {
  kind: "inbox" | "transaction" | "tool";
  targetId: string;
}
export interface SecretaryMessageDraft {
  title: string;
  body: string;
  needsReply: boolean;
  links: SecretaryMessageLink[];
  preparations?: SecretaryPreparation[];
  questions?: SecretaryQuestion[];
}
export interface SecretaryMessage extends SecretaryMessageDraft {
  id: string;
  createdAt: string;
  status: "unread" | "read" | "done";
  origin: {
    kind: "task" | "inbox";
    id: string;
    instructions: string;
    bookId: string;
    matchText: string;
    recordScope?: SecretaryRecordScope;
    queueId?: string;
    itemId?: string;
    replyTo?: string;
  };
}
export function validateSecretaryMessageDraft(value: unknown): SecretaryMessageDraft {
  const v = object(value);
  check(typeof v.needsReply === "boolean", "Choose whether this message needs a reply.");
  check(Array.isArray(v.links) && v.links.length <= 3, "Use at most three message links.");
  const links = v.links.map((raw) => {
    const link = object(raw);
    check(
      ["inbox", "transaction", "tool"].includes(String(link.kind)),
      "Choose a supported message link.",
    );
    const targetId = id(link.targetId);
    check(
      link.kind !== "tool" ||
        SECRETARY_HELP_TOOLS.includes(targetId as (typeof SECRETARY_HELP_TOOLS)[number]),
      "Choose an available Secretary help tool.",
    );
    return { kind: link.kind as SecretaryMessageLink["kind"], targetId };
  });
  check(
    new Set(links.map((l) => `${l.kind}:${l.targetId}`)).size === links.length,
    "Use distinct message links.",
  );
  let preparations: SecretaryPreparation[] | undefined;
  const questions = v.questions === undefined ? undefined : validateSecretaryQuestions(v.questions);
  check(!questions?.length || v.needsReply, "Questions require a message that needs a reply.");
  if (v.preparations !== undefined) {
    check(
      Array.isArray(v.preparations) && v.preparations.length <= MAX_SECRETARY_PREPARATIONS,
      `Prepare at most ${MAX_SECRETARY_PREPARATIONS} items per message.`,
    );
    preparations = v.preparations.map(validateSecretaryPreparation);
    check(canonical(preparations) === canonical(v.preparations), "Use normalized prepared items.");
  }
  return {
    ...(preparations ? { preparations } : {}),
    ...(questions ? { questions } : {}),
    title: text(v.title, "Message title", 140),
    body: text(v.body, "Secretary message", 4000),
    needsReply: v.needsReply,
    links,
  };
}
export function checkMessageLinkScope(
  message: SecretaryMessageDraft,
  scope: {
    inbox: { id: string }[];
    transactions: { id: string }[];
    preparation?: SecretaryPreparationContext;
  },
) {
  for (const prepared of message.preparations ?? []) {
    check(scope.preparation, "Prepared items are unavailable in this task.");
    checkSecretaryPreparationScope(prepared, scope.preparation);
    if (prepared.kind === "reimbursement" || prepared.kind === "invoice-payment")
      check(
        secretarySettlementTargets(prepared).every((id) =>
          scope.transactions.some((t) => t.id === id),
        ),
        "The settlement uses a transaction outside this task's scope.",
      );
    if (prepared.kind === "receipt-link" || prepared.kind === "correction")
      check(
        scope.inbox.some((i) => i.id === prepared.payload.itemId) &&
          scope.transactions.some((t) => t.id === prepared.payload.targetId),
        "The transaction or receipt source is outside this task scope.",
      );
    if (prepared.kind === "paycheck" && prepared.payload.transactionId)
      check(
        scope.transactions.some((t) => t.id === prepared.payload.transactionId),
        "The salary receipt is outside this task scope.",
      );
    if (prepared.kind === "refund")
      check(
        scope.transactions.some((t) => t.id === prepared.payload.targetId),
        "The original return transaction is outside this task's scope.",
      );
  }
  for (const link of message.links)
    check(
      link.kind === "tool" ||
        scope[link.kind === "inbox" ? "inbox" : "transactions"].some(
          (record) => record.id === link.targetId,
        ),
      "The message links to a record outside this task's scope.",
    );
}
// Optional presentation feedback must not invalidate a separately checked financial plan.
export function readSecretaryMessage(
  value: unknown,
  scope?: Parameters<typeof checkMessageLinkScope>[1],
): { message?: SecretaryMessageDraft; feedbackWarning?: string } {
  if (value == null) return {};
  try {
    const raw = object(value);
    const { preparations: _prepared, questions: _questions, ...plain } = raw;
    const message = validateSecretaryMessageDraft(plain);
    if (scope) checkMessageLinkScope(message, scope);
    const warnings: string[] = [];
    try {
      check(
        raw.preparations === undefined ||
          (Array.isArray(raw.preparations) &&
            raw.preparations.length <= MAX_SECRETARY_PREPARATIONS),
        "Prepare at most twelve items.",
      );
      if (Array.isArray(raw.preparations)) {
        const valid: SecretaryPreparation[] = [];
        let omitted = 0;
        for (const prepared of raw.preparations) {
          try {
            const complete = validateSecretaryMessageDraft({ ...plain, preparations: [prepared] });
            if (scope) checkMessageLinkScope(complete, scope);
            valid.push(complete.preparations![0]!);
          } catch {
            omitted++;
          }
        }
        if (valid.length || !omitted) message.preparations = valid;
        if (omitted)
          warnings.push(
            `Some prepared forms were omitted (${omitted} ${omitted === 1 ? "item" : "items"}) because the details or scope were invalid. Independently valid forms are retained; ask for refreshed details for the remaining work.`,
          );
      }
    } catch {
      warnings.push(
        "The prepared forms were omitted because their details or scope were invalid. The message and recorded result are retained; ask the Secretary to clarify the missing details.",
      );
    }
    try {
      const complete = validateSecretaryMessageDraft({ ...plain, questions: raw.questions });
      if (complete.questions) message.questions = complete.questions;
    } catch {
      warnings.push(
        "The answer fields were omitted because the questions were invalid. You can still reply using follow-up instructions.",
      );
    }
    return { message, ...(warnings.length ? { feedbackWarning: warnings.join(" ") } : {}) };
  } catch {
    return {
      feedbackWarning:
        "The agent's optional message was omitted because its content or links were invalid. The recorded result is shown separately.",
    };
  }
}
export function validateSecretaryMessage(
  value: unknown,
  previous: SecretaryMessage | undefined,
  state: State,
  messageIds: string[],
) {
  const v = object(value);
  id(v.id);
  timestamp(v.createdAt);
  validateSecretaryMessageDraft(v);
  check(
    ["unread", "read", "done"].includes(String(v.status)),
    "Choose a supported message status.",
  );
  const origin = object(v.origin);
  check(origin.kind === "task" || origin.kind === "inbox", "Choose a message source.");
  id(origin.id);
  text(origin.instructions, "Original instructions", 10000, true);
  text(origin.matchText, "Original match filter", 200, true);
  if (origin.recordScope !== undefined)
    check(
      canonical(validateSecretaryRecordScope(origin.recordScope)) === canonical(origin.recordScope),
      "Use a normalized original record scope.",
    );
  check(
    origin.bookId === "" || state.books.some((b) => b.id === origin.bookId),
    "Choose a source book.",
  );
  if (origin.itemId !== undefined) id(origin.itemId);
  if (origin.queueId !== undefined) id(origin.queueId);
  if (origin.replyTo !== undefined)
    check(
      messageIds.includes(id(origin.replyTo)) && origin.replyTo !== v.id,
      "Choose a retained message to follow up.",
    );
  if (previous) {
    const { status: _before, ...before } = previous,
      { status: _after, ...after } = v;
    check(
      canonical(before) === canonical(after),
      "Secretary messages retain their original content and source. Only their status can change.",
    );
  } else check(v.status === "unread", "New Secretary messages start unread.");
}
export const SECRETARY_MESSAGE_SCHEMA = {
  anyOf: [
    { type: "null" },
    {
      type: "object",
      additionalProperties: false,
      required: ["title", "body", "needsReply", "links", "preparations", "questions"],
      properties: {
        questions: SECRETARY_QUESTIONS_SCHEMA,
        preparations: SECRETARY_PREPARATIONS_SCHEMA,
        title: { type: "string" },
        body: { type: "string" },
        needsReply: { type: "boolean" },
        links: {
          type: "array",
          maxItems: 3,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["kind", "targetId"],
            properties: {
              kind: { type: "string", enum: ["inbox", "transaction", "tool"] },
              targetId: { type: "string" },
            },
          },
        },
      },
    },
  ],
};
export const SECRETARY_MESSAGE_PROMPT = `You may leave one concise message for the user in message (or null). Explain what you completed, what remains, and a specific next step or question. needsReply is true only when the user needs to supply information or decide something. When specific details are missing, add up to six questions with distinct stable IDs, concise labels, type text/date/amount/choice, a short hint, and options [] except for choice (2–6 choices). Ask for facts separately so the user can answer dates, amounts or decisions in dedicated fields. Do not preselect, infer or invent an answer. Use questions [] when no reply is needed. Questions never grant permission or execute an action. Messages are plain text, never commands, grants, external links or claims that an unsupported action was done. You may link up to three existing inbox/transaction IDs from the supplied scope or a tool with one of these targetIds: ${SECRETARY_HELP_TOOLS.join(", ")}. Use a help-tool link and concrete instructions when the requested workflow is unsupported. New expense/income lists can be captured with Give a task → Enter transactions or a new inbox item; a review-only task cannot post them. Never invent target IDs, amounts, eligibility or missing facts. The application retains messages separately from expiring reports. When CONTEXT.preparation is supplied, you may also prepare up to twelve supported bookkeeping forms, including transfer, refund, reimbursement, invoice-payment, recurring-payment forms and monthly category budgets, in message.preparations. These are human-reviewed drafts, NEVER executed by this task, even with auto approval. The user can review complete details and approve a selected batch once; the application saves independent eligible items, retains blocked items and skips completed operations on retry. Conversation messages, questions, proposals and audited results survive restarts; continue the selected task with fresh facts instead of duplicating completed work. Additional supported forms are paycheck, receipt-link, correction, statement-match, statement-skip and statement-close. Paycheck amount is net pay in decimal USD; gross must equal withholding + other deductions + employee plan contributions + net. Employer contributions are separate. Use admitted employment/benefit IDs and optional matching salaryReceipts only; no bank deposit is added. Inspect existing paychecks to avoid duplicates. Receipt-link adds an admitted source containing documents to an existing admitted transaction in the same book, preserving every existing source link. Copy transaction version and source version from correctionTargets/sources into expectedVersion/expectedSourceVersion. Receipt links retain the original date and amount. Correction also requires these versions and source/target IDs, full proposed payee/date/amount/category/memo and an explicit reason. Preserve unchanged fields and use corrections for recording mistakes, never actual refunds. Corrections atomically void and replace with original account route, fees, ownership split and receipts retained; reconciled or linked records may block them. The user sees before/after details. Do not invent a correction source; ask to add the relevant evidence or instruction to the inbox if absent. Statement match/skip/close amounts are signed decimal USD; statementRows.amount and statementMovements.cents are exact cents. Rejected statement rows have an empty context amount because their amount is unavailable, never a known zero. For statement-skip copy the admitted row date (possibly empty), use amount empty for a rejected row or convert its exact cents to decimal USD, and provide the established reason for excluding it. Skips require human review and preserve the original import; they never void or delete a transaction. Ask rather than propose skipping an unexplained or ambiguous movement. Statement-close proposals can explain a difference and suggest missing entries, but only the user finishes reconciliation in its normal tool. Use only IDs, categories and account routes from CONTEXT.preparation. Transfers support same-book bank transfers, bank-to-card payments, and household/business owner funding or withdrawal. Owner movements require both books in CONTEXT.preparation (All books); they do not settle purchase reimbursements. Refunds return a specific admitted expense or income from CONTEXT.preparation.returns, follow its original allocation, and cannot exceed its remaining amount; copy its version to expectedVersion. Do not substitute a refund for correcting a recording mistake. Reimbursements settle an admitted outstanding item in CONTEXT.preparation.reimbursements; copy its type, targetId, originalId, bookId and version, and use its fromBookId/toBookId route. All affected books must be in scope. Purchase reimbursements use original expense notes (memo must be empty); shared and refund-share repayments allow a memo. A refund-share needs both its refund and original expense admitted. Do not use owner funding or a second expense to settle a reimbursement. Invoice-payment forms ONLY allocate an already recorded admitted receipt in CONTEXT.preparation.receipts to an existing open invoice in CONTEXT.preparation.invoices from the same business. Copy invoice version to expectedVersion and receipt version to expectedReceiptVersion, and specify an established amount within both balances. Linking never creates income or another bank deposit; ask for missing information and help record missing income first. Recurring forms plan a new active bill or expected income, not a payment. To change an existing schedule use recurring-edit with its targetId and expectedVersion copied from CONTEXT.preparation.recurring, full proposed fields and active/paused/cancelled status. Preserve unchanged values, never move an existing schedule to another book, and describe the changes. Check existing schedules for duplicates and ask instead of creating a second schedule. Budget forms create or update a monthly category plan, never a payment. Use targetId and expectedVersion from CONTEXT.preparation.budgets to update an existing budget; both fields are empty only for a new budget. Check for an existing active budget for that book/category before creating one. Preserve unchanged fields, never move an existing budget to a different book, and establish amount, startMonth, rollover (none/positive/signed), archived status and notes from the user. Zero is a valid monthly budget. Rollover must be an explicit choice, not guessed. A recurring amount is per occurrence, never an estimated monthly average. Dates, amounts, frequency and account choice must be explicitly established by the user's instructions or admitted source; never guess missing financial details. Empty personId is allowed if no person is specified. Ask for missing details in the message with needsReply true. Omit incomplete forms and ask for their missing facts while retaining other independently complete supported forms. Use preparations [] when no complete supported form is available, for tax reviews, or when CONTEXT.preparation is absent. Make clear that a prepared form still needs review and saving; do not claim it was recorded. ${SECRETARY_WORKFLOW_HELP}`;

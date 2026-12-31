import type { State } from "./domain.js";
import type { Paycheck } from "./portfolio.js";
import type { CategoryBudget } from "./planning-finance.js";
import type { Refund } from "./returns-finance.js";
import type { RecurringPayment } from "./workspace.js";
import { FREQUENCIES, TRANSFER_TYPES, type TransferType } from "./constants.js";
import { parseMoney, parseSignedMoney } from "./money.js";
import { MAX_SECRETARY_PREPARATIONS } from "./secretary-preparation-schema.js";
import { validateSecretaryQuestions, type SecretaryQuestion } from "./secretary-questions.js";
import {
  validateSecretaryRecordScope,
  type SecretaryRecordScope,
} from "./secretary-record-scope.js";
import { canonical, check, id, integer, object, text, timestamp, validDate } from "./validation.js";

export type SecretaryBookkeeping =
  | {
      kind: "paycheck";
      title: string;
      payload: Omit<Paycheck, "id" | "voided" | "net"> & { bookId: string; amount: string };
    }
  | {
      kind: "receipt-link";
      title: string;
      expectedVersion: string;
      expectedSourceVersion: string;
      payload: { bookId: string; date: string; amount: string; itemId: string; targetId: string };
    }
  | {
      kind: "correction";
      title: string;
      expectedVersion: string;
      expectedSourceVersion: string;
      payload: {
        bookId: string;
        date: string;
        amount: string;
        itemId: string;
        targetId: string;
        payee: string;
        category: string;
        memo: string;
        reason: string;
      };
    }
  | {
      kind: "statement-match";
      title: string;
      expectedVersion: string;
      payload: {
        bookId: string;
        date: string;
        amount: string;
        accountId: string;
        batchId: string;
        rowIndex: number;
        entryId: string;
      };
    }
  | {
      kind: "statement-skip";
      title: string;
      expectedVersion: string;
      payload: {
        bookId: string;
        date: string;
        amount: string;
        accountId: string;
        batchId: string;
        rowIndex: number;
        reason: string;
      };
    }
  | {
      kind: "statement-close";
      title: string;
      expectedVersion: string;
      payload: {
        bookId: string;
        date: string;
        amount: string;
        accountId: string;
        entryIds: string[];
      };
    };

export interface SecretaryBudget {
  kind: "budget";
  title: string;
  /** Empty for a new budget; edits always identify the existing definition and audit version. */
  targetId: string;
  expectedVersion: string;
  payload: Omit<CategoryBudget, "id" | "monthlyCents"> & { amount: string };
}

export type SecretarySettlement =
  | {
      kind: "reimbursement";
      title: string;
      expectedVersion: string;
      payload: {
        bookId: string;
        type: "purchase" | "shared" | "refund-share";
        targetId: string;
        originalId: string;
        date: string;
        amount: string;
        fromAccountId: string;
        toAccountId: string;
        memo: string;
      };
    }
  | {
      kind: "invoice-payment";
      title: string;
      expectedVersion: string;
      expectedReceiptVersion: string;
      payload: { bookId: string; invoiceId: string; transactionId: string; amount: string };
    };

export type SecretaryPreparation =
  | SecretaryBookkeeping
  | SecretaryBudget
  | SecretarySettlement
  | {
      kind: "transfer";
      title: string;
      payload: {
        bookId: string;
        type: TransferType;
        date: string;
        amount: string;
        memo: string;
        fromAccountId: string;
        toAccountId: string;
      };
    }
  | { kind: "recurring"; title: string; payload: Omit<RecurringPayment, "id" | "status"> }
  | {
      kind: "recurring-edit";
      title: string;
      targetId: string;
      expectedVersion: string;
      payload: Omit<RecurringPayment, "id">;
    }
  | {
      kind: "refund";
      title: string;
      expectedVersion: string;
      payload: Omit<Refund, "id"> & { bookId: string };
    };

export const MAX_SECRETARY_LINKS = 3;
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

export function isSecretaryBookkeeping(kind: string) {
  return [
    "paycheck",
    "receipt-link",
    "correction",
    "statement-match",
    "statement-skip",
    "statement-close",
  ].includes(kind);
}

export function validateSecretaryBookkeeping(value: unknown): SecretaryBookkeeping {
  const v = object(value),
    p = object(v.payload),
    title = text(v.title, "Prepared item title", 140),
    bookId = id(p.bookId),
    date = v.kind === "statement-skip" && p.date === "" ? "" : validDate(p.date),
    amount = text(p.amount, "Amount", 30, v.kind === "statement-skip");
  if (v.kind === "paycheck") {
    check(bookId === "household", "Paychecks belong to the household.");
    const gross = text(p.gross, "Gross pay", 30),
      withholding = text(p.withholding, "Withholding", 30),
      deductions = text(p.deductions, "Deductions", 30);
    check(
      Array.isArray(p.contributions) && p.contributions.length <= 100,
      "Use at most 100 paycheck contributions.",
    );
    const contributions = p.contributions.map((raw) => {
      const c = object(raw);
      const employee = text(c.employee, "Employee contribution", 30),
        employer = text(c.employer, "Employer contribution", 30);
      parseMoney(employee);
      parseMoney(employer);
      return { benefitId: id(c.benefitId), employee, employer };
    });
    check(
      new Set(contributions.map((c) => c.benefitId)).size === contributions.length,
      "Use distinct benefit plans.",
    );
    check(
      parseMoney(gross) > 0n &&
        parseMoney(gross) ===
          parseMoney(withholding) +
            parseMoney(deductions) +
            parseMoney(amount) +
            contributions.reduce((n, c) => n + parseMoney(c.employee), 0n),
      "Gross pay must equal withholding, deductions, employee contributions and net pay.",
    );
    return {
      kind: "paycheck",
      title,
      payload: {
        bookId,
        date,
        amount,
        gross,
        withholding,
        deductions,
        employmentId: id(p.employmentId),
        transactionId: p.transactionId === "" ? "" : id(p.transactionId),
        notes: text(p.notes, "Paycheck notes", 2000, true),
        contributions,
      },
    };
  }
  const expectedVersion = id(v.expectedVersion);
  if (v.kind === "statement-skip") {
    if (amount !== "") parseSignedMoney(amount);
    return {
      kind: "statement-skip",
      title,
      expectedVersion,
      payload: {
        bookId,
        date,
        amount,
        accountId: id(p.accountId),
        batchId: id(p.batchId),
        rowIndex: integer(p.rowIndex, 1, 500),
        reason: text(p.reason, "Skip reason", 500),
      },
    };
  }
  if (v.kind === "statement-match") {
    parseSignedMoney(amount);
    return {
      kind: "statement-match",
      title,
      expectedVersion,
      payload: {
        bookId,
        date,
        amount,
        accountId: id(p.accountId),
        batchId: id(p.batchId),
        rowIndex: integer(p.rowIndex, 1, 500),
        entryId: id(p.entryId),
      },
    };
  }
  if (v.kind === "statement-close") {
    parseSignedMoney(amount);
    check(
      Array.isArray(p.entryIds) &&
        p.entryIds.length <= 200 &&
        new Set(p.entryIds).size === p.entryIds.length,
      "Choose at most 200 distinct statement entries.",
    );
    return {
      kind: "statement-close",
      title,
      expectedVersion,
      payload: { bookId, date, amount, accountId: id(p.accountId), entryIds: p.entryIds.map(id) },
    };
  }
  check(parseMoney(amount) > 0n, "Use a positive transaction amount.");
  const expectedSourceVersion = id(v.expectedSourceVersion),
    base = { bookId, date, amount, itemId: id(p.itemId), targetId: id(p.targetId) };
  if (v.kind === "receipt-link")
    return { kind: "receipt-link", title, expectedVersion, expectedSourceVersion, payload: base };
  check(v.kind === "correction", "Choose a supported bookkeeping form.");
  return {
    kind: "correction",
    title,
    expectedVersion,
    expectedSourceVersion,
    payload: {
      ...base,
      payee: text(p.payee, "Payee / payer"),
      category: text(p.category, "Category", 100),
      memo: text(p.memo, "Memo", 500, true),
      reason: text(p.reason, "Correction reason", 450),
    },
  };
}

function validatePlanningMonth(v: unknown): string {
  const s = text(v, "Month", 7);
  check(
    /^\d{4}-(0[1-9]|1[0-2])$/.test(s) && s >= "1900-01" && s <= "9999-12",
    "Use a month from 1900 onward.",
  );
  return s;
}

export function validateSecretaryBudget(value: unknown): SecretaryBudget {
  const v = object(value),
    p = object(v.payload);
  check(v.kind === "budget", "Choose a budget form.");
  const targetId = v.targetId === "" ? "" : id(v.targetId);
  const expectedVersion = v.expectedVersion === "" ? "" : id(v.expectedVersion);
  check(!!targetId === !!expectedVersion, "An existing budget needs its current audit version.");
  const amount = text(p.amount, "Monthly budget", 30);
  check(parseMoney(amount) >= 0n, "Enter a nonnegative monthly budget.");
  const startMonth = validatePlanningMonth(p.startMonth);
  check(["none", "positive", "signed"].includes(String(p.rollover)), "Choose a rollover policy.");
  check(typeof p.archived === "boolean", "Choose whether this budget is archived.");
  return {
    kind: "budget",
    title: text(v.title, "Prepared item title", 140),
    targetId,
    expectedVersion,
    payload: {
      bookId: id(p.bookId),
      category: text(p.category, "Expense category"),
      amount,
      startMonth,
      rollover: p.rollover as CategoryBudget["rollover"],
      archived: p.archived,
      notes: text(p.notes, "Budget notes", 1000, true),
    },
  };
}

export function validateSecretarySettlement(value: unknown): SecretarySettlement {
  const v = object(value),
    p = object(v.payload),
    title = text(v.title, "Prepared item title", 140),
    expectedVersion = id(v.expectedVersion),
    bookId = id(p.bookId),
    amount = text(p.amount, "Amount", 30);
  check(parseMoney(amount) > 0n, "Enter a positive prepared amount.");
  if (v.kind === "invoice-payment")
    return {
      kind: "invoice-payment",
      title,
      expectedVersion,
      expectedReceiptVersion: id(v.expectedReceiptVersion),
      payload: { bookId, invoiceId: id(p.invoiceId), transactionId: id(p.transactionId), amount },
    };
  check(v.kind === "reimbursement", "Choose a supported settlement form.");
  check(
    ["purchase", "shared", "refund-share"].includes(String(p.type)),
    "Choose a supported reimbursement type.",
  );
  const fromAccountId = id(p.fromAccountId),
    toAccountId = id(p.toAccountId);
  check(fromAccountId !== toAccountId, "Choose two different payment accounts.");
  check(
    p.type !== "purchase" || p.memo === "",
    "Purchase reimbursements use the original expense notes; leave memo empty.",
  );
  return {
    kind: "reimbursement",
    title,
    expectedVersion,
    payload: {
      bookId,
      amount,
      type: p.type as "purchase" | "shared" | "refund-share",
      targetId: id(p.targetId),
      originalId: id(p.originalId),
      date: validDate(p.date),
      fromAccountId,
      toAccountId,
      memo: text(p.memo, "Reimbursement note", 200, true),
    },
  };
}

export function validateSecretaryPreparation(value: unknown): SecretaryPreparation {
  const v = object(value),
    p = object(v.payload);
  if (isSecretaryBookkeeping(String(v.kind))) return validateSecretaryBookkeeping(value);
  if (v.kind === "budget") return validateSecretaryBudget(value);
  if (v.kind === "reimbursement" || v.kind === "invoice-payment")
    return validateSecretarySettlement(value);
  const title = text(v.title, "Prepared item title", 140);
  const bookId = id(p.bookId),
    amount = text(p.amount, "Amount", 30);
  check(parseMoney(amount) > 0n, "Enter a positive prepared amount.");
  if (v.kind === "transfer") {
    check(TRANSFER_TYPES.includes(p.type as TransferType), "Choose a supported transfer type.");
    const fromAccountId = id(p.fromAccountId),
      toAccountId = id(p.toAccountId);
    check(fromAccountId !== toAccountId, "Choose two different accounts.");
    return {
      kind: "transfer",
      title,
      payload: {
        bookId,
        amount,
        type: p.type as TransferType,
        date: validDate(p.date),
        memo: text(p.memo, "Transfer memo", 500, true),
        fromAccountId,
        toAccountId,
      },
    };
  }
  if (v.kind === "refund")
    return {
      kind: "refund",
      title,
      expectedVersion: id(v.expectedVersion),
      payload: {
        bookId,
        amount,
        targetId: id(p.targetId),
        date: validDate(p.date),
        accountId: id(p.accountId),
        reason: text(p.reason, "Return or chargeback reason", 500),
      },
    };
  check(v.kind === "recurring" || v.kind === "recurring-edit", "Choose a supported prepared item.");
  if (v.kind === "recurring-edit")
    check(
      ["active", "paused", "cancelled"].includes(String(p.status)),
      "Choose a recurring status.",
    );
  check(
    FREQUENCIES.includes(p.frequency as RecurringPayment["frequency"]),
    "Choose a payment frequency.",
  );
  check(
    ["subscription", "insurance", "utilities", "income", "other"].includes(String(p.kind)),
    "Choose a recurring item type.",
  );
  const payload = {
    bookId,
    amount,
    personId: p.personId === "" ? "" : id(p.personId),
    name: text(p.name, "Payment name"),
    payee: text(p.payee, "Payee / payer"),
    frequency: p.frequency as RecurringPayment["frequency"],
    nextDate: validDate(p.nextDate),
    category: text(p.category, "Category", 100),
    accountId: id(p.accountId),
    kind: p.kind as RecurringPayment["kind"],
    notes: text(p.notes, "Notes", 4000, true),
  };
  return v.kind === "recurring-edit"
    ? {
        kind: "recurring-edit",
        title,
        targetId: id(v.targetId),
        expectedVersion: id(v.expectedVersion),
        payload: { ...payload, status: p.status as RecurringPayment["status"] },
      }
    : { kind: "recurring", title, payload };
}

export function validateSecretaryMessageDraft(value: unknown): SecretaryMessageDraft {
  const v = object(value);
  check(typeof v.needsReply === "boolean", "Choose whether this message needs a reply.");
  check(
    Array.isArray(v.links) && v.links.length <= MAX_SECRETARY_LINKS,
    "Use at most three message links.",
  );
  const links = v.links.map((raw) => {
    const link = object(raw);
    check(
      link.kind === "inbox" || link.kind === "transaction" || link.kind === "tool",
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

export function validateSecretaryMessage(
  value: unknown,
  previous: SecretaryMessage | undefined,
  state: State,
  messageIds: string[] | ReadonlySet<string>,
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
  if (origin.replyTo !== undefined) {
    const replyId = id(origin.replyTo);
    const known = Array.isArray(messageIds)
      ? messageIds.includes(replyId)
      : messageIds.has(replyId);
    check(known && origin.replyTo !== v.id, "Choose a retained message to follow up.");
  }
  if (previous) {
    const { status: _before, ...before } = previous,
      { status: _after, ...after } = v;
    check(
      canonical(before) === canonical(after),
      "Secretary messages retain their original content and source. Only their status can change.",
    );
  } else check(v.status === "unread", "New Secretary messages start unread.");
}

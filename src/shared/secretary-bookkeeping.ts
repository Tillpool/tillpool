import type { State } from "./domain.js";
import { revisionTargets, type RevisionTarget } from "./document-transactions.js";
import { portfolioData, type Paycheck } from "./portfolio.js";
import { candidateEntries, rowStatus } from "./imports.js";
import { paymentMovement } from "./accounts.js";
import { statementEntries, statementStart } from "./reconciliation.js";
import { decimal, parseMoney, parseSignedMoney } from "./money.js";
import { canonical, check, id, integer, object, text, validDate } from "./validation.js";
import { workspaceData, type IntakeItem, type Employment, type Benefit } from "./workspace.js";
import { secretaryRecordInScope, type SecretaryRecordScope } from "./secretary-record-scope.js";
import { sha256 } from "@noble/hashes/sha2.js";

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

export function bookkeepingVersion(value: unknown) {
  return `bookkeeping:${Array.from(sha256(new TextEncoder().encode(canonical(value))), (b) => b.toString(16).padStart(2, "0")).join("")}`;
}
export interface SecretaryBookkeepingContext {
  correctionTargets: (Omit<RevisionTarget, "expectedRecord"> & { version: string })[];
  sources: {
    id: string;
    title: string;
    bookId: string;
    personId: string;
    version: string;
    transactionIds: string[];
    documentCount: number;
  }[];
  employments: Employment[];
  benefits: Benefit[];
  paychecks: Pick<Paycheck, "id" | "employmentId" | "date" | "net" | "transactionId" | "voided">[];
  salaryReceipts: { id: string; date: string; personId: string; amount: string }[];
  statementRows: {
    batchId: string;
    accountId: string;
    rowIndex: number;
    date: string;
    amount: string;
    description: string;
    sourceId: string;
    error: string;
    status: string;
    candidates: { entryId: string; transactionId: string }[];
    version: string;
  }[];
  statementAccounts: { accountId: string; from: string; startingCents: string; version: string }[];
  statementMovements: {
    accountId: string;
    entryId: string;
    transactionId: string;
    date: string;
    cents: string;
  }[];
}

export function statementVersion(state: State, accountId: string) {
  // No private ledger content leaves this digest; any account movement or completed/reopened
  // statement invalidates the proposal, even if a later correction restores the balance.
  return bookkeepingVersion({
    account: state.accounts.find((a) => a.id === accountId),
    entries: state.entries.filter((e) => e.postings.some((p) => p.accountId === accountId)),
    reconciliations: state.reconciliations.filter((r) => r.accountId === accountId),
    reopens: state.reconciliationReopens.filter((r) =>
      state.reconciliations.some((s) => s.id === r.reconciliationId && s.accountId === accountId),
    ),
  });
}
export function sourceVersion(item: IntakeItem) {
  return bookkeepingVersion({
    ...item,
    documents: item.documents.map(({ location: _location, ...doc }) => doc),
  });
}
export function statementRowVersion(state: State, batchId: string, rowIndex: number) {
  const batch = state.imports.find((b) => b.id === batchId),
    row = batch?.rows.find((r) => r.index === rowIndex);
  return bookkeepingVersion({
    batch,
    rowIndex,
    // Independent row reviews must not invalidate unfinished work after a partial batch.
    // Own review/reopen history and duplicate-source status remain versioned. Current
    // candidate checks separately reject entries claimed by any other imported row.
    resolutions: state.importResolutions
      .filter((r) => r.batchId === batchId && r.actions.some((a) => a.rowIndex === rowIndex))
      .map((r) => ({ id: r.id, actions: r.actions.filter((a) => a.rowIndex === rowIndex) })),
    status: batch && row ? rowStatus(state, batch, row) : undefined,
    account: statementVersion(state, batch?.accountId ?? ""),
  });
}

export function secretaryBookkeepingContext(
  state: State,
  bookIds: string[],
  transactionIds: string[],
  inboxIds: string[],
  matchText: string,
  scope?: SecretaryRecordScope,
): SecretaryBookkeepingContext {
  const data = workspaceData(state),
    portfolio = portfolioData(state);
  const household = bookIds.includes("household");
  const targets = revisionTargets(state).filter(
    (t) =>
      transactionIds.includes(t.id) &&
      bookIds.includes(t.bookId) &&
      state.entries.filter((e) => e.linkId === t.id).every((e) => bookIds.includes(e.bookId)),
  );
  const accounts = state.accounts.filter((a) => a.paymentType && bookIds.includes(a.bookId));
  const query = matchText.trim().toLocaleLowerCase();
  return {
    correctionTargets: targets.map(({ expectedRecord, ...t }) => ({
      ...t,
      version: bookkeepingVersion(expectedRecord),
    })),
    sources: data.inbox
      .filter(
        (i) => inboxIds.includes(i.id) && i.status !== "trashed" && bookIds.includes(i.bookId),
      )
      .map((i) => ({
        id: i.id,
        title: i.title,
        bookId: i.bookId,
        personId: i.personId,
        version: sourceVersion(i),
        transactionIds: i.transactionIds.filter((id) => transactionIds.includes(id)),
        documentCount: i.documents.length,
      })),
    employments: household ? data.employments : [],
    benefits: household ? data.benefits : [],
    paychecks: household
      ? portfolio.paychecks
          .filter(
            (p) =>
              (!scope?.selection || transactionIds.includes(p.transactionId)) &&
              (!scope?.from || p.date >= scope.from) &&
              (!scope?.to || p.date <= scope.to) &&
              (!query ||
                transactionIds.includes(p.transactionId) ||
                data.employments.some(
                  (j) => j.id === p.employmentId && j.employer.toLocaleLowerCase().includes(query),
                )),
          )
          .map((p) => ({
            id: p.id,
            employmentId: p.employmentId,
            date: p.date,
            net: p.net,
            voided: p.voided,
            transactionId: transactionIds.includes(p.transactionId) ? p.transactionId : "",
          }))
      : [],
    salaryReceipts: household
      ? state.householdTransactions.flatMap((t) =>
          t.type === "income" &&
          transactionIds.includes(t.id) &&
          !state.voids.some((v) => v.targetId === t.id)
            ? [{ id: t.id, date: t.date, personId: t.recipient, amount: decimal(BigInt(t.cents)) }]
            : [],
        )
      : [],
    statementAccounts: accounts.map((a) => ({
      accountId: a.id,
      from: statementStart(state, a).from,
      startingCents: statementStart(state, a).cents,
      version: statementVersion(state, a.id),
    })),
    statementMovements: accounts.flatMap((a) =>
      statementEntries(state, a.id, "9999-12-31")
        .filter((e) => transactionIds.includes(e.linkId))
        .map((e) => ({
          accountId: a.id,
          entryId: e.id,
          transactionId: e.linkId,
          date: e.date,
          cents: paymentMovement(a, e).toString(),
        })),
    ),
    statementRows: scope?.selection
      ? []
      : state.imports
          .filter((b) => accounts.some((a) => a.id === b.accountId))
          .flatMap((b) =>
            b.rows
              .filter(
                (r) =>
                  (!!r.date || (!scope?.from && !scope?.to)) &&
                  secretaryRecordInScope(scope, "transactions", "", r.date) &&
                  (!query ||
                    [b.fileName, r.description].join(" ").toLocaleLowerCase().includes(query)),
              )
              .map((r) => ({
                batchId: b.id,
                accountId: b.accountId,
                rowIndex: r.index,
                date: r.date,
                amount: r.error ? "" : r.cents,
                description: r.description,
                sourceId: r.sourceId,
                error: r.error,
                status: rowStatus(state, b, r).kind,
                candidates: candidateEntries(state, b, r)
                  .filter((e) => e.date <= r.date && transactionIds.includes(e.linkId))
                  .map((e) => ({ entryId: e.id, transactionId: e.linkId })),
                version: statementRowVersion(state, b.id, r.index),
              })),
          ),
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

export function checkSecretaryBookkeepingScope(
  value: SecretaryBookkeeping,
  context: SecretaryBookkeepingContext & {
    accounts: { id: string; bookId: string }[];
    books: { id: string; incomeCategories: string[]; expenseCategories: string[] }[];
  },
) {
  if (value.kind === "paycheck") {
    const p = value.payload,
      job = context.employments.find((j) => j.id === p.employmentId);
    check(job && p.date >= job.startDate, "Choose an admitted employment and valid pay date.");
    for (const c of p.contributions)
      check(
        context.benefits.some(
          (b) =>
            b.id === c.benefitId &&
            b.personId === job.personId &&
            (!b.employmentId || b.employmentId === job.id) &&
            b.year === Number(p.date.slice(0, 4)),
        ),
        "Choose this employee's benefit plan for the paycheck year.",
      );
    check(
      !p.transactionId ||
        context.salaryReceipts.some(
          (r) =>
            r.id === p.transactionId &&
            r.personId === job.personId &&
            r.date === p.date &&
            parseMoney(r.amount) === parseMoney(p.amount),
        ),
      "Choose an admitted matching salary receipt; no deposit will be created.",
    );
    check(
      !context.paychecks.some(
        (r) =>
          !r.voided &&
          ((r.employmentId === p.employmentId &&
            r.date === p.date &&
            parseMoney(r.net) === parseMoney(p.amount)) ||
            (!!p.transactionId && r.transactionId === p.transactionId)),
      ),
      "A matching paycheck already exists. Inspect it before recording another.",
    );
  } else if (value.kind === "receipt-link" || value.kind === "correction") {
    const p = value.payload,
      target = context.correctionTargets.find((t) => t.id === p.targetId && t.bookId === p.bookId),
      source = context.sources.find((s) => s.id === p.itemId && s.bookId === p.bookId);
    check(target && source, "Choose an admitted transaction and inbox source in the same book.");
    check(
      !source.personId || source.personId === target.personId || target.kind === "expense",
      "The source belongs to another income recipient.",
    );
    check(
      target.version === value.expectedVersion && source.version === value.expectedSourceVersion,
      "The transaction or source changed. Ask for a refreshed form.",
    );
    if (value.kind === "receipt-link") {
      check(source.documentCount > 0, "Choose an inbox source containing a document.");
      check(
        !source.transactionIds.includes(target.id),
        "This receipt is already linked to the transaction.",
      );
      check(
        p.date === target.date && parseMoney(p.amount) === parseMoney(target.amount),
        "Receipt linking must preserve the recorded date and amount.",
      );
    } else {
      const book = context.books.find((b) => b.id === p.bookId)!;
      check(
        (target.kind === "income" ? book.incomeCategories : book.expenseCategories).includes(
          value.payload.category,
        ),
        "Choose a current transaction category.",
      );
    }
  } else {
    const p = value.payload;
    check(
      context.accounts.some((a) => a.id === p.accountId && a.bookId === p.bookId),
      "Choose a statement account in this book.",
    );
    if (value.kind === "statement-match" || value.kind === "statement-skip") {
      const p = value.payload,
        row = context.statementRows.find(
          (r) =>
            r.batchId === p.batchId && r.rowIndex === p.rowIndex && r.accountId === p.accountId,
        );
      check(
        row &&
          (value.kind === "statement-match"
            ? row.status === "pending"
            : ["pending", "duplicate", "conflict", "rejected"].includes(row.status)) &&
          row.version === value.expectedVersion,
        "This statement row changed or is unavailable. Ask for a refreshed form.",
      );
      if (value.kind === "statement-skip") {
        check(
          row.date === p.date &&
            (row.error
              ? p.amount === ""
              : p.amount !== "" && BigInt(row.amount) === parseSignedMoney(p.amount)),
          "The proposed skip must identify the original statement row exactly; unavailable amounts stay empty.",
        );
        return;
      }
      check(
        row.date === p.date &&
          BigInt(row.amount) === parseSignedMoney(p.amount) &&
          row.candidates.some((c) => c.entryId === value.payload.entryId),
        "Choose an admitted exact-amount statement candidate.",
      );
    } else {
      const p = value.payload,
        account = context.statementAccounts.find((a) => a.accountId === p.accountId);
      check(
        account && account.version === value.expectedVersion && p.date >= account.from,
        "This statement account changed or the closing date is invalid. Ask for a refreshed form.",
      );
      check(
        p.entryIds.every((id) =>
          context.statementMovements.some(
            (e) => e.entryId === id && e.accountId === p.accountId && e.date <= p.date,
          ),
        ),
        "Choose admitted, uncleared statement entries through the closing date.",
      );
    }
  }
}

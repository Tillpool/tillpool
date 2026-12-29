import type { Entry, State } from "./domain.js";
import { revisionTarget, revisionTargets, type RevisionTarget } from "./document-transactions.js";
import { portfolioData, type Paycheck } from "./portfolio.js";
import {
  candidateEntries,
  importDecisions,
  importMatchPool,
  importSourceIndex,
  rowStatus,
  type ImportBatch,
} from "./imports.js";
import { paymentMovement } from "./accounts.js";
import { statementEntries, statementStart } from "./reconciliation.js";
import { decimal, parseMoney, parseSignedMoney } from "./money.js";
import {
  bytesToHex,
  canonical,
  check,
  id,
  integer,
  object,
  text,
  utf8Bytes,
  validDate,
  voidedSet,
} from "./validation.js";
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
  return `bookkeeping:${bytesToHex(sha256(utf8Bytes(canonical(value))))}`;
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
  const reconciliations = state.reconciliations.filter((r) => r.accountId === accountId);
  const reconciliationIds = new Set(reconciliations.map((r) => r.id));
  return bookkeepingVersion({
    account: state.accounts.find((a) => a.id === accountId),
    entries: state.entries.filter((e) => e.postings.some((p) => p.accountId === accountId)),
    reconciliations,
    reopens: state.reconciliationReopens.filter((r) => reconciliationIds.has(r.reconciliationId)),
  });
}
export function sourceVersion(item: IntakeItem) {
  return bookkeepingVersion({
    ...item,
    documents: item.documents.map(({ location: _location, ...doc }) => doc),
  });
}
function batchRowResolutions(state: State, batchId: string) {
  const byRow = new Map<
    number,
    { id: string; actions: State["importResolutions"][number]["actions"] }[]
  >();
  for (const r of state.importResolutions) {
    if (r.batchId !== batchId) continue;
    const grouped = new Map<number, State["importResolutions"][number]["actions"]>();
    for (const a of r.actions) {
      const list = grouped.get(a.rowIndex);
      if (list) list.push(a);
      else grouped.set(a.rowIndex, [a]);
    }
    for (const [rowIndex, actions] of grouped) {
      const list = byRow.get(rowIndex);
      if (list) list.push({ id: r.id, actions });
      else byRow.set(rowIndex, [{ id: r.id, actions }]);
    }
  }
  return byRow;
}
function statementRowHasher(batch: ImportBatch, accountVersion: string) {
  // Matches canonical({ batch, rowIndex, resolutions, status, account }) key order:
  // account, batch, resolutions, rowIndex, status.
  return sha256
    .create()
    .update(
      utf8Bytes(
        `{"account":${canonical(accountVersion)},"batch":${canonical(batch)},"resolutions":`,
      ),
    );
}
function finishStatementRowVersion(
  baseHasher: ReturnType<typeof sha256.create>,
  rowIndex: number,
  resolutions: { id: string; actions: State["importResolutions"][number]["actions"] }[],
  status: ReturnType<typeof rowStatus>,
) {
  const suffix = `${canonical(resolutions)},"rowIndex":${rowIndex},"status":${canonical(status)}}`;
  return `bookkeeping:${bytesToHex(baseHasher.clone().update(utf8Bytes(suffix)).digest())}`;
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
  const bookSet = new Set(bookIds);
  const txSet = new Set(transactionIds);
  const inboxSet = new Set(inboxIds);
  const voided = voidedSet(state);
  const household = bookSet.has("household");
  const entriesByLink = new Map<string, Entry[]>();
  for (const e of state.entries) {
    const list = entriesByLink.get(e.linkId);
    if (list) list.push(e);
    else entriesByLink.set(e.linkId, [e]);
  }
  const targets = transactionIds.length
    ? revisionTargets(state).filter(
        (t) =>
          txSet.has(t.id) &&
          bookSet.has(t.bookId) &&
          (entriesByLink.get(t.id) ?? []).every((e) => bookSet.has(e.bookId)),
      )
    : [];
  const accounts = state.accounts.filter((a) => a.paymentType && bookSet.has(a.bookId));
  const accountIds = new Set(accounts.map((a) => a.id));
  const query = matchText.trim().toLocaleLowerCase();
  const statementVersionByAccount = new Map<string, string>();
  const statementAccounts = accounts.map((a) => {
    const start = statementStart(state, a);
    const version = statementVersion(state, a.id);
    statementVersionByAccount.set(a.id, version);
    return {
      accountId: a.id,
      from: start.from,
      startingCents: start.cents,
      version,
    };
  });
  let statementRows: SecretaryBookkeepingContext["statementRows"] = [];
  if (!scope?.selection) {
    const scopedBatches = state.imports.filter((b) => accountIds.has(b.accountId));
    if (scopedBatches.length) {
      const decisions = importDecisions(state);
      const entriesById = new Map(state.entries.map((e) => [e.id, e]));
      const sourceIndexByAccount = new Map<string, ReturnType<typeof importSourceIndex>>();
      const matchPoolByAccount = new Map<string, ReturnType<typeof importMatchPool>>();
      statementRows = scopedBatches.flatMap((b) => {
        const matchedRows = b.rows.filter(
          (r) =>
            (!!r.date || (!scope?.from && !scope?.to)) &&
            secretaryRecordInScope(scope, "transactions", "", r.date) &&
            (!query || [b.fileName, r.description].join(" ").toLocaleLowerCase().includes(query)),
        );
        if (!matchedRows.length) return [];
        let sourceIndex = sourceIndexByAccount.get(b.accountId);
        if (!sourceIndex) {
          sourceIndex = importSourceIndex(state, b.accountId);
          sourceIndexByAccount.set(b.accountId, sourceIndex);
        }
        let matchPool = matchPoolByAccount.get(b.accountId);
        if (!matchPool) {
          matchPool = importMatchPool(state, b, decisions, voided, Infinity, entriesById);
          matchPoolByAccount.set(b.accountId, matchPool);
        }
        const resolutionsByRow = batchRowResolutions(state, b.id);
        const baseHasher = statementRowHasher(b, statementVersionByAccount.get(b.accountId)!);
        return matchedRows.map((r) => {
          const status = rowStatus(state, b, r, decisions, voided, entriesById, sourceIndex);
          return {
            batchId: b.id,
            accountId: b.accountId,
            rowIndex: r.index,
            date: r.date,
            amount: r.error ? "" : r.cents,
            description: r.description,
            sourceId: r.sourceId,
            error: r.error,
            status: status.kind,
            candidates: txSet.size
              ? candidateEntries(state, b, r, decisions, voided, Infinity, entriesById, matchPool)
                  .filter((e) => e.date <= r.date && txSet.has(e.linkId))
                  .map((e) => ({ entryId: e.id, transactionId: e.linkId }))
              : [],
            version: finishStatementRowVersion(
              baseHasher,
              r.index,
              resolutionsByRow.get(r.index) ?? [],
              status,
            ),
          };
        });
      });
    }
  }
  return {
    correctionTargets: targets.map(({ expectedRecord, ...t }) => ({
      ...t,
      version: bookkeepingVersion(expectedRecord),
    })),
    sources: inboxSet.size
      ? data.inbox
          .filter((i) => inboxSet.has(i.id) && i.status !== "trashed" && bookSet.has(i.bookId))
          .map((i) => ({
            id: i.id,
            title: i.title,
            bookId: i.bookId,
            personId: i.personId,
            version: sourceVersion(i),
            transactionIds: i.transactionIds.filter((tid) => txSet.has(tid)),
            documentCount: i.documents.length,
          }))
      : [],
    employments: household ? data.employments : [],
    benefits: household ? data.benefits : [],
    paychecks: household
      ? portfolio.paychecks
          .filter(
            (p) =>
              (!scope?.selection || txSet.has(p.transactionId)) &&
              (!scope?.from || p.date >= scope.from) &&
              (!scope?.to || p.date <= scope.to) &&
              (!query ||
                txSet.has(p.transactionId) ||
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
            transactionId: txSet.has(p.transactionId) ? p.transactionId : "",
          }))
      : [],
    salaryReceipts:
      household && txSet.size
        ? state.householdTransactions.flatMap((t) =>
            t.type === "income" && txSet.has(t.id) && !voided.has(t.id)
              ? [
                  {
                    id: t.id,
                    date: t.date,
                    personId: t.recipient,
                    amount: decimal(BigInt(t.cents)),
                  },
                ]
              : [],
          )
        : [],
    statementAccounts,
    statementMovements: txSet.size
      ? accounts.flatMap((a) =>
          statementEntries(state, a.id, "9999-12-31")
            .filter((e) => txSet.has(e.linkId))
            .map((e) => ({
              accountId: a.id,
              entryId: e.id,
              transactionId: e.linkId,
              date: e.date,
              cents: paymentMovement(a, e).toString(),
            })),
        )
      : [],
    statementRows,
  };
}
/** Narrow context for validating one pending bookkeeping preparation without scanning unrelated records. */
export function secretaryBookkeepingContextForPreparation(
  state: State,
  bookIds: string[],
  preparation: SecretaryBookkeeping,
): SecretaryBookkeepingContext {
  const empty: SecretaryBookkeepingContext = {
    correctionTargets: [],
    sources: [],
    employments: [],
    benefits: [],
    paychecks: [],
    salaryReceipts: [],
    statementRows: [],
    statementAccounts: [],
    statementMovements: [],
  };
  const bookSet = new Set(bookIds);
  if (preparation.kind === "paycheck") {
    if (!bookSet.has("household")) return empty;
    const data = workspaceData(state),
      portfolio = portfolioData(state),
      txId = preparation.payload.transactionId,
      voided = txId ? voidedSet(state) : null;
    return {
      ...empty,
      employments: data.employments,
      benefits: data.benefits,
      paychecks: portfolio.paychecks.map((p) => ({
        id: p.id,
        employmentId: p.employmentId,
        date: p.date,
        net: p.net,
        voided: p.voided,
        transactionId: txId && p.transactionId === txId ? p.transactionId : "",
      })),
      salaryReceipts: txId
        ? state.householdTransactions.flatMap((t) =>
            t.type === "income" && t.id === txId && !voided!.has(t.id)
              ? [
                  {
                    id: t.id,
                    date: t.date,
                    personId: t.recipient,
                    amount: decimal(BigInt(t.cents)),
                  },
                ]
              : [],
          )
        : [],
    };
  }
  if (preparation.kind === "receipt-link" || preparation.kind === "correction") {
    const p = preparation.payload;
    const target = revisionTarget(state, p.targetId);
    const correctionTargets =
      target &&
      bookSet.has(target.bookId) &&
      state.entries.filter((e) => e.linkId === target.id).every((e) => bookSet.has(e.bookId))
        ? [
            (({ expectedRecord, ...rest }) => ({
              ...rest,
              version: bookkeepingVersion(expectedRecord),
            }))(target),
          ]
        : [];
    const item = workspaceData(state).inbox.find(
      (i) => i.id === p.itemId && i.status !== "trashed" && bookSet.has(i.bookId),
    );
    const sources = item
      ? [
          {
            id: item.id,
            title: item.title,
            bookId: item.bookId,
            personId: item.personId,
            version: sourceVersion(item),
            transactionIds: item.transactionIds.filter((tid) => tid === p.targetId),
            documentCount: item.documents.length,
          },
        ]
      : [];
    return { ...empty, correctionTargets, sources };
  }
  if (preparation.kind === "statement-match" || preparation.kind === "statement-skip") {
    const p = preparation.payload;
    const account = state.accounts.find(
      (a) => a.id === p.accountId && a.paymentType && bookSet.has(a.bookId),
    );
    const batch = account
      ? state.imports.find((b) => b.id === p.batchId && b.accountId === account.id)
      : undefined;
    const row = batch?.rows.find((r) => r.index === p.rowIndex);
    if (!batch || !row) return empty;
    const decisions = importDecisions(state),
      voided = voidedSet(state),
      entriesById = new Map(state.entries.map((e) => [e.id, e]));
    const targetTxId =
      preparation.kind === "statement-match"
        ? entriesById.get(preparation.payload.entryId)?.linkId
        : undefined;
    const status = rowStatus(state, batch, row, decisions, voided, entriesById);
    const candidates =
      preparation.kind === "statement-match" && targetTxId
        ? candidateEntries(state, batch, row, decisions, voided, Infinity, entriesById)
            .filter((e) => e.date <= row.date && e.linkId === targetTxId)
            .map((e) => ({ entryId: e.id, transactionId: e.linkId }))
        : [];
    return {
      ...empty,
      statementRows: [
        {
          batchId: batch.id,
          accountId: batch.accountId,
          rowIndex: row.index,
          date: row.date,
          amount: row.error ? "" : row.cents,
          description: row.description,
          sourceId: row.sourceId,
          error: row.error,
          status: status.kind,
          candidates,
          version: statementRowVersion(state, batch.id, row.index),
        },
      ],
    };
  }
  // statement-close
  const p = preparation.payload;
  const account = state.accounts.find(
    (a) => a.id === p.accountId && a.paymentType && bookSet.has(a.bookId),
  );
  if (!account) return empty;
  const start = statementStart(state, account);
  const entryIdSet = new Set(p.entryIds);
  const txSet = new Set(state.entries.filter((e) => entryIdSet.has(e.id)).map((e) => e.linkId));
  return {
    ...empty,
    statementAccounts: [
      {
        accountId: account.id,
        from: start.from,
        startingCents: start.cents,
        version: statementVersion(state, account.id),
      },
    ],
    statementMovements: statementEntries(state, account.id, "9999-12-31")
      .filter((e) => txSet.has(e.linkId))
      .map((e) => ({
        accountId: account.id,
        entryId: e.id,
        transactionId: e.linkId,
        date: e.date,
        cents: paymentMovement(account, e).toString(),
      })),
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

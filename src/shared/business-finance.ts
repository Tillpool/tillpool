import { fragmentRoutes, routeLocation } from "./route-location.js";
import type { Account, DateRange, Entry, Posting, State } from "./domain.js";
import { inRange, validateRange } from "./domain.js";
import { openingFor, paymentAccount, paymentAccounts } from "./accounts.js";
import type { FinanceEvent, FinanceModule } from "./finance-types.js";
import { decimal, parseMoney } from "./money.js";
import { ownershipAt, percentage, portfolioData } from "./portfolio.js";
import { exportCsv } from "./exports.js";
import { summaryCsv } from "./reports.js";
import { transactionRecords, transactionsCsv } from "./transactions.js";
import { intakeTransactionIds, workspaceData } from "./workspace.js";
import { mediaRecord } from "./media.js";
import { activeReconciliations, statementEntries } from "./reconciliation.js";
import { importDecisions, rowKey, rowStatus } from "./imports.js";
import { canonical, check, id, integer, object, text, validDate } from "./validation.js";

export interface BusinessLoan {
  id: string;
  name: string;
  lenderBookId: string;
  borrowerBookId: string;
  lenderAccountId: string;
  borrowerAccountId: string;
  startDate: string;
  archived: boolean;
  notes: string;
}
export interface BusinessLoanAdvance {
  id: string;
  loanId: string;
  date: string;
  principal: string;
  lenderAccountId: string;
  borrowerAccountId: string;
  memo: string;
}
export interface BusinessLoanRepayment extends BusinessLoanAdvance {
  advanceId: string;
  interest: string;
  total: string;
}
export interface BusinessFinanceValues {
  "business-loan": BusinessLoan;
  "business-loan-advance": BusinessLoanAdvance;
  "business-loan-repayment": BusinessLoanRepayment;
}
export type BusinessFinanceKind = keyof BusinessFinanceValues;
const kinds = ["business-loan", "business-loan-advance", "business-loan-repayment"] as const;
const financialKinds = ["business-loan-advance", "business-loan-repayment"] as const;
const active = (state: State, target: string) => !state.voids.some((v) => v.targetId === target);

/** Typed projections of the JSON values; events and their audit IDs remain intact. */
export function businessFinanceData(state: Pick<State, "financeEvents">) {
  function values<K extends BusinessFinanceKind>(kind: K): BusinessFinanceValues[K][] {
    const latest = new Map<string, BusinessFinanceValues[K]>();
    for (const event of state.financeEvents)
      if (event.type === kind) {
        const value = event.value as unknown as BusinessFinanceValues[K];
        latest.set(value.id, value);
      }
    return [...latest.values()];
  }
  return {
    loans: values("business-loan"),
    advances: values("business-loan-advance"),
    repayments: values("business-loan-repayment"),
  };
}
export function businessLoanAccounts(loan: BusinessLoan): [Account, Account] {
  return [
    {
      id: `${loan.lenderBookId}.business-loan.${loan.id}.receivable`,
      bookId: loan.lenderBookId,
      name: `Business loan receivable: ${loan.id}`,
      kind: "asset",
    },
    {
      id: `${loan.borrowerBookId}.business-loan.${loan.id}.payable`,
      bookId: loan.borrowerBookId,
      name: `Business loan payable: ${loan.id}`,
      kind: "liability",
    },
  ];
}
export function advanceOutstanding(
  state: State,
  advanceId: string,
  through?: string,
  data = businessFinanceData(state),
  voided = new Set(state.voids.map((v) => v.targetId)),
): bigint {
  const advance = data.advances.find((a) => a.id === advanceId);
  if (!advance || voided.has(advanceId) || (through && advance.date > through)) return 0n;
  return (
    parseMoney(advance.principal) -
    data.repayments
      .filter(
        (r) => r.advanceId === advanceId && !voided.has(r.id) && (!through || r.date <= through),
      )
      .reduce((n, r) => n + parseMoney(r.principal), 0n)
  );
}
export function businessLoanOutstanding(state: State, loanId: string, through?: string): bigint {
  const data = businessFinanceData(state),
    voided = new Set(state.voids.map((v) => v.targetId));
  return data.advances
    .filter((a) => a.loanId === loanId)
    .reduce((n, a) => n + advanceOutstanding(state, a.id, through, data, voided), 0n);
}
function exactKeys(value: Record<string, unknown>, keys: string[]) {
  check(
    Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key)),
    "Unexpected or missing business finance fields.",
  );
}
function validate(state: State, event: FinanceEvent) {
  check((kinds as readonly string[]).includes(event.type), "Unknown business finance change.");
  const value = object(event.value),
    data = businessFinanceData(state);
  id(event.id);
  id(value.id);
  check(
    !state.financeEvents.some((e) => e.type !== event.type && e.value.id === value.id),
    "Record ID belongs to another finance record type.",
  );
  if (event.type === "business-loan") {
    exactKeys(value, [
      "id",
      "name",
      "lenderBookId",
      "borrowerBookId",
      "lenderAccountId",
      "borrowerAccountId",
      "startDate",
      "archived",
      "notes",
    ]);
    const loan = value as unknown as BusinessLoan;
    text(loan.name, "Loan name");
    text(loan.notes, "Notes", 2000, true);
    id(loan.lenderBookId);
    id(loan.borrowerBookId);
    id(loan.lenderAccountId);
    id(loan.borrowerAccountId);
    check(typeof loan.archived === "boolean", "Choose a loan status.");
    validDate(loan.startDate);
    check(
      loan.startDate >= state.openingDate,
      "Loan start cannot precede the ledger opening date.",
    );
    check(
      loan.lenderBookId !== loan.borrowerBookId &&
        [loan.lenderBookId, loan.borrowerBookId].every((bookId) =>
          state.books.some((b) => b.id === bookId && b.kind === "business"),
        ),
      "Choose two distinct business books.",
    );
    paymentAccount(state, loan.lenderAccountId, loan.lenderBookId, "bank");
    paymentAccount(state, loan.borrowerAccountId, loan.borrowerBookId, "bank");
    const prior = data.loans.find((l) => l.id === loan.id);
    if (prior && data.advances.some((a) => a.loanId === loan.id)) {
      const route = (l: BusinessLoan) => [
        l.lenderBookId,
        l.borrowerBookId,
        l.lenderAccountId,
        l.borrowerAccountId,
        l.startDate,
      ];
      check(
        canonical(route(prior)) === canonical(route(loan)),
        "A loan with financial history cannot change books, bank accounts, or start date. Create another loan.",
      );
    }
    return;
  }
  const repayment = event.type === "business-loan-repayment";
  exactKeys(value, [
    "id",
    "loanId",
    "date",
    "principal",
    "lenderAccountId",
    "borrowerAccountId",
    "memo",
    ...(repayment ? ["advanceId", "interest", "total"] : []),
  ]);
  check(value.id === event.id, "Financial record identity must match its operation.");
  check(
    !state.financeEvents.some((e) => e.value.id === value.id),
    "Financial records are immutable. Void and replace them.",
  );
  const movement = value as unknown as BusinessLoanRepayment;
  id(movement.loanId);
  id(movement.lenderAccountId);
  id(movement.borrowerAccountId);
  validDate(movement.date);
  text(movement.memo, "Memo", 200, true);
  const principal = parseMoney(text(movement.principal, "Principal", 30));
  const loan = data.loans.find((l) => l.id === movement.loanId);
  check(loan, "Choose an existing business loan.");
  check(movement.date >= loan.startDate, "Movement cannot precede the loan start date.");
  check(
    movement.lenderAccountId === loan.lenderAccountId &&
      movement.borrowerAccountId === loan.borrowerAccountId,
    "Explicit bank accounts must match the loan definition.",
  );
  paymentAccount(state, movement.lenderAccountId, loan.lenderBookId, "bank");
  paymentAccount(state, movement.borrowerAccountId, loan.borrowerBookId, "bank");
  if (!repayment) {
    check(!loan.archived, "Reopen this loan before recording an advance.");
    check(principal > 0n, "Advance principal must be positive.");
  } else {
    id(movement.advanceId);
    const advance = data.advances.find((a) => a.id === movement.advanceId);
    check(
      advance && advance.loanId === loan.id && active(state, advance.id),
      "Choose an active advance on this loan.",
    );
    check(movement.date >= advance.date, "Repayment cannot precede its advance.");
    const interest = parseMoney(text(movement.interest, "Interest", 30)),
      total = parseMoney(text(movement.total, "Total", 30));
    check(
      total > 0n && principal + interest === total,
      "Repayment total must equal principal plus explicit interest, down to the cent.",
    );
    check(
      principal <= advanceOutstanding(state, advance.id),
      "Repayment exceeds this advance's outstanding principal.",
    );
  }
}
function post(accountId: string, side: Posting["side"], cents: bigint): Posting[] {
  return cents === 0n ? [] : [{ accountId, side, cents: cents.toString() }];
}
function entries(state: State, event: FinanceEvent): Entry[] {
  if (!(financialKinds as readonly string[]).includes(event.type)) return [];
  const m = event.value as unknown as BusinessLoanRepayment;
  const loan = businessFinanceData(state).loans.find((l) => l.id === m.loanId)!;
  const [receivable, payable] = businessLoanAccounts(loan),
    principal = parseMoney(m.principal);
  const repayment = event.type === "business-loan-repayment",
    interest = repayment ? parseMoney(m.interest) : 0n,
    total = principal + interest;
  const make = (bookId: string, postings: Posting[]): Entry => ({
    id: `${event.id}.${bookId}`,
    bookId,
    date: m.date,
    memo: m.memo.trim() || `${repayment ? "Repayment" : "Advance"}: ${loan.name}`,
    linkId: event.id,
    kind: "portfolio",
    postings,
  });
  return repayment
    ? [
        make(loan.lenderBookId, [
          ...post(m.lenderAccountId, "debit", total),
          ...post(receivable.id, "credit", principal),
          ...post(`${loan.lenderBookId}.income`, "credit", interest),
        ]),
        make(loan.borrowerBookId, [
          ...post(payable.id, "debit", principal),
          ...post(`${loan.borrowerBookId}.expense`, "debit", interest),
          ...post(m.borrowerAccountId, "credit", total),
        ]),
      ]
    : [
        make(loan.lenderBookId, [
          ...post(receivable.id, "debit", principal),
          ...post(m.lenderAccountId, "credit", principal),
        ]),
        make(loan.borrowerBookId, [
          ...post(m.borrowerAccountId, "debit", principal),
          ...post(payable.id, "credit", principal),
        ]),
      ];
}
/** Validate every historical void at its operation, even if later changes would mask it. */
function validateHistory(state: State) {
  const data = businessFinanceData(state);
  if (!data.advances.length) return;
  const order = new Map(state.operations.map((o, i) => [o.id, i]));
  for (const reversal of state.voids) {
    const advance = data.advances.find((a) => a.id === reversal.targetId);
    if (!advance) continue;
    for (const repayment of data.repayments.filter((r) => r.advanceId === advance.id)) {
      const voided = state.voids.find((v) => v.targetId === repayment.id);
      check(
        voided && order.get(voided.id)! < order.get(reversal.id)!,
        "Void all dependent loan repayments before voiding the advance.",
      );
    }
  }
}
export const module: FinanceModule = {
  kinds,
  financialKinds,
  validate,
  entries,
  validateHistory,
  accounts: (state) => {
    // Keep accounts for every definition revision, including loans later moved before first use.
    const accounts = new Map<string, Account>();
    for (const event of state.financeEvents)
      if (event.type === "business-loan")
        for (const account of businessLoanAccounts(event.value as unknown as BusinessLoan))
          accounts.set(account.id, account);
    return [...accounts.values()];
  },
  records(state) {
    const events = state.financeEvents.filter((e) =>
      (financialKinds as readonly string[]).includes(e.type),
    );
    if (!events.length) return [];
    const loanNames = new Map(businessFinanceData(state).loans.map((l) => [l.id, l.name]));
    return events.map((e) => {
      const m = e.value as unknown as BusinessLoanRepayment,
        repayment = e.type === "business-loan-repayment";
      return {
        id: e.id,
        type: repayment ? "repayment" : "transfer",
        label: repayment ? "Business loan repayment" : "Business loan advance",
        date: m.date,
        description: loanNames.get(m.loanId) ?? m.loanId,
        category:
          repayment && parseMoney(m.interest) > 0n
            ? "Loan principal and interest"
            : "Loan principal",
        memo: m.memo,
        reference: repayment ? m.advanceId : m.loanId,
        cents: parseMoney(repayment ? m.total : m.principal).toString(),
      };
    });
  },
};

export interface OwnershipAllocation {
  entryId: string;
  recordId: string;
  date: string;
  ownershipId: string;
  ownerId: string;
  personId: string;
  percent: string;
  incomeCents: string;
  expenseCents: string;
}
export interface BusinessReport {
  bookId: string;
  incomeCents: string;
  expenseCents: string;
  netCents: string;
  householdIncomeCents: string;
  householdExpenseCents: string;
  householdNetCents: string;
  unallocatedIncomeCents: string;
  unallocatedExpenseCents: string;
  missingOwnership: { date: string; recordId: string }[];
  allocations: OwnershipAllocation[];
}
/** Largest remainders in declared owner order, with symmetric signed rounding for reversals. */
function splitSigned(cents: bigint, weights: bigint[]): bigint[] {
  const sign = cents < 0n ? -1n : 1n,
    n = cents * sign;
  const result = weights.map((w) => (n * w) / 10000n);
  let left = n - result.reduce((sum, a) => sum + a, 0n);
  const order = weights
    .map((w, i) => ({ i, remainder: (n * w) % 10000n }))
    .sort((a, b) => (a.remainder === b.remainder ? a.i - b.i : a.remainder > b.remainder ? -1 : 1));
  for (const { i } of order)
    if (left > 0n) {
      result[i] = result[i]! + 1n;
      left--;
    }
  return result.map((v) => v * sign);
}
export function businessReports(state: State, range: DateRange = {}): BusinessReport[] {
  validateRange(range);
  const pData = portfolioData(state),
    ownersById = new Map(pData.owners.map((o) => [o.id, o])),
    peopleIds = new Set(workspaceData(state).people.map((p) => p.id)),
    accounts = new Map(state.accounts.map((a) => [a.id, a]));
  return state.books
    .filter((b) => b.kind === "business")
    .map((b) => {
      let income = 0n,
        expense = 0n,
        householdIncome = 0n,
        householdExpense = 0n,
        unallocatedIncome = 0n,
        unallocatedExpense = 0n;
      const allocations: OwnershipAllocation[] = [],
        missingOwnership: BusinessReport["missingOwnership"] = [];
      if (!ownershipAt(state, b.id, range.from || state.openingDate, pData))
        missingOwnership.push({ date: range.from || state.openingDate, recordId: "" });
      for (const entry of state.entries.filter(
        (e) => e.bookId === b.id && inRange(e.date, range),
      )) {
        let entryIncome = 0n,
          entryExpense = 0n;
        for (const p of entry.postings) {
          const kind = accounts.get(p.accountId)?.kind,
            n = BigInt(p.cents);
          if (kind === "income") entryIncome += p.side === "credit" ? n : -n;
          if (kind === "expense") entryExpense += p.side === "debit" ? n : -n;
        }
        income += entryIncome;
        expense += entryExpense;
        if (entryIncome === 0n && entryExpense === 0n) continue;
        const ownership = ownershipAt(state, b.id, entry.date, pData);
        if (!ownership) {
          unallocatedIncome += entryIncome;
          unallocatedExpense += entryExpense;
          missingOwnership.push({ date: entry.date, recordId: entry.linkId });
          continue;
        }
        const weights = ownership.shares.map((s) => percentage(s.percent)),
          incomes = splitSigned(entryIncome, weights),
          expenses = splitSigned(entryExpense, weights);
        ownership.shares.forEach((share, i) => {
          const owner = ownersById.get(share.ownerId),
            personId = owner?.personId && peopleIds.has(owner.personId) ? owner.personId : "";
          if (personId) {
            householdIncome += incomes[i]!;
            householdExpense += expenses[i]!;
          }
          allocations.push({
            entryId: entry.id,
            recordId: entry.linkId,
            date: entry.date,
            ownershipId: ownership.id,
            ownerId: share.ownerId,
            personId,
            percent: share.percent,
            incomeCents: incomes[i]!.toString(),
            expenseCents: expenses[i]!.toString(),
          });
        });
      }
      return {
        bookId: b.id,
        incomeCents: income.toString(),
        expenseCents: expense.toString(),
        netCents: (income - expense).toString(),
        householdIncomeCents: householdIncome.toString(),
        householdExpenseCents: householdExpense.toString(),
        householdNetCents: (householdIncome - householdExpense).toString(),
        unallocatedIncomeCents: unallocatedIncome.toString(),
        unallocatedExpenseCents: unallocatedExpense.toString(),
        missingOwnership,
        allocations,
      };
    });
}
export interface OwnerStatement {
  bookId: string;
  ownerId: string;
  personId: string;
  contributionCents: string;
  drawCents: string;
  loanInCents: string;
  loanRepaidCents: string;
  expensePaidCents: string;
  reimbursementCents: string;
  openingLoanCents: string;
  outstandingLoanCents: string;
  openingReimbursementCents: string;
  outstandingReimbursementCents: string;
  recordIds: string[];
}
export function ownerStatements(state: State, range: DateRange = {}): OwnerStatement[] {
  validateRange(range);
  const data = portfolioData(state),
    pairs = new Map<string, { bookId: string; ownerId: string }>();
  for (const o of data.ownership)
    for (const s of o.shares)
      if (!range.through || o.effectiveDate <= range.through)
        pairs.set(`${o.bookId}/${s.ownerId}`, { bookId: o.bookId, ownerId: s.ownerId });
  for (const m of data.movements)
    if (!range.through || m.date <= range.through) pairs.set(`${m.bookId}/${m.ownerId}`, m);
  return [...pairs.values()].map(({ bookId, ownerId }) => {
    const movements = data.movements.filter(
      (m) =>
        m.bookId === bookId &&
        m.ownerId === ownerId &&
        active(state, m.id) &&
        (!range.through || m.date <= range.through),
    );
    const sum = (kind: (typeof movements)[number]["kind"], before = false) =>
      movements
        .filter(
          (m) =>
            m.kind === kind &&
            (before ? !!range.from && m.date < range.from : inRange(m.date, range)),
        )
        .reduce((n, m) => n + parseMoney(m.amount), 0n);
    const openingLoan = sum("loan-in", true) - sum("loan-out", true),
      openingDue = sum("expense-paid", true) - sum("reimbursement", true);
    return {
      bookId,
      ownerId,
      personId: data.owners.find((o) => o.id === ownerId)?.personId ?? "",
      contributionCents: sum("contribution").toString(),
      drawCents: sum("distribution").toString(),
      loanInCents: sum("loan-in").toString(),
      loanRepaidCents: sum("loan-out").toString(),
      expensePaidCents: sum("expense-paid").toString(),
      reimbursementCents: sum("reimbursement").toString(),
      openingLoanCents: openingLoan.toString(),
      outstandingLoanCents: (openingLoan + sum("loan-in") - sum("loan-out")).toString(),
      openingReimbursementCents: openingDue.toString(),
      outstandingReimbursementCents: (
        openingDue +
        sum("expense-paid") -
        sum("reimbursement")
      ).toString(),
      recordIds: movements.filter((m) => inRange(m.date, range)).map((m) => m.id),
    };
  });
}

/** Text cells are formula-safe. Only internally formatted amounts are numeric cells. */
type CsvCell = string | { amount: string };
function csv(rows: CsvCell[][]) {
  return (
    rows
      .map((row) =>
        row
          .map((cell) => {
            const s =
              typeof cell === "string"
                ? /^[\s]*[=+@-]|^[\t\r\n]/.test(cell)
                  ? `'${cell}`
                  : cell
                : decimal(cell.amount);
            return `"${s.replaceAll('"', '""')}"`;
          })
          .join(","),
      )
      .join("\r\n") + "\r\n"
  );
}
const usd = (amount: string): CsvCell => ({ amount });
export interface EvidenceRow {
  recordId: string;
  sourceId: string;
  sourceType: string;
  filename: string;
  sha256: string;
  status: string;
  documentId: string;
  currentDocumentId: string;
  currentFilename: string;
  currentSha256: string;
  link: string;
  currentLink: string;
}
export interface ReviewItem {
  kind: string;
  bookId: string;
  sourceId: string;
  detail: string;
}
export interface ReconciliationCoverage {
  accountId: string;
  bookId: string;
  through: string;
  statementIds: string[];
  uncoveredMonths: string[];
  outstandingEntryIds: string[];
}
export function reconciliationCoverage(
  state: State,
  year: number,
  book = "all",
): ReconciliationCoverage[] {
  integer(year, 1, 9999);
  const prefix = String(year).padStart(4, "0"),
    through = `${prefix}-12-31`;
  return paymentAccounts(state)
    .filter((a) => (book === "all" || a.bookId === book) && openingFor(state, a).date <= through)
    .map((a) => {
      const statements = activeReconciliations(state, a.id),
        uncoveredMonths: string[] = [],
        opening = openingFor(state, a).date;
      for (let month = 1; month <= 12; month++) {
        const start = `${prefix}-${String(month).padStart(2, "0")}-01`,
          day = new Date(`${start}T00:00:00Z`);
        day.setUTCMonth(day.getUTCMonth() + 1);
        day.setUTCDate(0);
        const end = day.toISOString().slice(0, 10);
        if (opening > end) continue;
        let cursor = opening > start ? opening : start;
        for (const r of [...statements].sort((x, y) => x.from.localeCompare(y.from))) {
          if (r.from > cursor || r.through < cursor) continue;
          const next = new Date(`${r.through}T00:00:00Z`);
          next.setUTCDate(next.getUTCDate() + 1);
          cursor = next.toISOString().slice(0, 10);
        }
        if (cursor <= end) uncoveredMonths.push(start.slice(0, 7));
      }
      return {
        accountId: a.id,
        bookId: a.bookId,
        through:
          statements
            .filter((r) => r.from <= through)
            .map((r) => r.through)
            .sort()
            .at(-1) ?? "",
        statementIds: statements
          .filter((r) => r.from <= through && r.through >= `${prefix}-01-01`)
          .map((r) => r.id),
        uncoveredMonths,
        outstandingEntryIds: statementEntries(state, a.id, through).map((e) => e.id),
      };
    });
}
function evidenceManifest(
  state: State,
  recordIds: Set<string>,
  range: DateRange,
  book: string,
): EvidenceRow[] {
  const rows: EvidenceRow[] = [],
    inboxById = new Map(workspaceData(state).inbox.map((i) => [i.id, i])),
    mediaByDocId = new Map<string, ReturnType<typeof mediaRecord>>(),
    receiptsById = new Map(state.receipts.map((r) => [r.id, r])),
    accountsById = new Map(state.accounts.map((a) => [a.id, a]));
  for (const c of state.workspaceChanges)
    if (c.type === "media") mediaByDocId.set(c.value.id, c.value);
  const blank = {
    recordId: "",
    sourceId: "",
    sourceType: "",
    filename: "",
    sha256: "",
    status: "",
    documentId: "",
    currentDocumentId: "",
    currentFilename: "",
    currentSha256: "",
    link: "",
    currentLink: "",
  };
  const documentLink = (doc: { id: string; location: string }, itemId: string) =>
    doc.location === "server" && !fragmentRoutes
      ? `/api/documents/${encodeURIComponent(doc.id)}`
      : routeLocation(`?page=inbox&item=${encodeURIComponent(itemId)}`);
  // Keep source revisions that originally linked a record, even when the current inbox item changed.
  const seen = new Set<string>();
  for (const change of state.workspaceChanges)
    if (change.type === "intake") {
      const source = change.value,
        current = inboxById.get(source.id)!;
      const records = intakeTransactionIds(source).filter((id) => recordIds.has(id));
      if (
        !records.length &&
        !(
          (inRange(source.recordedAt.slice(0, 10), range) &&
            (book === "all" || source.bookId === book)) ||
          (current.status === "new" &&
            (!range.through || current.recordedAt.slice(0, 10) <= range.through) &&
            (book === "all" || current.bookId === book))
        )
      )
        continue;
      for (const recordId of records.length ? records : [""])
        for (const document of source.documents.length ? source.documents : [null]) {
          const key = `${source.id}/${recordId}/${document?.id ?? ""}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const media = document
              ? (mediaByDocId.get(document.id) ?? mediaRecord(state, document.id))
              : undefined,
            effective = media?.replacement ?? document;
          const status = media?.deletedAt
            ? "original deleted"
            : media?.retiredAt
              ? "original retired"
              : "availability unverified";
          rows.push({
            ...blank,
            recordId,
            sourceId: source.id,
            sourceType: "inbox",
            filename: document?.name ?? "",
            sha256: document?.sha256 ?? "",
            documentId: document?.id ?? "",
            currentDocumentId: effective?.id ?? "",
            currentFilename: effective?.name ?? "",
            currentSha256: effective?.sha256 ?? "",
            status: `${current.status}; ${document ? status : "no document"}${media?.replacement ? "; replacement recorded" : ""}${recordId && !intakeTransactionIds(current).includes(recordId) ? "; historical record link" : ""}`,
            link:
              document && !media?.deletedAt && !media?.retiredAt
                ? documentLink(document, source.id)
                : "",
            currentLink:
              effective && (media?.replacement || (!media?.deletedAt && !media?.retiredAt))
                ? documentLink(effective, source.id)
                : "",
          });
        }
    }
  for (const transaction of [
    ...state.purchases,
    ...state.incomes,
    ...state.householdTransactions,
  ]) {
    if (!recordIds.has(transaction.id)) continue;
    for (const receiptId of transaction.receiptIds) {
      const receipt = receiptsById.get(receiptId);
      const receiptLink = routeLocation(
        `?page=transactions&record=${encodeURIComponent(transaction.id)}`,
      );
      rows.push({
        ...blank,
        recordId: transaction.id,
        sourceId: receiptId,
        sourceType: "embedded receipt",
        filename: receipt?.name ?? "",
        sha256: receipt?.sha256 ?? "",
        documentId: receiptId,
        currentDocumentId: receiptId,
        currentFilename: receipt?.name ?? "",
        currentSha256: receipt?.sha256 ?? "",
        status: "embedded in ledger backup; bytes excluded from accountant package",
        link: receiptLink,
        currentLink: receiptLink,
      });
    }
  }
  const decisions = importDecisions(state),
    recordByEntry = new Map(state.entries.map((entry) => [entry.id, entry.linkId])),
    historicalRecords = new Map<string, Set<string>>();
  for (const resolution of state.importResolutions)
    for (const action of resolution.actions) {
      if (action.action !== "match" && action.action !== "post") continue;
      const recordId = recordByEntry.get(action.entryId);
      if (!recordId || !recordIds.has(recordId)) continue;
      const key = `${resolution.batchId}:${action.rowIndex}`,
        records = historicalRecords.get(key) ?? new Set<string>();
      records.add(recordId);
      historicalRecords.set(key, records);
    }
  for (const batch of state.imports)
    for (const row of batch.rows) {
      const decision = decisions.get(rowKey(batch, row)),
        entryId =
          decision && (decision.action === "match" || decision.action === "post")
            ? decision.entryId
            : "";
      const currentRecordId = recordByEntry.get(entryId) ?? "",
        records = new Set(historicalRecords.get(`${batch.id}:${row.index}`));
      if (recordIds.has(currentRecordId)) records.add(currentRecordId);
      if (
        (book === "all" || accountsById.get(batch.accountId)?.bookId === book) &&
        inRange(row.date || batch.recordedAt.slice(0, 10), range) &&
        (currentRecordId || !records.size)
      )
        records.add(currentRecordId);
      for (const recordId of records)
        rows.push({
          ...blank,
          recordId,
          sourceId: row.sourceId || `${batch.id}:${row.index}`,
          sourceType: `bank import ${batch.id}; row ${row.index + 1}`,
          filename: batch.fileName,
          sha256: batch.sha256,
          status: `${rowStatus(state, batch, row, decisions).kind}${recordId && recordId !== currentRecordId ? "; historical record link" : ""}`,
        });
    }
  const coveredRecordIds = new Set(rows.map((r) => r.recordId));
  for (const recordId of recordIds)
    if (!coveredRecordIds.has(recordId))
      rows.push({ ...blank, recordId, sourceType: "record", status: "no linked evidence" });
  return rows;
}
export interface ArchiveFile {
  name: string;
  content: string;
}
/** Deterministic POSIX ustar, regular UTF-8 files, zero timestamps, and two terminating blocks. */
export function tarArchive(files: readonly ArchiveFile[]): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder(),
    parts: Uint8Array[] = [],
    names = new Set<string>();
  for (const file of files) {
    check(
      /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,99}$/.test(file.name) &&
        !file.name.split("/").some((s) => s === ".." || s === "") &&
        !names.has(file.name),
      "Invalid or duplicate archive filename.",
    );
    names.add(file.name);
    const bytes = encoder.encode(file.content),
      header = new Uint8Array(512);
    const put = (offset: number, value: string) => header.set(encoder.encode(value), offset);
    const octal = (value: number, width: number) => {
      const s = value.toString(8);
      check(s.length < width, "Archive member is too large.");
      return s.padStart(width - 1, "0") + "\0";
    };
    put(0, file.name);
    put(100, "0000644\0");
    put(108, "0000000\0");
    put(116, "0000000\0");
    put(124, octal(bytes.length, 12));
    put(136, "00000000000\0");
    put(148, "        ");
    put(156, "0");
    put(257, "ustar\0");
    put(263, "00");
    put(
      148,
      header
        .reduce((n, b) => n + b, 0)
        .toString(8)
        .padStart(6, "0") + "\0 ",
    );
    parts.push(header, bytes, new Uint8Array((512 - (bytes.length % 512)) % 512));
  }
  parts.push(new Uint8Array(1024));
  const archive = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    archive.set(part, offset);
    offset += part.length;
  }
  return archive;
}
export async function buildYearEndPackage(
  state: State,
  year: number,
  book = "all",
  workspaceUrl?: string,
) {
  integer(year, 1, 9999);
  check(book === "all" || state.books.some((b) => b.id === book), "Choose an existing book.");
  // Export a usable source location without ever retaining access-key query/hash or userinfo.
  let sourceUrl = "";
  if (workspaceUrl) {
    const url = new URL(workspaceUrl);
    check(url.protocol === "https:" || url.protocol === "http:", "Use an HTTP workspace URL.");
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    sourceUrl = url.href;
  }
  const prefix = String(year).padStart(4, "0"),
    range = { from: `${prefix}-01-01`, through: `${prefix}-12-31` },
    includeBook = (id: string) => book === "all" || book === id;
  const reports = businessReports(state, range).filter((r) => includeBook(r.bookId));
  const transactions = transactionRecords(state).filter(
    (r) => inRange(r.date, range) && (book === "all" || r.bookIds.includes(book)),
  );
  const recordIds = new Set(transactions.map((r) => r.id)),
    evidence = evidenceManifest(state, recordIds, range, book),
    coverage = reconciliationCoverage(state, year, book),
    data = portfolioData(state);
  if (sourceUrl)
    for (const row of evidence) {
      if (row.link) row.link = new URL(row.link, sourceUrl).href;
      if (row.currentLink) row.currentLink = new URL(row.currentLink, sourceUrl).href;
    }
  const review: ReviewItem[] = [];
  for (const report of reports)
    for (const missing of report.missingOwnership)
      review.push({
        kind: "missing ownership",
        bookId: report.bookId,
        sourceId: missing.recordId,
        detail: `No dated ownership on ${missing.date}; whole-business totals retained.`,
      });
  for (const c of coverage)
    if (c.uncoveredMonths.length || c.outstandingEntryIds.length)
      review.push({
        kind: "reconciliation",
        bookId: c.bookId,
        sourceId: c.accountId,
        detail: `Uncovered months: ${c.uncoveredMonths.join("; ") || "none"}. Uncleared entry IDs: ${c.outstandingEntryIds.join("; ") || "none"}.`,
      });
  for (const item of workspaceData(state).inbox)
    if (
      includeBook(item.bookId) &&
      item.status === "new" &&
      item.recordedAt.slice(0, 10) <= range.through
    )
      review.push({
        kind: "document review",
        bookId: item.bookId,
        sourceId: item.id,
        detail: item.title,
      });
  const decisions = importDecisions(state);
  for (const batch of state.imports) {
    const bookId = state.accounts.find((a) => a.id === batch.accountId)!.bookId;
    if (!includeBook(bookId)) continue;
    for (const row of batch.rows)
      if (inRange(row.date || batch.recordedAt.slice(0, 10), range)) {
        const status = rowStatus(state, batch, row, decisions);
        if (["pending", "conflict", "rejected"].includes(status.kind))
          review.push({
            kind: `import ${status.kind}`,
            bookId,
            sourceId: `${batch.id}:${row.index}`,
            detail: status.detail,
          });
      }
  }
  for (const e of evidence)
    if (e.status === "no linked evidence" || /original deleted|original retired/.test(e.status))
      review.push({
        kind: "evidence",
        bookId: "",
        sourceId: e.recordId || e.sourceId,
        detail: `${e.filename}: ${e.status}`,
      });
  const statements = ownerStatements(state, range).filter((s) => includeBook(s.bookId));
  const loans = businessFinanceData(state).loans.filter(
    (l) => includeBook(l.lenderBookId) || includeBook(l.borrowerBookId),
  );
  const files: ArchiveFile[] = [];
  const add = (name: string, content: string) => files.push({ name, content });
  add(
    "README.txt",
    `Tillpool accountant package — ${prefix}\nWorkspace: ${state.name} (${state.id}); revision ${state.revision}; scope ${book}\nSource workspace: ${sourceUrl || "not supplied; links are relative to the original workspace"}\nDates are inclusive. Amounts are USD. Open CSV files as UTF-8; text is protected against spreadsheet formulas.\n\nsummary.csv is the existing cash/ledger summary. business-summary.csv keeps whole-business totals separate from household ownership estimates. ownership-allocations.csv allocates each dated ledger entry using ownership effective on that date. Cents use largest remainders in declared share order, symmetrically for reversals. Missing ownership remains unallocated. Outside owner records are distinct from household people. Estimates are not cash distributions or tax allocations.\n\ntransactions.csv contains every in-period financial record in scope, including voided records and business loan movements. Its appended income, expense and bank-effect columns use the selected book scope, while original full payment amounts remain intact. Voided effects are zero; signed refund amounts remain numeric. Account-effect columns are empty without an account filter. ledger.csv contains every in-period posting, including reversals. Cross-book records keep their complete participating books; a single-book ledger contains only that book. Principal is not income/expense; explicit loan interest is. ownership.csv includes all snapshots through year end, including periods beginning before this year. owner-activity.csv includes voided movements; owner-statements.csv totals active movements and shows opening/closing amounts owed. Unassigned household reimbursements are in the ledger, not attributed to an owner.\n\nevidence-manifest.csv retains original source/record IDs, filenames, recorded SHA-256 checksums, current inbox/media status and replacement links. Checksums describe stored metadata; physical file availability and checksums were not verified during package generation. Document links require the original signed-in Tillpool service (links are relative when no source workspace URL is supplied); local documents use inbox links and require their original browser or folder. Original document/receipt bytes, bank source bytes, authentication and a restorable ledger backup are not included. Preserve the original files and full recovery backup separately. manifest.json hashes every other package member; it intentionally excludes itself.\n\nreconciliation.csv reports active statements and uncovered calendar months through year end using current records. Reopened statements are excluded. unresolved-review.csv lists missing ownership, reconciliation gaps, pending/error/conflicting bank rows, new inbox items, and missing/retired evidence. It is a review aid, not a completeness certification. Configuration, void status, evidence and review state reflect this workspace revision, not a historical year-end freeze.\n\nNo tax-return preparation, tax basis, depreciation, accrual adjustments, inferred transfers, interest accrual, filing advice, or external data is provided. Have the accountant review classifications, ownership, missing evidence, and all unresolved items.\n`,
  );
  add("summary.csv", summaryCsv(state, range, book));
  add(
    "business-summary.csv",
    csv([
      [
        "Book ID",
        "Income USD",
        "Expense USD",
        "Net USD",
        "Household estimated income USD",
        "Household estimated expense USD",
        "Household estimated net USD",
        "Unallocated income USD",
        "Unallocated expense USD",
        "Missing ownership dates",
      ],
      ...reports.map((r) => [
        r.bookId,
        ...[
          r.incomeCents,
          r.expenseCents,
          r.netCents,
          r.householdIncomeCents,
          r.householdExpenseCents,
          r.householdNetCents,
          r.unallocatedIncomeCents,
          r.unallocatedExpenseCents,
        ].map(usd),
        [...new Set(r.missingOwnership.map((m) => m.date))].join("; "),
      ]),
    ]),
  );
  add("transactions.csv", transactionsCsv(state, transactions, { book }));
  add("ledger.csv", exportCsv(state, "postings", book, range));
  add("accounts.csv", exportCsv(state, "accounts", book, range));
  add("ownership.csv", exportCsv(state, "ownership", book, { through: range.through }));
  add(
    "ownership-allocations.csv",
    csv([
      [
        "Book ID",
        "Entry ID",
        "Record ID",
        "Date",
        "Ownership snapshot ID",
        "Owner ID",
        "Household person ID (empty = outside)",
        "Percent",
        "Allocated income USD",
        "Allocated expense USD",
      ],
      ...reports.flatMap((r) =>
        r.allocations.map((a) => [
          r.bookId,
          a.entryId,
          a.recordId,
          a.date,
          a.ownershipId,
          a.ownerId,
          a.personId,
          a.percent,
          usd(a.incomeCents),
          usd(a.expenseCents),
        ]),
      ),
    ]),
  );
  add(
    "owner-statements.csv",
    csv([
      [
        "Book ID",
        "Owner ID",
        "Owner name",
        "Household person ID (empty = outside)",
        "Contributions USD",
        "Draws USD",
        "Loans received USD",
        "Loans repaid USD",
        "Owner expenses USD",
        "Reimbursements USD",
        "Opening loan owed USD",
        "Closing loan owed USD",
        "Opening reimbursement owed USD",
        "Closing reimbursement owed USD",
        "Record IDs",
      ],
      ...statements.map((s) => [
        s.bookId,
        s.ownerId,
        data.owners.find((o) => o.id === s.ownerId)?.name ?? s.ownerId,
        s.personId,
        ...[
          s.contributionCents,
          s.drawCents,
          s.loanInCents,
          s.loanRepaidCents,
          s.expensePaidCents,
          s.reimbursementCents,
          s.openingLoanCents,
          s.outstandingLoanCents,
          s.openingReimbursementCents,
          s.outstandingReimbursementCents,
        ].map(usd),
        s.recordIds.join("; "),
      ]),
    ]),
  );
  add(
    "owner-activity.csv",
    csv([
      [
        "Record ID",
        "Book ID",
        "Owner ID",
        "Date",
        "Kind",
        "Amount USD",
        "Business bank account",
        "Household bank account",
        "Memo",
        "Status",
      ],
      ...data.movements
        .filter((m) => includeBook(m.bookId) && inRange(m.date, range))
        .map((m) => [
          m.id,
          m.bookId,
          m.ownerId,
          m.date,
          m.kind,
          usd(parseMoney(m.amount).toString()),
          m.accountId,
          m.householdAccountId,
          m.memo,
          active(state, m.id) ? "active" : "voided",
        ]),
    ]),
  );
  add(
    "business-loans.csv",
    csv([
      [
        "Loan ID",
        "Name",
        "Lender book",
        "Borrower book",
        "Lender bank",
        "Borrower bank",
        "Start date",
        "Status",
        "Outstanding principal through year end USD",
        "Notes",
      ],
      ...loans
        .filter((l) => l.startDate <= range.through)
        .map((l) => [
          l.id,
          l.name,
          l.lenderBookId,
          l.borrowerBookId,
          l.lenderAccountId,
          l.borrowerAccountId,
          l.startDate,
          l.archived ? "archived" : "active",
          usd(businessLoanOutstanding(state, l.id, range.through).toString()),
          l.notes,
        ]),
    ]),
  );
  add(
    "evidence-manifest.csv",
    csv([
      [
        "Record ID",
        "Source ID",
        "Source type",
        "Original filename",
        "Original SHA-256",
        "Current status",
        "Original document ID",
        "Current document ID",
        "Current filename",
        "Current SHA-256",
        "Original link",
        "Current link",
      ],
      ...evidence.map((e) => [
        e.recordId,
        e.sourceId,
        e.sourceType,
        e.filename,
        e.sha256,
        e.status,
        e.documentId,
        e.currentDocumentId,
        e.currentFilename,
        e.currentSha256,
        e.link,
        e.currentLink,
      ]),
    ]),
  );
  add(
    "reconciliation.csv",
    csv([
      [
        "Book ID",
        "Account ID",
        "Active coverage through",
        "Statement IDs",
        "Uncovered months",
        "Uncleared entry IDs through year end",
      ],
      ...coverage.map((c) => [
        c.bookId,
        c.accountId,
        c.through,
        c.statementIds.join("; "),
        c.uncoveredMonths.join("; "),
        c.outstandingEntryIds.join("; "),
      ]),
    ]),
  );
  add(
    "unresolved-review.csv",
    csv([
      ["Kind", "Book ID", "Source ID", "Detail"],
      ...review.map((r) => [r.kind, r.bookId, r.sourceId, r.detail]),
    ]),
  );
  const manifest = await Promise.all(
    files.map(async (f) => {
      const bytes = new TextEncoder().encode(f.content),
        digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      return {
        name: f.name,
        bytes: bytes.length,
        sha256: [...digest].map((b) => b.toString(16).padStart(2, "0")).join(""),
      };
    }),
  );
  add(
    "manifest.json",
    JSON.stringify(
      {
        format: "tillpool-accountant-package-1",
        workspaceId: state.id,
        revision: state.revision,
        year,
        book,
        currency: state.currency,
        range,
        files: manifest,
        evidenceChecksums: "recorded metadata; source bytes not verified",
      },
      null,
      2,
    ) + "\n",
  );
  return {
    filename: `tillpool-${prefix}-${book}-accountant.tar`,
    files,
    archive: tarArchive(files),
    reports,
    evidence,
    coverage,
    review,
  };
}

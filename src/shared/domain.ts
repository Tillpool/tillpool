import { refundDueReduction } from "./returns-finance.js";
import {
  applyFinance,
  financeAccounts,
  financialEvent,
  isFinancialKind,
  validateFinance,
} from "./finance.js";
import type { FinanceCommand, FinanceEvent } from "./finance-types.js";
import {
  applyPortfolio,
  portfolioAccounts,
  validatePortfolio,
  FINANCIAL_PORTFOLIO_KINDS,
  type PortfolioEvent,
  type PortfolioCommand,
} from "./portfolio.js";
import {
  categoryNames,
  validateWorkspace,
  validateWorkspaceValue,
  workspaceData,
  type Person,
  type WorkspaceChange,
  type WorkspaceCommand,
} from "./workspace.js";
import {
  makeImport,
  sameImport,
  validateImports,
  importDecisions,
  validateDecision,
  reviewRow,
  postingEntry,
  importPostingId,
  rowKey,
  MAX_IMPORT_REVIEW_ROWS,
  type ImportBatch,
  type ImportResolution,
  type ImportCommand,
} from "./imports.js";
import {
  makeHouseholdTransaction,
  householdEntries,
  validateHouseholdTransaction,
  type HouseholdTransaction,
  type HouseholdCommand,
  type HouseholdValidationContext,
} from "./household.js";
import {
  DomainError,
  check,
  object,
  text,
  id,
  integer,
  cents,
  canonical,
  validDate,
  timestamp,
} from "./validation.js";
import { parseMoney, parseSignedMoney } from "./money.js";
import {
  openingFor,
  paymentAccount,
  paymentAccounts,
  paymentType,
  initialOpeningEntries,
  validateAccounts,
  applyAccountCommand,
  type AccountChange,
  type AccountCommand,
  type PaymentType,
} from "./accounts.js";
import {
  activeReconciliations,
  protectsEntries,
  applyReconciliationCommand,
  validateReconciliationHistory,
  type Reconciliation,
  type ReconciliationReopen,
  type ReconciliationCommand,
} from "./reconciliation.js";
import { applyDocumentEntry, type DocumentEntryCommand } from "./document-transactions.js";
import { SCHEMA_VERSION } from "./schema.js";
export { DomainError, validDate } from "./validation.js";
export { parseMoney, parseSignedMoney, money, decimal } from "./money.js";
export { SCHEMA_VERSION } from "./schema.js";
export const TRANSFER_TYPES = [
  "owner-funding",
  "owner-withdrawal",
  "card-payment",
  "bank-transfer",
] as const;
export type TransferType = (typeof TRANSFER_TYPES)[number];
export const TRANSFER_LABELS: Record<TransferType, string> = {
  "owner-funding": "Owner funding",
  "owner-withdrawal": "Owner withdrawal",
  "card-payment": "Credit card payment",
  "bank-transfer": "Between bank accounts",
};
export const MAX_RECEIPT_BYTES = 2 * 1024 * 1024;
export const MAX_STATE_BYTES = 8 * 1024 * 1024;
export type Category = string;
export type IncomeCategory = string;
export type IncomeChannel = string;
export type BookId = string;
export type AccountKind = "asset" | "liability" | "expense" | "equity" | "income";
export interface Book {
  id: BookId;
  name: string;
  owner: string;
  kind: "household" | "business";
}
export interface Account {
  id: string;
  bookId: BookId;
  name: string;
  kind: AccountKind;
  paymentType?: PaymentType;
  baseName?: string;
  openingDate?: string;
  openingCents?: string;
}
export interface Posting {
  accountId: string;
  side: "debit" | "credit";
  cents: string;
}
export interface Entry {
  id: string;
  bookId: BookId;
  date: string;
  memo: string;
  linkId: string;
  kind:
    | "opening"
    | "purchase"
    | "repayment"
    | "income"
    | "household"
    | "transfer"
    | "void"
    | "account-opening"
    | "opening-change"
    | "portfolio";
  postings: Posting[];
}
export interface Receipt {
  id: string;
  name: string;
  type: string;
  size: number;
  sha256: string;
  data: string;
}
export interface Purchase {
  id: string;
  bookId: BookId;
  date: string;
  payee: string;
  memo: string;
  category: Category;
  totalCents: string;
  businessCents: string;
  personalCents: string;
  businessBasisPoints: number;
  fundingAccountId: string;
  repaidCents: string;
  receiptIds: string[];
}
export interface Repayment {
  id: string;
  purchaseId: string;
  date: string;
  cents: string;
  destinationAccountId: string;
  sourceAccountId: string;
}
export interface Income {
  id: string;
  bookId: BookId;
  date: string;
  payer: string;
  category: IncomeCategory;
  channel: IncomeChannel;
  reference: string;
  memo: string;
  grossCents: string;
  feesCents: string;
  netCents: string;
  destinationAccountId: string;
  receiptIds: string[];
}
export interface State {
  schemaVersion: typeof SCHEMA_VERSION;
  portfolioEvents: PortfolioEvent[];
  financeEvents: FinanceEvent[];
  people: Person[];
  workspaceChanges: WorkspaceChange[];
  id: string;
  name: string;
  createdAt: string;
  openingDate: string;
  currency: "USD";
  revision: number;
  books: Book[];
  accounts: Account[];
  purchases: Purchase[];
  repayments: Repayment[];
  incomes: Income[];
  householdTransactions: HouseholdTransaction[];
  imports: ImportBatch[];
  importResolutions: ImportResolution[];
  transfers: Transfer[];
  accountChanges: AccountChange[];
  reconciliations: Reconciliation[];
  reconciliationReopens: ReconciliationReopen[];
  voids: VoidRecord[];
  entries: Entry[];
  receipts: Receipt[];
  operations: { id: string; fingerprint: string }[];
}
export interface Transfer {
  id: string;
  bookId: BookId;
  date: string;
  type: TransferType;
  cents: string;
  memo: string;
  fromAccountId: string;
  toAccountId: string;
}
export interface VoidRecord {
  id: string;
  targetId: string;
  reason: string;
  recordedAt: string;
}
export interface Workspace {
  slotId: string;
  state: State;
}
export interface Setup {
  name: string;
  mainBalance: string;
  mainCardBalance: string;
  openingDate?: string;
  utcOffsetMinutes?: number;
  people: string[];
  businesses: { name: string; owner: string; balance: string; cardBalance: string }[];
}
export type FinancialCommand =
  | HouseholdCommand
  | {
      id: string;
      expectedRevision: number;
      type: "transfer";
      payload: {
        bookId: BookId;
        date: string;
        type: TransferType;
        amount: string;
        memo: string;
        fromAccountId?: string;
        toAccountId?: string;
      };
    }
  | {
      id: string;
      expectedRevision: number;
      type: "void";
      payload: { targetId: string; reason: string; recordedAt: string };
    }
  | {
      id: string;
      expectedRevision: number;
      type: "income";
      payload: {
        bookId: BookId;
        date: string;
        payer: string;
        category: IncomeCategory;
        channel: IncomeChannel;
        reference: string;
        memo: string;
        gross: string;
        fees: string;
        destinationAccountId: string;
        receipt?: Receipt;
      };
    }
  | {
      id: string;
      expectedRevision: number;
      type: "purchase";
      payload: {
        bookId: BookId;
        date: string;
        payee: string;
        memo: string;
        category: Category;
        total: string;
        businessPercent: string;
        fundingAccountId: string;
        receipt?: Receipt;
      };
    }
  | {
      id: string;
      expectedRevision: number;
      type: "repayment";
      payload: {
        purchaseId: string;
        date: string;
        amount: string;
        destinationAccountId: string;
        sourceAccountId?: string;
      };
    };
export type Command =
  | FinancialCommand
  | FinanceCommand
  | DocumentEntryCommand
  | AccountCommand
  | ReconciliationCommand
  | ImportCommand
  | WorkspaceCommand
  | PortfolioCommand;
function posting(accountId: string, side: Posting["side"], n: bigint): Posting[] {
  return n === 0n ? [] : [{ accountId, side, cents: n.toString() }];
}
function newEntry(
  idValue: string,
  bookId: BookId,
  date: string,
  memo: string,
  linkId: string,
  kind: Entry["kind"],
  postings: Posting[],
): Entry {
  return { id: idValue, bookId, date, memo, linkId, kind, postings };
}
export function createState(setup: Setup, datasetId: string, createdAt: string): State {
  object(setup);
  if (setup.utcOffsetMinutes !== undefined) {
    const offset = integer(setup.utcOffsetMinutes, -840, 840);
    const instant = new Date(createdAt);
    check(Number.isFinite(instant.getTime()), "Use a valid creation timestamp.");
    const local = new Date(instant.getTime() - offset * 60000).toISOString().slice(0, -1);
    const magnitude = Math.abs(offset);
    createdAt = `${local}${offset > 0 ? "-" : "+"}${String(Math.floor(magnitude / 60)).padStart(2, "0")}:${String(magnitude % 60).padStart(2, "0")}`;
  }
  const name = text(setup.name, "Household name");
  check(
    Array.isArray(setup.people) && setup.people.length <= 1000,
    "Use a valid list of household members.",
  );
  check(
    Array.isArray(setup.businesses) && setup.businesses.length <= 100,
    "Use at most 100 initial businesses.",
  );
  const businessSetups = setup.businesses;
  const joinedPeople = setup.people.filter(Boolean).join(" & ");
  const books: Book[] = [
    {
      id: "household",
      name,
      owner: joinedPeople && joinedPeople.length <= 300 ? joinedPeople : name,
      kind: "household",
    },
    ...businessSetups.map((b, index) => ({
      id: index === 0 ? "business-a" : index === 1 ? "business-b" : `business-${index + 1}`,
      name: text(b.name, "Business name"),
      owner: text(b.owner, "Owner"),
      kind: "business" as const,
    })),
  ];
  const people: Person[] = setup.people.map((person, index) => ({
    id: `person-${index + 1}`,
    name: text(person, "Person name"),
    archived: false,
  }));
  const accounts: Account[] = [];
  for (const b of books) {
    for (const [suffix, label, kind] of [
      ["bank", b.kind === "household" ? "Main checking" : "Business checking", "asset"],
      ["card", b.kind === "household" ? "Main credit card" : "Business credit card", "liability"],
      ["expense", b.kind === "household" ? "Personal spending" : "Operating expenses", "expense"],
      ["equity", "Opening balance / owner funding", "equity"],
    ] as const)
      accounts.push({ id: `${b.id}.${suffix}`, bookId: b.id, name: label, kind });
  }
  for (const b of books.filter((b) => b.kind === "business")) {
    accounts.push(
      incomeAccount(b.id),
      { id: `${b.id}.owner-due`, bookId: b.id, name: "Owed to household", kind: "liability" },
      { id: `${b.id}.draw`, bookId: b.id, name: "Owner personal use", kind: "equity" },
      {
        id: `household.due.${b.id}`,
        bookId: "household",
        name: `Due from ${b.name}`,
        kind: "asset",
      },
    );
  }
  accounts.push(incomeAccount("household"));
  const state: State = {
    schemaVersion: SCHEMA_VERSION,
    people,
    workspaceChanges: [],
    portfolioEvents: [],
    financeEvents: [],
    id: id(datasetId),
    name,
    createdAt: text(createdAt, "Creation timestamp", 40),
    openingDate: validDate(setup.openingDate ?? createdAt.slice(0, 10)),
    currency: "USD",
    revision: 1,
    books,
    accounts,
    purchases: [],
    repayments: [],
    incomes: [],
    householdTransactions: [],
    imports: [],
    importResolutions: [],
    transfers: [],
    accountChanges: [],
    reconciliations: [],
    reconciliationReopens: [],
    voids: [],
    entries: [],
    receipts: [],
    operations: [],
  };
  for (const [bookId, bank, card] of [
    ["household", setup.mainBalance, setup.mainCardBalance],
    ...businessSetups.map((b, index) => [books[index + 1]!.id, b.balance, b.cardBalance]),
  ]) {
    for (const [suffix, amount] of [
      ["bank", bank],
      ["card", card],
    ] as const) {
      const account = state.accounts.find((a) => a.id === `${bookId}.${suffix}`)!;
      account.paymentType = suffix;
      account.baseName = account.name;
      account.openingDate = state.openingDate;
      account.openingCents = parseSignedMoney(amount!).toString();
    }
  }
  state.entries.push(...initialOpeningEntries(state));
  return validateState(state);
}
export function transferAccounts(
  t: Pick<Transfer, "bookId" | "type"> & Partial<Pick<Transfer, "fromAccountId" | "toAccountId">>,
): { from: string; to: string } {
  if (t.fromAccountId && t.toAccountId) return { from: t.fromAccountId, to: t.toAccountId };
  if (t.type === "card-payment") return { from: `${t.bookId}.bank`, to: `${t.bookId}.card` };
  if (t.type === "bank-transfer") return { from: `${t.bookId}.bank`, to: `${t.bookId}.bank` };
  return t.type === "owner-funding"
    ? { from: "household.bank", to: `${t.bookId}.bank` }
    : { from: `${t.bookId}.bank`, to: "household.bank" };
}
function validateTransferRoute(
  state: State,
  t: Pick<Transfer, "bookId" | "type" | "fromAccountId" | "toAccountId">,
  accountsById?: Map<string, Account>,
): void {
  const route = { from: t.fromAccountId, to: t.toAccountId };
  const checkAcc = (accountId: string, bookId: BookId, type: PaymentType) => {
    if (accountsById) {
      const a = accountsById.get(accountId);
      check(
        a && a.bookId === bookId && paymentType(a) === type,
        "Choose a bank/card account in the correct book.",
      );
    } else paymentAccount(state, accountId, bookId, type);
  };
  if (t.type === "card-payment" || t.type === "bank-transfer") {
    checkAcc(route.from, t.bookId, "bank");
    checkAcc(route.to, t.bookId, t.type === "card-payment" ? "card" : "bank");
  } else {
    check(t.bookId !== "household", "Owner funding and withdrawals require a business book.");
    checkAcc(route.from, t.type === "owner-funding" ? "household" : t.bookId, "bank");
    checkAcc(route.to, t.type === "owner-funding" ? t.bookId : "household", "bank");
  }
  check(route.from !== route.to, "Choose two different accounts.");
}

/** Dated ledger preview only. A negative card balance represents a credit. */
export function transferPreview(
  state: State,
  draft: Pick<Transfer, "bookId" | "type" | "date"> &
    Partial<Pick<Transfer, "fromAccountId" | "toAccountId">>,
  amount: bigint | null,
) {
  const { from, to } = transferAccounts(draft);
  validateTransferRoute(state, { ...draft, fromAccountId: from, toAccountId: to });
  const range = { through: validDate(draft.date) };
  for (const id of [from, to]) {
    const opened = openingFor(state, paymentAccount(state, id)).date;
    check(draft.date >= opened, "Choose a transfer date on or after both accounts opened.");
  }
  const source = accountBalance(state, from, range);
  const destination = accountBalance(state, to, range);
  return {
    source,
    destination,
    after:
      amount !== null && amount > 0n
        ? {
            source: source - amount,
            destination:
              draft.type === "card-payment" ? destination - amount : destination + amount,
          }
        : null,
  };
}

function transferEntries(t: Transfer): Entry[] {
  const n = BigInt(t.cents),
    memo = TRANSFER_LABELS[t.type],
    route = { from: t.fromAccountId, to: t.toAccountId };
  if (t.type === "card-payment" || t.type === "bank-transfer")
    return [
      newEntry(`${t.id}.payment`, t.bookId, t.date, memo, t.id, "transfer", [
        ...posting(route.to, "debit", n),
        ...posting(route.from, "credit", n),
      ]),
    ];
  const funding = t.type === "owner-funding";
  return [
    newEntry(
      `${t.id}.business`,
      t.bookId,
      t.date,
      memo,
      t.id,
      "transfer",
      funding
        ? [...posting(route.to, "debit", n), ...posting(`${t.bookId}.equity`, "credit", n)]
        : [...posting(`${t.bookId}.draw`, "debit", n), ...posting(route.from, "credit", n)],
    ),
    newEntry(
      `${t.id}.household`,
      "household",
      t.date,
      memo,
      t.id,
      "transfer",
      funding
        ? [...posting("household.equity", "debit", n), ...posting(route.from, "credit", n)]
        : [...posting(route.to, "debit", n), ...posting("household.equity", "credit", n)],
    ),
  ];
}
function incomeAccount(bookId: BookId): Account {
  return {
    id: `${bookId}.income`,
    bookId,
    name: bookId === "household" ? "Household income (deposits)" : "Business income",
    kind: "income",
  };
}
function incomeEntries(i: Income): Entry[] {
  return [
    newEntry(`${i.id}.business`, i.bookId, i.date, i.payer, i.id, "income", [
      ...posting(i.destinationAccountId, "debit", BigInt(i.netCents)),
      ...posting(`${i.bookId}.expense`, "debit", BigInt(i.feesCents)),
      ...posting(`${i.bookId}.income`, "credit", BigInt(i.grossCents)),
    ]),
  ];
}
function purchaseEntries(p: Purchase): Entry[] {
  const total = BigInt(p.totalCents),
    business = BigInt(p.businessCents),
    personal = BigInt(p.personalCents);
  if (p.fundingAccountId.startsWith("household."))
    return [
      newEntry(`${p.id}.household`, "household", p.date, p.payee, p.id, "purchase", [
        ...posting(`household.due.${p.bookId}`, "debit", business),
        ...posting("household.expense", "debit", personal),
        ...posting(p.fundingAccountId, "credit", total),
      ]),
      newEntry(`${p.id}.business`, p.bookId, p.date, p.payee, p.id, "purchase", [
        ...posting(`${p.bookId}.expense`, "debit", business),
        ...posting(`${p.bookId}.owner-due`, "credit", business),
      ]),
    ];
  const result = [
    newEntry(`${p.id}.business`, p.bookId, p.date, p.payee, p.id, "purchase", [
      ...posting(`${p.bookId}.expense`, "debit", business),
      ...posting(`${p.bookId}.draw`, "debit", personal),
      ...posting(p.fundingAccountId, "credit", total),
    ]),
  ];
  if (personal > 0n)
    result.push(
      newEntry(`${p.id}.household`, "household", p.date, p.payee, p.id, "purchase", [
        ...posting("household.expense", "debit", personal),
        ...posting("household.equity", "credit", personal),
      ]),
    );
  return result;
}
function repaymentEntries(r: Repayment, p: Purchase): Entry[] {
  const n = BigInt(r.cents);
  return [
    newEntry(`${r.id}.business`, p.bookId, r.date, `Repayment: ${p.payee}`, r.id, "repayment", [
      ...posting(`${p.bookId}.owner-due`, "debit", n),
      ...posting(r.sourceAccountId, "credit", n),
    ]),
    newEntry(`${r.id}.household`, "household", r.date, `Repayment: ${p.payee}`, r.id, "repayment", [
      ...posting(r.destinationAccountId, "debit", n),
      ...posting(`household.due.${p.bookId}`, "credit", n),
    ]),
  ];
}
export function voidFor(state: State, targetId: string): VoidRecord | undefined {
  return state.voids.find((v) => v.targetId === targetId);
}
/** Live commands and recovery must admit the same kinds of correction targets. */
function eligibleVoidTarget(
  state: Pick<
    State,
    | "purchases"
    | "incomes"
    | "repayments"
    | "transfers"
    | "householdTransactions"
    | "portfolioEvents"
    | "financeEvents"
  >,
  targetId: string,
  originals: Entry[],
): boolean {
  // Invoice allocations have correction history without ledger postings.
  return (
    financialEvent(state, targetId) ||
    state.portfolioEvents.some((e) => e.id === targetId && e.type === "invoice-payment") ||
    (originals.length > 0 &&
      [
        ...state.purchases,
        ...state.incomes,
        ...state.repayments,
        ...state.transfers,
        ...state.householdTransactions,
        ...state.portfolioEvents.filter((e) =>
          (FINANCIAL_PORTFOLIO_KINDS as readonly string[]).includes(e.type),
        ),
      ].some((r) => r.id === targetId))
  );
}
function reversalEntries(v: VoidRecord, originals: Entry[]): Entry[] {
  return originals.map((e, index) => ({
    ...e,
    id: `${v.id}.reversal.${index}`,
    linkId: v.id,
    kind: "void",
    memo: `Void: ${e.memo}`.slice(0, 200),
    postings: e.postings.map((p) => ({ ...p, side: p.side === "debit" ? "credit" : "debit" })),
  }));
}
function activeRepaid(state: State, purchaseId: string): bigint {
  return state.repayments
    .filter((r) => r.purchaseId === purchaseId && !voidFor(state, r.id))
    .reduce((sum, r) => sum + BigInt(cents(r.cents, true)), 0n);
}
export function purchaseOutstanding(state: State, purchase: Purchase, through?: string): bigint {
  if (through) validDate(through);
  if (through && purchase.date > through) return 0n;
  if (!purchase.fundingAccountId.startsWith("household.") || voidFor(state, purchase.id)) return 0n;
  return (
    BigInt(purchase.businessCents) -
    refundDueReduction(state, purchase.id, purchase.bookId, through) -
    state.repayments
      .filter(
        (r) =>
          r.purchaseId === purchase.id && !voidFor(state, r.id) && (!through || r.date <= through),
      )
      .reduce((sum, r) => sum + BigInt(r.cents), 0n)
  );
}
export function validateReceipt(value: unknown): Receipt {
  const r = object(value);
  const result: Receipt = {
    id: id(r.id),
    name: text(r.name, "Receipt filename", 160),
    type: text(r.type, "Receipt type", 100),
    size: integer(r.size, 1, MAX_RECEIPT_BYTES),
    sha256: text(r.sha256, "Receipt checksum", 64),
    data: text(r.data, "Receipt data", Math.ceil(MAX_RECEIPT_BYTES / 3) * 4 + 4),
  };
  check(
    /^[a-f0-9]{64}$/.test(result.sha256) &&
      /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(result.data),
    "Invalid receipt encoding.",
  );
  check(atob(result.data).length === result.size, "Receipt length does not match its contents.");
  return result;
}
function cloneStateForMutation(input: State): State {
  return {
    ...input,
    books: [...input.books],
    accounts: [...input.accounts],
    purchases: [...input.purchases],
    repayments: [...input.repayments],
    incomes: [...input.incomes],
    householdTransactions: [...input.householdTransactions],
    imports: [...input.imports],
    importResolutions: [...input.importResolutions],
    transfers: [...input.transfers],
    accountChanges: [...input.accountChanges],
    reconciliations: [...input.reconciliations],
    reconciliationReopens: [...input.reconciliationReopens],
    voids: [...input.voids],
    entries: [...input.entries],
    receipts: [...input.receipts],
    operations: [...input.operations],
    people: [...input.people],
    workspaceChanges: [...input.workspaceChanges],
    portfolioEvents: [...input.portfolioEvents],
    financeEvents: [...input.financeEvents],
  };
}
export function applyCommand(input: State, command: Command): State {
  return apply(input, command, true, undefined, "deep");
}
/** Apply a command to an already-validated immutable snapshot, returning the validated state and its JSON. */
export function applyValidatedCommand(
  input: State,
  command: Command,
): { state: State; serialized: string; unchanged: boolean } {
  const next = apply(input, command, false, undefined, "shallow");
  if (next === input) return { state: input, serialized: "", unchanged: true };
  const validated = validateStateInternal(next);
  return { state: validated.state, serialized: validated.serialized, unchanged: false };
}
function apply(
  input: State,
  command: Command,
  validate: boolean,
  preservedIncomeChannel?: string,
  clone: "deep" | "shallow" | "none" = "deep",
): State {
  if (validate) input = validateState(input);
  const raw = object(command);
  id(raw.id);
  integer(raw.expectedRevision, 1, 100001);
  // Match the server's JSON command boundary in browser mode, too. Optional
  // undefined fields must disappear before both storage and fingerprinting so
  // a JSON backup can retain the same audit history.
  const payload = object(JSON.parse(JSON.stringify(object(raw.payload))));
  let normalized = { ...payload };
  if (
    ["purchase", "income", "household-income", "personal-expense"].includes(raw.type as string) &&
    payload.receipt
  ) {
    const r = validateReceipt(payload.receipt);
    normalized.receipt = { ...r, data: undefined };
  }
  if (raw.type === "import-file") {
    const b = makeImport(input, raw.id as string, payload);
    normalized = {
      accountId: b.accountId,
      fileName: b.fileName,
      sourceText: undefined,
      sha256: b.sha256,
      mapping: b.mapping,
      recordedAt: b.recordedAt,
    };
  }
  if (raw.type === "document-entry" && payload.entry) {
    const entry = object(payload.entry),
      entryPayload = object(entry.payload);
    if (entryPayload.receipt)
      normalized.entry = {
        ...entry,
        payload: {
          ...entryPayload,
          receipt: { ...validateReceipt(entryPayload.receipt), data: null },
        },
      };
  }
  if (raw.type === "import-review") {
    check(
      Array.isArray(payload.actions) &&
        payload.actions.length > 0 &&
        payload.actions.length <= MAX_IMPORT_REVIEW_ROWS,
      "Review between 1 and 50 rows at a time.",
    );
    normalized = {
      batchId: id(payload.batchId),
      actions: payload.actions.map(validateDecision),
      recordedAt: timestamp(payload.recordedAt),
    };
  }
  const fingerprint = canonical({ type: raw.type, payload: normalized });
  const existing = input.operations.find((o) => o.id === raw.id);
  if (existing) {
    check(
      existing.fingerprint === fingerprint,
      "An operation ID was reused for a different change.",
    );
    return input;
  }
  if (raw.type === "import-file" && sameImport(input, payload)) return input;
  if (input.revision !== raw.expectedRevision)
    throw new DomainError(
      "Records changed. Refresh and review your draft before posting.",
      "conflict",
    );
  let state =
    clone === "deep"
      ? structuredClone(input)
      : clone === "shallow"
        ? cloneStateForMutation(input)
        : input;
  if (raw.type === "document-entry") {
    state = applyDocumentEntry(state, raw.id as string, payload, (current, child, channel) =>
      apply(current, child, false, channel, "none"),
    );
    state.operations.find((o) => o.id === raw.id)!.fingerprint = fingerprint;
    state.workspaceChanges.find((c) => c.id === raw.id)!.documentCommand =
      JSON.parse(fingerprint).payload;
    return validate ? validateState(state) : state;
  } else if (raw.type === "finance-change") {
    applyFinance(state, raw.id as string, payload);
  } else if (raw.type === "portfolio-change") {
    applyPortfolio(state, raw.id as string, payload);
  } else if (raw.type === "workspace-change") {
    const kind = payload.kind as WorkspaceChange["type"];
    validateWorkspaceValue(state, kind, payload.value);
    const value = structuredClone(payload.value) as WorkspaceChange["value"];
    if (kind === "book") {
      const b = value as import("./workspace.js").NewBook;
      state.books.push({ ...b, kind: "business" });
      for (const [suffix, name, kind] of [
        ["bank", "Business checking", "asset"],
        ["card", "Business credit card", "liability"],
        ["expense", "Operating expenses", "expense"],
        ["equity", "Opening balance / owner funding", "equity"],
        ["income", "Business income", "income"],
        ["owner-due", "Owed to household", "liability"],
        ["draw", "Owner personal use", "equity"],
      ] as const) {
        state.accounts.push({
          id: `${b.id}.${suffix}`,
          bookId: b.id,
          name,
          kind,
          ...(suffix === "bank" || suffix === "card"
            ? {
                paymentType: suffix,
                baseName: name,
                openingDate: state.openingDate,
                openingCents: "0",
              }
            : {}),
        });
      }
      state.accounts.push({
        id: `household.due.${b.id}`,
        bookId: "household",
        name: `Due from ${b.name}`,
        kind: "asset",
      });
    }
    state.workspaceChanges.push({ id: raw.id as string, type: kind, value } as WorkspaceChange);
  } else if (raw.type === "import-file") {
    state.imports.push(makeImport(state, raw.id as string, payload));
  } else if (raw.type === "import-review") {
    const batch = state.imports.find((b) => b.id === payload.batchId);
    check(batch, "Choose a saved import.");
    check(
      Array.isArray(payload.actions) && payload.actions.length > 0 && payload.actions.length <= 50,
      "Review between 1 and 50 rows at a time.",
    );
    const actions = payload.actions.map(validateDecision);
    check(
      new Set(actions.map((a) => a.rowIndex)).size === actions.length,
      "Review each row once per submission.",
    );
    const review: ImportResolution = {
      id: raw.id as string,
      batchId: batch.id,
      actions: [],
      recordedAt: timestamp(payload.recordedAt),
    };
    const decisions = importDecisions(state);
    for (const a of actions) {
      const row = batch.rows.find((r) => r.index === a.rowIndex);
      check(row, "Missing imported row.");
      reviewRow(state, batch, row, a, decisions);
      if (a.action === "post") {
        const recordId = importPostingId(review.id, row.index);
        check(!state.operations.some((o) => o.id === recordId), "Import posting ID already used.");
        state = apply(
          state,
          { ...a.posting, id: recordId, expectedRevision: state.revision },
          false,
          undefined,
          "none",
        );
        review.actions.push({ ...a, entryId: postingEntry(state, batch, row, recordId).id });
      } else review.actions.push(a);
      decisions.set(rowKey(batch, row), review.actions.at(-1)!);
    }
    state.importResolutions.push(review);
  } else if (raw.type === "purchase") {
    check(
      state.books.some((b) => b.id === payload.bookId && b.kind === "business"),
      "Select a business.",
    );
    const bookId = payload.bookId as string;
    const total = parseMoney(text(payload.total, "Amount", 30));
    check(total > 0n, "Amount must be greater than zero.");
    const basis = parseMoney(text(payload.businessPercent, "Business percentage", 10));
    check(basis > 0n && basis <= 10000n, "Business use must be greater than 0 and at most 100%.");
    const business = (total * basis + 5000n) / 10000n;
    check(business > 0n, "Business allocation rounds to zero.");
    const source = text(payload.fundingAccountId, "Funding account", 80);
    const funding = paymentAccount(state, source);
    check(
      funding.bookId === "household" || funding.bookId === bookId,
      "Choose the household or this business's bank/card account.",
    );
    check(
      categoryNames(state, "business-expense").includes(payload.category as string),
      "Select an operating-cost category.",
    );
    const p: Purchase = {
      id: raw.id as string,
      bookId,
      date: validDate(payload.date),
      payee: text(payload.payee, "Payee"),
      memo: text(payload.memo, "Business purpose", 500, true),
      category: payload.category as Category,
      totalCents: total.toString(),
      businessCents: business.toString(),
      personalCents: (total - business).toString(),
      businessBasisPoints: Number(basis),
      fundingAccountId: source,
      repaidCents: "0",
      receiptIds: [],
    };
    if (payload.receipt) {
      const receipt = validateReceipt(payload.receipt);
      check(!state.receipts.some((r) => r.id === receipt.id), "Duplicate receipt ID.");
      state.receipts.push(receipt);
      p.receiptIds.push(receipt.id);
    }
    state.purchases.push(p);
    state.entries.push(...purchaseEntries(p));
  } else if (raw.type === "income") {
    check(
      state.books.some((b) => b.id === payload.bookId && b.kind === "business"),
      "Select a business.",
    );
    const bookId = payload.bookId as string;
    const gross = parseMoney(text(payload.gross, "Gross income", 30));
    const fees = parseMoney(text(payload.fees, "Fees withheld", 30));
    check(
      gross > 0n && fees < gross,
      "Gross income must be positive and fees must be less than gross income.",
    );
    const destination = paymentAccount(state, payload.destinationAccountId, bookId, "bank");
    check(
      categoryNames(state, "business-income").includes(payload.category as string),
      "Select an income category.",
    );
    check(
      categoryNames(state, "channel").includes(payload.channel as string) ||
        (preservedIncomeChannel !== undefined && preservedIncomeChannel === payload.channel),
      "Select an income channel.",
    );
    const income: Income = {
      id: raw.id as string,
      bookId,
      date: validDate(payload.date),
      payer: text(payload.payer, "Payer"),
      category: payload.category as IncomeCategory,
      channel: payload.channel as IncomeChannel,
      reference: text(payload.reference, "Payment reference", 100, true),
      memo: text(payload.memo, "Income note", 500, true),
      grossCents: gross.toString(),
      feesCents: fees.toString(),
      netCents: (gross - fees).toString(),
      destinationAccountId: destination.id,
      receiptIds: [],
    };
    if (payload.receipt) {
      const receipt = validateReceipt(payload.receipt);
      check(!state.receipts.some((r) => r.id === receipt.id), "Duplicate receipt ID.");
      state.receipts.push(receipt);
      income.receiptIds.push(receipt.id);
    }
    state.incomes.push(income);
    state.entries.push(...incomeEntries(income));
  } else if (raw.type === "household-income" || raw.type === "personal-expense") {
    const transaction = makeHouseholdTransaction(state, raw.id as string, raw.type, payload);
    if (payload.receipt) {
      const receipt = validateReceipt(payload.receipt);
      check(!state.receipts.some((r) => r.id === receipt.id), "Duplicate receipt ID.");
      state.receipts.push(receipt);
      transaction.receiptIds.push(receipt.id);
    }
    state.householdTransactions.push(transaction);
    state.entries.push(...householdEntries(transaction));
  } else if (raw.type === "repayment") {
    const p = state.purchases.find((p) => p.id === payload.purchaseId);
    check(
      p && !voidFor(state, p.id) && p.fundingAccountId.startsWith("household."),
      "This purchase has no household-funded balance.",
    );
    const n = parseMoney(text(payload.amount, "Repayment amount", 30));
    check(
      n > 0n && n <= purchaseOutstanding(state, p),
      "Repayment must be positive and no more than the outstanding amount.",
    );
    const destination = paymentAccount(state, payload.destinationAccountId, "household");
    const source = paymentAccount(
      state,
      payload.sourceAccountId ?? `${p.bookId}.bank`,
      p.bookId,
      "bank",
    );
    const r: Repayment = {
      id: raw.id as string,
      purchaseId: p.id,
      date: validDate(payload.date),
      cents: n.toString(),
      destinationAccountId: destination.id,
      sourceAccountId: source.id,
    };
    check(r.date >= p.date, "A repayment cannot be dated before its purchase.");
    state.repayments.push(r);
    state.entries.push(...repaymentEntries(r, p));
    const purchaseIndex = state.purchases.indexOf(p);
    state.purchases[purchaseIndex] = { ...p, repaidCents: (BigInt(p.repaidCents) + n).toString() };
  } else if (raw.type === "transfer") {
    const type = payload.type as TransferType;
    check(TRANSFER_TYPES.includes(type), "Select a supported transfer type.");
    const bookId = payload.bookId as BookId;
    check(
      state.books.some((b) => b.id === bookId) &&
        (["card-payment", "bank-transfer"].includes(type) || bookId !== "household"),
      "Owner funding and withdrawals require a business book.",
    );
    const n = parseMoney(text(payload.amount, "Transfer amount", 30));
    check(n > 0n, "Transfer amount must be positive.");
    const transfer: Transfer = {
      id: raw.id as string,
      bookId,
      type,
      date: validDate(payload.date),
      cents: n.toString(),
      memo: text(payload.memo, "Transfer note", 500, true),
      fromAccountId: transferAccounts({ bookId, type }).from,
      toAccountId: transferAccounts({ bookId, type }).to,
    };
    if (payload.fromAccountId !== undefined) transfer.fromAccountId = id(payload.fromAccountId);
    if (payload.toAccountId !== undefined) transfer.toAccountId = id(payload.toAccountId);
    validateTransferRoute(state, transfer);
    state.transfers.push(transfer);
    state.entries.push(...transferEntries(transfer));
  } else if (["account-create", "account-rename", "account-opening"].includes(raw.type as string)) {
    if (raw.type === "account-opening")
      check(
        activeReconciliations(state, payload.accountId as string).length === 0,
        "Reopen completed statements before correcting this opening balance.",
      );
    applyAccountCommand(state, raw.id as string, raw.type as string, payload);
  } else if (raw.type === "reconcile" || raw.type === "reconciliation-reopen") {
    applyReconciliationCommand(state, raw.id as string, raw.type, payload);
  } else if (raw.type === "void") {
    const targetId = id(payload.targetId);
    const originals = state.entries.filter((e) => e.linkId === targetId && e.kind !== "void");
    check(
      eligibleVoidTarget(state, targetId, originals) && !voidFor(state, targetId),
      "Choose an active income, expense, repayment, transfer, or invoice payment link.",
    );
    check(
      !protectsEntries(state, originals),
      "Reopen the reconciled statement before voiding this record.",
    );
    const purchase = state.purchases.find((p) => p.id === targetId);
    check(
      !purchase || activeRepaid(state, purchase.id) === 0n,
      "Void the linked repayments before voiding this expense.",
    );
    const v: VoidRecord = {
      id: raw.id as string,
      targetId,
      reason: text(payload.reason, "Correction reason", 500),
      recordedAt: text(payload.recordedAt, "Correction timestamp", 24),
    };
    state.voids.push(v);
    state.entries.push(...reversalEntries(v, originals));
    const repayment = state.repayments.find((r) => r.id === targetId);
    if (repayment) {
      const linkedIndex = state.purchases.findIndex((p) => p.id === repayment.purchaseId);
      const linked = state.purchases[linkedIndex]!;
      state.purchases[linkedIndex] = {
        ...linked,
        repaidCents: activeRepaid(state, linked.id).toString(),
      };
    }
  } else throw new DomainError("Unknown command.");
  state.operations.push({ id: raw.id as string, fingerprint });
  state.revision += 1;
  return validate ? validateState(state) : state;
}
function postingsEqual(want: Posting[], actual: Posting[]): boolean {
  if (want.length !== actual.length) return false;
  for (let i = 0; i < want.length; i++) {
    const w = want[i]!,
      a = actual[i]!;
    if (
      Object.keys(a).length !== 3 ||
      a.accountId !== w.accountId ||
      a.side !== w.side ||
      a.cents !== w.cents
    )
      return false;
  }
  return true;
}
function entriesEqual(want: Entry, actual: Entry): boolean {
  return (
    Object.keys(actual).length === 7 &&
    actual.id === want.id &&
    actual.bookId === want.bookId &&
    actual.date === want.date &&
    actual.memo === want.memo &&
    actual.linkId === want.linkId &&
    actual.kind === want.kind &&
    postingsEqual(want.postings, actual.postings)
  );
}
function openingEntriesEqual(want: Entry, actual: Entry): boolean {
  if (
    Object.keys(actual).length !== 7 ||
    actual.id !== want.id ||
    actual.bookId !== want.bookId ||
    actual.date !== want.date ||
    actual.linkId !== want.linkId ||
    actual.kind !== want.kind ||
    want.postings.length !== actual.postings.length
  )
    return false;
  const wp = [...want.postings].sort((a, b) => a.accountId.localeCompare(b.accountId));
  const ap = [...actual.postings].sort((a, b) => a.accountId.localeCompare(b.accountId));
  return postingsEqual(wp, ap);
}
function withinMaxStateBytes(serialized: string): boolean {
  if (serialized.length > MAX_STATE_BYTES) return false;
  // Every UTF-16 code unit encodes to at most 3 UTF-8 bytes.
  if (serialized.length * 3 <= MAX_STATE_BYTES) return true;
  let bytes = 0;
  for (let i = 0; i < serialized.length; i++) {
    const code = serialized.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i++;
    } else bytes += 3;
    if (bytes > MAX_STATE_BYTES) return false;
  }
  return true;
}
function paymentAccountFromMap(
  accountsById: Map<string, Account>,
  accountId: unknown,
  bookId?: BookId,
  type?: PaymentType,
): Account {
  const a = typeof accountId === "string" ? accountsById.get(accountId) : undefined;
  check(
    a && paymentType(a) && (!bookId || a.bookId === bookId) && (!type || paymentType(a) === type),
    "Choose a bank/card account in the correct book.",
  );
  return a;
}
function unique<T>(values: T[], getId: (v: T) => string) {
  const seen = new Set<string>();
  for (const value of values) {
    object(value);
    const key = getId(value);
    check(!seen.has(key), "Duplicate record IDs.");
    seen.add(key);
  }
}
export function validateState(value: unknown): State {
  return validateStateInternal(value).state;
}
export function validateStateSerialized(value: unknown): { state: State; serialized: string } {
  return validateStateInternal(value);
}
function validateStateInternal(value: unknown): { state: State; serialized: string } {
  const s = object(value);
  check(
    s.schemaVersion === SCHEMA_VERSION && s.currency === "USD",
    "Unsupported dataset version or currency.",
  );
  id(s.id);
  text(s.name, "Household name");
  text(s.createdAt, "Creation timestamp", 40);
  validDate((s.createdAt as string).slice(0, 10));
  check(Number.isFinite(Date.parse(s.createdAt as string)), "Invalid creation timestamp.");
  integer(s.revision, 1, 100001);
  for (const k of [
    "books",
    "accounts",
    "purchases",
    "repayments",
    "entries",
    "receipts",
    "operations",
    "people",
    "workspaceChanges",
    "portfolioEvents",
    "financeEvents",
    "incomes",
    "voids",
    "transfers",
    "accountChanges",
    "reconciliations",
    "reconciliationReopens",
    "householdTransactions",
    "imports",
    "importResolutions",
  ])
    check(Array.isArray(s[k]) && (s[k] as unknown[]).length <= 100000, `Invalid ${k} collection.`);
  const state = s as unknown as State;
  const {
    incomes,
    householdTransactions,
    imports,
    importResolutions,
    voids,
    transfers,
    accountChanges,
    reconciliations,
    reconciliationReopens,
  } = state;
  for (const change of accountChanges) object(change);
  validDate(state.openingDate);
  check(
    state.books.length >= 1 &&
      state.books.length <= 1000 &&
      state.books.filter((b) => b.id === "household" && b.kind === "household").length === 1,
    "A workspace needs one household book.",
  );
  for (const b of state.books) {
    object(b);
    check(
      /^(household|business-[a-zA-Z0-9-]{1,45})$/.test(b.id) &&
        b.kind === (b.id === "household" ? "household" : "business"),
      "Invalid book.",
    );
    text(b.name, "Book name");
    text(b.owner, "Owner", 300);
  }
  unique(state.books, (b) => b.id);
  unique(state.accounts, (a) => a.id);
  unique(state.purchases, (p) => p.id);
  unique(state.repayments, (r) => r.id);
  unique(incomes, (i) => i.id);
  unique(householdTransactions, (t) => t.id);
  unique(imports, (b) => b.id);
  unique(importResolutions, (r) => r.id);
  unique(transfers, (t) => t.id);
  unique(accountChanges, (c) => c.id);
  unique(reconciliations, (r) => r.id);
  unique(reconciliationReopens, (r) => r.id);
  unique(voids, (v) => v.id);
  unique(voids, (v) => v.targetId);
  unique(state.entries, (e) => e.id);
  unique(state.receipts, (r) => r.id);
  unique(state.operations, (o) => o.id);
  const recordGroups: readonly (readonly { id: string }[])[] = [
    state.purchases,
    state.repayments,
    incomes,
    householdTransactions,
    imports,
    importResolutions,
    transfers,
    voids,
    accountChanges,
    reconciliations,
    reconciliationReopens,
    state.workspaceChanges,
    state.portfolioEvents,
    state.financeEvents,
  ];
  let totalRecords = 0;
  const allRecordIds = new Set<string>();
  for (const group of recordGroups) {
    totalRecords += group.length;
    for (const r of group) allRecordIds.add(r.id);
  }
  check(
    state.operations.length === totalRecords && allRecordIds.size === totalRecords,
    "Change history does not match the recorded transactions.",
  );
  const expectedAccounts = new Map<string, AccountKind>();
  for (const b of state.books) {
    for (const [suffix, kind] of [
      ["bank", "asset"],
      ["card", "liability"],
      ["expense", "expense"],
      ["equity", "equity"],
    ] as const)
      expectedAccounts.set(`${b.id}.${suffix}`, kind);
    if (b.kind === "business") {
      expectedAccounts.set(`${b.id}.income`, "income");
      expectedAccounts.set(`${b.id}.owner-due`, "liability");
      expectedAccounts.set(`${b.id}.draw`, "equity");
      expectedAccounts.set(`household.due.${b.id}`, "asset");
    }
  }
  expectedAccounts.set("household.income", "income");
  for (const c of accountChanges)
    if (c.type === "create") {
      check(c.paymentType === "bank" || c.paymentType === "card", "Invalid account type.");
      check(!expectedAccounts.has(c.accountId), "Duplicate account definition.");
      expectedAccounts.set(c.accountId, c.paymentType === "bank" ? "asset" : "liability");
    }
  for (const a of [...portfolioAccounts(state), ...financeAccounts(state)]) {
    check(!expectedAccounts.has(a.id), "Duplicate portfolio account.");
    expectedAccounts.set(a.id, a.kind);
  }
  check(
    state.accounts.length === expectedAccounts.size,
    "Account definitions do not match expected books and history.",
  );
  const booksById = new Map(state.books.map((b) => [b.id, b]));
  for (const a of state.accounts) {
    object(a);
    check(
      expectedAccounts.get(a.id) === a.kind &&
        a.id.startsWith(`${a.bookId}.`) &&
        booksById.has(a.bookId),
      "Invalid account definition.",
    );
    text(a.name, "Account name", 200);
  }
  for (const o of state.operations) {
    object(o);
    id(o.id);
    text(o.fingerprint, "Operation identity", MAX_STATE_BYTES);
  }
  check(
    state.revision === state.operations.length + 1,
    "Dataset revision does not match its change history.",
  );
  const expected: Entry[] = validateAccounts(state);
  const usedReceipts = new Set<string>();
  const order = new Map(state.operations.map((o, index) => [o.id, index]));
  const receiptIds = new Set(state.receipts.map((r) => r.id));
  const accountsById = new Map(state.accounts.map((a) => [a.id, a]));
  const voidedTargets = new Set(voids.map((v) => v.targetId));
  const voidsByTarget = new Map(voids.map((v) => [v.targetId, v]));
  const repaidByPurchase = new Map<string, bigint>();
  const repaymentsByPurchase = new Map<string, Repayment[]>();
  for (const r of state.repayments) {
    const list = repaymentsByPurchase.get(r.purchaseId) ?? [];
    list.push(r);
    repaymentsByPurchase.set(r.purchaseId, list);
    if (!voidedTargets.has(r.id))
      repaidByPurchase.set(
        r.purchaseId,
        (repaidByPurchase.get(r.purchaseId) ?? 0n) + BigInt(cents(r.cents, true)),
      );
  }
  const wsData = workspaceData(state);
  const businessExpenseCategories = new Set<string>();
  const businessIncomeCategories = new Set<string>();
  const channels = new Set<string>();
  const householdIncomeCategories = new Set<string>();
  const personalExpenseCategories = new Set<string>();
  for (const c of wsData.categories) {
    if (c.scope === "business-expense") businessExpenseCategories.add(c.name);
    else if (c.scope === "business-income") businessIncomeCategories.add(c.name);
    else if (c.scope === "channel") channels.add(c.name);
    else if (c.scope === "household-income") householdIncomeCategories.add(c.name);
    else if (c.scope === "personal-expense") personalExpenseCategories.add(c.name);
  }
  const householdCtx: HouseholdValidationContext = {
    operationIds: order,
    accountsById,
    householdIncomeCategories,
    personalExpenseCategories,
    peopleIds: new Set(wsData.people.map((p) => p.id)),
  };
  const purchasesById = new Map<string, Purchase>();
  for (const p of state.purchases) {
    object(p);
    id(p.id);
    check(booksById.get(p.bookId)?.kind === "business", "Invalid purchase book.");
    validDate(p.date);
    text(p.payee, "Payee");
    text(p.memo, "Business purpose", 500, true);
    check(businessExpenseCategories.has(p.category), "Invalid category.");
    cents(p.totalCents, true);
    cents(p.businessCents, true);
    cents(p.personalCents);
    cents(p.repaidCents);
    integer(p.businessBasisPoints, 1, 10000);
    check(
      (BigInt(p.totalCents) * BigInt(p.businessBasisPoints) + 5000n) / 10000n ===
        BigInt(p.businessCents) &&
        BigInt(p.businessCents) + BigInt(p.personalCents) === BigInt(p.totalCents),
      "Purchase allocation is inconsistent.",
    );
    const funding = paymentAccountFromMap(accountsById, p.fundingAccountId);
    check(
      funding.bookId === "household" || funding.bookId === p.bookId,
      "Invalid funding account.",
    );
    check(
      Array.isArray(p.receiptIds) && p.receiptIds.length <= 1 && order.has(p.id),
      "Invalid purchase references.",
    );
    for (const r of p.receiptIds) {
      check(receiptIds.has(r), "Missing receipt.");
      usedReceipts.add(r);
    }
    const repaid = repaidByPurchase.get(p.id) ?? 0n;
    check(
      repaid.toString() === p.repaidCents &&
        repaid <= BigInt(p.businessCents) &&
        (p.fundingAccountId.startsWith("household.") || repaid === 0n),
      "Repayment balance is inconsistent.",
    );
    purchasesById.set(p.id, p);
    expected.push(...purchaseEntries(p));
  }
  for (const r of state.repayments) {
    object(r);
    id(r.id);
    validDate(r.date);
    cents(r.cents, true);
    const p = purchasesById.get(r.purchaseId);
    check(
      p && p.fundingAccountId.startsWith("household.") && order.has(r.id),
      "Invalid repayment reference.",
    );
    paymentAccountFromMap(accountsById, r.destinationAccountId, "household");
    paymentAccountFromMap(accountsById, r.sourceAccountId, p.bookId, "bank");
    check(r.date >= p.date, "A repayment cannot be dated before its purchase.");
    expected.push(...repaymentEntries(r, p));
  }
  for (const i of incomes) {
    object(i);
    id(i.id);
    validDate(i.date);
    text(i.payer, "Payer");
    text(i.reference, "Payment reference", 100, true);
    text(i.memo, "Income note", 500, true);
    check(booksById.get(i.bookId)?.kind === "business", "Invalid income book.");
    check(
      businessIncomeCategories.has(i.category) && channels.has(i.channel),
      "Invalid income classification.",
    );
    cents(i.grossCents, true);
    cents(i.feesCents);
    cents(i.netCents, true);
    check(
      BigInt(i.feesCents) + BigInt(i.netCents) === BigInt(i.grossCents),
      "Income amounts are inconsistent.",
    );
    paymentAccountFromMap(accountsById, i.destinationAccountId, i.bookId, "bank");
    check(
      Array.isArray(i.receiptIds) && i.receiptIds.length <= 1 && order.has(i.id),
      "Invalid income references.",
    );
    for (const receiptId of i.receiptIds) {
      check(receiptIds.has(receiptId), "Missing income evidence.");
      usedReceipts.add(receiptId);
    }
    expected.push(...incomeEntries(i));
  }
  for (const t of householdTransactions) {
    validateHouseholdTransaction(state, t, householdCtx);
    for (const receiptId of t.receiptIds) {
      check(receiptIds.has(receiptId), "Missing household evidence.");
      usedReceipts.add(receiptId);
    }
    expected.push(...householdEntries(t));
  }
  for (const t of transfers) {
    object(t);
    id(t.id);
    validDate(t.date);
    cents(t.cents, true);
    text(t.memo, "Transfer note", 500, true);
    check(
      TRANSFER_TYPES.includes(t.type) &&
        booksById.has(t.bookId) &&
        (["card-payment", "bank-transfer"].includes(t.type) || t.bookId !== "household") &&
        order.has(t.id),
      "Invalid transfer type, book, or history.",
    );
    check(
      typeof t.fromAccountId === "string" && typeof t.toAccountId === "string",
      "Invalid transfer account references.",
    );
    validateTransferRoute(state, t, accountsById);
    expected.push(...transferEntries(t));
  }
  expected.push(...validatePortfolio(state), ...validateFinance(state));
  const expectedByLink = new Map<string, Entry[]>();
  for (const e of expected) {
    if (e.kind === "void") continue;
    const list = expectedByLink.get(e.linkId) ?? [];
    list.push(e);
    expectedByLink.set(e.linkId, list);
  }
  const zeroEntryVoidableIds = new Set<string>([
    ...state.portfolioEvents.filter((e) => e.type === "invoice-payment").map((e) => e.id),
    ...state.financeEvents.filter((e) => isFinancialKind(e.type)).map((e) => e.id),
  ]);
  const entryVoidableIds = new Set<string>([
    ...state.purchases.map((r) => r.id),
    ...state.repayments.map((r) => r.id),
    ...incomes.map((r) => r.id),
    ...householdTransactions.map((r) => r.id),
    ...transfers.map((r) => r.id),
    ...state.portfolioEvents
      .filter((e) => (FINANCIAL_PORTFOLIO_KINDS as readonly string[]).includes(e.type))
      .map((e) => e.id),
  ]);
  for (const v of voids) {
    id(v.id);
    id(v.targetId);
    text(v.reason, "Correction reason", 500);
    text(v.recordedAt, "Correction timestamp", 24);
    check(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v.recordedAt) &&
        Number.isFinite(Date.parse(v.recordedAt)) &&
        new Date(v.recordedAt).toISOString() === v.recordedAt,
      "Invalid correction timestamp.",
    );
    const originals = expectedByLink.get(v.targetId) ?? [];
    check(
      (zeroEntryVoidableIds.has(v.targetId) ||
        (originals.length > 0 && entryVoidableIds.has(v.targetId))) &&
        order.has(v.id) &&
        order.has(v.targetId) &&
        order.get(v.targetId)! < order.get(v.id)!,
      "Invalid correction reference or order.",
    );
    const purchase = purchasesById.get(v.targetId);
    check(
      !purchase ||
        (repaymentsByPurchase.get(purchase.id) ?? []).every((r) => {
          const reversal = voidsByTarget.get(r.id);
          return reversal && order.get(reversal.id)! < order.get(v.id)!;
        }),
      "Void the linked repayments before voiding this expense.",
    );
    expected.push(...reversalEntries(v, originals));
  }
  const runningRepaid = new Map<string, bigint>();
  const seen = new Set<string>(),
    canceled = new Set<string>();
  const repaymentsById = new Map(state.repayments.map((r) => [r.id, r]));
  const voidsById = new Map(voids.map((v) => [v.id, v]));
  for (const operation of state.operations) {
    const repayment = repaymentsById.get(operation.id),
      reversal = voidsById.get(operation.id);
    if (repayment) {
      check(
        seen.has(repayment.purchaseId) && !canceled.has(repayment.purchaseId),
        "A repayment must follow an active expense.",
      );
      const balance = (runningRepaid.get(repayment.purchaseId) ?? 0n) + BigInt(repayment.cents);
      check(
        balance <= BigInt(purchasesById.get(repayment.purchaseId)!.businessCents),
        "Repayment history exceeds the expense's business share.",
      );
      runningRepaid.set(repayment.purchaseId, balance);
    } else if (reversal) {
      canceled.add(reversal.targetId);
      const target = repaymentsById.get(reversal.targetId);
      if (target)
        runningRepaid.set(
          target.purchaseId,
          runningRepaid.get(target.purchaseId)! - BigInt(target.cents),
        );
    }
    seen.add(operation.id);
  }
  for (const r of state.receipts) {
    validateReceipt(r);
    check(usedReceipts.has(r.id), "Unlinked receipt.");
  }
  const expectedById = new Map(expected.map((w) => [w.id, w]));
  for (const e of state.entries) {
    object(e);
    id(e.id);
    validDate(e.date);
    text(e.memo, "Entry memo", 200);
    check(
      Array.isArray(e.postings) && e.postings.length >= 2 && e.postings.length <= 102,
      "Invalid entry.",
    );
    let total = 0n;
    for (const p of e.postings) {
      object(p);
      const a = accountsById.get(p.accountId);
      check(
        a?.bookId === e.bookId && (p.side === "debit" || p.side === "credit"),
        "Invalid posting account.",
      );
      total += BigInt(cents(p.cents, true)) * (p.side === "debit" ? 1n : -1n);
    }
    check(total === 0n, "An entry is not balanced.");
    const want = expectedById.get(e.id);
    if (e.kind === "opening") {
      check(want && openingEntriesEqual(want, e), "Invalid opening balance postings or date.");
    } else {
      check(
        want && entriesEqual(want, e),
        "Posting history does not match the purchase or repayment or income.",
      );
    }
  }
  check(state.entries.length === expected.length, "Incomplete posting history.");
  const serialized = JSON.stringify(state);
  check(
    withinMaxStateBytes(serialized),
    "Dataset exceeds this slice's 8 MB limit. Export a backup before adding more receipts.",
  );
  validateWorkspace(state);
  validateReconciliationHistory(state);
  validateImports(state);
  return { state, serialized };
}
export interface DateRange {
  from?: string;
  through?: string;
}
export function validateRange(range: DateRange): void {
  if (range.from) validDate(range.from);
  if (range.through) validDate(range.through);
  check(
    !range.from || !range.through || range.from <= range.through,
    "Start date must be on or before end date.",
  );
}
export function inRange(date: string, range: DateRange): boolean {
  return (!range.from || date >= range.from) && (!range.through || date <= range.through);
}
export function accountBalance(state: State, accountId: string, range: DateRange = {}): bigint {
  validateRange(range);
  const a = state.accounts.find((a) => a.id === accountId);
  check(a, "Unknown account.");
  const sign = a.kind === "liability" || a.kind === "equity" || a.kind === "income" ? -1n : 1n;
  let total = 0n;
  for (const e of state.entries) {
    if (!inRange(e.date, range)) continue;
    for (const p of e.postings)
      if (p.accountId === accountId) total += BigInt(p.cents) * (p.side === "debit" ? 1n : -1n);
  }
  return total * sign;
}
export function accountBalances(
  state: State,
  accountIds: Iterable<string>,
  range: DateRange = {},
): Map<string, bigint> {
  validateRange(range);
  const signs = new Map<string, bigint>();
  const totals = new Map<string, bigint>();
  const accountsById = new Map(state.accounts.map((a) => [a.id, a]));
  for (const id of accountIds) {
    const a = accountsById.get(id);
    check(a, "Unknown account.");
    signs.set(id, a.kind === "liability" || a.kind === "equity" || a.kind === "income" ? -1n : 1n);
    totals.set(id, 0n);
  }
  if (!totals.size) return totals;
  for (const e of state.entries) {
    if (!inRange(e.date, range)) continue;
    for (const p of e.postings) {
      const sign = signs.get(p.accountId);
      if (sign !== undefined)
        totals.set(
          p.accountId,
          totals.get(p.accountId)! + BigInt(p.cents) * (p.side === "debit" ? 1n : -1n) * sign,
        );
    }
  }
  return totals;
}
export function bookPaymentBalance(
  state: State,
  bookId: BookId,
  type: PaymentType,
  range: DateRange = {},
): bigint {
  validateRange(range);
  const accounts = paymentAccounts(state, bookId, type);
  if (!accounts.length) return 0n;
  if (accounts.length === 1) return accountBalance(state, accounts[0]!.id, range);
  const ids = new Set(accounts.map((a) => a.id));
  const sign = type === "card" ? -1n : 1n;
  let total = 0n;
  for (const e of state.entries) {
    if (!inRange(e.date, range)) continue;
    for (const p of e.postings)
      if (ids.has(p.accountId)) total += BigInt(p.cents) * (p.side === "debit" ? 1n : -1n);
  }
  return total * sign;
}

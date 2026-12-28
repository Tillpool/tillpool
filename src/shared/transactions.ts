import { financeRecords } from "./finance.js";
import { decimal, inRange, TRANSFER_LABELS, type State } from "./domain.js";
import { parseMoney } from "./money.js";
import { FINANCIAL_PORTFOLIO_KINDS, portfolioData } from "./portfolio.js";
import { paymentType } from "./accounts.js";

export const TRANSACTION_TYPES = [
  "expense",
  "income",
  "transfer",
  "repayment",
  "owner",
  "settlement",
] as const;
export type TransactionType = (typeof TRANSACTION_TYPES)[number];
export const TRANSACTION_SORTS = [
  "date-desc",
  "date-asc",
  "amount-desc",
  "amount-asc",
  "description",
  "saved-desc",
] as const;
export type TransactionSort = (typeof TRANSACTION_SORTS)[number];
export interface TransactionRecord {
  id: string;
  type: TransactionType;
  label: string;
  date: string;
  description: string;
  category: string;
  /** Allocated expense categories retain their book; category is display text only. */
  categoryAllocations?: { bookId: string; category: string }[];
  memo: string;
  reference: string;
  cents: string;
  bookIds: string[];
  accountIds: string[];
  voided: boolean;
  saved: number;
}
export interface TransactionFilters {
  record?: string;
  book?: string;
  account?: string;
  from?: string;
  through?: string;
  type?: TransactionType;
  activity?: "active" | "voided" | "all";
  category?: string;
  search?: string;
  sort?: TransactionSort;
}
/** One row per financial operation, even when it posts to several books/accounts. */
export function transactionRecords(state: State): TransactionRecord[] {
  const records: (Omit<TransactionRecord, "bookIds" | "accountIds" | "voided" | "saved"> & {
    bookIds?: string[];
  })[] = [];
  const owners = new Map(portfolioData(state).owners.map((o) => [o.id, o.name]));
  const purchases = new Map(state.purchases.map((p) => [p.id, p.payee]));
  const voided = new Set(state.voids.map((v) => v.targetId));
  for (const p of state.purchases) {
    const categoryAllocations = [
      ...(BigInt(p.businessCents) > 0n ? [{ bookId: p.bookId, category: p.category }] : []),
      ...(BigInt(p.personalCents) > 0n
        ? [{ bookId: "household", category: "Other personal expense" }]
        : []),
    ];
    records.push({
      id: p.id,
      type: "expense",
      label: "Business expense",
      date: p.date,
      description: p.payee,
      category: [...new Set(categoryAllocations.map((a) => a.category))].join(" · "),
      categoryAllocations,
      memo: p.memo,
      reference: "",
      cents: p.totalCents,
    });
  }
  for (const i of state.incomes)
    records.push({
      id: i.id,
      type: "income",
      label: "Business income",
      date: i.date,
      description: i.payer,
      category: i.category,
      memo: i.memo,
      reference: i.reference,
      cents: i.grossCents,
    });
  for (const t of state.householdTransactions)
    records.push({
      id: t.id,
      type: t.type,
      label: t.type === "income" ? "Household income" : "Personal expense",
      date: t.date,
      description: t.type === "income" ? t.payer : t.payee,
      category: t.category,
      memo: t.memo,
      reference: t.type === "income" ? t.reference : "",
      cents: t.cents,
    });
  for (const t of state.transfers)
    records.push({
      id: t.id,
      type: "transfer",
      label: TRANSFER_LABELS[t.type],
      date: t.date,
      description: TRANSFER_LABELS[t.type],
      category: "",
      memo: t.memo,
      reference: "",
      cents: t.cents,
    });
  for (const r of state.repayments)
    records.push({
      id: r.id,
      type: "repayment",
      label: "Expense repayment",
      date: r.date,
      description: purchases.get(r.purchaseId) ?? "Expense repayment",
      category: "",
      memo: "",
      reference: r.purchaseId,
      cents: r.cents,
    });
  for (const e of state.portfolioEvents) {
    if (!(FINANCIAL_PORTFOLIO_KINDS as readonly string[]).includes(e.type)) continue;
    if (e.type === "shared-expense")
      records.push({
        id: e.id,
        type: "expense",
        label: "Shared expense",
        date: e.value.date,
        description: e.value.payee,
        category: [...new Set(e.value.allocations.map((a) => a.category))].join(" · "),
        categoryAllocations: e.value.allocations.map(({ bookId, category }) => ({
          bookId,
          category,
        })),
        memo: e.value.memo,
        reference: "",
        cents: amount(e.value.total),
      });
    if (e.type === "interbook-payment")
      records.push({
        id: e.id,
        type: "repayment",
        label: "Shared expense repayment",
        date: e.value.date,
        description: "Shared expense repayment",
        category: "",
        memo: e.value.memo,
        reference: e.value.expenseId,
        cents: amount(e.value.amount),
      });
    if (e.type === "owner-movement")
      records.push({
        id: e.id,
        type: "owner",
        label: "Owner transaction",
        date: e.value.date,
        description: `${owners.get(e.value.ownerId) ?? e.value.ownerId} · ${e.value.kind.replaceAll("-", " ")}`,
        category: "",
        memo: e.value.memo,
        reference: e.value.ownerId,
        cents: amount(e.value.amount),
      });
    if (e.type === "settlement")
      records.push({
        id: e.id,
        type: "settlement",
        label: "Marketplace settlement",
        date: e.value.date,
        description: e.value.payer,
        category: e.value.category,
        memo: e.value.memo,
        reference: e.value.reference,
        cents: amount(e.value.gross),
      });
  }
  records.push(...financeRecords(state));
  const booksByLink = new Map<string, string[]>();
  const accountsByLink = new Map<string, string[]>();
  for (const entry of state.entries) {
    if (entry.kind === "void") continue;
    let bList = booksByLink.get(entry.linkId);
    if (!bList) {
      bList = [entry.bookId];
      booksByLink.set(entry.linkId, bList);
    } else if (!bList.includes(entry.bookId)) {
      bList.push(entry.bookId);
    }
    let aList = accountsByLink.get(entry.linkId);
    if (!aList) {
      aList = [];
      accountsByLink.set(entry.linkId, aList);
    }
    for (const p of entry.postings) {
      if (!aList.includes(p.accountId)) aList.push(p.accountId);
    }
  }
  const order = new Map<string, number>();
  for (let i = 0; i < state.operations.length; i++) order.set(state.operations[i]!.id, i);
  const result = new Array<TransactionRecord>(records.length);
  for (let i = 0; i < records.length; i++) {
    const r = records[i]!;
    const entryBooks = booksByLink.get(r.id);
    let bookIds: string[];
    if (r.bookIds && r.bookIds.length) {
      bookIds = [...r.bookIds];
      if (entryBooks) {
        for (const b of entryBooks) if (!bookIds.includes(b)) bookIds.push(b);
      }
    } else {
      bookIds = entryBooks ?? [];
    }
    result[i] = {
      ...r,
      bookIds,
      accountIds: accountsByLink.get(r.id) ?? [],
      voided: voided.has(r.id),
      saved: order.get(r.id) ?? 0,
    };
  }
  return result;
}
/** Resolve a single transaction record without materializing the full ledger list. */
export function findTransactionRecord(
  state: State,
  targetId: string,
): TransactionRecord | undefined {
  let base:
    | (Omit<TransactionRecord, "bookIds" | "accountIds" | "voided" | "saved"> & {
        bookIds?: string[];
      })
    | undefined;
  const p = state.purchases.find((x) => x.id === targetId);
  if (p) {
    const categoryAllocations = [
      ...(BigInt(p.businessCents) > 0n ? [{ bookId: p.bookId, category: p.category }] : []),
      ...(BigInt(p.personalCents) > 0n
        ? [{ bookId: "household", category: "Other personal expense" }]
        : []),
    ];
    base = {
      id: p.id,
      type: "expense",
      label: "Business expense",
      date: p.date,
      description: p.payee,
      category: [...new Set(categoryAllocations.map((a) => a.category))].join(" · "),
      categoryAllocations,
      memo: p.memo,
      reference: "",
      cents: p.totalCents,
    };
  }
  if (!base) {
    const inc = state.incomes.find((x) => x.id === targetId);
    if (inc)
      base = {
        id: inc.id,
        type: "income",
        label: "Business income",
        date: inc.date,
        description: inc.payer,
        category: inc.category,
        memo: inc.memo,
        reference: inc.reference,
        cents: inc.grossCents,
      };
  }
  if (!base) {
    const t = state.householdTransactions.find((x) => x.id === targetId);
    if (t)
      base = {
        id: t.id,
        type: t.type,
        label: t.type === "income" ? "Household income" : "Personal expense",
        date: t.date,
        description: t.type === "income" ? t.payer : t.payee,
        category: t.category,
        memo: t.memo,
        reference: t.type === "income" ? t.reference : "",
        cents: t.cents,
      };
  }
  if (!base) {
    const t = state.transfers.find((x) => x.id === targetId);
    if (t)
      base = {
        id: t.id,
        type: "transfer",
        label: TRANSFER_LABELS[t.type],
        date: t.date,
        description: TRANSFER_LABELS[t.type],
        category: "",
        memo: t.memo,
        reference: "",
        cents: t.cents,
      };
  }
  if (!base) {
    const r = state.repayments.find((x) => x.id === targetId);
    if (r)
      base = {
        id: r.id,
        type: "repayment",
        label: "Expense repayment",
        date: r.date,
        description:
          state.purchases.find((x) => x.id === r.purchaseId)?.payee ?? "Expense repayment",
        category: "",
        memo: "",
        reference: r.purchaseId,
        cents: r.cents,
      };
  }
  if (!base && state.portfolioEvents.length) {
    const e = state.portfolioEvents.find(
      (x) => x.id === targetId && (FINANCIAL_PORTFOLIO_KINDS as readonly string[]).includes(x.type),
    );
    if (e) {
      if (e.type === "shared-expense")
        base = {
          id: e.id,
          type: "expense",
          label: "Shared expense",
          date: e.value.date,
          description: e.value.payee,
          category: [...new Set(e.value.allocations.map((a) => a.category))].join(" · "),
          categoryAllocations: e.value.allocations.map(({ bookId, category }) => ({
            bookId,
            category,
          })),
          memo: e.value.memo,
          reference: "",
          cents: amount(e.value.total),
        };
      else if (e.type === "interbook-payment")
        base = {
          id: e.id,
          type: "repayment",
          label: "Shared expense repayment",
          date: e.value.date,
          description: "Shared expense repayment",
          category: "",
          memo: e.value.memo,
          reference: e.value.expenseId,
          cents: amount(e.value.amount),
        };
      else if (e.type === "owner-movement") {
        let ownerName = e.value.ownerId;
        for (let i = state.portfolioEvents.length - 1; i >= 0; i--) {
          const ev = state.portfolioEvents[i]!;
          if (ev.type === "owner" && ev.value.id === e.value.ownerId) {
            ownerName = ev.value.name;
            break;
          }
        }
        base = {
          id: e.id,
          type: "owner",
          label: "Owner transaction",
          date: e.value.date,
          description: `${ownerName} · ${e.value.kind.replaceAll("-", " ")}`,
          category: "",
          memo: e.value.memo,
          reference: e.value.ownerId,
          cents: amount(e.value.amount),
        };
      } else if (e.type === "settlement")
        base = {
          id: e.id,
          type: "settlement",
          label: "Marketplace settlement",
          date: e.value.date,
          description: e.value.payer,
          category: e.value.category,
          memo: e.value.memo,
          reference: e.value.reference,
          cents: amount(e.value.gross),
        };
    }
  }
  if (!base && state.financeEvents.length) {
    base = financeRecords(state).find((r) => r.id === targetId);
  }
  if (!base) return undefined;
  const bookIds = base.bookIds ? [...base.bookIds] : [];
  const accountIds: string[] = [];
  for (const entry of state.entries) {
    if (entry.kind === "void" || entry.linkId !== targetId) continue;
    if (!bookIds.includes(entry.bookId)) bookIds.push(entry.bookId);
    for (const posting of entry.postings)
      if (!accountIds.includes(posting.accountId)) accountIds.push(posting.accountId);
  }
  let saved = 0;
  for (let i = 0; i < state.operations.length; i++) {
    if (state.operations[i]!.id === targetId) {
      saved = i;
      break;
    }
  }
  return {
    ...base,
    bookIds,
    accountIds,
    voided: state.voids.some((v) => v.targetId === targetId),
    saved,
  };
}
const amount = (value: string) => parseMoney(value).toString();

/** Atomic categories in the selected book's allocation context, without parsing display text. */
export function transactionCategories(record: TransactionRecord, book?: string): string[] {
  return record.categoryAllocations
    ? [
        ...new Set(
          record.categoryAllocations
            .filter((a) => !book || book === "all" || a.bookId === book)
            .map((a) => a.category),
        ),
      ]
    : record.category
      ? [record.category]
      : [];
}

export function filterTransactions(
  state: State,
  records: TransactionRecord[],
  filters: TransactionFilters,
): TransactionRecord[] {
  const query = filters.search?.trim().toLocaleLowerCase();
  const books = query ? new Map(state.books.map((b) => [b.id, b.name])) : undefined;
  const accounts = query ? new Map(state.accounts.map((a) => [a.id, a.name])) : undefined;
  const rows = records.filter(
    (r) =>
      (!filters.record || r.id === filters.record) &&
      (!filters.book || filters.book === "all" || r.bookIds.includes(filters.book)) &&
      (!filters.account || r.accountIds.includes(filters.account)) &&
      inRange(r.date, filters) &&
      (!filters.type || r.type === filters.type) &&
      (!filters.category || transactionCategories(r, filters.book).includes(filters.category)) &&
      (filters.activity === "all" || (filters.activity === "voided" ? r.voided : !r.voided)) &&
      (!query ||
        [
          r.id,
          r.description,
          r.label,
          r.category,
          r.memo,
          r.reference,
          ...r.bookIds.map((id) => books!.get(id) ?? ""),
          ...r.accountIds.map((id) => accounts!.get(id) ?? ""),
        ]
          .join(" ")
          .toLocaleLowerCase()
          .includes(query)),
  );
  return rows.sort((a, b) => {
    let order: number;
    if (filters.sort === "amount-desc" || filters.sort === "amount-asc") {
      const aCents = BigInt(a.cents),
        bCents = BigInt(b.cents),
        byAmount = aCents < bCents ? -1 : aCents > bCents ? 1 : 0;
      order = filters.sort === "amount-desc" ? -byAmount : byAmount;
    } else
      order =
        filters.sort === "description"
          ? a.description.localeCompare(b.description)
          : filters.sort === "saved-desc"
            ? b.saved - a.saved
            : filters.sort === "date-asc"
              ? a.date.localeCompare(b.date)
              : b.date.localeCompare(a.date);
    return order || b.saved - a.saved || a.id.localeCompare(b.id);
  });
}
export interface TransactionEffect {
  income: bigint;
  expense: bigint;
  bank: bigint;
  account: bigint;
}
const emptyEffect = (): TransactionEffect => ({ income: 0n, expense: 0n, bank: 0n, account: 0n });
/** Actual ledger effects of matching operations. Book scope and selected-account scope are distinct. */
export function transactionEffects(
  state: State,
  rows: TransactionRecord[],
  scope: Pick<TransactionFilters, "book" | "account"> = {},
): Map<string, TransactionEffect> {
  const effects = new Map(rows.map((r) => [r.id, emptyEffect()])),
    voided = new Set([
      ...state.voids.map((v) => v.targetId),
      ...rows.filter((r) => r.voided).map((r) => r.id),
    ]),
    accounts = new Map(state.accounts.map((a) => [a.id, a]));
  for (const entry of state.entries) {
    const effect = effects.get(entry.linkId);
    if (!effect || voided.has(entry.linkId) || entry.kind === "void") continue;
    const inBook = !scope.book || scope.book === "all" || entry.bookId === scope.book;
    for (const p of entry.postings) {
      const account = accounts.get(p.accountId);
      if (!account) continue;
      const debit = BigInt(p.cents) * (p.side === "debit" ? 1n : -1n);
      if (inBook) {
        if (account.kind === "income") effect.income -= debit;
        if (account.kind === "expense") effect.expense += debit;
        if (paymentType(account) === "bank") effect.bank += debit;
      }
      if (p.accountId === scope.account)
        effect.account +=
          debit * (["liability", "equity", "income"].includes(account.kind) ? -1n : 1n);
    }
  }
  return effects;
}
export function transactionEffectTotals(
  effects: Map<string, TransactionEffect>,
): TransactionEffect {
  const totals = emptyEffect();
  for (const effect of effects.values())
    for (const key of ["income", "expense", "bank", "account"] as const) totals[key] += effect[key];
  return totals;
}
export function transactionsCsv(
  state: State,
  rows: TransactionRecord[],
  scope: Pick<TransactionFilters, "book" | "account"> = {},
): string {
  const books = new Map(state.books.map((b) => [b.id, b.name])),
    accounts = new Map(state.accounts.map((a) => [a.id, a])),
    effects = transactionEffects(state, rows, scope),
    bookName =
      !scope.book || scope.book === "all" ? "All books" : (books.get(scope.book) ?? scope.book),
    selectedAccount = scope.account ? accounts.get(scope.account) : undefined;
  type Cell = string | { cents: string | bigint };
  const cell = (value: Cell) => {
    let s: string;
    if (typeof value === "string") {
      if (value.length > 0) {
        const ch = value.charCodeAt(0);
        if (ch === 61 || ch === 43 || ch === 64 || ch === 45 || ch === 9 || ch === 10 || ch === 13)
          s = `'${value}`;
        else if (ch <= 32 || ch >= 127) s = /^[\s]*[=+@-]/.test(value) ? `'${value}` : value;
        else s = value;
      } else s = value;
    } else {
      s = decimal(value.cents);
    }
    if (s.includes('"')) s = s.replaceAll('"', '""');
    return `"${s}"`;
  };
  return (
    [
      [
        "ID",
        "Date",
        "Type",
        "Description",
        "Books",
        "Accounts",
        "Category",
        "Amount USD (gross / total)",
        "Status",
        "Reference",
        "Memo",
        "Effect book scope",
        "Income effect USD",
        "Expense effect USD",
        "Net bank change USD",
        "Selected account ID",
        "Selected account name",
        "Selected account change USD",
      ],
      ...rows.map((r): Cell[] => [
        r.id,
        r.date,
        r.label,
        r.description,
        r.bookIds.map((id) => books.get(id) ?? id).join(" · "),
        r.accountIds
          .filter((id) => accounts.get(id)?.paymentType)
          .map((id) => accounts.get(id)?.name ?? id)
          .join(" · "),
        r.category,
        { cents: r.cents },
        r.voided ? "Voided" : "Active",
        r.reference,
        r.memo,
        bookName,
        { cents: effects.get(r.id)!.income },
        { cents: effects.get(r.id)!.expense },
        { cents: effects.get(r.id)!.bank },
        scope.account ?? "",
        selectedAccount?.name ?? "",
        scope.account ? { cents: effects.get(r.id)!.account } : "",
      ]),
    ]
      .map((row) => row.map(cell).join(","))
      .join("\r\n") + "\r\n"
  );
}

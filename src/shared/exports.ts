import { financeRecords } from "./finance.js";
import { portfolioData, invoiceBalances } from "./portfolio.js";
import { parseMoney } from "./money.js";
import {
  accountBalance,
  inRange,
  voidFor,
  validateRange,
  type State,
  type DateRange,
} from "./domain.js";
import { decimal } from "./money.js";
import { workspaceData, personName, intakeTransactionIds } from "./workspace.js";
export const EXPORT_TYPES = [
  "transactions",
  "postings",
  "accounts",
  "documents",
  "recurring",
  "employment",
  "contributions",
  "ownership",
  "invoices",
  "funds",
  "paychecks",
] as const;
export type ExportType = (typeof EXPORT_TYPES)[number];
type Cell = { number: string } | string;
function csv(rows: Cell[][]): string {
  return (
    rows
      .map((row) =>
        row
          .map((cell) => {
            const value =
              typeof cell === "string"
                ? /^[\s]*[=+@-]/.test(cell) || /^[\t\r\n]/.test(cell)
                  ? `'${cell}`
                  : cell
                : cell.number;
            return `"${value.replaceAll('"', '""')}"`;
          })
          .join(","),
      )
      .join("\r\n") + "\r\n"
  );
}
const amount = (n: string) => ({ number: decimal(n) });
export function exportCsv(
  state: State,
  type: ExportType,
  book = "all",
  range: DateRange = {},
): string {
  validateRange(range);
  const rows: Cell[][] = [],
    data = workspaceData(state),
    bookName = (id: string) => state.books.find((b) => b.id === id)?.name ?? id;
  const include = (bookId: string, date: string) =>
    (book === "all" || book === bookId) && inRange(date, range);
  if (type === "transactions") {
    // A record's primary book need not be its payer, recipient, or only participant.
    // Keep original entries so voided records retain their original book coverage.
    const participatingBooks = new Map<string, Set<string>>();
    for (const entry of state.entries) {
      if (entry.kind === "void") continue;
      const books = participatingBooks.get(entry.linkId) ?? new Set<string>();
      books.add(entry.bookId);
      participatingBooks.set(entry.linkId, books);
    }
    const includeTransaction = (id: string, date: string) =>
      (book === "all" || participatingBooks.get(id)?.has(book)) && inRange(date, range);
    rows.push([
      "Record ID",
      "Date",
      "Book",
      "Type",
      "Payee / payer",
      "Category",
      "Gross / expense USD",
      "Fees USD",
      "Net / allocated USD",
      "Account",
      "Person",
      "Memo",
      "Status",
    ]);
    for (const p of state.purchases.filter((p) => includeTransaction(p.id, p.date)))
      rows.push([
        p.id,
        p.date,
        bookName(p.bookId),
        "Business expense",
        p.payee,
        p.category,
        amount(p.totalCents),
        amount("0"),
        amount(p.businessCents),
        p.fundingAccountId,
        "",
        p.memo,
        voidFor(state, p.id) ? "void" : "active",
      ]);
    for (const i of state.incomes.filter((i) => includeTransaction(i.id, i.date)))
      rows.push([
        i.id,
        i.date,
        bookName(i.bookId),
        "Business income",
        i.payer,
        i.category,
        amount(i.grossCents),
        amount(i.feesCents),
        amount(i.netCents),
        i.destinationAccountId,
        "",
        i.memo,
        voidFor(state, i.id) ? "void" : "active",
      ]);
    for (const t of state.householdTransactions.filter((t) => includeTransaction(t.id, t.date)))
      rows.push([
        t.id,
        t.date,
        bookName("household"),
        t.type === "income" ? "Household income" : "Personal expense",
        t.type === "income" ? t.payer : t.payee,
        t.category,
        amount(t.cents),
        amount("0"),
        amount(t.cents),
        t.type === "income" ? t.destinationAccountId : t.fundingAccountId,
        t.type === "income" ? personName(state, t.recipient) : "",
        t.memo,
        voidFor(state, t.id) ? "void" : "active",
      ]);
    for (const t of state.transfers.filter((t) => includeTransaction(t.id, t.date)))
      rows.push([
        t.id,
        t.date,
        bookName(t.bookId),
        t.type,
        "",
        "",
        amount(t.cents),
        amount("0"),
        amount(t.cents),
        `${t.fromAccountId} → ${t.toAccountId}`,
        "",
        t.memo,
        voidFor(state, t.id) ? "void" : "active",
      ]);
    for (const r of state.repayments) {
      const p = state.purchases.find((p) => p.id === r.purchaseId)!;
      if (includeTransaction(r.id, r.date))
        rows.push([
          r.id,
          r.date,
          bookName(p.bookId),
          "Reimbursement",
          p.payee,
          "",
          amount(r.cents),
          amount("0"),
          amount(r.cents),
          `${r.sourceAccountId} → ${r.destinationAccountId}`,
          "",
          "",
          voidFor(state, r.id) ? "void" : "active",
        ]);
    }
    const portfolio = portfolioData(state);
    for (const e of portfolio.expenses) {
      for (const allocation of e.allocations)
        if (include(allocation.bookId, e.date))
          rows.push([
            e.id,
            e.date,
            bookName(allocation.bookId),
            "Shared expense allocation",
            e.payee,
            allocation.category,
            amount(parseMoney(allocation.amount).toString()),
            amount("0"),
            amount(parseMoney(allocation.amount).toString()),
            e.fundingAccountId,
            "",
            e.memo,
            voidFor(state, e.id) ? "void" : "active",
          ]);
      // Only a filtered funder without an allocation needs a separate representation.
      // Do not duplicate allocation amounts or add another expense to all-book exports.
      if (
        book !== "all" &&
        !e.allocations.some((a) => a.bookId === book) &&
        includeTransaction(e.id, e.date)
      )
        rows.push([
          e.id,
          e.date,
          bookName(book),
          "Shared expense funding",
          e.payee,
          "",
          amount("0"),
          amount("0"),
          amount(parseMoney(e.total).toString()),
          e.fundingAccountId,
          "",
          e.memo,
          voidFor(state, e.id) ? "void" : "active",
        ]);
    }
    for (const m of portfolio.movements.filter((m) => includeTransaction(m.id, m.date)))
      rows.push([
        m.id,
        m.date,
        bookName(m.bookId),
        `Owner ${m.kind}`,
        portfolio.owners.find((o) => o.id === m.ownerId)?.name ?? m.ownerId,
        "",
        amount(parseMoney(m.amount).toString()),
        amount("0"),
        amount(parseMoney(m.amount).toString()),
        m.accountId,
        m.ownerId,
        m.memo,
        voidFor(state, m.id) ? "void" : "active",
      ]);
    for (const p of portfolio.payments.filter((p) => includeTransaction(p.id, p.date)))
      rows.push([
        p.id,
        p.date,
        bookName(p.bookId),
        "Shared expense repayment",
        "",
        "",
        amount(parseMoney(p.amount).toString()),
        amount("0"),
        amount(parseMoney(p.amount).toString()),
        `${p.fromAccountId} → ${p.toAccountId}`,
        "",
        p.memo,
        voidFor(state, p.id) ? "void" : "active",
      ]);
    for (const p of portfolio.settlements.filter((p) => includeTransaction(p.id, p.date)))
      rows.push([
        p.id,
        p.date,
        bookName(p.bookId),
        "Settlement (gross less refunds)",
        p.payer,
        p.category,
        amount((parseMoney(p.gross) - parseMoney(p.refunds)).toString()),
        amount(parseMoney(p.fees).toString()),
        amount(parseMoney(p.net).toString()),
        p.accountId,
        "",
        `${p.memo} | Reserve held ${p.reserveHeld}; released ${p.reserveReleased}; reference ${p.reference}`,
        voidFor(state, p.id) ? "void" : "active",
      ]);
    for (const r of financeRecords(state)) {
      if (!includeTransaction(r.id, r.date) && !r.bookIds?.some((id) => include(id, r.date)))
        continue;
      const entries = state.entries.filter(
        (e) => e.linkId === r.id && (book === "all" || e.bookId === book),
      );
      const participating = [
        ...new Set([
          ...(r.bookIds ?? []).filter((id) => book === "all" || id === book),
          ...entries.map((e) => e.bookId),
        ]),
      ];
      const cost = entries
        .flatMap((e) => e.postings)
        .reduce((n, p) => {
          const account = state.accounts.find((a) => a.id === p.accountId);
          if (account?.kind !== "expense" && account?.kind !== "income") return n;
          return (
            n +
            BigInt(p.cents) *
              (p.side === (account.kind === "income" ? "credit" : "debit") ? 1n : -1n)
          );
        }, 0n);
      rows.push([
        r.id,
        r.date,
        participating.map(bookName).join(" · "),
        r.label,
        r.description,
        r.category,
        amount(r.cents),
        amount("0"),
        amount(
          cost === 0n && r.type !== "expense" && r.type !== "income" ? r.cents : cost.toString(),
        ),
        [...new Set(entries.flatMap((e) => e.postings.map((p) => p.accountId)))].join(" · "),
        "",
        `${r.memo}${r.reference ? ` | Source: ${r.reference}` : ""}`,
        voidFor(state, r.id) ? "void" : "active",
      ]);
    }
    const [header, ...records] = rows;
    return csv([
      header!,
      ...records.sort(
        (a, b) =>
          String(a[1]).localeCompare(String(b[1])) || String(a[0]).localeCompare(String(b[0])),
      ),
    ]);
  } else if (type === "postings") {
    rows.push([
      "Entry ID",
      "Record ID",
      "Date",
      "Book",
      "Kind",
      "Memo",
      "Account ID",
      "Account name",
      "Side",
      "USD",
    ]);
    for (const e of state.entries.filter((e) => include(e.bookId, e.date)))
      for (const p of e.postings)
        rows.push([
          e.id,
          e.linkId,
          e.date,
          bookName(e.bookId),
          e.kind,
          e.memo,
          p.accountId,
          state.accounts.find((a) => a.id === p.accountId)!.name,
          p.side,
          amount(p.cents),
        ]);
  } else if (type === "accounts") {
    rows.push(["Account ID", "Book", "Account", "Kind", "Payment type", "Balance through end USD"]);
    for (const a of state.accounts.filter((a) => book === "all" || a.bookId === book))
      rows.push([
        a.id,
        bookName(a.bookId),
        a.name,
        a.kind,
        a.paymentType ?? "",
        { number: decimal(accountBalance(state, a.id, { through: range.through })) },
      ]);
  } else if (type === "documents") {
    rows.push([
      "Inbox ID",
      "Title",
      "Type",
      "Status",
      "Book",
      "Person",
      "Recorded",
      "Notes",
      "Linked records",
      "Document ID",
      "Filename",
      "MIME type",
      "Bytes",
      "SHA-256",
      "Storage",
      "Storage key",
      "Secretary instructions",
      "Revision permission",
      "Selected revision targets",
      "Household replies",
    ]);
    for (const i of data.inbox.filter(
      (i) => (book === "all" || i.bookId === book) && inRange(i.recordedAt.slice(0, 10), range),
    ))
      for (const d of i.documents.length ? i.documents : [null])
        rows.push([
          i.id,
          i.title,
          i.kind,
          i.status,
          bookName(i.bookId),
          i.personId ? personName(state, i.personId) : "",
          i.recordedAt,
          i.text,
          intakeTransactionIds(i).join("; "),
          d?.id ?? "",
          d?.name ?? "",
          d?.type ?? "",
          d ? { number: String(d.size) } : "",
          d?.sha256 ?? "",
          d?.location ?? "",
          d?.storageKey ?? "",
          i.instructions?.text ?? "",
          i.instructions?.revisionMode ?? "",
          i.instructions?.targetIds.join("; ") ?? "",
          i.replies?.length ? JSON.stringify(i.replies) : "",
        ]);
  } else if (type === "recurring") {
    rows.push([
      "Template ID",
      "Name",
      "Book",
      "Person",
      "Payee / payer",
      "Kind",
      "USD",
      "Frequency",
      "Next date",
      "Category",
      "Account",
      "Status",
      "Notes",
    ]);
    for (const r of data.recurring.filter((r) => include(r.bookId, r.nextDate)))
      rows.push([
        r.id,
        r.name,
        bookName(r.bookId),
        r.personId ? personName(state, r.personId) : "",
        r.payee,
        r.kind,
        r.amount,
        r.frequency,
        r.nextDate,
        r.category,
        r.accountId,
        r.status,
        r.notes,
      ]);
  } else if (type === "employment") {
    rows.push([
      "Employment ID",
      "Person",
      "Employer",
      "Title",
      "Start date",
      "End date",
      "Annual gross USD",
      "Pay frequency",
      "Notes",
    ]);
    if (book === "all" || book === "household")
      for (const e of data.employments)
        rows.push([
          e.id,
          personName(state, e.personId),
          e.employer,
          e.title,
          e.startDate,
          e.endDate,
          e.annualGross,
          e.frequency,
          e.notes,
        ]);
  } else if (type === "ownership") {
    const p = portfolioData(state);
    rows.push([
      "Snapshot ID",
      "Business",
      "Effective date",
      "Owner",
      "Household person",
      "Ownership percent",
      "Tax classification",
      "Notes",
    ]);
    for (const o of p.ownership.filter((o) => include(o.bookId, o.effectiveDate)))
      for (const share of o.shares) {
        const owner = p.owners.find((t) => t.id === share.ownerId)!;
        rows.push([
          o.id,
          bookName(o.bookId),
          o.effectiveDate,
          owner.name,
          owner.personId ? personName(state, owner.personId) : "Outside owner record",
          share.percent,
          o.taxClassification,
          o.notes,
        ]);
      }
  } else if (type === "invoices") {
    rows.push([
      "Invoice ID",
      "Book",
      "Customer",
      "Reference",
      "Issued",
      "Due",
      "Total USD",
      "Outstanding USD",
      "Status",
      "Notes",
    ]);
    const balances = invoiceBalances(state);
    for (const i of balances.invoices.filter((i) => include(i.bookId, i.issuedDate)))
      rows.push([
        i.id,
        bookName(i.bookId),
        i.payer,
        i.reference,
        i.issuedDate,
        i.dueDate,
        { number: decimal(parseMoney(i.amount)) },
        { number: decimal(balances.outstanding(i)) },
        i.status,
        i.notes,
      ]);
  } else if (type === "funds") {
    rows.push([
      "Fund ID",
      "Book",
      "Name",
      "Kind",
      "Target USD",
      "Reserved USD",
      "Due date",
      "Status",
      "Notes",
    ]);
    for (const g of portfolioData(state).goals.filter((g) => book === "all" || book === g.bookId))
      rows.push([
        g.id,
        bookName(g.bookId),
        g.name,
        g.kind,
        { number: decimal(parseMoney(g.target)) },
        { number: decimal(parseMoney(g.reserved)) },
        g.dueDate,
        g.archived ? "archived" : "active",
        g.notes,
      ]);
  } else if (type === "paychecks") {
    rows.push([
      "Paycheck ID",
      "Person",
      "Employer",
      "Date",
      "Gross USD",
      "Withholding USD",
      "Other deductions USD",
      "Employee contributions USD",
      "Employer contributions USD",
      "Net USD",
      "Linked deposit",
      "Status",
      "Notes",
    ]);
    if (book === "all" || book === "household")
      for (const p of portfolioData(state).paychecks.filter((p) => inRange(p.date, range))) {
        const job = data.employments.find((j) => j.id === p.employmentId)!;
        rows.push([
          p.id,
          personName(state, job.personId),
          job.employer,
          p.date,
          { number: decimal(parseMoney(p.gross)) },
          { number: decimal(parseMoney(p.withholding)) },
          { number: decimal(parseMoney(p.deductions)) },
          { number: decimal(p.contributions.reduce((n, c) => n + parseMoney(c.employee), 0n)) },
          { number: decimal(p.contributions.reduce((n, c) => n + parseMoney(c.employer), 0n)) },
          { number: decimal(parseMoney(p.net)) },
          p.transactionId,
          p.voided ? "void" : "active",
          p.notes,
        ]);
      }
  } else {
    rows.push([
      "Contribution ID",
      "Person",
      "Plan",
      "Kind",
      "Tracking year",
      "Date",
      "Employee USD",
      "Employer USD",
      "Status",
      "Notes",
    ]);
    if (book === "all" || book === "household")
      for (const c of data.contributions.filter((c) => inRange(c.date, range))) {
        const b = data.benefits.find((b) => b.id === c.benefitId)!;
        rows.push([
          c.id,
          personName(state, b.personId),
          b.name,
          b.kind,
          String(b.year),
          c.date,
          c.employee,
          c.employer,
          c.voided ? "void" : "active",
          c.notes,
        ]);
      }
  }
  if (type === "contributions" && (book === "all" || book === "household"))
    for (const p of portfolioData(state).paychecks.filter((p) => inRange(p.date, range)))
      for (const c of p.contributions) {
        const b = data.benefits.find((b) => b.id === c.benefitId)!;
        rows.push([
          `${p.id}:${b.id}`,
          personName(state, b.personId),
          b.name,
          b.kind,
          String(b.year),
          p.date,
          c.employee,
          c.employer,
          p.voided ? "void" : "active",
          `Paycheck contribution: ${p.notes}`,
        ]);
      }
  return csv(rows);
}

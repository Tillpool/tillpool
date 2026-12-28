import { financeRecords } from "./finance.js";
import { portfolioData, invoiceBalances } from "./portfolio.js";
import { parseMoney } from "./money.js";
import { accountBalances, inRange, validateRange, type State, type DateRange } from "./domain.js";
import { decimal } from "./money.js";
import { workspaceData, intakeTransactionIds } from "./workspace.js";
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
  const lines = new Array<string>(rows.length);
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]!;
    let line = "";
    for (let c = 0; c < row.length; c++) {
      const cell = row[c]!;
      let value: string;
      if (typeof cell === "string") {
        if (cell.length > 0) {
          const ch = cell.charCodeAt(0);
          if (
            ch === 61 ||
            ch === 43 ||
            ch === 64 ||
            ch === 45 ||
            ch === 9 ||
            ch === 10 ||
            ch === 13
          )
            value = `'${cell}`;
          else if (ch <= 32 || ch >= 127) value = /^[\s]*[=+@-]/.test(cell) ? `'${cell}` : cell;
          else value = cell;
        } else value = cell;
      } else {
        value = cell.number;
      }
      if (value.includes('"')) value = value.replaceAll('"', '""');
      line += (c === 0 ? '"' : ',"') + value + '"';
    }
    lines[r] = line;
  }
  return `${lines.join("\r\n")}\r\n`;
}
const amount = (n: string) => ({ number: decimal(n) });
export function exportCsv(
  state: State,
  type: ExportType,
  book = "all",
  range: DateRange = {},
): string {
  validateRange(range);
  const rows: Cell[][] = [];
  const booksById = new Map(state.books.map((b) => [b.id, b.name]));
  const bookName = (id: string) => booksById.get(id) ?? id;
  let cachedWorkspace: ReturnType<typeof workspaceData> | undefined;
  let cachedPeople: Map<string, string> | undefined;
  const getWorkspace = () => (cachedWorkspace ??= workspaceData(state));
  const personNameFast = (id: string) => {
    if (id === "household") return "Household";
    if (!cachedPeople) cachedPeople = new Map(getWorkspace().people.map((p) => [p.id, p.name]));
    return cachedPeople.get(id) ?? id;
  };
  const include = (bookId: string, date: string) =>
    (book === "all" || book === bookId) && inRange(date, range);
  if (type === "transactions") {
    // A record's primary book need not be its payer, recipient, or only participant.
    // Keep original entries so voided records retain their original book coverage.
    const voided = new Set(state.voids.map((v) => v.targetId));
    const statusOf = (id: string) => (voided.has(id) ? "void" : "active");
    const participatingBooks = new Map<string, Set<string>>();
    const entriesByLink = new Map<string, State["entries"]>();
    for (const entry of state.entries) {
      if (entry.kind !== "void") {
        let books = participatingBooks.get(entry.linkId);
        if (!books) {
          books = new Set<string>();
          participatingBooks.set(entry.linkId, books);
        }
        books.add(entry.bookId);
      }
      if (state.financeEvents.length) {
        let list = entriesByLink.get(entry.linkId);
        if (!list) {
          list = [];
          entriesByLink.set(entry.linkId, list);
        }
        list.push(entry);
      }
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
    for (const p of state.purchases) {
      if (!includeTransaction(p.id, p.date)) continue;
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
        statusOf(p.id),
      ]);
    }
    for (const i of state.incomes) {
      if (!includeTransaction(i.id, i.date)) continue;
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
        statusOf(i.id),
      ]);
    }
    for (const t of state.householdTransactions) {
      if (!includeTransaction(t.id, t.date)) continue;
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
        t.type === "income" ? personNameFast(t.recipient) : "",
        t.memo,
        statusOf(t.id),
      ]);
    }
    for (const t of state.transfers) {
      if (!includeTransaction(t.id, t.date)) continue;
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
        statusOf(t.id),
      ]);
    }
    if (state.repayments.length) {
      const purchasesById = new Map(state.purchases.map((p) => [p.id, p]));
      for (const r of state.repayments) {
        if (!includeTransaction(r.id, r.date)) continue;
        const p = purchasesById.get(r.purchaseId)!;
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
          statusOf(r.id),
        ]);
      }
    }
    if (state.portfolioEvents.length) {
      const portfolio = portfolioData(state);
      const ownersById = new Map(portfolio.owners.map((o) => [o.id, o.name]));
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
              statusOf(e.id),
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
            statusOf(e.id),
          ]);
      }
      for (const m of portfolio.movements) {
        if (!includeTransaction(m.id, m.date)) continue;
        rows.push([
          m.id,
          m.date,
          bookName(m.bookId),
          `Owner ${m.kind}`,
          ownersById.get(m.ownerId) ?? m.ownerId,
          "",
          amount(parseMoney(m.amount).toString()),
          amount("0"),
          amount(parseMoney(m.amount).toString()),
          m.accountId,
          m.ownerId,
          m.memo,
          statusOf(m.id),
        ]);
      }
      for (const p of portfolio.payments) {
        if (!includeTransaction(p.id, p.date)) continue;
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
          statusOf(p.id),
        ]);
      }
      for (const p of portfolio.settlements) {
        if (!includeTransaction(p.id, p.date)) continue;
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
          statusOf(p.id),
        ]);
      }
    }
    const fRecords = financeRecords(state);
    if (fRecords.length) {
      const accountsById = new Map(state.accounts.map((a) => [a.id, a]));
      for (const r of fRecords) {
        if (!includeTransaction(r.id, r.date) && !r.bookIds?.some((id) => include(id, r.date)))
          continue;
        const linked = entriesByLink.get(r.id) ?? [];
        const entries = book === "all" ? linked : linked.filter((e) => e.bookId === book);
        const participating = [
          ...new Set([
            ...(r.bookIds ?? []).filter((id) => book === "all" || id === book),
            ...entries.map((e) => e.bookId),
          ]),
        ];
        let cost = 0n;
        const accountIds: string[] = [];
        for (const e of entries) {
          for (const p of e.postings) {
            if (!accountIds.includes(p.accountId)) accountIds.push(p.accountId);
            const account = accountsById.get(p.accountId);
            if (account?.kind !== "expense" && account?.kind !== "income") continue;
            cost +=
              BigInt(p.cents) *
              (p.side === (account.kind === "income" ? "credit" : "debit") ? 1n : -1n);
          }
        }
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
          accountIds.join(" · "),
          "",
          `${r.memo}${r.reference ? ` | Source: ${r.reference}` : ""}`,
          statusOf(r.id),
        ]);
      }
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
    const accountNames = new Map(state.accounts.map((a) => [a.id, a.name]));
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
    for (const e of state.entries) {
      if (!include(e.bookId, e.date)) continue;
      const bName = bookName(e.bookId);
      for (const p of e.postings)
        rows.push([
          e.id,
          e.linkId,
          e.date,
          bName,
          e.kind,
          e.memo,
          p.accountId,
          accountNames.get(p.accountId)!,
          p.side,
          amount(p.cents),
        ]);
    }
  } else if (type === "accounts") {
    const accounts = state.accounts.filter((a) => book === "all" || a.bookId === book);
    const balances = accountBalances(
      state,
      accounts.map((a) => a.id),
      { through: range.through },
    );
    rows.push(["Account ID", "Book", "Account", "Kind", "Payment type", "Balance through end USD"]);
    for (const a of accounts) {
      rows.push([
        a.id,
        bookName(a.bookId),
        a.name,
        a.kind,
        a.paymentType ?? "",
        { number: decimal(balances.get(a.id) ?? 0n) },
      ]);
    }
  } else if (type === "documents") {
    const data = getWorkspace();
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
    for (const i of data.inbox) {
      if ((book !== "all" && i.bookId !== book) || !inRange(i.recordedAt.slice(0, 10), range))
        continue;
      const bName = bookName(i.bookId);
      const pName = i.personId ? personNameFast(i.personId) : "";
      const linked = intakeTransactionIds(i).join("; ");
      const repliesJson = i.replies?.length ? JSON.stringify(i.replies) : "";
      const targets = i.instructions?.targetIds.join("; ") ?? "";
      for (const d of i.documents.length ? i.documents : [null])
        rows.push([
          i.id,
          i.title,
          i.kind,
          i.status,
          bName,
          pName,
          i.recordedAt,
          i.text,
          linked,
          d?.id ?? "",
          d?.name ?? "",
          d?.type ?? "",
          d ? { number: String(d.size) } : "",
          d?.sha256 ?? "",
          d?.location ?? "",
          d?.storageKey ?? "",
          i.instructions?.text ?? "",
          i.instructions?.revisionMode ?? "",
          targets,
          repliesJson,
        ]);
    }
  } else if (type === "recurring") {
    const data = getWorkspace();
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
    for (const r of data.recurring) {
      if (!include(r.bookId, r.nextDate)) continue;
      rows.push([
        r.id,
        r.name,
        bookName(r.bookId),
        r.personId ? personNameFast(r.personId) : "",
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
    }
  } else if (type === "employment") {
    const data = getWorkspace();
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
          personNameFast(e.personId),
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
    const ownersById = new Map(p.owners.map((o) => [o.id, o]));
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
    for (const o of p.ownership) {
      if (!include(o.bookId, o.effectiveDate)) continue;
      for (const share of o.shares) {
        const owner = ownersById.get(share.ownerId)!;
        rows.push([
          o.id,
          bookName(o.bookId),
          o.effectiveDate,
          owner.name,
          owner.personId ? personNameFast(owner.personId) : "Outside owner record",
          share.percent,
          o.taxClassification,
          o.notes,
        ]);
      }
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
    for (const i of balances.invoices) {
      if (!include(i.bookId, i.issuedDate)) continue;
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
    }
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
    for (const g of portfolioData(state).goals) {
      if (book !== "all" && book !== g.bookId) continue;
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
    }
  } else if (type === "paychecks") {
    const data = getWorkspace();
    const jobsById = new Map(data.employments.map((j) => [j.id, j]));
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
      for (const p of portfolioData(state).paychecks) {
        if (!inRange(p.date, range)) continue;
        const job = jobsById.get(p.employmentId)!;
        rows.push([
          p.id,
          personNameFast(job.personId),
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
    const data = getWorkspace();
    const benefitsById = new Map(data.benefits.map((b) => [b.id, b]));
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
    if (book === "all" || book === "household") {
      for (const c of data.contributions) {
        if (!inRange(c.date, range)) continue;
        const b = benefitsById.get(c.benefitId)!;
        rows.push([
          c.id,
          personNameFast(b.personId),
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
      if (type === "contributions")
        for (const p of portfolioData(state).paychecks) {
          if (!inRange(p.date, range)) continue;
          for (const c of p.contributions) {
            const b = benefitsById.get(c.benefitId)!;
            rows.push([
              `${p.id}:${b.id}`,
              personNameFast(b.personId),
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
        }
    }
  }
  return csv(rows);
}

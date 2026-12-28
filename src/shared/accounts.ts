import { financeAccounts } from "./finance.js";
import { portfolioAccounts } from "./portfolio.js";
import type { Account, BookId, Entry, State } from "./domain.js";
import { check, id, text, signedCents, timestamp, validDate } from "./validation.js";
import { parseSignedMoney } from "./money.js";
import { requireOpenPeriod } from "./period-close.js";

export type PaymentType = "bank" | "card";
export type AccountChange =
  | {
      id: string;
      type: "create";
      accountId: string;
      bookId: BookId;
      name: string;
      paymentType: PaymentType;
      openingDate: string;
      openingCents: string;
      recordedAt: string;
    }
  | {
      id: string;
      type: "rename";
      accountId: string;
      beforeName: string;
      name: string;
      recordedAt: string;
    }
  | {
      id: string;
      type: "opening";
      accountId: string;
      beforeDate: string;
      beforeCents: string;
      date: string;
      cents: string;
      reason: string;
      recordedAt: string;
    };
export type AccountCommand =
  | {
      id: string;
      expectedRevision: number;
      type: "account-create";
      payload: {
        bookId: BookId;
        name: string;
        paymentType: PaymentType;
        openingDate: string;
        openingBalance: string;
        recordedAt: string;
      };
    }
  | {
      id: string;
      expectedRevision: number;
      type: "account-rename";
      payload: { accountId: string; name: string; recordedAt: string };
    }
  | {
      id: string;
      expectedRevision: number;
      type: "account-opening";
      payload: {
        accountId: string;
        date: string;
        balance: string;
        reason: string;
        recordedAt: string;
      };
    };

export function paymentType(a: Account): PaymentType | undefined {
  if (a.paymentType === "bank" || a.paymentType === "card") return a.paymentType;
  return undefined;
}
export function paymentAccounts(state: State, bookId?: BookId, type?: PaymentType): Account[] {
  return state.accounts.filter(
    (a) => paymentType(a) && (!bookId || a.bookId === bookId) && (!type || paymentType(a) === type),
  );
}
export function paymentAccount(
  state: State,
  accountId: unknown,
  bookId?: BookId,
  type?: PaymentType,
): Account {
  const a = state.accounts.find((a) => a.id === accountId);
  check(
    a && paymentType(a) && (!bookId || a.bookId === bookId) && (!type || paymentType(a) === type),
    "Choose a bank/card account in the correct book.",
  );
  return a;
}
export function openingFor(state: State, a: Account): { date: string; cents: string } {
  let result = { date: a.openingDate!, cents: a.openingCents! };
  for (const c of state.accountChanges)
    if (c.type === "opening" && c.accountId === a.id) result = { date: c.date, cents: c.cents };
  return result;
}
export function paymentMovement(a: Account, e: Entry): bigint {
  return e.postings
    .filter((p) => p.accountId === a.id)
    .reduce(
      (sum, p) =>
        sum +
        BigInt(p.cents) * (p.side === "debit" ? 1n : -1n) * (a.kind === "liability" ? -1n : 1n),
      0n,
    );
}
export function openingEntry(
  a: Account,
  amount: string,
  date: string,
  entryId: string,
  linkId: string,
  kind: Entry["kind"],
): Entry[] {
  const value = BigInt(amount);
  if (value === 0n) return [];
  const accountDebit = (a.kind === "asset") === value > 0n;
  const n = (value < 0n ? -value : value).toString();
  return [
    {
      id: entryId,
      bookId: a.bookId,
      date,
      memo: kind === "opening-change" ? "Opening balance correction" : "Opening account balance",
      linkId,
      kind,
      postings: [
        { accountId: a.id, side: accountDebit ? "debit" : "credit", cents: n },
        { accountId: `${a.bookId}.equity`, side: accountDebit ? "credit" : "debit", cents: n },
      ],
    },
  ];
}
export function initialOpeningEntries(state: State): Entry[] {
  return paymentAccounts(state)
    .filter((a) => !a.id.includes(".account."))
    .flatMap((a) =>
      openingEntry(
        a,
        a.openingCents!,
        a.openingDate!,
        a.bookId === "household"
          ? `opening.${a.paymentType}`
          : `opening.${a.bookId}.${a.paymentType}`,
        "opening",
        "opening",
      ),
    );
}
export function accountChangeEntries(state: State, c: AccountChange): Entry[] {
  const a = paymentAccount(state, c.accountId);
  if (c.type === "create")
    return openingEntry(
      a,
      c.openingCents,
      c.openingDate,
      `${c.id}.opening`,
      c.id,
      "account-opening",
    );
  if (c.type === "opening")
    return [
      ...openingEntry(
        a,
        (-BigInt(c.beforeCents)).toString(),
        c.beforeDate,
        `${c.id}.before`,
        c.id,
        "opening-change",
      ),
      ...openingEntry(a, c.cents, c.date, `${c.id}.after`, c.id, "opening-change"),
    ];
  return [];
}

export function applyAccountCommand(
  state: State,
  operationId: string,
  type: string,
  p: Record<string, unknown>,
): void {
  const recordedAt = timestamp(p.recordedAt);
  if (type === "account-create") {
    check(
      state.books.some((b) => b.id === p.bookId),
      "Select a book.",
    );
    check(p.paymentType === "bank" || p.paymentType === "card", "Choose bank or credit card.");
    check(
      paymentAccounts(state).length < 1000,
      "This workspace supports up to 1000 bank/card accounts.",
    );
    const bookId = p.bookId as BookId,
      accountId = `${bookId}.account.${operationId}`;
    check(accountId.length <= 80, "Account operation ID is too long.");
    id(accountId);
    const name = text(p.name, "Account name", 100),
      openingDate = validDate(p.openingDate),
      openingCents = parseSignedMoney(text(p.openingBalance, "Opening balance", 30)).toString();
    requireOpenPeriod(state, bookId, openingDate);
    check(
      !state.accounts.some(
        (a) => a.bookId === bookId && a.name.trim().toLowerCase() === name.trim().toLowerCase(),
      ),
      "An account with this name already exists in this book.",
    );
    state.accounts.push({
      id: accountId,
      bookId,
      name,
      baseName: name,
      kind: p.paymentType === "bank" ? "asset" : "liability",
      paymentType: p.paymentType,
      openingDate,
      openingCents,
    });
    const c: AccountChange = {
      id: operationId,
      type: "create",
      accountId,
      bookId,
      name,
      paymentType: p.paymentType,
      openingDate,
      openingCents,
      recordedAt,
    };
    state.accountChanges.push(c);
    state.entries.push(...accountChangeEntries(state, c));
  } else {
    const a = paymentAccount(state, p.accountId);
    let c: AccountChange;
    if (type === "account-rename") {
      const name = text(p.name, "Account name", 100);
      check(name !== a.name, "Enter a different account name.");
      check(
        !state.accounts.some(
          (other) =>
            other.id !== a.id &&
            other.bookId === a.bookId &&
            other.name.trim().toLowerCase() === name.trim().toLowerCase(),
        ),
        "An account with this name already exists in this book.",
      );
      c = {
        id: operationId,
        type: "rename",
        accountId: a.id,
        beforeName: a.name,
        name,
        recordedAt,
      };
      const idx = state.accounts.indexOf(a);
      state.accounts[idx] = { ...a, name };
    } else {
      check(type === "account-opening", "Unknown account command.");
      const before = openingFor(state, a),
        date = validDate(p.date),
        amount = parseSignedMoney(text(p.balance, "Opening balance", 30)).toString();
      check(
        date !== before.date || amount !== before.cents,
        "The opening balance and date have not changed.",
      );
      c = {
        id: operationId,
        type: "opening",
        accountId: a.id,
        beforeDate: before.date,
        beforeCents: before.cents,
        date,
        cents: amount,
        reason: text(p.reason, "Correction reason", 500),
        recordedAt,
      };
    }
    state.accountChanges.push(c);
    state.entries.push(...accountChangeEntries(state, c));
  }
}

export function validateAccounts(state: State): Entry[] {
  const creations = state.accountChanges.filter((c) => c.type === "create");
  check(
    state.accounts.length ===
      state.books.filter((b) => b.kind === "business").length * 8 +
        5 +
        creations.length +
        portfolioAccounts(state).length +
        financeAccounts(state).length && paymentAccounts(state).length <= 1000,
    "Account definitions do not match their creation history.",
  );
  const order = new Map(state.operations.map((o, i) => [o.id, i]));
  const names = new Map<string, string>(),
    openings = new Map<string, { date: string; cents: string }>();
  for (const a of state.accounts) {
    for (const type of ["bank", "card"] as const)
      if (a.id === `${a.bookId}.${type}`)
        check(a.paymentType === type, "Invalid initial bank/card metadata.");
    const role = paymentType(a);
    if (!role) {
      check(
        a.paymentType === undefined &&
          a.baseName === undefined &&
          a.openingDate === undefined &&
          a.openingCents === undefined,
        "Invalid financial account metadata.",
      );
      continue;
    }
    check(
      a.paymentType === role && a.kind === (role === "bank" ? "asset" : "liability"),
      "Invalid bank/card definition.",
    );
    text(a.baseName, "Original account name", 100);
    validDate(a.openingDate);
    signedCents(a.openingCents);
    if (!a.id.includes(".account.")) {
      check(a.openingDate === state.openingDate, "Invalid initial opening date.");
      names.set(a.id, a.baseName!);
      openings.set(a.id, { date: a.openingDate!, cents: a.openingCents! });
    }
  }
  let last = -1;
  const entries = initialOpeningEntries(state);
  for (const c of state.accountChanges) {
    id(c.id);
    timestamp(c.recordedAt);
    id(c.accountId);
    check(order.has(c.id) && order.get(c.id)! > last, "Invalid account change history.");
    last = order.get(c.id)!;
    const a = paymentAccount(state, c.accountId);
    if (c.type === "create") {
      text(c.name, "Account name", 100);
      validDate(c.openingDate);
      signedCents(c.openingCents);
      check(
        c.accountId === `${c.bookId}.account.${c.id}` &&
          c.accountId.length <= 80 &&
          a.bookId === c.bookId &&
          c.paymentType === a.paymentType &&
          a.baseName === c.name &&
          a.openingDate === c.openingDate &&
          a.openingCents === c.openingCents &&
          !names.has(c.accountId),
        "Invalid account creation record.",
      );
      names.set(c.accountId, c.name);
      openings.set(c.accountId, { date: c.openingDate, cents: c.openingCents });
    } else {
      check(names.has(c.accountId), "An account change precedes its creation.");
      if (c.type === "rename") {
        text(c.name, "Account name", 100);
        text(c.beforeName, "Previous account name", 100);
        check(
          names.get(c.accountId) === c.beforeName && c.name !== c.beforeName,
          "Account rename history is inconsistent.",
        );
        names.set(c.accountId, c.name);
      } else {
        check(c.type === "opening", "Invalid account change type.");
        validDate(c.date);
        validDate(c.beforeDate);
        signedCents(c.cents);
        signedCents(c.beforeCents);
        text(c.reason, "Correction reason", 500);
        const before = openings.get(c.accountId)!;
        check(
          before.date === c.beforeDate &&
            before.cents === c.beforeCents &&
            (before.date !== c.date || before.cents !== c.cents),
          "Opening correction history is inconsistent.",
        );
        openings.set(c.accountId, { date: c.date, cents: c.cents });
      }
    }
    entries.push(...accountChangeEntries(state, c));
  }
  for (const a of paymentAccounts(state))
    check(names.get(a.id) === a.name, "Account name does not match its change history.");
  const labels = paymentAccounts(state).map((a) => `${a.bookId}:${a.name.trim().toLowerCase()}`);
  check(new Set(labels).size === labels.length, "Duplicate bank/card account names in a book.");
  return entries;
}

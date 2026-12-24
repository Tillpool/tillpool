import type { State } from "./domain.js";
import type { FinanceModule } from "./finance-types.js";
import { check, id, text, timestamp, validDate } from "./validation.js";
export const REVIEW_CHECKS = ["statements", "documents", "transactions", "balances"] as const;
export interface MonthReview {
  id: string;
  bookId: string;
  month: string;
  checks: string[];
  note: string;
  recordedAt: string;
}
export interface PeriodClose extends MonthReview {
  action: "close" | "reopen";
}
export function monthEnd(month: string) {
  check(/^\d{4}-(0[1-9]|1[0-2])$/.test(month), "Choose a valid month.");
  validDate(`${month}-01`);
  const d = new Date(`${month}-01T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1);
  d.setUTCDate(0);
  return d.toISOString().slice(0, 10);
}
export function periodClosures(state: State) {
  const result = new Map<string, PeriodClose>();
  for (const e of state.financeEvents)
    if (e.type === "period-close") {
      const v = e.value as unknown as PeriodClose;
      result.set(`${v.bookId}/${v.month}`, v);
    }
  return result;
}
export function monthReview(state: State, bookId: string, month: string) {
  return state.financeEvents
    .filter(
      (e) =>
        ["month-review", "period-close"].includes(e.type) &&
        e.value.bookId === bookId &&
        e.value.month === month,
    )
    .at(-1)?.value as unknown as MonthReview | undefined;
}
export const module: FinanceModule = {
  kinds: ["month-review", "period-close"],
  financialKinds: [],
  validate(state, event) {
    const v = event.value as unknown as PeriodClose;
    id(v.id);
    check(v.id === event.id, "Monthly review identity must match its operation.");
    check(
      state.books.some((b) => b.id === v.bookId),
      "Choose an existing book.",
    );
    monthEnd(v.month);
    timestamp(v.recordedAt);
    text(v.note, "Review note", 2000, event.type !== "period-close" || v.action !== "reopen");
    check(
      Array.isArray(v.checks) &&
        new Set(v.checks).size === v.checks.length &&
        v.checks.every((c) => REVIEW_CHECKS.includes(c as (typeof REVIEW_CHECKS)[number])),
      "Choose valid review checks.",
    );
    if (event.type === "period-close") {
      check(v.action === "close" || v.action === "reopen", "Choose close or reopen.");
      const prior = periodClosures(state).get(`${v.bookId}/${v.month}`);
      if (v.action === "close") {
        check(prior?.action !== "close", "This month is already closed.");
        check(
          REVIEW_CHECKS.every((c) => v.checks.includes(c)),
          "Complete and acknowledge all four review checks before closing.",
        );
      } else check(prior?.action === "close", "Choose a closed month to reopen.");
    } else
      check(
        periodClosures(state).get(`${v.bookId}/${v.month}`)?.action !== "close",
        "Reopen this month before changing its review.",
      );
  },
  entries() {
    return [];
  },
  accounts() {
    return [];
  },
  records() {
    return [];
  },
  validateHistory(state) {
    if (!state.financeEvents.some((e) => e.type === "period-close")) return;
    const closes = new Map(
      state.financeEvents
        .filter((e) => e.type === "period-close")
        .map((e) => [e.id, e.value as unknown as PeriodClose]),
    );
    const closed = new Set<string>(),
      entries = new Map<string, typeof state.entries>(),
      accountChanges = new Map(
        state.accountChanges
          .filter((c) => c.type === "opening" || c.type === "create")
          .map((c) => [c.id, c]),
      ),
      debtOpenings = new Map(
        state.financeEvents
          .filter((e) => e.type === "debt-opening")
          .map((e) => [e.id, String(e.value.date)]),
      ),
      accounts = new Map(state.accounts.map((a) => [a.id, a]));
    const checkOpen = (bookId: string, date: string) =>
      check(
        !closed.has(`${bookId}/${date.slice(0, 7)}`),
        "This month is closed. Reopen it in Monthly review before posting or correcting dated activity.",
      );
    for (const e of state.entries) {
      const group = entries.get(e.linkId) ?? [];
      group.push(e);
      entries.set(e.linkId, group);
    }
    for (const operation of state.operations) {
      const close = closes.get(operation.id);
      if (close) {
        const key = `${close.bookId}/${close.month}`;
        if (close.action === "close") closed.add(key);
        else closed.delete(key);
      }
      // Zero balances generate no postings but their opening dates still belong
      // to the book's review history. Protect both sides of every correction.
      const change = accountChanges.get(operation.id);
      if (change?.type === "opening") {
        const bookId = accounts.get(change.accountId)!.bookId;
        checkOpen(bookId, change.beforeDate);
        checkOpen(bookId, change.date);
      } else if (change?.type === "create") {
        checkOpen(change.bookId, change.openingDate);
      }
      const debtOpeningDate = debtOpenings.get(operation.id);
      if (debtOpeningDate) checkOpen("household", debtOpeningDate);
      for (const entry of entries.get(operation.id) ?? []) checkOpen(entry.bookId, entry.date);
    }
  },
};

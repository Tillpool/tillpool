import type { State } from "./domain.js";
import { accountForecast, forecast, type ForecastOptions } from "./forecast.js";

/** Conservative, same-book suggestions. No commands, cross-book funding, or assumed receipts. */
export function fundingSuggestions(state: State, options: ForecastOptions) {
  const base = forecast(state, options),
    projection = accountForecast(state, options, base),
    books = base.books;
  const firstShortfall = (account: (typeof projection.accounts)[number]) =>
    account.starting < 0n
      ? options.asOf
      : (account.points.find((p) => p.cash < 0n)?.date ?? account.lowDate);
  const room = new Map(projection.accounts.map((a) => [a.accountId, a.low > 0n ? a.low : 0n]));
  return projection.accounts
    .filter((a) => a.low < 0n)
    .sort(
      (a, b) =>
        firstShortfall(a).localeCompare(firstShortfall(b)) ||
        a.accountId.localeCompare(b.accountId),
    )
    .map((account) => {
      const needed = -account.low;
      const book = books.find((b) => b.bookId === account.bookId)!;
      const donors = projection.accounts
        .filter(
          (a) =>
            a.bookId === account.bookId &&
            a.accountId !== account.accountId &&
            (room.get(a.accountId) ?? 0n) > 0n,
        )
        .sort((a, b) => {
          const difference = (room.get(b.accountId) ?? 0n) - (room.get(a.accountId) ?? 0n);
          return difference < 0n
            ? -1
            : difference > 0n
              ? 1
              : a.accountId.localeCompare(b.accountId);
        });
      const enough = donors.reduce((n, a) => n + (room.get(a.accountId) ?? 0n), 0n) >= needed;
      const transfers: { fromAccountId: string; toAccountId: string; cents: bigint; by: string }[] =
        [];
      // Internal transfers cannot fix a book-wide reserve shortfall.
      if (enough && book.lowAvailable >= 0n) {
        let remaining = needed;
        for (const donor of donors) {
          if (remaining === 0n) break;
          const available = room.get(donor.accountId) ?? 0n,
            cents = available < remaining ? available : remaining;
          transfers.push({
            fromAccountId: donor.accountId,
            toAccountId: account.accountId,
            cents,
            by: firstShortfall(account),
          });
          room.set(donor.accountId, available - cents);
          remaining -= cents;
        }
      }
      return {
        accountId: account.accountId,
        bookId: account.bookId,
        needed,
        by: firstShortfall(account),
        transfers,
        reason:
          book.lowAvailable < 0n
            ? "The book has a projected shortfall after earmarks; moving its existing cash between accounts cannot fix that."
            : !enough
              ? "Other accounts in this book do not have enough projected minimum cash to cover this shortfall."
              : "Review transfer timing and all missing account destinations before recording a transfer.",
      };
    });
}

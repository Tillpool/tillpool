import type { State } from "../shared/domain.js";
import type { Route } from "./routes.js";
import { PageTitle, Field } from "./ui.js";

/** Add an implicit entry preference to the URL without changing explicit intent. */
export function implicitEntryRoute(
  state: State,
  route: Route,
  preferredBook: string,
): Route | null {
  if ((route.page !== "income" && route.page !== "expense") || route.book) return null;
  const book = state.books.some((b) => b.id === preferredBook)
    ? preferredBook
    : (state.books.find((b) => b.kind === "business")?.id ?? "household");
  return { ...route, book };
}

export function EntryBookChooser({
  state,
  route,
  navigate,
  cancel,
}: {
  state: State;
  route: Route;
  navigate: (route: Route) => void;
  cancel: () => void;
}) {
  return (
    <>
      <div className="page-heading">
        <PageTitle page={route.page}>
          {route.page === "income" ? "Record income" : "Record an expense"}
        </PageTitle>
      </div>
      <section className="panel narrow">
        <h2>Choose a book</h2>
        <p role="alert">
          The book in this link is unavailable. Choose where to record this payment before entering
          its details.
        </p>
        <Field label="Book">
          <select value={route.book} onChange={(e) => navigate({ ...route, book: e.target.value })}>
            <option value={route.book}>Unavailable book</option>
            {state.books.map((book) => (
              <option key={book.id} value={book.id}>
                {book.name}
              </option>
            ))}
          </select>
        </Field>
        <button type="button" className="secondary" onClick={cancel}>
          Cancel
        </button>
      </section>
    </>
  );
}

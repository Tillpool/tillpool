import type { ReactNode } from "react";
import type { State } from "../shared/domain.js";
import { paymentAccounts } from "../shared/accounts.js";
import type { PortfolioValues } from "../shared/portfolio.js";
import { Field, Icon, PageTitle } from "./ui.js";
import type { Page } from "./routes.js";
import type { PortfolioSubmitProps, PortfolioWriter as Writer } from "./portfolio-forms.js";
import "./planning.css";
import "./portfolio.css";

export type PortfolioPageProps = PortfolioSubmitProps & { correct?: (id: string) => void };
export const movementLabels: Record<PortfolioValues["owner-movement"]["kind"], string> = {
  contribution: "Owner adds capital",
  distribution: "Owner takes a distribution",
  "loan-in": "Owner lends to the business",
  "loan-out": "Business repays an owner loan",
  reimbursement: "Business reimburses an owner",
  "expense-paid": "Owner pays a business expense",
};
export const goalLabels: Record<PortfolioValues["goal"]["kind"], string> = {
  reserve: "Cash reserve",
  tax: "Tax earmark",
  "annual-bill": "Annual bill",
  goal: "Savings goal",
};
export const uid = () => crypto.randomUUID();
export const active = (s: State, id: string) => !s.voids.some((v) => v.targetId === id);
export const bookOptions = (s: State, business = false) =>
  s.books.filter((b) => !business || b.kind === "business").map((b) => [b.id, b.name] as const);
export const accountOptions = (s: State, book?: string, bank = true) =>
  paymentAccounts(s, book, bank ? "bank" : undefined).map(
    (a) => [a.id, `${s.books.find((b) => b.id === a.bookId)?.name} · ${a.name}`] as const,
  );
export function Frame({
  page,
  title,
  children,
  writer,
}: {
  page: Page;
  title: string;
  children: ReactNode;
  writer: Writer;
}) {
  return (
    <div className="planning-page portfolio-page">
      <div className="page-heading">
        <PageTitle page={page}>{title}</PageTitle>
      </div>
      <p role="status" aria-live="polite" className="planning-message">
        {writer.message}
      </p>
      {children}
    </div>
  );
}
export function Filter({
  state,
  value,
  set,
  business = false,
}: {
  state: State;
  value: string;
  set: (v: string) => void;
  business?: boolean;
}) {
  return (
    <Field label="Filter by book">
      <select value={value} onChange={(e) => set(e.target.value)}>
        <option value="">{business ? "All business books" : "All books"}</option>
        {value && !bookOptions(state, business).some(([id]) => id === value) && (
          <option value={value}>Unavailable book</option>
        )}
        {bookOptions(state, business).map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </Field>
  );
}
export function History({
  state,
  id,
  correct,
  busy,
}: {
  state: State;
  id: string;
  correct?: (id: string) => void;
  busy: boolean;
}) {
  return active(state, id) ? (
    correct && (
      <button className="text-button" disabled={busy} onClick={() => correct(id)}>
        Void / correct
      </button>
    )
  ) : (
    <strong>Voided</strong>
  );
}
export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="panel">
      <h2>{title}</h2>
      {children}
    </section>
  );
}
export function Details({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details>
      <summary>
        <Icon kind="plus" size={18} /> {title}
      </summary>
      {children}
    </details>
  );
}

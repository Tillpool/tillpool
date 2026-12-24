import type { Account, Entry, State } from "./domain.js";
import type { TransactionRecord } from "./transactions.js";

/** Validated, append-only extensions to household financial records. */
export interface FinanceEvent {
  id: string;
  type: string;
  value: Record<string, unknown>;
}
export interface FinanceCommand {
  id: string;
  expectedRevision: number;
  type: "finance-change";
  payload: { kind: string; value: Record<string, unknown> };
}
export interface FinanceModule {
  kinds: readonly string[];
  financialKinds: readonly string[];
  validate(state: State, event: FinanceEvent): void;
  entries(state: State, event: FinanceEvent): Entry[];
  accounts(state: State): Account[];
  records(state: State): (Omit<TransactionRecord, "bookIds" | "accountIds" | "voided" | "saved"> & {
    bookIds?: string[];
  })[];
  validateHistory?(state: State): void;
}

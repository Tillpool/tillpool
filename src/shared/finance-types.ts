import type { Account, Book, Entry, State } from "./domain.js";
import type { TransactionRecord } from "./transactions.js";
import type { IntakeItem, WorkspaceData } from "./workspace.js";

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
/** Incremental state index maintained during full validateFinance replay. */
export interface FinanceValidationContext {
  readonly recordTypes: ReadonlyMap<string, string>;
  readonly latestByKind: ReadonlyMap<string, ReadonlyMap<string, Record<string, unknown>>>;
  readonly latestVersionByKey: ReadonlyMap<string, string>;
  readonly operationOrder: ReadonlyMap<string, number>;
  readonly entriesByLink: ReadonlyMap<string, readonly Entry[]>;
  readonly voidedTargets: ReadonlySet<string>;
  readonly intakeIds: ReadonlySet<string>;
  readonly latestIntakeById: ReadonlyMap<string, IntakeItem>;
  readonly intakeFingerprints: Map<string, string>;
  readonly accountsById: ReadonlyMap<string, Account>;
  readonly booksById: ReadonlyMap<string, Book>;
  readonly sourceFingerprints: Map<string, string>;
  readonly moduleData: Map<string, unknown>;
  getTransactionRecords(): ReadonlyMap<string, TransactionRecord>;
  getWorkspaceData(): WorkspaceData;
}
export interface FinanceModule {
  kinds: readonly string[];
  financialKinds: readonly string[];
  validate(state: State, event: FinanceEvent, ctx?: FinanceValidationContext): void;
  entries(state: State, event: FinanceEvent): Entry[];
  accounts(state: State): Account[];
  records(state: State): (Omit<TransactionRecord, "bookIds" | "accountIds" | "voided" | "saved"> & {
    bookIds?: string[];
  })[];
  validateHistory?(state: State): void;
}

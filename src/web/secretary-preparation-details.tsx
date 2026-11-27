import type { State } from "../shared/domain.js";
import type { SecretaryPreparation } from "../shared/secretary-preparations.js";
import { workspaceData } from "../shared/workspace.js";
import { revisionTarget } from "../shared/document-transactions.js";
import { portfolioData } from "../shared/portfolio.js";
import { planningRows } from "../shared/planning-finance.js";
import { decimal } from "../shared/money.js";

const labels: Record<string, string> = {
  bookId: "Book",
  date: "Date",
  amount: "Amount (USD)",
  itemId: "Source",
  targetId: "Original record",
  accountId: "Account",
  fromAccountId: "From account",
  toAccountId: "To account",
  transactionId: "Recorded receipt",
  invoiceId: "Invoice",
  employmentId: "Employment",
  gross: "Gross pay",
  withholding: "Withholding",
  deductions: "Other deductions",
  contributions: "Plan contributions",
  entryIds: "Statement entries",
  entryId: "Matched entry",
  batchId: "Statement import",
  rowIndex: "CSV row (including header)",
  startMonth: "Start month",
  nextDate: "Next date",
  personId: "Person",
  payee: "Payee / payer",
  category: "Category",
  memo: "Memo",
  reason: "Reason",
  notes: "Notes",
  frequency: "Frequency",
  rollover: "Rollover",
  archived: "Archived",
  status: "Status",
  kind: "Type",
  type: "Type",
  name: "Name",
  originalId: "Original expense",
};
export function SecretaryPreparationDetails({
  state,
  prepared,
}: {
  state: State;
  prepared: SecretaryPreparation;
}) {
  const data = workspaceData(state),
    portfolio = portfolioData(state);
  const name = (value: string) =>
    state.books.find((b) => b.id === value)?.name ??
    state.accounts.find((a) => a.id === value)?.name ??
    data.people.find((p) => p.id === value)?.name ??
    data.employments.find((j) => j.id === value)?.employer ??
    data.benefits.find((b) => b.id === value)?.name ??
    data.inbox.find((i) => i.id === value)?.title ??
    state.imports.find((b) => b.id === value)?.fileName ??
    portfolio.invoices.find((i) => i.id === value)?.reference ??
    revisionTarget(state, value, true)?.payee ??
    (() => {
      const entry = state.entries.find((e) => e.id === value);
      return entry ? `${entry.date} · ${entry.memo}` : undefined;
    })() ??
    value;
  const original =
    prepared.kind === "correction"
      ? revisionTarget(state, prepared.payload.targetId, true)
      : prepared.kind === "recurring-edit"
        ? data.recurring.find((r) => r.id === prepared.targetId)
        : prepared.kind === "budget"
          ? (() => {
              const budget = planningRows(state, "category-budget").find(
                (b) => b.id === prepared.targetId,
              );
              return budget
                ? { ...budget, amount: decimal(BigInt(budget.monthlyCents)) }
                : undefined;
            })()
          : undefined;
  const statementRow =
    prepared.kind === "statement-skip"
      ? state.imports
          .find((b) => b.id === prepared.payload.batchId)
          ?.rows.find((r) => r.index === prepared.payload.rowIndex)
      : undefined;
  return (
    <>
      {prepared.kind === "correction" && (
        <p>
          The original and evidence remain in history. Saving voids the mistaken record and creates
          its replacement. Completed statements and linked payments can block the correction.
        </p>
      )}
      {prepared.kind === "paycheck" && (
        <p>Records a pay-stub breakdown and contributions. No bank deposit is added.</p>
      )}
      {prepared.kind === "statement-match" && (
        <p>Matches an imported line to an existing account entry. No transaction is added.</p>
      )}
      {prepared.kind === "statement-skip" && (
        <>
          <p>
            Excludes this imported row from further review with the reason below. The original
            statement and all financial records remain unchanged. Reopen the row in Imports if more
            information becomes available.
          </p>
          {statementRow && (
            <p>
              Statement line: {statementRow.description || "Description unavailable"}
              {statementRow.sourceId && ` · Source ID: ${statementRow.sourceId}`}
              {statementRow.error && ` · Rejected: ${statementRow.error}`}
            </p>
          )}
        </>
      )}
      {prepared.kind === "statement-close" && (
        <p>
          Proposed statement selection. Check every line and the difference before completing
          reconciliation.
        </p>
      )}
      <dl className="secretary-proposal-details">
        {Object.entries(prepared.payload).map(([key, value]) => {
          const before = original
            ? (original as unknown as Record<string, unknown>)[key]
            : undefined;
          const display = Array.isArray(value)
            ? key === "contributions"
              ? value
                  .map(
                    (c) => `${name(c.benefitId)}: employee $${c.employee}, employer $${c.employer}`,
                  )
                  .join("; ") || "None"
              : value.map((v) => name(v)).join("; ") || "None"
            : typeof value === "boolean"
              ? value
                ? "Yes"
                : "No"
              : key === "rowIndex"
                ? String(Number(value) + 1)
                : (key.endsWith("Id") ? name(String(value)) : String(value)) ||
                  (prepared.kind === "statement-skip" && (key === "amount" || key === "date")
                    ? "Unavailable from the imported row"
                    : "None");
          return (
            <div key={key}>
              <dt>
                {key === "amount" && prepared.kind === "paycheck"
                  ? "Net pay (USD)"
                  : key === "amount" && prepared.kind === "statement-close"
                    ? "Statement ending balance (USD)"
                    : (labels[key] ?? key)}
              </dt>
              <dd>
                {before !== undefined && before !== value ? (
                  <>
                    <del>
                      {typeof before === "boolean"
                        ? before
                          ? "Yes"
                          : "No"
                        : key.endsWith("Id")
                          ? name(String(before)) || "None"
                          : String(before) || "None"}
                    </del>{" "}
                    →{" "}
                  </>
                ) : null}
                {display}
              </dd>
            </div>
          );
        })}
      </dl>
    </>
  );
}

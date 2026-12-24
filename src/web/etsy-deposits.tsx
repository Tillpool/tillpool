import { paymentAccounts } from "../shared/accounts.js";
import { MAX_CSV_BYTES, type CsvMapping } from "../shared/csv.js";
import { money, type State } from "../shared/domain.js";
import { compareEtsyDeposits, parseEtsyDeposits } from "../shared/etsy-deposits.js";
import { RouteLink } from "./route-link.js";
import type { Route } from "./routes.js";
import { accountLabel } from "./transfers.js";
import { Field } from "./ui.js";

const rowsPerPage = 25;
const resultLabels = {
  candidate: "One possible bank row",
  unmatched: "No bank row found",
  ambiguous: "Ambiguous",
  unsupported: "Needs review",
};
export const emptyEtsyComparison = {
  accountId: "",
  source: "",
  fileName: "",
  format: "iso" as CsvMapping["dateFormat"],
  page: 0,
};
type EtsyComparisonDraft = typeof emptyEtsyComparison;

function compareFile(state: State, { accountId, source, format }: EtsyComparisonDraft) {
  if (!source) return { comparisons: [], error: "" };
  try {
    const deposits = parseEtsyDeposits(source, format);
    return {
      comparisons: accountId ? compareEtsyDeposits(state, accountId, deposits) : [],
      error: "",
    };
  } catch (cause) {
    return {
      comparisons: [],
      error: cause instanceof Error ? cause.message : "Unable to read the Etsy export.",
    };
  }
}

export function EtsyDepositsPage({
  state,
  busy,
  run,
  browse,
  draft,
  update,
}: {
  state: State;
  busy: boolean;
  run: <T>(fn: () => Promise<T>) => Promise<T | undefined>;
  browse: (route: Route) => void;
  draft: EtsyComparisonDraft;
  update: (patch: Partial<EtsyComparisonDraft>) => void;
}) {
  const accounts = paymentAccounts(state, undefined, "bank");
  const { accountId, source, fileName, format, page } = draft;
  const available = accounts.some((account) => account.id === accountId);
  const { comparisons, error } = compareFile(state, draft);
  const pages = Math.max(1, Math.ceil(comparisons.length / rowsPerPage));
  const current = Math.min(page, pages - 1);
  const counts = { candidate: 0, unmatched: 0, ambiguous: 0, unsupported: 0 };
  for (const item of comparisons) counts[item.kind]++;
  return (
    <section className="panel panel-body">
      <h2>Etsy deposits</h2>
      <p>
        Compare an Etsy Payments Deposits CSV with saved bank statement rows. The comparison stays
        in this tab.
      </p>
      {accounts.length === 0 ? (
        <p>Add a bank account before comparing Etsy deposits.</p>
      ) : (
        <div className="two-col">
          <Field label="Receiving bank account">
            <select
              value={accountId}
              disabled={busy}
              onChange={(event) => update({ accountId: event.target.value, page: 0 })}
            >
              <option value="">Choose the account that receives Etsy deposits</option>
              {accounts.map((account) => (
                <option value={account.id} key={account.id}>
                  {accountLabel(state, account.id)}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="Etsy Payments Deposits CSV"
            hint="In Etsy, open Shop Manager → Settings → Options → Download Data. Choose Etsy Payments Deposits."
          >
            <input
              type="file"
              accept=".csv,text/csv"
              disabled={busy}
              onChange={(event) => {
                const file = event.target.files?.[0];
                update({ source: "", fileName: "", page: 0 });
                if (file)
                  void run(async () => {
                    if (file.size < 1 || file.size > MAX_CSV_BYTES)
                      throw new Error("Choose a nonempty Etsy CSV no larger than 1 MB.");
                    const bytes = await file.arrayBuffer();
                    update({
                      source: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
                      fileName: file.name,
                    });
                  });
              }}
            />
          </Field>
          {source && (
            <Field label="Etsy date order">
              <select
                value={format}
                onChange={(event) =>
                  update({ format: event.target.value as CsvMapping["dateFormat"], page: 0 })
                }
              >
                <option value="iso">YYYY-MM-DD</option>
                <option value="mdy">MM/DD/YYYY</option>
                <option value="dmy">DD/MM/YYYY</option>
              </select>
            </Field>
          )}
        </div>
      )}
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      {available && !state.imports.some((file) => file.accountId === accountId) && (
        <p className="notice">
          This account has no saved bank statements.{" "}
          <RouteLink
            route={{ page: "imports", view: "bank", account: accountId }}
            navigate={browse}
          >
            Import a bank statement
          </RouteLink>
        </p>
      )}
      {available && comparisons.length > 0 && (
        <>
          <h3 className="import-comparison-source">{fileName}</h3>
          <p role="status">
            {counts.candidate} with one candidate · {counts.unmatched} without a bank row ·{" "}
            {counts.ambiguous} ambiguous · {counts.unsupported} need review
          </p>
          <p className="quiet">
            Compare exact USD amounts from the sent date through seven days later. Confirm each
            candidate against the bank description and receiving account.
          </p>
          <ul className="import-review-list" aria-label="Etsy deposit results" role="list">
            {comparisons.slice(current * rowsPerPage, (current + 1) * rowsPerPage).map((item) => (
              <li key={item.deposit.index}>
                <div className="import-review-line">
                  <strong>Row {item.deposit.index + 1}</strong>
                  <strong>
                    {item.deposit.cents ? money(item.deposit.cents) : "Amount unavailable"}
                  </strong>
                </div>
                <small>
                  {item.deposit.date || "Date unavailable"} · {item.deposit.status || "No status"}
                </small>
                <strong>{resultLabels[item.kind]}</strong>
                {item.kind === "unsupported" && (
                  <small>{item.deposit.problem || "Only deposits marked Sent are compared."}</small>
                )}
                {item.candidates.map(({ batchId, fileName, row }) => (
                  <small key={`${batchId}:${row.index}`}>
                    {row.date} · {row.description} ·{" "}
                    <RouteLink
                      route={{ page: "imports", view: "bank", account: accountId, record: batchId }}
                      navigate={browse}
                    >
                      {fileName} row {row.index + 1}
                    </RouteLink>
                  </small>
                ))}
                {item.candidateCount > item.candidates.length && (
                  <small>
                    Showing {item.candidates.length} of {item.candidateCount} possible rows.
                  </small>
                )}
              </li>
            ))}
          </ul>
          {pages > 1 && (
            <div className="import-pagination">
              <button
                className="secondary small"
                disabled={current === 0}
                onClick={() => update({ page: current - 1 })}
              >
                Previous rows
              </button>
              <span>
                Page {current + 1} of {pages}
              </span>
              <button
                className="secondary small"
                disabled={current === pages - 1}
                onClick={() => update({ page: current + 1 })}
              >
                Next rows
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

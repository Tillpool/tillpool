import { personName } from "../shared/workspace.js";
import { ImportEvidence } from "./import-evidence.js";
import { useState } from "react";
import { money, voidFor, type State } from "../shared/domain.js";
import type { HouseholdTransaction } from "../shared/household.js";
import { fromBase64 } from "../shared/backup.js";
import { download, entryTypeLabel } from "./ui.js";
import { CorrectionDetails } from "./corrections.js";

export function HouseholdRow({
  transaction: t,
  state,
  correct,
}: {
  transaction: HouseholdTransaction;
  state: State;
  correct: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const voided = voidFor(state, t.id);
  const name = t.type === "income" ? t.payer : t.payee;
  const accountId = t.type === "income" ? t.destinationAccountId : t.fundingAccountId;
  const recipient = t.type === "income" ? personName(state, t.recipient) : "";
  return (
    <>
      <tr className={`${expanded ? "expanded" : ""} ${voided ? "voided" : ""}`}>
        <td className="date-cell">{t.date}</td>
        <th scope="row">
          <button
            className="payee-button"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {name}
            <span aria-hidden="true">{expanded ? "−" : "+"}</span>
          </button>
          <small>
            <span className="book-indicator household" />
            Household · {t.category}
            {voided && " · Voided"}
          </small>
        </th>
        <td className="source-cell">
          {state.accounts.find((a) => a.id === accountId)?.name}
          <small>{t.type === "income" ? "Deposited amount" : "Personal spending"}</small>
        </td>
        <td className={t.type === "income" ? "income-amount" : ""}>
          {t.type === "income" ? money(t.cents) : "—"}
        </td>
        <td>{t.type === "expense" ? money(t.cents) : "—"}</td>
        <td>—</td>
        <td />
      </tr>
      {expanded && (
        <tr className="detail-row">
          <td colSpan={7}>
            <div className="transaction-detail">
              <div>
                <h3>
                  {t.type === "income" ? "Household income details" : "Personal expense details"}
                </h3>
                {t.type === "income" && (
                  <>
                    <p>
                      Deposited {money(t.cents)} · Received by {recipient}
                    </p>
                    {t.reference && <p>Reference: {t.reference}</p>}
                  </>
                )}
                {t.memo && <p>{t.memo}</p>}
                <CorrectionDetails state={state} targetId={t.id} correct={correct} />
                <ImportEvidence state={state} targetId={t.id} />
                {!t.receiptIds.length && <p>No evidence attached.</p>}
                {t.receiptIds.map((id) => {
                  const r = state.receipts.find((r) => r.id === id);
                  return (
                    r && (
                      <button
                        className="secondary small"
                        key={id}
                        onClick={() =>
                          download(fromBase64(r.data), r.name, "application/octet-stream")
                        }
                      >
                        Download evidence · {r.name}
                      </button>
                    )
                  );
                })}
              </div>
              <div className="entry-list">
                {state.entries
                  .filter((e) => e.linkId === t.id || e.linkId === voided?.id)
                  .map((e) => (
                    <div className="entry" key={e.id}>
                      <strong>
                        Household · {e.date} · {entryTypeLabel(state, e)}
                      </strong>
                      {e.postings.map((p, i) => (
                        <div key={i}>
                          <span>{state.accounts.find((a) => a.id === p.accountId)?.name}</span>
                          <span>
                            {p.side} {money(p.cents)}
                          </span>
                        </div>
                      ))}
                    </div>
                  ))}
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

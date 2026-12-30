import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { State } from "../shared/domain.js";
import { decimal, money, parseMoney } from "../shared/money.js";
import { workspaceData } from "../shared/workspace.js";
import {
  taxEvidenceFingerprint,
  type TaxLookupIndex,
  type TaxYear,
} from "../shared/tax-finance.js";
import {
  taxWages,
  taxWageVersion,
  taxWageContext,
  taxWageStale,
  taxWageSummary,
  WAGE_BOXES,
  type TaxWage,
  type WageBox,
} from "../shared/tax-wages.js";
import { Field, type Submission } from "./ui.js";
import { useFinanceSubmit } from "./finance-submit.js";

type Draft = { value: TaxWage; amounts: Record<WageBox, string> };
export function TaxWagesPanel({
  state,
  year,
  taxIndex,
  busy,
  submit,
  onEditingChange,
}: {
  state: State;
  year: TaxYear;
  taxIndex?: TaxLookupIndex;
  busy: boolean;
  submit: (command: Submission) => Promise<boolean>;
  onEditingChange: (editing: boolean) => void;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const entryButton = useRef<HTMLButtonElement>(null);
  const returningFocus = useRef(false);
  const { save, message } = useFinanceSubmit(state, submit);
  const data = useMemo(() => workspaceData(state), [state]);
  const wages = useMemo(
    () => taxWages(state).filter((w) => w.yearId === year.id),
    [state, year.id],
  );
  const summary = useMemo(
    () => taxWageSummary(state, year.id, taxIndex),
    [state, year.id, taxIndex],
  );
  const editing = draft !== null;
  useEffect(() => {
    if (editing) returningFocus.current = true;
    else if (returningFocus.current && !busy) {
      entryButton.current?.focus();
      returningFocus.current = false;
    }
  }, [editing, busy]);
  const draftId = draft?.value.id;
  // Lock competing editors and the archive before the draft is visible.
  useLayoutEffect(() => {
    onEditingChange(editing);
    return () => onEditingChange(false);
  }, [editing, onEditingChange]);
  useEffect(() => {
    if (draftId) {
      heading.current?.focus();
      heading.current?.scrollIntoView({ block: "nearest" });
    }
  }, [draftId]);
  function edit(value?: TaxWage) {
    const v = value
      ? { ...value, beforeVersion: taxWageVersion(state, value.id) }
      : ({
          ...Object.fromEntries(WAGE_BOXES.map((b) => [b.key, null])),
          id: crypto.randomUUID(),
          beforeVersion: null,
          yearId: year.id,
          personId: year.personIds[0]!,
          employer: "",
          statementReference: "",
          statementKind: "original",
          status: "draft",
          sourceItemId: "",
          sourceFingerprint: "",
          contextVersion: taxWageContext(state, year.id),
          notes: "",
        } as TaxWage);
    if (v.status !== "excluded" && taxWageStale(state, v, taxIndex)) v.status = "draft";
    // Opening an old record still requires explicit acknowledgment of changed evidence below.
    setDraft({
      value: v,
      amounts: Object.fromEntries(
        WAGE_BOXES.map((b) => [b.key, v[b.key] === null ? "" : decimal(v[b.key]!)]),
      ) as Record<WageBox, string>,
    });
    setError("");
  }
  function update(patch: Partial<TaxWage>) {
    setDraft((d) => d && { ...d, value: { ...d.value, ...patch } });
  }
  const changedRecord =
    !!draft && taxWageVersion(state, draft.value.id) !== draft.value.beforeVersion;
  const changedEvidence = !!draft && taxWageStale(state, draft.value, taxIndex);
  const source = data.inbox.find((i) => i.id === draft?.value.sourceItemId);
  return (
    <section className="panel">
      <div className="planning-heading">
        <div>
          <h2>Annual wages & withholding</h2>
          <p>
            Enter supported boxes from each W-2. Paychecks and deposits stay separate; saving does
            not move money.
          </p>
        </div>
        <button
          ref={entryButton}
          className="primary"
          disabled={busy || !!draft}
          onClick={() => edit()}
        >
          Add annual wage statement
        </button>
      </div>
      <p className="quiet">
        Leave unknown boxes blank. Enter 0 only when confirmed, including no Missouri
        wages/withholding. For a W-2c, edit the original record and enter the corrected annual
        totals, preserving unchanged boxes. Keep all originals and corrections.
      </p>
      <dl className="tax-totals tax-wage-totals">
        {WAGE_BOXES.filter((b) =>
          [
            "federalWagesCents",
            "federalWithholdingCents",
            "missouriWagesCents",
            "missouriWithholdingCents",
          ].includes(b.key),
        ).map((b) => (
          <div key={b.key}>
            <dt>{b.label} · active total</dt>
            <dd>{summary.boxes[b.key] === null ? "Unknown" : money(summary.boxes[b.key]!)}</dd>
          </div>
        ))}
      </dl>
      <p className="tax-caption">
        {summary.count} active statement(s), including drafts and changed sources;{" "}
        {summary.needsReview} need review. Unknown boxes keep their total unknown. Excluded
        statements remain below.
      </p>
      {wages.length === 0 && (
        <p>No annual wage statements recorded. Confirm whether any are needed.</p>
      )}
      {wages.map((w) => (
        <article className="tax-property-facts" key={w.id}>
          <h3>
            {w.employer} · {data.people.find((p) => p.id === w.personId)?.name}
          </h3>
          <p>
            {w.statementReference} · {w.statementKind} ·{" "}
            {w.status !== "excluded" && taxWageStale(state, w, taxIndex)
              ? "Evidence or annual profile changed · review required"
              : w.status}
          </p>
          <dl className="tax-form-grid">
            {WAGE_BOXES.map((b) => (
              <div key={b.key}>
                <dt>{b.label}</dt>
                <dd>{w[b.key] === null ? "Unknown" : money(w[b.key]!)}</dd>
              </div>
            ))}
          </dl>
          <button className="secondary" disabled={busy || !!draft} onClick={() => edit(w)}>
            Edit wage statement · {w.statementReference}
          </button>
        </article>
      ))}
      {draft && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setError("");
            if (changedRecord || changedEvidence) return;
            try {
              const value = {
                ...draft.value,
                ...Object.fromEntries(
                  WAGE_BOXES.map((b) => [
                    b.key,
                    draft.amounts[b.key] === ""
                      ? null
                      : parseMoney(draft.amounts[b.key]).toString(),
                  ]),
                ),
              };
              if (await save("tax-wage", value)) setDraft(null);
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : "Could not save annual wages.");
            }
          }}
        >
          <h3 tabIndex={-1} ref={heading}>
            Annual wage statement · {year.year}
          </h3>
          {changedRecord && (
            <p role="alert">
              This wage record changed elsewhere. Cancel and reopen it; your amounts remain
              available here for comparison.
            </p>
          )}
          {changedEvidence && (
            <div className="tax-evidence" role="alert">
              <p>
                The annual profile or wage evidence changed. Review the current evidence, then
                acknowledge it. Your amounts are kept and the record returns to Draft.
              </p>
              <button
                type="button"
                className="secondary"
                disabled={busy || changedRecord}
                onClick={() =>
                  update({
                    contextVersion: taxWageContext(state, year.id),
                    sourceFingerprint: taxEvidenceFingerprint(state, draft.value.sourceItemId),
                    status: draft.value.status === "excluded" ? "excluded" : "draft",
                  })
                }
              >
                Use current wage evidence
              </button>
            </div>
          )}
          <fieldset className="tax-form-grid" disabled={busy || changedRecord}>
            <Field label="Reporting household member">
              <select
                disabled={draft.value.beforeVersion !== null}
                value={draft.value.personId}
                onChange={(e) => update({ personId: e.target.value })}
              >
                {data.people
                  .filter((p) => year.personIds.includes(p.id))
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Employer">
              <input
                required
                maxLength={140}
                value={draft.value.employer}
                onChange={(e) =>
                  update({
                    employer: e.target.value,
                    status: draft.value.status === "excluded" ? "excluded" : "draft",
                  })
                }
              />
            </Field>
            <Field label="Statement reference">
              <input
                required
                maxLength={140}
                value={draft.value.statementReference}
                onChange={(e) =>
                  update({
                    statementReference: e.target.value,
                    status: draft.value.status === "excluded" ? "excluded" : "draft",
                  })
                }
              />
            </Field>
            <Field label="Statement type">
              <select
                value={draft.value.statementKind}
                onChange={(e) =>
                  update({
                    statementKind: e.target.value as TaxWage["statementKind"],
                    status: draft.value.status === "excluded" ? "excluded" : "draft",
                  })
                }
              >
                <option value="original">Original W-2</option>
                <option value="corrected">Corrected annual totals · W-2c</option>
              </select>
            </Field>
            {WAGE_BOXES.map((b) => (
              <Field key={b.key} label={`${b.label} (USD)`}>
                <input
                  inputMode="decimal"
                  placeholder="Unknown"
                  value={draft.amounts[b.key]}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      amounts: { ...draft.amounts, [b.key]: e.target.value },
                      value: {
                        ...draft.value,
                        status: draft.value.status === "excluded" ? "excluded" : "draft",
                      },
                    })
                  }
                />
              </Field>
            ))}
            <Field label="Supporting inbox evidence">
              <select
                value={draft.value.sourceItemId}
                onChange={(e) =>
                  update({
                    sourceItemId: e.target.value,
                    sourceFingerprint: taxEvidenceFingerprint(state, e.target.value),
                    status: draft.value.status === "excluded" ? "excluded" : "draft",
                  })
                }
              >
                <option value="">No inbox evidence · explain in notes</option>
                {data.inbox.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.title} · {i.id}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Review status">
              <select
                value={draft.value.status}
                onChange={(e) => update({ status: e.target.value as TaxWage["status"] })}
              >
                <option value="draft">Draft · included, needs review</option>
                <option value="reviewed">Reviewed · supported boxes confirmed</option>
                <option value="excluded">Excluded · retained outside totals</option>
              </select>
            </Field>
            <Field label="Annual wage notes">
              <textarea
                maxLength={4000}
                value={draft.value.notes}
                onChange={(e) =>
                  update({
                    notes: e.target.value,
                    status: draft.value.status === "excluded" ? "excluded" : "draft",
                  })
                }
              />
            </Field>
          </fieldset>
          {source && (
            <div className="tax-evidence">
              <h3>{source.title}</h3>
              <p className="tax-preserve">{source.text}</p>
              <ul>
                {source.documents.map((d) => (
                  <li key={d.id}>
                    {d.name} · {d.id}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="quiet">
            Other states, local wages/taxes, tips, benefits and boxes 7–14 need separate review
            using the original form. These supported boxes do not certify a complete W-2
            transcription.
          </p>
          {(error || message) && <p role="status">{error || message}</p>}
          <div className="planning-actions">
            <button className="primary" disabled={busy || changedRecord || changedEvidence}>
              Save annual wage statement
            </button>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => setDraft(null)}
            >
              Cancel wage entry
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

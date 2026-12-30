import { useEffect, useMemo, useRef, useState } from "react";
import { money, parseMoney, type State } from "../shared/domain.js";
import { portfolioData, type Paycheck, type PortfolioCommand } from "../shared/portfolio.js";
import { workspaceData } from "../shared/workspace.js";
import { RouteLink } from "./route-link.js";
import { Field, today, type Submission } from "./ui.js";
import { recordVersion } from "./record-version.js";
import { routeHref } from "./routes.js";

export function PaychecksPanel({
  state,
  personId,
  year,
  onJobs,
  onBenefits,
  busy,
  submit,
}: {
  state: State;
  personId: string;
  year: number;
  onJobs: () => void;
  onBenefits: () => void;
  busy: boolean;
  submit: (c: Submission) => Promise<boolean>;
}) {
  const data = useMemo(() => workspaceData(state), [state]);
  const portfolio = useMemo(() => portfolioData(state), [state]);
  const jobs = useMemo(
    () => data.employments.filter((j) => j.personId === personId),
    [data.employments, personId],
  );
  const empty = (): Paycheck => {
    const date = today().startsWith(String(year)) ? today() : `${year}-01-01`;
    const job =
      jobs.find((j) => j.startDate <= date && (!j.endDate || j.endDate >= date)) ??
      jobs.find(
        (j) => j.startDate <= `${year}-12-31` && (!j.endDate || j.endDate >= `${year}-01-01`),
      ) ??
      jobs[0];
    return {
      id: crypto.randomUUID(),
      employmentId: job?.id ?? "",
      date:
        job && job.startDate > date && job.startDate.startsWith(`${year}-`) ? job.startDate : date,
      gross: "",
      withholding: "0",
      deductions: "0",
      net: "",
      transactionId: "",
      notes: "",
      contributions: [],
      voided: false,
    };
  };
  const [draft, setDraft] = useState<Paycheck | null>(null),
    [message, setMessage] = useState(""),
    [saving, setSaving] = useState(false);
  const [showVoided, setShowVoided] = useState(false);
  const editor = useRef<HTMLFormElement>(null);
  useEffect(() => {
    editor.current?.querySelector<HTMLSelectElement>("select")?.focus();
  }, [draft?.id]);
  const pending = useRef<PortfolioCommand | null>(null),
    locked = useRef(false);
  const version = (id: string) => recordVersion(state.portfolioEvents, "paycheck", id);
  const [originalVersion, setOriginalVersion] = useState<string | null>(null);
  const stale = draft !== null && version(draft.id) !== originalVersion;
  function update(value: Paycheck) {
    pending.current = null;
    setDraft(value);
    setMessage("");
  }
  function begin(value: Paycheck) {
    setOriginalVersion(version(value.id));
    update(value);
  }
  async function save(value: Paycheck) {
    if (locked.current) return false;
    locked.current = true;
    setSaving(true);
    setMessage("");
    try {
      pending.current ??= {
        id: crypto.randomUUID(),
        expectedRevision: state.revision,
        type: "portfolio-change",
        payload: { kind: "paycheck", value },
      };
      const ok = await submit({ ...pending.current, expectedRevision: state.revision });
      if (ok) {
        setDraft(null);
        pending.current = null;
        setMessage(
          "Paycheck saved. Contributions are included in plan totals; no deposit was added.",
        );
      } else setMessage("Could not save. Your draft is kept for retry.");
      return ok;
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not save paycheck.");
      return false;
    } finally {
      locked.current = false;
      setSaving(false);
    }
  }
  const disabled = busy || saving,
    rows = portfolio.paychecks
      .filter((p) => jobs.some((j) => j.id === p.employmentId))
      .sort((a, b) => b.date.localeCompare(a.date));
  const yearRows = rows.filter((p) => p.date.startsWith(`${year}-`));
  const active = yearRows.filter((p) => !p.voided);
  const visibleRows = yearRows.filter((p) => showVoided || !p.voided);
  const total = (key: "gross" | "net" | "withholding") =>
    active.reduce((sum, p) => sum + parseMoney(p[key]), 0n);
  let difference: bigint | null = null;
  if (draft)
    try {
      difference =
        parseMoney(draft.gross) -
        parseMoney(draft.withholding) -
        parseMoney(draft.deductions) -
        draft.contributions.reduce((n, c) => n + parseMoney(c.employee), 0n) -
        parseMoney(draft.net);
    } catch {
      /* incomplete draft */
    }
  const plans = draft
    ? data.benefits.filter(
        (b) =>
          b.personId === personId &&
          (!b.employmentId || b.employmentId === draft.employmentId) &&
          b.year === Number(draft.date.slice(0, 4)),
      )
    : [];
  const deposits = draft
    ? state.householdTransactions.filter(
        (t) =>
          t.type === "income" &&
          t.recipient === personId &&
          t.date === draft.date &&
          !state.voids.some((v) => v.targetId === t.id) &&
          !portfolio.paychecks.some(
            (p) => p.id !== draft.id && !p.voided && p.transactionId === t.id,
          ) &&
          (() => {
            try {
              return BigInt(t.cents) === parseMoney(draft.net);
            } catch {
              return false;
            }
          })(),
      )
    : [];
  const depositUnavailable =
    !!draft?.transactionId && !deposits.some((t) => t.id === draft.transactionId);
  return (
    <section className="panel">
      <div className="planning-heading">
        <h2>Paychecks · {year}</h2>
        <button
          className="secondary"
          disabled={disabled || !jobs.length || draft !== null}
          onClick={() => {
            begin(empty());
          }}
        >
          Add paycheck
        </button>
      </div>
      <p className="quiet">
        Track gross pay, deductions and take-home pay. Linked deposits remain separate ledger
        records.
      </p>
      {!jobs.length && (
        <div className="planning-empty">
          <p>Add a job to start recording paychecks for this person.</p>
          <button className="secondary" onClick={onJobs}>
            Manage jobs
          </button>
        </div>
      )}
      {message && <p role="status">{message}</p>}
      {yearRows.length > 0 && (
        <dl className="employment-pay-totals">
          <div>
            <dt>Gross pay</dt>
            <dd>{money(total("gross"))}</dd>
          </div>
          <div>
            <dt>Tax withheld</dt>
            <dd>{money(total("withholding"))}</dd>
          </div>
          <div>
            <dt>Take-home pay</dt>
            <dd>{money(total("net"))}</dd>
          </div>
        </dl>
      )}
      {draft && (
        <form
          ref={editor}
          className="planning-editor panel"
          onSubmit={(e) => {
            e.preventDefault();
            if (stale || depositUnavailable) return;
            void save(draft);
          }}
        >
          <h3>{rows.some((r) => r.id === draft.id) ? "Edit paycheck" : "New paycheck"}</h3>
          {stale && (
            <p className="alert error" role="alert">
              This paycheck changed while you were editing. Your draft is still shown. Cancel and
              reopen the paycheck to review its current details.
            </p>
          )}
          <fieldset disabled={disabled}>
            <div className="two-col">
              <Field label="Employment">
                <select
                  value={draft.employmentId}
                  onChange={(e) =>
                    update({
                      ...draft,
                      employmentId: e.target.value,
                      contributions: [],
                      transactionId: "",
                    })
                  }
                >
                  {jobs.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.employer}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Pay date">
                <input
                  type="date"
                  required
                  value={draft.date}
                  onChange={(e) =>
                    update({
                      ...draft,
                      date: e.target.value,
                      ...(e.target.value.slice(0, 4) !== draft.date.slice(0, 4)
                        ? { contributions: [] }
                        : {}),
                      transactionId: "",
                    })
                  }
                />
              </Field>
              {(
                [
                  ["gross", "Gross pay"],
                  ["withholding", "Tax withholding"],
                  ["deductions", "Insurance & other deductions"],
                  ["net", "Take-home pay"],
                ] as const
              ).map(([key, label]) => (
                <Field
                  key={key}
                  label={label}
                  hint={
                    key === "deductions" ? "Exclude employee savings entered below." : undefined
                  }
                >
                  <input
                    inputMode="decimal"
                    required
                    value={draft[key]}
                    onChange={(e) =>
                      update({
                        ...draft,
                        [key]: e.target.value,
                        ...(key === "net" ? { transactionId: "" } : {}),
                      })
                    }
                  />
                </Field>
              ))}
            </div>
            <h3>Contributions on this paycheck</h3>
            <p className="quiet">
              Enter each contribution here once. Do not add it again as a manual contribution in
              Benefits. Plans are limited to this employee and pay year.
            </p>
            {!plans.length && (
              <p className="planning-empty">
                Add a retirement or HSA plan in Benefits for this pay year to track contributions.
              </p>
            )}
            {plans.map((b) => {
              const contribution = draft.contributions.find((c) => c.benefitId === b.id);
              return (
                <div className="two-col" key={b.id}>
                  {(["employee", "employer"] as const).map((key) => (
                    <Field
                      key={key}
                      label={`${b.name} · ${key === "employee" ? "Employee deduction" : "Employer contribution"}`}
                    >
                      <input
                        inputMode="decimal"
                        value={contribution?.[key] ?? "0"}
                        onChange={(e) => {
                          const c = {
                            benefitId: b.id,
                            employee: contribution?.employee ?? "0",
                            employer: contribution?.employer ?? "0",
                            [key]: e.target.value,
                          };
                          update({
                            ...draft,
                            contributions: [
                              ...draft.contributions.filter((c) => c.benefitId !== b.id),
                              c,
                            ],
                          });
                        }}
                      />
                    </Field>
                  ))}
                </div>
              );
            })}
            <p className="planning-note" role="status">
              {difference === null
                ? "Enter amounts to check the paycheck."
                : difference === 0n
                  ? "Paycheck balances."
                  : `${money(difference)} remains to reconcile between gross and take-home pay.`}
            </p>
            <Field
              label="Link an existing take-home deposit (optional)"
              hint="Only matching person, date, and net amount appear. Saving a paycheck does not post cash. Record the deposit under Record income if it is not in the ledger yet."
            >
              <select
                value={draft.transactionId}
                onChange={(e) => update({ ...draft, transactionId: e.target.value })}
              >
                <option value="">No linked deposit</option>
                {depositUnavailable && (
                  <option value={draft.transactionId}>
                    Linked deposit is unavailable — clear this link
                  </option>
                )}
                {deposits.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.type === "income"
                      ? `${state.accounts.find((a) => a.id === t.destinationAccountId)?.name ?? t.destinationAccountId} · ${t.payer}${t.reference ? ` · ${t.reference}` : ""}`
                      : ""}{" "}
                    · {t.date} · {money(t.cents)} · #{t.id.slice(-8)}
                  </option>
                ))}
              </select>
            </Field>
            {draft.transactionId && (
              <p>
                <a
                  className="secondary"
                  href={routeHref({
                    page: "transactions",
                    record: draft.transactionId,
                    activity: "all",
                  })}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Inspect deposit in new tab
                </a>
              </p>
            )}
            {depositUnavailable && (
              <div className="planning-note">
                <p>
                  The linked deposit was voided, changed, or linked to another paycheck. Clear the
                  link or choose a matching deposit before saving.
                </p>
                <button
                  className="secondary"
                  type="button"
                  onClick={() => update({ ...draft, transactionId: "" })}
                >
                  Clear deposit link
                </button>
              </div>
            )}
            <Field label="Paycheck notes">
              <textarea
                maxLength={2000}
                value={draft.notes}
                onChange={(e) => update({ ...draft, notes: e.target.value })}
              />
            </Field>
            <div className="planning-actions">
              <button className="primary" disabled={stale || depositUnavailable}>
                Save paycheck
              </button>
              <button
                className="secondary"
                type="button"
                onClick={() => {
                  setDraft(null);
                  pending.current = null;
                }}
              >
                Cancel
              </button>
            </div>
          </fieldset>
        </form>
      )}
      {draft && !draft.date.startsWith(`${year}-`) && (
        <p className="planning-note">
          Your open draft is dated {draft.date || "in another year"}. Changing the tracking year
          keeps its date and amounts.
        </p>
      )}
      {!yearRows.length && !draft && jobs.length > 0 && (
        <p className="planning-empty">
          No paychecks recorded for {year}. Add a paycheck or choose another year.
        </p>
      )}
      {yearRows.length > 0 && (
        <>
          {draft && (
            <p className="quiet">
              Finish or cancel the current paycheck draft before editing, voiding, or restoring
              another paycheck.
            </p>
          )}
          <div className="employment-pay-history">
            <p className="quiet">
              {active.length} active paycheck{active.length === 1 ? "" : "s"} · Voided paychecks are
              excluded from totals.
            </p>
            {yearRows.some((p) => p.voided) && (
              <label className="employment-toggle">
                <input
                  type="checkbox"
                  checked={showVoided}
                  onChange={(e) => setShowVoided(e.target.checked)}
                />
                Show voided ({yearRows.length - active.length})
              </label>
            )}
          </div>
          {visibleRows.length > 0 && (
            <div className="table-scroll">
              <table className="paychecks-table">
                <caption className="sr-only">Recorded paychecks</caption>
                <thead>
                  <tr>
                    <th>Paycheck</th>
                    <th className="numeric">Gross</th>
                    <th className="numeric">Take-home</th>
                    <th>Deposit</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((p) => (
                    <tr key={p.id}>
                      <td>
                        {p.date}
                        <small>
                          {jobs.find((j) => j.id === p.employmentId)?.employer}
                          {p.voided ? " · Voided" : ""}
                        </small>
                      </td>
                      <td className="numeric">{money(parseMoney(p.gross))}</td>
                      <td className="numeric">{money(parseMoney(p.net))}</td>
                      <td>
                        {p.transactionId ? (
                          <RouteLink
                            route={{
                              page: "transactions",
                              record: p.transactionId,
                              activity: "all",
                            }}
                          >
                            {state.voids.some((v) => v.targetId === p.transactionId)
                              ? "View deposit (voided)"
                              : "View deposit"}
                          </RouteLink>
                        ) : (
                          "Not linked"
                        )}
                      </td>
                      <td>
                        <div className="planning-actions">
                          <button
                            className="secondary small"
                            disabled={disabled || draft !== null}
                            onClick={() => {
                              begin(p);
                            }}
                          >
                            Edit<span className="sr-only"> paycheck {p.date}</span>
                          </button>
                          <button
                            className="secondary small"
                            disabled={disabled || draft !== null}
                            onClick={() => {
                              pending.current = null;
                              void save({ ...p, voided: !p.voided });
                            }}
                          >
                            {p.voided ? "Restore" : "Void"}
                            <span className="sr-only"> paycheck {p.date}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      <div className="employment-related">
        <button className="text-button" onClick={onBenefits}>
          View benefit plans
        </button>
        {jobs.length > 0 && (
          <button className="text-button" onClick={onJobs}>
            Manage jobs
          </button>
        )}
      </div>
    </section>
  );
}

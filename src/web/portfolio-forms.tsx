import { useRef, useState, type ReactNode } from "react";
import type { State } from "../shared/domain.js";
import type { PortfolioCommand, PortfolioValues } from "../shared/portfolio.js";
import { Field, Icon, type Submission } from "./ui.js";
import { recordVersion } from "./record-version.js";

export type PortfolioSubmitProps = {
  state: State;
  busy: boolean;
  submit: (command: Submission) => Promise<boolean>;
};
type Kind = keyof PortfolioValues;
const saveLabels: Record<Kind, string> = {
  owner: "Save owner",
  ownership: "Save ownership snapshot",
  "allocation-template": "Save split template",
  "owner-movement": "Record owner movement",
  "shared-expense": "Record shared expense",
  "interbook-payment": "Record repayment",
  settlement: "Record settlement",
  invoice: "Save invoice",
  "invoice-payment": "Link payment",
  goal: "Save reserve or goal",
  "forecast-event": "Save forecast event",
  paycheck: "Save paycheck",
};

type Options = readonly (readonly [string, string])[];
export function PortfolioInput({
  label,
  value,
  change,
  options,
  type = "text",
  optional = false,
}: {
  label: string;
  value: string;
  change: (v: string) => void;
  options?: Options;
  type?: string;
  optional?: boolean;
}) {
  return (
    <Field label={label}>
      {options ? (
        <select required={!optional} value={value} onChange={(e) => change(e.target.value)}>
          <option value="">{optional ? "None" : "Choose…"}</option>
          {options.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      ) : (
        <input
          required={!optional}
          type={type === "money" ? "text" : type}
          inputMode={type === "money" ? "decimal" : undefined}
          pattern={type === "money" ? "[0-9]+([.][0-9]{1,2})?" : undefined}
          value={value}
          onChange={(e) => change(e.target.value)}
        />
      )}
    </Field>
  );
}
export function usePortfolioSubmit(props: PortfolioSubmitProps) {
  const lock = useRef(false),
    pending = useRef(new Map<string, PortfolioCommand>());
  const [saving, setSaving] = useState(false),
    [message, setMessage] = useState("");
  async function save<K extends Kind>(kind: K, value: PortfolioValues[K]) {
    if (lock.current || props.busy) return false;
    const key = JSON.stringify({ kind, value });
    const immutable = [
      "owner-movement",
      "shared-expense",
      "interbook-payment",
      "settlement",
      "invoice-payment",
    ].includes(kind);
    const command =
      pending.current.get(key) ??
      ({
        id: immutable ? value.id : crypto.randomUUID(),
        expectedRevision: props.state.revision,
        type: "portfolio-change",
        payload: { kind, value },
      } as PortfolioCommand);
    pending.current.set(key, command);
    lock.current = true;
    setSaving(true);
    setMessage("");
    try {
      const ok = await props.submit({ ...command, expectedRevision: props.state.revision });
      if (ok) {
        pending.current.delete(key);
        setMessage("Saved.");
      } else setMessage("Could not save. Your entries are kept; retry when ready.");
      return ok;
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not save.");
      return false;
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }
  return {
    save,
    saving,
    message,
    version: (kind: Kind, recordId: string) =>
      recordVersion(props.state.portfolioEvents, kind, recordId),
  };
}
export type PortfolioWriter = ReturnType<typeof usePortfolioSubmit>;
export function PortfolioForm<K extends Kind>({
  kind,
  initial,
  writer,
  busy,
  children,
  done,
  submitDisabled = false,
  cancel,
  cancelLabel = "Cancel editing",
}: {
  kind: K;
  initial: PortfolioValues[K];
  writer: PortfolioWriter;
  busy: boolean;
  children: (value: PortfolioValues[K], set: (v: PortfolioValues[K]) => void) => ReactNode;
  done?: () => void;
  submitDisabled?: boolean;
  cancel?: () => void;
  cancelLabel?: string;
}) {
  const [value, set] = useState(initial);
  const [originalVersion] = useState(() => writer.version(kind, initial.id));
  const stale = writer.version(kind, initial.id) !== originalVersion;
  return (
    <form
      className="portfolio-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (stale) return;
        if (await writer.save(kind, value)) done?.();
      }}
    >
      {stale && (
        <p className="alert error" role="alert">
          This record changed while you were editing. Your draft is still shown. Cancel and reopen
          the record to review its current details.
        </p>
      )}
      <fieldset disabled={busy || writer.saving}>
        {children(value, set)}
        <p className="planning-message" role="status">
          {writer.message}
        </p>
        <div className="portfolio-form-actions">
          {cancel && (
            <button type="button" className="secondary" onClick={cancel}>
              {cancelLabel}
            </button>
          )}
          <button className="primary" type="submit" disabled={submitDisabled || stale}>
            <Icon kind="check" size={18} />
            {writer.saving ? "Saving…" : saveLabels[kind]}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
export function PortfolioScalar<T extends { id: string }>({
  value,
  set,
  field,
  label,
  options,
  type,
  optional,
}: {
  value: T;
  set: (v: T) => void;
  field: keyof T;
  label: string;
  options?: Options;
  type?: string;
  optional?: boolean;
}) {
  return (
    <PortfolioInput
      label={label}
      value={String(value[field])}
      change={(v) => set({ ...value, [field]: v })}
      options={options}
      type={type}
      optional={optional}
    />
  );
}

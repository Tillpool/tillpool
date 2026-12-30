import { useEffect, useRef, useState, type ReactNode } from "react";
import type { State } from "../shared/domain.js";
import {
  FREQUENCIES,
  type Frequency,
  type WorkspaceCommand,
  type WorkspaceValues,
} from "../shared/workspace.js";
import { Field, Icon, SuggestedField, type Submission } from "./ui.js";
import { recordVersion } from "./record-version.js";
import "./planning.css";

export type PlanningProps = {
  state: State;
  busy: boolean;
  submit: (c: Submission) => Promise<boolean>;
};
export type WorkspaceKind = keyof WorkspaceValues;
export type Option = { value: string; label: string };
export type PlanningInput = {
  key: string;
  label: string;
  type?: "date" | "money" | "number" | "textarea";
  optional?: boolean;
  options?: Option[];
  hint?: string;
  maxLength?: number;
  choices?: string[];
};
export const options = (values: readonly string[]) =>
  values.map((value) => ({ value, label: value }));
export const frequencyLabels: Record<Frequency, string> = {
  weekly: "Weekly",
  biweekly: "Every two weeks",
  semimonthly: "Twice a month (1st and 15th)",
  monthly: "Monthly",
  quarterly: "Every three months",
  yearly: "Yearly",
};
const saveLabels: Partial<Record<WorkspaceKind, string>> = {
  person: "Save person",
  book: "Add business",
  category: "Save category",
  employment: "Save employment details",
  benefit: "Save plan",
  contribution: "Save contribution",
  recurring: "Save recurring item",
};
export const frequencies = FREQUENCIES.map((value) => ({ value, label: frequencyLabels[value] }));
export const uid = () => crypto.randomUUID();
export const notesField: PlanningInput = {
  key: "notes",
  label: "Notes",
  type: "textarea",
  optional: true,
};
export const amountField = (key: string, label: string, optional = false): PlanningInput => ({
  key,
  label,
  type: "money",
  optional,
  hint: "USD · enter dollars and cents",
});

// Keep the complete command on a failed attempt: a retry must have the same identity and payload.
export function useWorkspaceSubmit({ state, submit }: PlanningProps) {
  const pending = useRef(new Map<string, WorkspaceCommand>());
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const locked = useRef(false);
  async function save<K extends WorkspaceKind>(kind: K, value: WorkspaceValues[K]) {
    if (locked.current) return false;
    const key = JSON.stringify({ kind, value });
    const command =
      pending.current.get(key) ??
      ({
        id: uid(),
        expectedRevision: state.revision,
        type: "workspace-change",
        payload: { kind, value },
      } as WorkspaceCommand);
    pending.current.set(key, command);
    locked.current = true;
    setSaving(true);
    setMessage("");
    try {
      const success = await submit({
        ...command,
        expectedRevision: state.revision,
      });
      if (success) {
        pending.current.delete(key);
        setMessage("Saved.");
      } else setMessage("Could not save. Your changes are kept; retry when ready.");
      return success;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save. Retry when ready.");
      return false;
    } finally {
      locked.current = false;
      setSaving(false);
    }
  }
  return {
    save,
    saving,
    message,
    version: (kind: WorkspaceKind, recordId: string) =>
      recordVersion(state.workspaceChanges, kind, recordId),
    reset: () => {
      pending.current.clear();
      setMessage("");
    },
  };
}
export type WorkspaceWriter = ReturnType<typeof useWorkspaceSubmit>;

export function Editor<K extends WorkspaceKind>({
  kind,
  initial,
  fields,
  writer,
  busy,
  done,
  title,
  children,
  onChange,
  stale = false,
  autoFocus = true,
}: {
  kind: K;
  initial: WorkspaceValues[K];
  fields: PlanningInput[];
  writer: WorkspaceWriter;
  busy: boolean;
  done: () => void;
  title: string;
  children?: ReactNode;
  onChange?: (value: WorkspaceValues[K]) => void;
  stale?: boolean;
  autoFocus?: boolean;
}) {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!autoFocus) return;
    form.current
      ?.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
        "input, select, textarea",
      )
      ?.focus();
  }, [autoFocus]);
  const [value, setValue] = useState(initial);
  const [originalVersion] = useState(() => writer.version(kind, initial.id));
  const changed = stale || writer.version(kind, initial.id) !== originalVersion;
  return (
    <form
      ref={form}
      className="panel planning-editor"
      onSubmit={async (event) => {
        event.preventDefault();
        if (changed) return;
        if (await writer.save(kind, value)) done();
      }}
    >
      <h3>{title}</h3>
      {changed && (
        <p className="alert error" role="alert">
          This item changed while you were editing. Your draft is still shown. Cancel and reopen the
          item to review its current details.
        </p>
      )}
      <fieldset disabled={busy || writer.saving}>
        <div className="two-col">
          {fields.map((field) => {
            const current = String((value as unknown as Record<string, unknown>)[field.key] ?? "");
            const change = (text: string) => {
              writer.reset();
              const next = {
                ...value,
                [field.key]: field.type === "number" ? Number(text) : text,
              };
              setValue(next);
              onChange?.(next);
            };
            if (field.choices)
              return (
                <SuggestedField
                  key={field.key}
                  label={field.label}
                  value={current}
                  change={change}
                  choices={field.choices}
                  choiceLabel={`Use a saved ${field.label.toLocaleLowerCase()}`}
                  required={!field.optional}
                  maxLength={field.maxLength ?? 300}
                />
              );
            return (
              <Field key={field.key} label={field.label} hint={field.hint}>
                {field.options ? (
                  <select
                    required={!field.optional}
                    value={current}
                    onChange={(e) => change(e.target.value)}
                  >
                    {!field.options.some((o) => o.value === "") && (
                      <option value="">Choose…</option>
                    )}
                    {field.options.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                ) : field.type === "textarea" ? (
                  <textarea
                    rows={3}
                    maxLength={4000}
                    value={current}
                    onChange={(e) => change(e.target.value)}
                  />
                ) : (
                  <input
                    required={!field.optional}
                    type={field.type === "money" ? "text" : (field.type ?? "text")}
                    inputMode={field.type === "money" ? "decimal" : undefined}
                    pattern={field.type === "money" ? "[0-9]+([.][0-9]{1,2})?" : undefined}
                    min={field.type === "number" ? 1900 : undefined}
                    max={field.type === "number" ? 9999 : undefined}
                    maxLength={field.maxLength ?? 300}
                    value={current}
                    onChange={(e) => change(e.target.value)}
                  />
                )}
              </Field>
            );
          })}
        </div>
        {children}
        <div className="form-footer">
          <button
            type="button"
            className="secondary"
            onClick={() => {
              writer.reset();
              done();
            }}
          >
            Cancel
          </button>
          <button className="primary" type="submit" disabled={changed}>
            <Icon kind="check" />
            {writer.saving ? "Saving…" : (saveLabels[kind] ?? "Save changes")}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
export function Add({
  children,
  onClick,
  disabled,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled: boolean;
}) {
  return (
    <button type="button" className="secondary" disabled={disabled} onClick={onClick}>
      <Icon kind="plus" size={16} />
      {children}
    </button>
  );
}
export function Notice({ writer }: { writer: WorkspaceWriter }) {
  return (
    <p className="planning-message" role="status" aria-live="polite">
      {writer.message}
    </p>
  );
}

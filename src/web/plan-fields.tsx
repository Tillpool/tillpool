import type { ReactNode } from "react";
import { answer } from "../shared/household-plan.js";
import { Field } from "./ui.js";
import "./planning.css";
import "./household-plan.css";
export const months = Object.fromEntries(
  "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ").map((s, i) => [i + 1, s]),
);
type Patch<T> = (patch: Partial<T>) => void;
export function External({ to, children }: { to: string; children: ReactNode }) {
  return (
    <a href={to} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}
export function fields<T extends object>(row: T, edit: Patch<T>) {
  function set(key: keyof T, value: string) {
    edit({ [key]: value } as Partial<T>);
  }
  function input(
    key: keyof T,
    label: string,
    hint?: string,
    format: "money" | "name" | "age" | "short" = "money",
  ) {
    return (
      <Field label={label} hint={hint}>
        <input
          value={String(row[key])}
          inputMode={format === "money" ? "decimal" : format === "age" ? "numeric" : "text"}
          autoComplete="off"
          maxLength={
            key === "name" || format === "short"
              ? 48
              : format === "name"
                ? 64
                : format === "age"
                  ? 3
                  : 16
          }
          placeholder={format === "money" ? "USD" : undefined}
          onChange={(e) => set(key, e.target.value)}
        />
      </Field>
    );
  }
  function pick(
    key: keyof T,
    label: string,
    options: Record<string, string> = answer,
    hint?: string,
  ) {
    return (
      <Field label={label} hint={hint}>
        <select value={String(row[key])} onChange={(e) => set(key, e.target.value)}>
          {Object.entries(options).map(([value, title]) => (
            <option key={value} value={value}>
              {title}
            </option>
          ))}
        </select>
      </Field>
    );
  }
  function date(key: keyof T, label: string, hint?: string) {
    return (
      <Field label={label} hint={hint}>
        <input type="date" value={String(row[key])} onChange={(e) => set(key, e.target.value)} />
      </Field>
    );
  }
  return { input, pick, date };
}
export function Metric({ name, value, hint }: { name: string; value: string; hint?: string }) {
  return (
    <div className="hp-metric">
      <span>{name}</span>
      <strong>{value}</strong>
      {hint && <small>{hint}</small>}
    </div>
  );
}

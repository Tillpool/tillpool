import { cloneElement, isValidElement, useId, type ReactNode } from "react";
import type { Command, State, Entry } from "../shared/domain.js";
import { PAGES, type Page } from "./routes.js";
export type Submission = Command | (() => Promise<Command>);
export const today = () => new Date().toLocaleDateString("sv-SE");
const ICON_PATHS = {
  "credit-card":
    "M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM3 10h18M7 15h3",
  overview:
    "M3 14c3-3 6 3 9 0s6 3 9 0M3 19c3-3 6 3 9 0s6 3 9 0M7 9a5 5 0 0 1 10 0M12 2v1M4 5l1 1m14-1-1 1",
  tax: "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6Zm0 0v6h6M8 13h2m4 0h2m-8 4h2m4 0h2",
  property: "M3 11 12 4l9 7M5 10v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-9M9 21v-7h6v7M10 10h4",
  return: "m8 4-5 5 5 5M3 9h11a6 6 0 0 1 0 12h-3M16 3h4v8",
  budget:
    "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM3 10h18M10 10v10m4-6h3m-3 3h3",
  wealth: "M3 20h18M5 15h3v5H5v-5Zm6-5h3v10h-3V10Zm6-6h3v16h-3V4Z",
  reports:
    "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6Zm0 0v6h6M8 17v-3m4 3v-6m4 6v-4",
  storage:
    "M4 4h16a1 1 0 0 1 1 1v6H3V5a1 1 0 0 1 1-1ZM3 13h18v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6ZM7 8h.01M7 17h.01M12 8h5m-5 9h5",
  shield: "M12 3 4 6v6c0 4 4 7 8 9 4-2 8-5 8-9V6l-8-3Zm-4 9 3 3 5-6",
  scan: "M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m13-5v3a2 2 0 0 1-2 2h-3M7 8h10M7 12h10M7 16h6",
  resize: "M8 3H3v5m13 13h5v-5M3 3l6 6m12 12-6-6M14 3h7v7M3 14v7h7",
  transactions:
    "M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM8 8h8m-8 4h5m-5 4h3m5-3 3 3-3 3m3-3h-5",
  link: "M10 13a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-3 3M14 11a4 4 0 0 0-6 0l-4 4a4 4 0 0 0 6 6l3-3",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6",
  close: "m6 6 12 12M6 18 18 6",
  edit: "m14 5 5 5M4 20l5-1L21 7l-4-4L5 15l-1 5Z",
  chevron: "m9 6 6 6-6 6",
  "chevron-left": "m15 6-6 6 6 6",
  "chevron-right": "m9 6 6 6-6 6",
  calendar:
    "M6 5h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3ZM8 3v4m8-4v4M3 11h18M8 15h.01M12 15h.01M16 15h.01M8 18h.01M12 18h.01",
  reconcile:
    "M9 4H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-3M9 3h6v4H9V3ZM8 12h8m-8 4 2 2 5-5",
  data: "M8 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H8M3 8h10m-3-3 3 3-3 3M13 16H3m3-3-3 3 3 3",
  backup: "M4 14h16l2 6H2l2-6Zm3 3h.01m10 0h.01M5 9a7 7 0 0 1 12-5l3 3m0-5v5h-5M5 9V6",
  chart: "M3 4v14a3 3 0 0 0 3 3h15M7 15l4-5 4 3 6-8m-5 0h5v5",
  split: "M3 12h6c5 0 3-6 8-6h4M9 12c5 0 3 6 8 6h4m-3-15 3 3-3 3m0 6 3 3-3 3",
  ownership:
    "M15 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM8 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm14 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM12 8v3M5 15v-4h14v4",
  invoice: "M5 3h14v18l-3-2-4 2-4-2-3 2V3ZM8 8h8m-8 4h8m-8 4h3",
  settings: "M4 6h16M4 12h16M4 18h16M9 4v4m6 2v4m-7 2v4",
  home: "m3 11 9-8 9 8M5 10v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-9M9 21v-7h6v7",
  plus: "M12 5v14M5 12h14",
  archive:
    "M4 4h16a1 1 0 0 1 1 1v3H3V5a1 1 0 0 1 1-1ZM5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M9 12h6",
  trash:
    "M4 6h16M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 6l1 13a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-13M10 10v7m4-7v7",
  arrow: "M5 12h14m-6-6 6 6-6 6",
  check: "m5 12 4 4L19 6",
  leaf: "M5 19C1 11 8 4 20 4c0 12-7 19-15 15Zm0 0L15 9m-6 6 6 1m-3-4-1-5",
  refresh: "M20 4v5h-5M4 20v-5h5M20 9A8 8 0 0 0 6 6M4 15a8 8 0 0 0 14 3",
  income: "M12 3v10m-4-4 4 4 4-4M4 13v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M8 17h8",
  expense: "M12 13V3M8 7l4-4 4 4M4 13v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M8 17h8",
  transfer: "M3 7h17m-4-4 4 4-4 4M21 17H4m4-4-4 4 4 4",
  accounts:
    "M20 7V6a2 2 0 0 0-2-2H6a3 3 0 0 0 0 6h14v9a2 2 0 0 1-2 2H6a3 3 0 0 1-3-3V7m17 6h-5v5h5M16 15.5h.01",
  import: "M14 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M3 12h12m-4-4 4 4-4 4",
  download: "M12 3v12m-4-4 4 4 4-4M4 18v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2",
  inbox: "M3 14 6 4h12l3 10v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5Zm0 0h5l2 3h4l2-3h5M9 8h6",
  secretary:
    "M7 3h7M5 5v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6M9 9h3m-3 4h5m-5 4h5M18 2l1.4 4.6L23 8l-3.6 1.4L18 14l-1.4-4.6L13 8l3.6-1.4L18 2Z",
  people:
    "M15 21v-2a5 5 0 0 0-10 0v2M14 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm3-4a4 4 0 0 1 0 8m2 4a5 5 0 0 1 3 4v2",
  repeat: "M4 9V8a2 2 0 0 1 2-2h14m-4-4 4 4-4 4M20 15v1a2 2 0 0 1-2 2H4m4-4-4 4 4 4",
  lock: "M7 10h10a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Zm1 0V7a4 4 0 0 1 8 0v3M12 14v3",
  unlock:
    "M7 10h10a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Zm1 0V7a4 4 0 0 1 7.5-2M12 14v3",
  file: "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6Zm0 0v6h6M8 13h8m-8 4h5",
  folder: "M3 8V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8Z",
  upload: "M12 16V4M8 8l4-4 4 4M4 18v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2",
  export: "M10 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h4M9 12h12m-4-4 4 4-4 4",
  briefcase:
    "M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M5 7h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2ZM3 12l9 3 9-3M12 13v4",
};
export type IconKind = keyof typeof ICON_PATHS;
export function Icon({ kind, size = 20 }: { kind: IconKind; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={ICON_PATHS[kind]} />
    </svg>
  );
}
export function Landmark({
  kind,
  tone = "ocean",
}: {
  kind: IconKind;
  tone?: "ocean" | "seafoam" | "coral" | "sand";
}) {
  return (
    <span className="landmark" data-tone={tone} aria-hidden="true">
      <Icon kind={kind} size={24} />
    </span>
  );
}

export function PageLandmark({ page, icon }: { page: Page; icon?: IconKind }) {
  const destination = PAGES.find((p) => p.id === page)!;
  const tone =
    page === "income" || page === "accounts" || destination.group === "Planning"
      ? "seafoam"
      : page === "expense" || page === "inbox"
        ? "coral"
        : destination.group === "Businesses"
          ? "sand"
          : "ocean";
  return <Landmark kind={icon ?? destination.icon} tone={tone} />;
}

export function PageTitle({
  page,
  children,
  icon,
}: {
  page: Page;
  children: ReactNode;
  icon?: IconKind;
}) {
  return (
    <h1 className="page-title">
      <PageLandmark page={page} icon={icon} />
      <span>{children}</span>
    </h1>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  const id = useId();
  const labelId = `${id}-label`,
    hintId = `${id}-hint`;
  let control = children;
  let controlId: string | undefined;
  // Only clone native controls whose props we can safely augment. Other children
  // retain the existing implicit association from the wrapping label.
  if (
    isValidElement<{
      id?: string;
      "aria-describedby"?: string;
      "aria-labelledby"?: string;
      "aria-label"?: string;
    }>(children) &&
    (children.type === "input" || children.type === "select" || children.type === "textarea")
  ) {
    controlId = children.props.id ?? `${id}-input`;
    control = cloneElement(children, {
      id: controlId,
      "aria-labelledby":
        children.props["aria-labelledby"] ?? (children.props["aria-label"] ? undefined : labelId),
      "aria-describedby": hint
        ? [...new Set([...(children.props["aria-describedby"]?.split(/\s+/) ?? []), hintId])]
            .filter(Boolean)
            .join(" ")
        : children.props["aria-describedby"],
    });
  }
  return (
    <label className="field" htmlFor={controlId}>
      <span id={labelId}>{label}</span>
      {control}
      {hint && <small id={hintId}>{hint}</small>}
    </label>
  );
}

export function SuggestedField({
  label,
  value,
  change,
  choices,
  choiceLabel,
  required = true,
  maxLength = 140,
  placeholder,
}: {
  label: string;
  value: string;
  change: (value: string) => void;
  choices: readonly string[];
  choiceLabel: string;
  required?: boolean;
  maxLength?: number;
  placeholder?: string;
}) {
  const listId = useId();
  return (
    <div className="suggested-field">
      <Field label={label}>
        <input
          list={listId}
          value={value}
          onChange={(e) => change(e.target.value)}
          required={required}
          maxLength={maxLength}
          autoComplete="off"
          placeholder={placeholder}
        />
      </Field>
      <datalist id={listId}>
        {choices.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      {!!choices.length && (
        <select
          aria-label={choiceLabel}
          value=""
          onChange={(e) => {
            if (e.target.value) change(e.target.value);
          }}
        >
          <option value="">{choiceLabel}</option>
          {choices.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
export function download(content: BlobPart, name: string, type = "application/json") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = [...name]
    .map((c) => (c === "/" || c === "\\" || c.charCodeAt(0) < 32 ? "_" : c))
    .join("");
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function entryTypeLabel(state: State, entry: Entry): string {
  if (entry.kind === "household")
    return state.householdTransactions.find((t) => t.id === entry.linkId)?.type === "income"
      ? "Household income"
      : "Personal expense";
  const labels: Record<Exclude<Entry["kind"], "household">, string> = {
    portfolio: "Business & household activity",
    opening: "Opening balance",
    purchase: "Business expense",
    income: "Business income",
    repayment: "Reimbursement",
    transfer: "Transfer",
    void: "Reversal",
    "account-opening": "Account opening",
    "opening-change": "Opening correction",
  };
  return labels[entry.kind];
}

import { TrustFields } from "./trust-rental.js";
import { blankTrust, trustSummary, type TrustReporting } from "../shared/trust-rentals.js";
import { TaxProjectionPanel } from "./tax-projection.js";
import { TaxPackagePanel } from "./tax-package.js";
import { TaxWagesPanel } from "./tax-wages.js";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Entry, State } from "../shared/domain.js";
import { workspaceData } from "../shared/workspace.js";
import { transactionRecords } from "../shared/transactions.js";
import { decimal, money, parseMoney, parseSignedMoney } from "../shared/money.js";
import { TAX_REFERENCES, TAX_REFERENCE_REVIEWED } from "../shared/tax-references.js";
import { taxInputGuidance } from "../shared/tax-assistance.js";
import { taxHandoffText } from "../shared/tax-handoff.js";
import { TaxSecretary } from "./tax-secretary.js";
import {
  TAX_LINES,
  buildTaxIndex,
  module as taxModule,
  taxLine,
  taxRows,
  taxVersion,
  taxEvidenceFingerprint,
  taxEvidenceContext,
  taxContextVersion,
  taxSourceAmount,
  taxPaymentSourceAmount,
  taxSourceFingerprint,
  taxSourceStale,
  taxWorkpaperSummary,
  taxPreparationIssues,
  taxPreparationSnapshot,
  taxWorkpapersCsv,
  taxPaymentsCsv,
  taxWagesCsv,
  type TaxLookupIndex,
  type TaxKind,
  type TaxValues,
  type TaxActivity,
  type TaxWorkpaper,
  type TaxPayment,
} from "../shared/tax-finance.js";
import { PageTitle, Field, Icon, download, today, type Submission } from "./ui.js";
import { useFinanceSubmit } from "./finance-submit.js";
import { RouteLink } from "./route-link.js";
import type { Route } from "./routes.js";
import "./planning.css";
import "./tax.css";

type Props = {
  state: State;
  busy: boolean;
  submit: (command: Submission) => Promise<boolean>;
  navigate: (route: Route) => void;
  route: Route;
};
type Editor = {
  kind: TaxKind;
  value: TaxValues[TaxKind];
  evidence: ReturnType<typeof taxEvidenceContext>;
};
type Spec = {
  key: string;
  label: string;
  type?: "number" | "money" | "date" | "textarea" | "checkbox" | "people";
  optional?: boolean;
  readonly?: boolean;
  hint?: string;
  options?: { value: string; label: string }[];
};
const labels: Record<string, string> = {
  unknown: "Not yet confirmed",
  joint: "Married filing jointly",
  separate: "Married filing separately",
  "full-year-mo": "Full-year Missouri resident",
  "part-year-mo": "Part-year Missouri resident",
  "nonresident-mo": "Missouri nonresident",
  "sole-proprietor": "Sole proprietor",
  "single-member-llc": "Individual-owned single-member LLC",
  "direct-property": "Directly owned property",
  "trust-property": "Trust-owned rental",
  "needs-review": "Needs classification review",
  federal: "U.S. federal",
  missouri: "Missouri",
  estimated: "Estimated payment",
  extension: "Extension payment",
  return: "Return balance payment",
  refund: "Refund received",
  credit: "Prior-year overpayment applied",
};
const label = (value: string) =>
  labels[value] ?? value[0]!.toUpperCase() + value.slice(1).replaceAll("-", " ");
const choice = (values: readonly string[]) =>
  values.map((value) => ({ value, label: label(value) }));
const titles: Record<TaxKind, string> = {
  "tax-year": "Tax-year profile",
  "tax-activity": "Activity details",
  "tax-workpaper": "Tax preparation entry",
  "tax-payment": "Tax payment or credit",
};
const base = () => ({ id: crypto.randomUUID(), beforeVersion: null, notes: "", sourceItemId: "" });
function reference(id: string, label?: string) {
  const ref = TAX_REFERENCES.find((r) => r.id === id)!;
  return (
    <a href={ref.href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
      {label ?? ref.title} ({ref.year}){" "}
      <span className="tax-external" aria-label="opens in a new tab">
        ↗
      </span>
    </a>
  );
}
function specs(editor: Editor, state: State): Spec[] {
  const data = workspaceData(state),
    v = editor.value;
  if (editor.kind === "tax-year")
    return [
      { key: "year", label: "Tax year", type: "number", readonly: v.beforeVersion !== null },
      {
        key: "filingStatus",
        label: "Federal filing status",
        options: choice([
          "unknown",
          "single",
          "joint",
          "separate",
          "head-of-household",
          "surviving-spouse",
        ]),
      },
      {
        key: "personIds",
        label: "People on this preparation profile",
        type: "people",
        hint: "Choose two people for a joint profile, one for another filing status.",
      },
      {
        key: "residency",
        label: "Missouri residency",
        options: choice(["unknown", "full-year-mo", "part-year-mo", "nonresident-mo"]),
      },
    ];
  if (editor.kind === "tax-activity") {
    const a = v as TaxActivity,
      year = taxRows(state, "tax-year").find((y) => y.id === a.yearId)!;
    return [
      { key: "name", label: a.kind === "rental" ? "Property name" : "Business activity name" },
      {
        key: "personId",
        label: "Reporting household member",
        options: data.people
          .filter((p) => year.personIds.includes(p.id))
          .map((p) => ({ value: p.id, label: p.name })),
      },
      {
        key: "bookId",
        label: "Associated book",
        readonly: v.beforeVersion !== null,
        options: [
          { value: "", label: "No book restriction · choose sources individually" },
          ...state.books
            .filter((b) => a.kind === "rental" || b.kind === "business")
            .map((b) => ({ value: b.id, label: b.name })),
        ],
        hint:
          a.kind === "rental"
            ? "A rental can use household accounts. Several properties can share a book."
            : "Separate activities can share a business book; allocate source amounts once.",
      },
      {
        key: "classification",
        label: "Ownership / tax classification",
        hint: "Confirm the actual reporting treatment. Co-owned LLC return preparation is deferred.",
        options: choice(
          a.kind === "rental"
            ? ["direct-property", "trust-property", "single-member-llc", "needs-review"]
            : ["sole-proprietor", "single-member-llc", "needs-review"],
        ),
      },
      {
        key: "ownership",
        label: "Ownership and reporting treatment",
        type: "textarea",
        optional: true,
        hint:
          a.classification === "trust-property"
            ? "Summarize reporting evidence and allocation. Omit names, identifying numbers and legal documents."
            : "Record the actual ownership and reporting treatment. No election is made here.",
      },
      {
        key: "location",
        label: a.kind === "rental" ? "Property address, city and state" : "Business location",
        optional: true,
      },
      ...(a.kind === "rental" &&
      !(
        a.classification === "trust-property" &&
        a.trust?.method === "beneficiary" &&
        !Number(a.personalDays)
      )
        ? [
            {
              key: "availableDate",
              label: "First ready and available for rent",
              type: "date" as const,
              optional: true,
              hint: "Use when the property first became ready and available to rent, rather than the first payment date.",
            },
            {
              key: "rentalDays",
              label: "Days rented at fair rental value this year",
              type: "number" as const,
              optional: true,
              hint: "Count this tax year's fair-rental days separately from vacant and personal-use days. Leave blank until confirmed.",
            },
            {
              key: "personalDays",
              label: "Personal-use days this year",
              type: "number" as const,
              optional: true,
              hint: "Leave blank if unknown. Enter 0 only when no personal use is confirmed.",
            },
            {
              key: "priorDepreciationCents",
              label: "Prior accumulated depreciation (USD)",
              type: "money" as const,
              optional: true,
              hint: "Opening history, not this year's deduction. Leave blank if unknown; enter 0 only when confirmed.",
            },
            {
              key: "suspendedLossCents",
              label: "Prior suspended passive losses (USD)",
              type: "money" as const,
              optional: true,
              hint: "Use prior return workpapers. This is not automatically deducted.",
            },
          ]
        : []),
      {
        key: "archived",
        label: "Archive this activity",
        type: "checkbox",
        hint: "Retains amounts, sources and history in preparation exports.",
      },
    ];
  }
  if (editor.kind === "tax-payment")
    return [
      {
        key: "jurisdiction",
        label: "Tax authority",
        options: [
          { value: "federal", label: "U.S. federal · IRS" },
          { value: "missouri", label: "Missouri DOR" },
        ],
      },
      {
        key: "kind",
        label: "Payment type",
        options: [
          { value: "estimated", label: "Estimated payment" },
          { value: "extension", label: "Extension payment" },
          { value: "return", label: "Return balance payment" },
          { value: "refund", label: "Refund received" },
          { value: "credit", label: "Prior-year overpayment applied" },
        ],
      },
      {
        key: "date",
        label: "Payment / effective date",
        type: "date",
        hint: "This date can be in another calendar year. The selected tax year remains unchanged.",
      },
      {
        key: "period",
        label: "Installment or period",
        optional: true,
        hint: "For example, 2026 installment 4. No payment target is calculated.",
      },
      { key: "amountCents", label: "Amount (USD)", type: "money" },
      { key: "confirmation", label: "Confirmation or receipt reference", optional: true },
      {
        key: "status",
        label: "Review status",
        options: choice(["draft", "reviewed", "excluded"]),
        hint: "Draft is included in totals. Reviewed records a check of this entry; it does not mean filed or paid. Excluded removes it from active totals.",
      },
    ];
  const w = v as TaxWorkpaper,
    activity = taxRows(state, "tax-activity").find((a) => a.id === w.activityId)!;
  return [
    {
      key: "line",
      label: "Preparation category",
      options: TAX_LINES.filter(
        (l) =>
          l.id === w.line ||
          ((l.schedule === "both" || l.schedule === activity.kind) &&
            (l.id === "trust-k1-rent") === (activity.trust?.method === "beneficiary")),
      ).map((l) => ({ value: l.id, label: l.label })),
    },
    {
      key: "amountCents",
      label: "Amount to include (USD)",
      type: "money",
      hint:
        w.line === "trust-k1-rent"
          ? "Use the signed net real estate amount for this activity from box 7. Enter a loss with a minus sign. Omit cash distributions."
          : "Use negative amounts for returns or reductions. This records a preparation amount; it does not calculate deductibility.",
    },
    {
      key: "status",
      label: "Review status",
      options: choice(["draft", "reviewed", "excluded"]),
      hint: "Draft is included in totals. Reviewed means you checked this entry and evidence; it does not mean filed. Excluded removes it from active totals.",
    },
  ];
}
function TaxEditor({
  editor,
  state,
  taxIndex,
  busy,
  save,
  cancel,
}: {
  editor: Editor;
  state: State;
  taxIndex: TaxLookupIndex;
  busy: boolean;
  save: (kind: TaxKind, value: Record<string, unknown>) => Promise<string | undefined>;
  cancel: () => void;
}) {
  const initial = editor.value as unknown as Record<string, unknown>;
  const moneyKeys = new Set(["amountCents", "priorDepreciationCents", "suspendedLossCents"]);
  const [draft, setDraft] = useState<Record<string, unknown>>(() =>
    Object.fromEntries(
      Object.entries(initial).map(([key, value]) => [
        key,
        moneyKeys.has(key)
          ? value === null ||
            (key === "amountCents" && initial.beforeVersion === null && value === "0")
            ? ""
            : decimal(String(value))
          : value,
      ]),
    ),
  );
  const [error, setError] = useState(""),
    [linking, setLinking] = useState(!!initial.transactionId),
    [search, setSearch] = useState(""),
    [evidenceBaseline, setEvidenceBaseline] = useState(editor.evidence.source);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current?.scrollIntoView({ block: "start" });
    form.current?.querySelector<HTMLHeadingElement>("h2")?.focus({ preventScroll: true });
  }, []);
  const stale = initial.beforeVersion !== taxVersion(state, editor.kind, String(initial.id));
  const linked = editor.kind === "tax-payment" || editor.kind === "tax-workpaper";
  const initialActivityId = typeof initial.activityId === "string" ? initial.activityId : "";
  const initialYearId = typeof initial.yearId === "string" ? initial.yearId : "";
  const activity =
    editor.kind === "tax-workpaper"
      ? (taxIndex.latestRows.get("tax-activity")?.get(initialActivityId) as TaxActivity | undefined)
      : undefined;
  const year = taxIndex.latestRows.get("tax-year")?.get(activity?.yearId ?? initialYearId) as
    | TaxValues["tax-year"]
    | undefined;
  const ws = useMemo(() => workspaceData(state), [state]);
  const evidenceContext = taxEvidenceContext(state, editor.kind, {
    ...editor.value,
    ...draft,
  } as TaxValues[TaxKind]);
  const evidenceChanged = evidenceBaseline !== evidenceContext.source;
  const evidence = ws.inbox.find((i) => i.id === draft.sourceItemId);
  const parentChanged =
    editor.evidence.parent !== evidenceContext.parent ||
    (linked &&
      initial.contextVersion !==
        taxContextVersion(state, editor.value as TaxWorkpaper | TaxPayment, taxIndex)) ||
    (activity &&
      ((activity.archived && draft.status !== "excluded") ||
        (year && !year.personIds.includes(activity.personId))));
  const group = taxLine(String(draft.line))?.group ?? "excluded";
  const txLookup = useMemo(() => {
    if (!linked) return null;
    const allRecords = transactionRecords(state);
    const recordsById = new Map(allRecords.map((r) => [r.id, r]));
    const entriesByLink = new Map<string, Entry[]>();
    for (const e of state.entries) {
      if (e.kind === "void") continue;
      let list = entriesByLink.get(e.linkId);
      if (!list) {
        list = [];
        entriesByLink.set(e.linkId, list);
      }
      list.push(e);
    }
    const accountsById = new Map(state.accounts.map((a) => [a.id, a]));
    return { allRecords, recordsById, entriesByLink, accountsById };
  }, [linked, state]);
  const sourceAmount = (transactionId: string, bookId: string) => {
    const preloaded = txLookup
      ? {
          record: txLookup.recordsById.get(transactionId),
          entries: txLookup.entriesByLink.get(transactionId) ?? [],
          accountsById: txLookup.accountsById,
        }
      : undefined;
    return editor.kind === "tax-payment"
      ? taxPaymentSourceAmount(state, transactionId, bookId, draft.kind === "refund", preloaded)
      : taxSourceAmount(state, transactionId, bookId, group, preloaded);
  };
  const compatible = (transactionId: string, bookId: string) =>
    editor.kind === "tax-payment"
      ? sourceAmount(transactionId, bookId) > 0n
      : sourceAmount(transactionId, bookId) !== 0n;
  const otherOwner =
    year?.filingStatus === "joint"
      ? ws.people.find((p) => year.personIds.includes(p.id) && p.id !== draft.personId)
      : undefined;
  const draftKind = draft.kind;
  const draftTransactionId = draft.transactionId;
  const records = useMemo(() => {
    if (!linked || !txLookup) return [];
    const act =
      editor.kind === "tax-workpaper"
        ? (taxIndex.latestRows.get("tax-activity")?.get(initialActivityId) as
            | TaxActivity
            | undefined)
        : undefined;
    const yr = taxIndex.latestRows.get("tax-year")?.get(act?.yearId ?? initialYearId) as
      | TaxValues["tax-year"]
      | undefined;
    const targetYear = yr?.year;
    const activityBookId = act?.bookId;
    const needle = search.toLowerCase();
    const isPayment = editor.kind === "tax-payment";
    const isRefund = draftKind === "refund";
    const matchAmt = (record: (typeof txLookup.allRecords)[number], bookId: string) => {
      const preloaded = {
        record,
        entries: txLookup.entriesByLink.get(record.id) ?? [],
        accountsById: txLookup.accountsById,
      };
      return isPayment
        ? taxPaymentSourceAmount(state, record.id, bookId, isRefund, preloaded) > 0n
        : taxSourceAmount(state, record.id, bookId, group, preloaded) !== 0n;
    };
    return txLookup.allRecords
      .filter(
        (r) =>
          !r.voided &&
          (isPayment || Number(r.date.slice(0, 4)) === targetYear) &&
          (!activityBookId || r.bookIds.includes(activityBookId)) &&
          (r.id === draftTransactionId ||
            `${r.description} ${r.date} ${r.id}`.toLowerCase().includes(needle)) &&
          r.bookIds.some(
            (book) => (!activityBookId || book === activityBookId) && matchAmt(r, book),
          ),
      )
      .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  }, [
    linked,
    txLookup,
    taxIndex,
    state,
    editor.kind,
    initialActivityId,
    initialYearId,
    draftKind,
    draftTransactionId,
    group,
    search,
  ]);
  const selected = records.find((r) => r.id === draft.transactionId);
  function source(transactionId: string, requestedBook?: string) {
    if (!transactionId) {
      setDraft((d) => ({
        ...d,
        transactionId: "",
        sourceBookId: "",
        sourceFingerprint: "",
        status: d.status === "excluded" ? "excluded" : "draft",
      }));
      return;
    }
    const record = txLookup?.recordsById.get(transactionId);
    const book =
      requestedBook ??
      record?.bookIds.find(
        (book) =>
          (!activity?.bookId || activity.bookId === book) && compatible(transactionId, book),
      ) ??
      "";
    let amount = sourceAmount(transactionId, book);
    if (editor.kind === "tax-workpaper") {
      const used = taxRows(state, "tax-workpaper")
        .filter(
          (w) =>
            w.id !== initial.id &&
            w.status !== "excluded" &&
            w.transactionId === transactionId &&
            w.sourceBookId === book &&
            taxLine(w.line)?.group === group,
        )
        .reduce((n, w) => n + BigInt(w.amountCents), 0n);
      amount -= used;
    } else {
      amount -= taxRows(state, "tax-payment")
        .filter(
          (p) =>
            p.id !== initial.id &&
            p.status !== "excluded" &&
            p.transactionId === transactionId &&
            p.sourceBookId === book,
        )
        .reduce((n, p) => n + BigInt(p.amountCents), 0n);
    }
    setDraft((d) => ({
      ...d,
      transactionId,
      sourceBookId: book,
      sourceFingerprint: taxSourceFingerprint(state, transactionId, taxIndex),
      ...(editor.kind === "tax-payment" && record ? { date: record.date } : {}),
      amountCents: decimal(amount),
      status: "draft",
    }));
  }
  function change(key: string, value: unknown) {
    if (key === "kind" && value === "credit") setLinking(false);
    if (key === "sourceItemId") {
      setEvidenceBaseline(taxEvidenceFingerprint(state, String(value)));
    }
    setDraft((d) => ({
      ...d,
      [key]: value,
      ...(key === "personId" && d.trust
        ? {
            trust: {
              ...(d.trust as TrustReporting),
              share: "",
              secondId: "",
              statement: "unknown",
            },
          }
        : {}),
      ...(key === "sourceItemId" && linked
        ? { status: d.status === "excluded" ? "excluded" : "draft" }
        : {}),
      ...((key === "line" || key === "kind") && linked
        ? { transactionId: "", sourceBookId: "", sourceFingerprint: "" }
        : {}),
    }));
  }
  const sourceChanged =
    draft.status !== "excluded" &&
    !!draft.transactionId &&
    draft.sourceFingerprint !== taxSourceFingerprint(state, String(draft.transactionId));
  const guidance = taxInputGuidance(String(draft.line), activity?.kind ?? "rental");
  return (
    <form
      ref={form}
      className="panel tax-editor"
      onSubmit={async (e) => {
        e.preventDefault();
        setError("");
        try {
          if (stale || parentChanged)
            throw new Error(
              "This record or preparation context changed. Your draft is kept; cancel and reopen to review the saved version.",
            );
          if (evidenceChanged)
            throw new Error(
              "Review the changed supporting evidence before saving. Your draft is kept.",
            );
          const value = { ...draft };
          if (editor.kind === "tax-activity") {
            if (value.classification === "trust-property") {
              const t = (value.trust as TrustReporting | undefined) ?? blankTrust();
              value.trust = {
                ...t,
                secondId: t.share && parseMoney(t.share) < 10000n ? (otherOwner?.id ?? "") : "",
              };
            } else delete value.trust;
          }
          for (const key of moneyKeys)
            if (Object.hasOwn(value, key))
              value[key] =
                value[key] === "" && key !== "amountCents"
                  ? null
                  : parseSignedMoney(String(value[key])).toString();
          for (const key of ["year", "rentalDays", "personalDays"])
            if (Object.hasOwn(value, key))
              value[key] = value[key] === "" || value[key] === null ? null : Number(value[key]);
          if (linked && !linking)
            Object.assign(value, { transactionId: "", sourceBookId: "", sourceFingerprint: "" });
          if (linked && linking && !value.transactionId)
            throw new Error("Choose a saved transaction, or switch to a manual amount.");
          taxModule.validate(state, { id: crypto.randomUUID(), type: editor.kind, value });
          if (await save(editor.kind, value)) cancel();
          else
            setError(
              "Could not save. Your draft is kept. Check the page notice and retry when ready.",
            );
        } catch (error) {
          setError(error instanceof Error ? error.message : "Unable to save this draft.");
        }
      }}
    >
      <div className="planning-heading">
        <h2 tabIndex={-1}>{titles[editor.kind]}</h2>
        <button type="button" className="secondary" disabled={busy} onClick={cancel}>
          Cancel
        </button>
      </div>
      <p className="tax-caption">
        {editor.kind === "tax-year"
          ? "One household preparation profile per year."
          : `${year?.year ?? ""} · ${activity?.name ?? "Household preparation"}`}{" "}
        · Saves preparation records without changing bank balances.
      </p>
      {(stale || parentChanged) && (
        <p className="alert" role="alert">
          This record or preparation context changed. Your unsaved fields are kept. Cancel and
          reopen before saving.
        </p>
      )}
      <fieldset disabled={busy} className="tax-form-grid">
        {editor.kind === "tax-workpaper" && (
          <div className="tax-entry-help tax-wide">
            <h3>What belongs in this entry?</h3>
            <p>{guidance.text}</p>
            {reference(guidance.referenceId, "Category guidance")}
          </div>
        )}
        {specs(
          { ...editor, value: { ...editor.value, ...draft } as TaxValues[TaxKind] },
          state,
        ).map((s) =>
          s.type === "people" ? (
            <div className="field tax-wide" key={s.key}>
              <span>{s.label}</span>
              <div className="quick-choices" role="group" aria-label={s.label}>
                {workspaceData(state).people.map((p) => (
                  <label className="tax-person" key={p.id}>
                    <input
                      type="checkbox"
                      checked={(draft.personIds as string[]).includes(p.id)}
                      onChange={(e) =>
                        change(
                          "personIds",
                          e.target.checked
                            ? [...(draft.personIds as string[]), p.id]
                            : (draft.personIds as string[]).filter((id) => id !== p.id),
                        )
                      }
                    />
                    {p.name}
                    {p.archived ? " (archived)" : ""}
                  </label>
                ))}
              </div>
              <small>{s.hint}</small>
            </div>
          ) : s.type === "checkbox" ? (
            <label className="tax-person tax-wide" key={s.key}>
              <input
                type="checkbox"
                checked={Boolean(draft[s.key])}
                onChange={(e) => change(s.key, e.target.checked)}
              />
              {s.label}
              <small>{s.hint}</small>
            </label>
          ) : (
            <Field key={s.key} label={s.label} hint={s.hint}>
              {s.options ? (
                <select
                  value={String(draft[s.key] ?? "")}
                  disabled={s.readonly}
                  onChange={(e) => change(s.key, e.target.value)}
                >
                  {s.options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : s.type === "textarea" ? (
                <textarea
                  rows={3}
                  maxLength={s.key === "ownership" ? 1000 : 4000}
                  value={String(draft[s.key] ?? "")}
                  onChange={(e) => change(s.key, e.target.value)}
                  required={!s.optional}
                />
              ) : (
                <input
                  type={s.type === "money" ? "text" : (s.type ?? "text")}
                  inputMode={s.type === "money" ? "decimal" : undefined}
                  min={s.type === "number" ? (s.key === "year" ? 1900 : 0) : undefined}
                  max={s.type === "number" ? (s.key === "year" ? 9998 : 366) : undefined}
                  readOnly={s.readonly}
                  required={!s.optional}
                  maxLength={s.key === "location" || s.key === "confirmation" ? 300 : 140}
                  value={String(draft[s.key] ?? "")}
                  onChange={(e) => change(s.key, e.target.value)}
                />
              )}
            </Field>
          ),
        )}
        {editor.kind === "tax-activity" && draft.classification === "trust-property" && year && (
          <TrustFields
            year={year}
            trust={(draft.trust as TrustReporting | undefined) ?? blankTrust()}
            other={otherOwner}
            change={(value) => change("trust", value)}
          />
        )}
        {linked && draft.line !== "trust-k1-rent" && (
          <div className="tax-source tax-wide">
            <h3>Link existing records</h3>
            <div className="quick-choices" role="group" aria-label="Amount source">
              <button
                type="button"
                aria-pressed={!linking}
                onClick={() => {
                  setLinking(false);
                  setDraft((d) => ({
                    ...d,
                    transactionId: "",
                    sourceBookId: "",
                    sourceFingerprint: "",
                  }));
                }}
              >
                Manual amount
              </button>
              <button
                type="button"
                aria-pressed={linking}
                disabled={editor.kind === "tax-payment" && draft.kind === "credit"}
                onClick={() => setLinking(true)}
              >
                Saved transaction
              </button>
            </div>
            {editor.kind === "tax-payment" && draft.kind === "credit" && (
              <p>
                An overpayment credit has no new bank movement. Record the amount and its supporting
                statement.
              </p>
            )}
            {linking && (
              <>
                <Field label="Find a saved transaction">
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Payee, date or record ID"
                  />
                </Field>
                <Field
                  label="Saved transaction"
                  hint="The remaining source amount fills the amount field. Adjust it to allocate a portion."
                >
                  <select
                    value={String(draft.transactionId)}
                    onChange={(e) => source(e.target.value)}
                  >
                    <option value="">Choose a transaction</option>
                    {records.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.date} · {r.description} · {money(r.cents)} · {r.id.slice(0, 8)}
                      </option>
                    ))}
                    {!!draft.transactionId && !selected && (
                      <option value={String(draft.transactionId)}>
                        Source unavailable or no longer compatible · review required
                      </option>
                    )}
                  </select>
                </Field>
                {selected && (
                  <Field label="Source book">
                    <select
                      value={String(draft.sourceBookId)}
                      onChange={(e) => source(String(draft.transactionId), e.target.value)}
                    >
                      {selected.bookIds
                        .filter(
                          (b) =>
                            (!activity?.bookId || b === activity.bookId) &&
                            compatible(selected.id, b),
                        )
                        .map((b) => (
                          <option key={b} value={b}>
                            {state.books.find((book) => book.id === b)?.name}
                          </option>
                        ))}
                    </select>
                  </Field>
                )}
                {sourceChanged && (
                  <p className="alert">
                    This source changed. The entered amount is preserved.{" "}
                    <button
                      type="button"
                      className="secondary"
                      onClick={() =>
                        source(String(draft.transactionId), String(draft.sourceBookId))
                      }
                    >
                      Reload source and amount
                    </button>
                  </p>
                )}
                {!records.length && (
                  <p>
                    No compatible transactions. Change the category/search, record the actual bank
                    activity first, or use a documented manual amount.
                  </p>
                )}
              </>
            )}
          </div>
        )}
        <Field
          label="Supporting inbox item (optional)"
          hint="Link a receipt, annual statement, prior return or other document already in the inbox."
        >
          <select
            value={String(draft.sourceItemId)}
            onChange={(e) => change("sourceItemId", e.target.value)}
          >
            <option value="">No inbox item</option>
            {workspaceData(state).inbox.map((i) => (
              <option key={i.id} value={i.id}>
                {i.title} · {i.id.slice(0, 8)}
                {i.status === "trashed" ? " (in trash)" : ""}
              </option>
            ))}
          </select>
        </Field>
        {evidence && (
          <div className="tax-evidence tax-wide">
            <h3>Supporting evidence · {evidence.title}</h3>
            {evidence.text && (
              <div
                className="tax-evidence-note"
                tabIndex={0}
                role="region"
                aria-label="Supporting evidence note"
              >
                {evidence.text}
              </div>
            )}
            {evidence.documents.length > 0 && (
              <ul>
                {evidence.documents.map((d) => (
                  <li key={d.id}>{d.name}</li>
                ))}
              </ul>
            )}
            {evidence.status === "trashed" && <small>This inbox item is in the trash.</small>}
          </div>
        )}
        {evidenceChanged && (
          <div className="alert tax-wide" role="alert">
            <p>
              Supporting inbox evidence changed while this editor was open. Your amounts and notes
              are kept. Review the current evidence above before continuing.
            </p>
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setEvidenceBaseline(evidenceContext.source);
                if (linked)
                  setDraft((d) => ({
                    ...d,
                    status: d.status === "excluded" ? "excluded" : "draft",
                  }));
              }}
            >
              Use current evidence
            </button>
          </div>
        )}
        <Field
          label="Evidence, explanation and review notes"
          hint="Explain manual amounts and timing adjustments. Evidence or an explanation is required for Reviewed."
        >
          <textarea
            rows={4}
            maxLength={4000}
            value={String(draft.notes)}
            onChange={(e) => change("notes", e.target.value)}
          />
        </Field>
      </fieldset>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      <div className="planning-actions">
        <button
          className="primary"
          disabled={busy || stale || !!parentChanged || sourceChanged || evidenceChanged}
        >
          Save{" "}
          {editor.kind === "tax-year"
            ? "profile"
            : editor.kind === "tax-activity"
              ? "activity"
              : editor.kind === "tax-payment"
                ? "payment record"
                : "tax entry"}
        </button>
        <button type="button" className="secondary" disabled={busy} onClick={cancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
export function TaxPage(props: Props) {
  return <TaxWorkspace key={props.route.year ?? today().slice(0, 4)} {...props} />;
}
function TaxWorkspace({ state, busy, submit, navigate, route }: Props) {
  const taxIndex = useMemo(() => buildTaxIndex(state), [state]);
  const years = useMemo(
    () =>
      ([...(taxIndex.latestRows.get("tax-year")?.values() ?? [])] as TaxValues["tax-year"][]).sort(
        (a, b) => b.year - a.year,
      ),
    [taxIndex],
  );
  const requested = Number(route.year ?? today().slice(0, 4));
  const yearNumber =
    requested >= 1900 && requested <= 9998 ? requested : Number(today().slice(0, 4));
  const year = years.find((y) => y.year === yearNumber),
    section = route.taxSection ?? "workpapers";
  const activities = useMemo(
    () =>
      ([...(taxIndex.latestRows.get("tax-activity")?.values() ?? [])] as TaxActivity[]).filter(
        (a) => a.yearId === year?.id,
      ),
    [taxIndex, year?.id],
  );
  const activity = route.item
    ? activities.find((a) => a.id === route.item)
    : (activities.find((a) => !a.archived) ?? activities[0]);
  const unavailableActivity = !!route.item && !activity;
  const activePeople = useMemo(
    () => workspaceData(state).people.filter((p) => !p.archived),
    [state],
  );
  const [wageEditing, setWageEditing] = useState(false);
  const [projectionEditing, setProjectionEditing] = useState(false);
  const [editor, setEditor] = useState<Editor | null>(null),
    [newYear, setNewYear] = useState(String(yearNumber));
  const { save, message } = useFinanceSubmit(state, submit);
  function edit<K extends TaxKind>(kind: K, value: TaxValues[K]) {
    const next = { ...value, beforeVersion: taxVersion(state, kind, value.id) };
    if (kind === "tax-workpaper" || kind === "tax-payment") {
      const linked = next as TaxWorkpaper | TaxPayment;
      if (linked.status !== "excluded" && taxSourceStale(state, linked, taxIndex))
        linked.status = "draft";
      linked.contextVersion = taxContextVersion(state, linked, taxIndex);
    }
    setEditor({ kind, value: next, evidence: taxEvidenceContext(state, kind, next) });
  }
  function newActivity(kind: "business" | "rental") {
    if (!year) return;
    edit("tax-activity", {
      ...base(),
      yearId: year.id,
      kind,
      name: "",
      personId: year.personIds[0]!,
      bookId: kind === "business" ? (state.books.find((b) => b.kind === "business")?.id ?? "") : "",
      classification: kind === "rental" ? "direct-property" : "needs-review",
      location: "",
      ownership: "",
      availableDate: "",
      rentalDays: null,
      personalDays: null,
      priorDepreciationCents: null,
      suspendedLossCents: null,
      archived: false,
    });
  }
  function newLine(line?: TaxWorkpaper["line"]) {
    if (activity)
      edit("tax-workpaper", {
        ...base(),
        activityId: activity.id,
        contextVersion: "",
        line:
          line ??
          (activity.trust?.method === "beneficiary"
            ? "trust-k1-rent"
            : activity.kind === "rental"
              ? "rent"
              : "receipts"),
        amountCents: "0",
        transactionId: "",
        sourceBookId: "",
        sourceFingerprint: "",
        status: "draft",
      });
  }
  const report = useMemo(
    () => (activity ? taxWorkpaperSummary(state, activity.id, taxIndex) : null),
    [state, activity, taxIndex],
  );
  const payments = useMemo(
    () =>
      ([...(taxIndex.latestRows.get("tax-payment")?.values() ?? [])] as TaxPayment[]).filter(
        (p) => p.yearId === year?.id,
      ),
    [taxIndex, year?.id],
  );
  const issues = useMemo(
    () => (year ? taxPreparationIssues(state, year.id, undefined, taxIndex) : []),
    [state, year, taxIndex],
  );
  const disabled = busy || !!editor || wageEditing || projectionEditing;
  function selectYear(value: number) {
    navigate({ page: "taxes", year: String(value), taxSection: section });
  }
  function sourceLinks(v: TaxWorkpaper | TaxPayment) {
    return (
      <div className="tax-links">
        {v.transactionId && (
          <RouteLink
            navigate={navigate}
            route={{ page: "transactions", record: v.transactionId, activity: "all" }}
          >
            Transaction
          </RouteLink>
        )}
        {v.sourceItemId && (
          <RouteLink
            navigate={navigate}
            route={{ page: "inbox", item: v.sourceItemId, status: "all" }}
          >
            Evidence
          </RouteLink>
        )}
        {!v.transactionId && <span>Manual amount</span>}
      </div>
    );
  }
  return (
    <div className="planning-page tax-page">
      <div className="page-heading">
        <div className="tax-eyebrow">
          <Icon kind="tax" /> U.S. FEDERAL · MISSOURI
        </div>
        <PageTitle page="taxes">Tax preparation</PageTitle>
        <RouteLink route={{ page: "household-plan", year: String(yearNumber) }}>
          Review household income, dependents and coverage
        </RouteLink>
        <p>
          Prepare business and long-term rental workpapers, keep source records close, and track
          federal and Missouri payments.
        </p>
      </div>
      <div className="panel tax-toolbar">
        <Field label="Tax year">
          <select
            value={yearNumber}
            disabled={disabled}
            onChange={(e) => selectYear(Number(e.target.value))}
          >
            {[
              ...new Set([
                Number(today().slice(0, 4)),
                Number(today().slice(0, 4)) - 1,
                Number(today().slice(0, 4)) + 1,
                yearNumber,
                ...years.map((y) => y.year),
              ]),
            ]
              .sort((a, b) => b - a)
              .map((y) => (
                <option key={y} value={y}>
                  {y}
                  {years.some((v) => v.year === y) ? " · profile saved" : ""}
                </option>
              ))}
          </select>
        </Field>
        <div className="planning-actions">
          {year && (
            <button
              className="secondary"
              disabled={disabled}
              onClick={() => edit("tax-year", year)}
            >
              Edit profile
            </button>
          )}
          {year && (
            <button
              className="secondary"
              disabled={busy}
              onClick={() =>
                download(
                  section === "payments"
                    ? taxPaymentsCsv(state, year.id)
                    : taxWorkpapersCsv(state, year.id),
                  `tax-${section === "payments" ? "payments" : "workpapers"}-${year.year}.csv`,
                  "text/csv;charset=utf-8",
                )
              }
            >
              {section === "payments" ? "Export payments CSV" : "Export workpaper CSV"}
            </button>
          )}
          {year && (
            <button
              className="secondary"
              disabled={busy}
              onClick={() =>
                download(
                  taxHandoffText(state, year.id, new Date().toISOString()),
                  `tax-handoff-${year.year}-r${state.revision}.txt`,
                  "text/plain;charset=utf-8",
                )
              }
            >
              Download preparer handoff
            </button>
          )}
          {year && (
            <button
              className="secondary"
              disabled={busy}
              onClick={() =>
                download(
                  taxWagesCsv(state, year.id),
                  `tax-wages-${year.year}.csv`,
                  "text/csv;charset=utf-8",
                )
              }
            >
              Export annual wages CSV
            </button>
          )}
          {year && (
            <button
              className="secondary"
              disabled={busy}
              onClick={() =>
                download(
                  JSON.stringify(
                    taxPreparationSnapshot(state, year.id, new Date().toISOString()),
                    null,
                    2,
                  ),
                  `tax-preparation-${year.year}-r${state.revision}.json`,
                )
              }
            >
              Download preparation snapshot
            </button>
          )}
        </div>
      </div>
      <p className="tax-scope">
        Preparation records only. Totals include drafts and entered adjustments. Deductibility and
        allowed losses require separate calculations.{" "}
        {reference("schedule-e", "Schedule E reference")}
        {year && !unavailableActivity && section === "workpapers" && (
          <>
            {" "}
            ·{" "}
            <button
              className="text-button"
              disabled={disabled}
              onClick={() => {
                const projection = document.getElementById("annual-projection");
                projection?.focus({ preventScroll: true });
                projection?.scrollIntoView({ block: "start" });
              }}
            >
              Jump to federal &amp; Missouri projection
            </button>
          </>
        )}
      </p>
      <div className="quick-choices tax-tabs" role="group" aria-label="Tax workspace sections">
        {(
          [
            ["workpapers", "Businesses & rentals"],
            ["payments", "Payments & credits"],
            ["references", "Guides & references"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            disabled={disabled}
            aria-pressed={section === value}
            onClick={() =>
              navigate({
                page: "taxes",
                year: String(yearNumber),
                taxSection: value,
                ...(route.item ? { item: route.item } : {}),
              })
            }
          >
            {label}
          </button>
        ))}
      </div>
      {unavailableActivity && (
        <div className="alert tax-scope-warning" role="alert">
          <span>
            This linked business activity or rental property is unavailable for {yearNumber}. Choose
            an available activity to continue.
          </span>
          <RouteLink
            navigate={navigate}
            disabled={disabled}
            route={{ page: "taxes", year: String(yearNumber), taxSection: "workpapers" }}
          >
            Show this year's preparation
          </RouteLink>
        </div>
      )}
      <p className="planning-message" role="status">
        {message}
      </p>
      {editor && (
        <TaxEditor
          key={`${editor.kind}:${editor.value.id}`}
          editor={editor}
          state={state}
          taxIndex={taxIndex}
          busy={busy}
          save={async (kind, value) => {
            const saved = await save(kind, value);
            if (saved && kind === "tax-year" && value.year !== yearNumber)
              selectYear(Number(value.year));
            if (saved && kind === "tax-activity")
              navigate({
                page: "taxes",
                year: String(yearNumber),
                taxSection: "workpapers",
                item: String(value.id),
              });
            return saved;
          }}
          cancel={() => setEditor(null)}
        />
      )}
      {!unavailableActivity && (
        <TaxSecretary key={yearNumber} state={state} year={yearNumber} activity={activity} />
      )}
      {section === "references" ? (
        <section className="panel">
          <h2>Sources behind these workpapers</h2>
          <p>
            References checked {TAX_REFERENCE_REVIEWED}. Each link identifies its edition. An older
            edition explains the workflow; verify the selected tax year's final instructions before
            using its rules. External sources require a connection.
          </p>
          <div className="tax-reference-grid tax-guides">
            <article>
              <h3>Keep each rental separate</h3>
              <p>
                Add one activity per property, even when several properties share a bank account.
                Identify the reporting owner and record fair-rental and personal-use days. Review
                personal use and any loss limitations separately from the entered net amount.
              </p>
              {reference("schedule-e", "Property reporting")}
              {" · "}
              {reference("losses", "Loss review")}
            </article>
            <article>
              <h3>Classify the cash before totaling it</h3>
              <p>
                Keep refundable security deposits, loan principal and capital improvements outside
                ordinary rent and expense totals. Review advance rent, deposits applied to rent,
                mortgage interest and repairs using the rental guidance. A bank withdrawal alone
                does not establish a deduction.
              </p>
              {reference("rental", "Rental income and expenses")}
            </article>
            <article>
              <h3>Bring reviewed opening history</h3>
              <p>
                Prior depreciation and suspended losses come from earlier records. Leave an unknown
                amount blank rather than entering zero. Annual depreciation is a reviewed input;
                these workpapers do not calculate asset basis, depreciation or allowed losses.
              </p>
              {reference("rental", "Property records")}
              {" · "}
              {reference("losses", "Carryforward records")}
            </article>
            <article>
              <h3>Keep state and federal treatment distinct</h3>
              <p>
                Track payments by authority, tax year and actual payment date. Missouri adjustments
                require their own review; Schedule E rental income is not automatically eligible for
                the state's business-income deduction. Co-owned LLC return preparation is deferred.
              </p>
              {reference("missouri-return", "Missouri adjustments")}
              {" · "}
              {reference("federal-payments", "Federal payments")}
            </article>
          </div>
          <h3>Official editions</h3>
          <div className="tax-reference-grid">
            {TAX_REFERENCES.map((ref) => (
              <article key={ref.id}>
                <span className="tax-eyebrow">
                  {ref.authority} · {ref.year} EDITION
                </span>
                <h3>{reference(ref.id)}</h3>
                <p>{ref.purpose}</p>
                {ref.year !== yearNumber && (
                  <small>Different edition from selected tax year {yearNumber}.</small>
                )}
              </article>
            ))}
          </div>
        </section>
      ) : !year ? (
        <section className="panel tax-empty">
          <Icon kind="tax" size={32} />
          <h2>Start your {yearNumber} preparation</h2>
          <p>
            Create an annual profile, then add your business activities and rental properties.
            Existing bank activity stays in place.
          </p>
          <div className="planning-actions">
            <Field label="Year to prepare">
              <input
                type="number"
                min="1900"
                max="9998"
                value={newYear}
                disabled={disabled}
                onChange={(e) => setNewYear(e.target.value)}
              />
            </Field>
            <button
              className="primary"
              disabled={
                disabled ||
                !/^\d{4}$/.test(newYear) ||
                Number(newYear) < 1900 ||
                Number(newYear) > 9998 ||
                activePeople.length === 0
              }
              onClick={() => {
                const selected = years.find((y) => y.year === Number(newYear));
                if (selected) {
                  selectYear(selected.year);
                  return;
                }
                if (!activePeople.length) return;
                edit("tax-year", {
                  ...base(),
                  year: Number(newYear),
                  filingStatus: "unknown",
                  personIds: activePeople.slice(0, 1).map((p) => p.id),
                  residency: "unknown",
                });
              }}
            >
              Create tax-year profile
            </button>
          </div>
          {!activePeople.length && (
            <RouteLink navigate={navigate} route={{ page: "configuration" }}>
              Add or restore a household member first
            </RouteLink>
          )}
        </section>
      ) : section === "payments" ? (
        <>
          <section className="panel">
            <div className="planning-heading">
              <div>
                <h2>Payments & credits · {year.year}</h2>
                <p>
                  Track what was paid or applied. Saving here does not move money or submit a
                  payment.
                </p>
              </div>
              <button
                className="primary"
                disabled={disabled}
                onClick={() =>
                  edit("tax-payment", {
                    ...base(),
                    yearId: year.id,
                    contextVersion: "",
                    jurisdiction: "federal",
                    kind: "estimated",
                    date: today(),
                    amountCents: "0",
                    period: "",
                    confirmation: "",
                    transactionId: "",
                    sourceBookId: "",
                    sourceFingerprint: "",
                    status: "draft",
                  })
                }
              >
                Add payment or credit
              </button>
            </div>
            <div className="tax-payment-totals">
              {(["federal", "missouri"] as const).map((authority) => {
                const active = payments.filter(
                  (p) => p.jurisdiction === authority && p.status !== "excluded",
                );
                const total = (kind: string) =>
                  active
                    .filter((p) => p.kind === kind)
                    .reduce((n, p) => n + BigInt(p.amountCents), 0n);
                return (
                  <div key={authority}>
                    <h3>{authority === "federal" ? "U.S. federal" : "Missouri"}</h3>
                    <dl>
                      <div>
                        <dt>Payments entered</dt>
                        <dd>{money(total("estimated") + total("return") + total("extension"))}</dd>
                      </div>
                      <div>
                        <dt>Refunds received</dt>
                        <dd>{money(total("refund"))}</dd>
                      </div>
                      <div>
                        <dt>Overpayment credits</dt>
                        <dd>{money(total("credit"))}</dd>
                      </div>
                    </dl>
                  </div>
                );
              })}
            </div>
            <p className="tax-caption">
              Includes drafts. These are recorded amounts, not tax owed, required installments or
              withholding totals.
            </p>
            {payments.length ? (
              <div
                className="table-wrap"
                tabIndex={0}
                role="region"
                aria-label="Tax payments table"
              >
                <table>
                  <thead>
                    <tr>
                      <th>Date / authority</th>
                      <th>Type / period</th>
                      <th className="number">Amount</th>
                      <th>Review / evidence</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payments.map((p) => (
                      <tr key={p.id}>
                        <td>
                          {p.date}
                          <small>{label(p.jurisdiction)}</small>
                        </td>
                        <td>
                          {label(p.kind)}
                          <small>{p.period}</small>
                        </td>
                        <td className="number">{money(p.amountCents)}</td>
                        <td>
                          {p.status !== "excluded" && taxSourceStale(state, p, taxIndex)
                            ? "Source or profile changed · review required"
                            : label(p.status)}
                          {sourceLinks(p)}
                        </td>
                        <td>
                          <button
                            className="text-button"
                            disabled={disabled}
                            onClick={() => edit("tax-payment", p)}
                          >
                            Edit
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="planning-empty">
                No payments recorded for this tax year. Reserves are not payments.
              </p>
            )}
            <div className="tax-links">
              {reference("federal-payments")}
              {reference("missouri-payments")}
            </div>
          </section>
        </>
      ) : (
        <>
          <section className="panel">
            <div className="planning-heading">
              <div>
                <h2>Businesses & rental properties</h2>
                <p>
                  {year.year} · {label(year.filingStatus)} · {label(year.residency)}
                </p>
              </div>
              <div className="planning-actions">
                <button
                  className="secondary"
                  disabled={disabled || !state.books.some((b) => b.kind === "business")}
                  onClick={() => newActivity("business")}
                >
                  Add business activity
                </button>
                <button
                  className="primary"
                  disabled={disabled}
                  onClick={() => newActivity("rental")}
                >
                  Add rental property
                </button>
              </div>
            </div>
            {!activities.length ? (
              <p className="planning-empty">
                Add a business activity or your first rental property. Each gets its own workpaper
                and evidence links.
              </p>
            ) : (
              <div className="tax-activities" role="group" aria-label="Select activity">
                {activities.map((a) => (
                  <button
                    key={a.id}
                    disabled={disabled}
                    aria-pressed={activity?.id === a.id}
                    onClick={() =>
                      navigate({
                        page: "taxes",
                        year: String(yearNumber),
                        taxSection: "workpapers",
                        item: a.id,
                      })
                    }
                  >
                    <Icon kind={a.kind === "rental" ? "property" : "briefcase"} />
                    <span>
                      <strong>{a.name}</strong>
                      <small>
                        {a.trust
                          ? "Trust rental"
                          : a.kind === "rental"
                            ? "Schedule E · long-term residential"
                            : "Schedule C"}
                        {a.archived ? " · archived" : ""}
                      </small>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>
          {activity && report && (
            <section className="panel">
              <div className="planning-heading">
                <div>
                  <h2>{activity.name}</h2>
                  <p>
                    {activity.location || "Location not yet recorded"} ·{" "}
                    {workspaceData(state).people.find((p) => p.id === activity.personId)?.name}
                  </p>
                </div>
                <div className="planning-actions">
                  <button
                    className="secondary"
                    disabled={disabled}
                    onClick={() => edit("tax-activity", activity)}
                  >
                    Edit activity
                  </button>
                  <button
                    className="primary"
                    disabled={disabled || activity.archived}
                    onClick={() => newLine()}
                  >
                    {activity.trust?.method === "beneficiary"
                      ? "Add K-1 rental item"
                      : "Add income or expense"}
                  </button>
                </div>
              </div>
              {activity.trust && (
                <p className="planning-note">
                  {trustSummary(
                    activity.trust,
                    (id) => workspaceData(state).people.find((p) => p.id === id)?.name ?? id,
                  )}
                  {activity.trust.method === "beneficiary" &&
                    " · Report the beneficiary amount only."}
                </p>
              )}
              {activity.archived && (
                <p className="planning-note">
                  Archived. Existing lines remain in totals and exports. Restore this activity to
                  add lines.
                </p>
              )}
              {!activity.archived && activity.trust?.method !== "beneficiary" && (
                <details className="tax-entry-guide">
                  <summary>
                    What should I enter for this{" "}
                    {activity.kind === "rental" ? "property" : "business"}?
                  </summary>
                  <p>
                    Start with saved transactions to reuse their amounts and avoid recording cash
                    twice. Manual summaries need supporting records and an overlap check. Leave
                    unknown property history blank.
                  </p>
                  <div className="planning-actions">
                    <button
                      className="secondary"
                      disabled={disabled}
                      onClick={() => newLine(activity.kind === "rental" ? "rent" : "receipts")}
                    >
                      Add {activity.kind === "rental" ? "rent" : "business receipts"}
                    </button>
                    <button
                      className="secondary"
                      disabled={disabled}
                      onClick={() =>
                        newLine(activity.kind === "rental" ? "repairs" : "business-costs")
                      }
                    >
                      Add an expense
                    </button>
                    <button
                      className="secondary"
                      disabled={disabled}
                      onClick={() => newLine("excluded")}
                    >
                      Track a deposit, principal or capital item
                    </button>
                  </div>
                  <p className="quiet">
                    Opening depreciation and suspended losses go in Edit activity. This year's
                    reviewed depreciation is a separate tax entry. Annual forms may describe
                    activity already recorded.
                  </p>
                  <div className="tax-links">
                    <RouteLink
                      navigate={navigate}
                      route={{
                        page: "transactions",
                        ...(activity.bookId ? { book: activity.bookId } : {}),
                        from: `${year.year}-01-01`,
                        through: `${year.year}-12-31`,
                        activity: "all",
                      }}
                    >
                      Browse this year's source transactions
                    </RouteLink>
                    <RouteLink navigate={navigate} route={{ page: "inbox" }}>
                      Add or read supporting documents
                    </RouteLink>
                  </div>
                </details>
              )}
              <dl className="tax-totals">
                <div>
                  <dt>Income entered</dt>
                  <dd>{money(report.income)}</dd>
                </div>
                <div>
                  <dt>Expenses entered</dt>
                  <dd>{money(report.expense)}</dd>
                </div>
                <div>
                  <dt>Before loss limitations</dt>
                  <dd>{money(report.net)}</dd>
                </div>
                <div>
                  <dt>Outside income/expenses</dt>
                  <dd>{money(report.excluded)}</dd>
                </div>
              </dl>
              <p className="tax-caption">
                Includes drafts and changed sources. {report.needsReview} line(s) need review.
                Excluded records remain in history.
              </p>
              {activity.kind === "rental" && activity.trust?.method !== "beneficiary" && (
                <details className="tax-property-facts">
                  <summary>Property use and opening history</summary>
                  <dl>
                    <div>
                      <dt>Available for rent</dt>
                      <dd>{activity.availableDate || "Unknown"}</dd>
                    </div>
                    <div>
                      <dt>Fair-rental / personal days</dt>
                      <dd>
                        {activity.rentalDays ?? "Unknown"} / {activity.personalDays ?? "Unknown"}
                      </dd>
                    </div>
                    <div>
                      <dt>Prior accumulated depreciation</dt>
                      <dd>
                        {activity.priorDepreciationCents === null
                          ? "Unknown"
                          : money(activity.priorDepreciationCents)}
                      </dd>
                    </div>
                    <div>
                      <dt>Prior suspended losses</dt>
                      <dd>
                        {activity.suspendedLossCents === null
                          ? "Unknown"
                          : money(activity.suspendedLossCents)}
                      </dd>
                    </div>
                  </dl>
                  <p>
                    {activity.ownership || "Ownership and reporting treatment need confirmation."}
                  </p>
                </details>
              )}
              {report.lines.length ? (
                <div
                  className="table-wrap"
                  tabIndex={0}
                  role="region"
                  aria-label="Tax workpaper table"
                >
                  <table>
                    <thead>
                      <tr>
                        <th>Preparation category</th>
                        <th className="number">Amount</th>
                        <th>Review</th>
                        <th>Source</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.lines.map((w) => (
                        <tr key={w.id}>
                          <td>
                            {taxLine(w.line)!.label}
                            {w.notes && (
                              <details>
                                <summary>Notes</summary>
                                <p className="tax-preserve">{w.notes}</p>
                              </details>
                            )}
                          </td>
                          <td className="number">{money(w.amountCents)}</td>
                          <td>
                            {w.status !== "excluded" && taxSourceStale(state, w, taxIndex)
                              ? "Source or profile changed · review required"
                              : label(w.status)}
                          </td>
                          <td>{sourceLinks(w)}</td>
                          <td>
                            <button
                              className="text-button"
                              disabled={disabled}
                              onClick={() => edit("tax-workpaper", w)}
                            >
                              Edit
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="planning-empty">
                  Link a saved transaction or enter a documented summary. Prior accumulated
                  depreciation is opening history; record this year's reviewed deduction as a
                  workpaper line.
                </p>
              )}
              <div className="tax-links">
                {reference(activity.kind === "rental" ? "schedule-e" : "schedule-c")}
                {activity.kind === "rental" &&
                  reference("rental", "Rental income, deposits & expenses")}
              </div>
            </section>
          )}
          <section className="panel tax-review">
            <h2>Preparation checklist</h2>
            <p>These reminders remain visible even when every entered line is reviewed.</p>
            <ul>
              {issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
            <RouteLink navigate={navigate} route={{ page: "inbox" }}>
              Open the document inbox
            </RouteLink>
          </section>
        </>
      )}
      {year && !unavailableActivity && (
        <TaxPackagePanel state={state} year={year} busy={disabled} />
      )}
      {year && !unavailableActivity && section === "workpapers" && (
        <TaxWagesPanel
          state={state}
          year={year}
          taxIndex={taxIndex}
          busy={busy || !!editor || projectionEditing}
          submit={submit}
          onEditingChange={setWageEditing}
        />
      )}
      {year && !unavailableActivity && section === "workpapers" && (
        <TaxProjectionPanel
          key={`${state.id}/${year.id}`}
          state={state}
          year={year}
          busy={busy || !!editor || wageEditing}
          submit={submit}
          onEditingChange={setProjectionEditing}
        />
      )}
      {year && (
        <details className="panel tax-audit">
          <summary>Saved preparation history</summary>
          <p>Earlier versions remain available. Use Edit to correct or exclude a record.</p>
          {state.financeEvents
            .filter(
              (e) =>
                e.type.startsWith("tax-") &&
                (e.value.id === year.id ||
                  e.value.yearId === year.id ||
                  activities.some((a) => a.id === e.value.activityId)),
            )
            .slice()
            .reverse()
            .map((e) => (
              <div key={e.id}>
                <strong>
                  {e.type === "tax-wage"
                    ? "Annual wage statement"
                    : e.type === "tax-projection-review"
                      ? "Projection scope review"
                      : titles[e.type as TaxKind]}{" "}
                  ·{" "}
                  {String(
                    e.value.name ??
                      e.value.status ??
                      e.value.year ??
                      e.value.recordedAt ??
                      e.value.id,
                  )}
                </strong>
                <span>
                  {e.value.amountCents !== undefined ? money(String(e.value.amountCents)) : ""}
                </span>
                <p className="tax-preserve">{String(e.value.notes || "No additional notes.")}</p>
              </div>
            ))}
        </details>
      )}
    </div>
  );
}

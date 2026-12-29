import { useEffect, useMemo, useRef, useState } from "react";
import { accountBalance, validDate, type State } from "../shared/domain.js";
import { paymentAccounts } from "../shared/accounts.js";
import type { FinanceCommand } from "../shared/finance-types.js";
import { decimal, money, parseMoney } from "../shared/money.js";
import {
  ASSET_KINDS,
  DEBT_KINDS,
  contributionBalance,
  debtBalance,
  debtPaymentPreview,
  module,
  netWorth,
  valuationAt,
  wealthData,
  wealthVersion,
  type WealthKind,
  type WealthValues,
} from "../shared/wealth-finance.js";
import { PageTitle, Field, Icon, today, type Submission } from "./ui.js";
import { RouteLink } from "./route-link.js";
import { DebtPayoff } from "./debt-payoff.js";
import type { Route } from "./routes.js";
import "./planning.css";
import "./portfolio.css";
import "./wealth-finance.css";

export interface WealthPageProps {
  state: State;
  busy: boolean;
  submit: (command: Submission) => Promise<boolean>;
  navigate: (route: Route) => void;
  route: Route;
}
const uid = () => crypto.randomUUID();
const labels: Record<WealthKind, string> = {
  "wealth-debt": "Save debt",
  "wealth-asset": "Save asset",
  "debt-opening": "Record opening balance",
  "debt-draw": "Record borrowing",
  "debt-payment": "Record payment",
  "asset-valuation": "Save estimate",
  "asset-contribution": "Save contributions",
};
const editorSection = (kind: WealthKind) =>
  kind === "wealth-debt" || kind.startsWith("debt-") ? "debts" : "assets";
const typeLabel = (kind: string) => kind[0]!.toUpperCase() + kind.slice(1);
type Editor = { kind: WealthKind; initial: WealthValues[WealthKind] };
type InputSpec = {
  key: string;
  label: string;
  type?: "money" | "date" | "checkbox" | "textarea";
  optional?: boolean;
  readonly?: boolean;
  options?: readonly string[];
  hint?: string;
};
function specs(editor: Editor, state: State): InputSpec[] {
  const notes: InputSpec = { key: "notes", label: "Notes", type: "textarea", optional: true };
  const archived: InputSpec = {
    key: "archived",
    label: editor.kind === "wealth-debt" ? "Archive this debt" : "Archive this asset",
    type: "checkbox",
    hint: "History and net-worth balances remain available. Restore to record new activity.",
  };
  if (editor.kind === "wealth-debt") {
    const locked = wealthData(state).openings.some((o) => o.debtId === editor.initial.id);
    return [
      { key: "name", label: "Debt name" },
      { key: "kind", label: "Debt type", options: DEBT_KINDS },
      { key: "lender", label: "Lender" },
      { key: "openingDate", label: "Opening date", type: "date", readonly: locked },
      {
        key: "openingPrincipal",
        label: "Opening principal (USD)",
        type: "money",
        readonly: locked,
        hint: "Principal already owed on this date. Save the debt, then record its opening balance.",
      },
      {
        key: "ratePercent",
        label: "Annual interest rate (%)",
        optional: true,
        hint: "Planning only; no interest or amortization is calculated.",
      },
      { key: "termMonths", label: "Term (months)", optional: true },
      { key: "plannedPayment", label: "Planned payment (USD)", type: "money", optional: true },
      notes,
      archived,
    ];
  }
  if (editor.kind === "wealth-asset")
    return [
      { key: "name", label: "Asset name" },
      { key: "kind", label: "Asset type", options: ASSET_KINDS },
      {
        key: "acquiredDate",
        label: "History start date",
        type: "date",
        readonly: "beforeVersion" in editor.initial && editor.initial.beforeVersion !== null,
      },
      {
        key: "includeInNetWorth",
        label: "Include dated valuations in net worth",
        type: "checkbox",
        hint: "Keep this off for assets already represented by a bank account or another included valuation.",
      },
      notes,
      archived,
    ];
  if (editor.kind === "debt-opening")
    return [
      { key: "date", label: "Opening date", type: "date", readonly: true },
      {
        key: "principal",
        label: "Opening liability (USD)",
        type: "money",
        readonly: true,
        hint: "Posts liability and opening equity. No bank cash changes.",
      },
      { key: "memo", label: "Memo", type: "textarea", optional: true },
    ];
  if (editor.kind === "debt-payment" || editor.kind === "debt-draw")
    return [
      { key: "date", label: "Transaction date", type: "date" },
      {
        key: "accountId",
        label:
          editor.kind === "debt-payment" ? "Pay from household bank" : "Deposit to household bank",
        options: paymentAccounts(state, "household", "bank").map((a) => a.id),
      },
      ...(editor.kind === "debt-draw"
        ? [{ key: "amount", label: "Draw amount (USD)", type: "money" as const }]
        : [
            { key: "principal", label: "Principal (USD)", type: "money" as const },
            { key: "interest", label: "Interest (USD)", type: "money" as const },
            { key: "fees", label: "Fees (USD)", type: "money" as const },
            {
              key: "total",
              label: "Total bank payment (USD)",
              type: "money" as const,
              hint: "Must exactly equal principal + interest + fees. Cash is posted once.",
            },
          ]),
      { key: "memo", label: "Memo", type: "textarea", optional: true },
    ];
  return [
    {
      key: "date",
      label: editor.kind === "asset-valuation" ? "Valuation date" : "Contribution date",
      type: "date",
    },
    ...(editor.kind === "asset-valuation"
      ? [
          {
            key: "amount",
            label: "Estimated market value (USD)",
            type: "money" as const,
            hint: "A user-entered estimate; it creates no cash, income or expense postings.",
          },
        ]
      : [
          {
            key: "employee",
            label: "Employee / personal contribution (USD)",
            type: "money" as const,
          },
          { key: "employer", label: "Employer contribution (USD)", type: "money" as const },
        ]),
    notes,
    {
      key: "excluded",
      label: "Exclude this snapshot from calculations",
      type: "checkbox",
      hint: "Use this to correct mistaken metadata. Every previous version stays in history.",
    },
  ];
}
function useWriter(props: WealthPageProps) {
  const lock = useRef(false),
    pending = useRef(new Map<string, FinanceCommand>());
  const [saving, setSaving] = useState(false),
    [message, setMessage] = useState("");
  async function save(kind: WealthKind, value: Record<string, unknown>) {
    if (lock.current || props.busy) return false;
    const key = JSON.stringify({ kind, value });
    const command = pending.current.get(key) ?? {
      id: module.financialKinds.includes(kind) ? String(value.id) : uid(),
      expectedRevision: props.state.revision,
      type: "finance-change" as const,
      payload: { kind, value },
    };
    pending.current.set(key, command);
    lock.current = true;
    setSaving(true);
    setMessage("");
    try {
      // Same field and relationship checks as server/recovery, before leaving the editor.
      if (!props.state.operations.some((o) => o.id === command.id))
        module.validate(props.state, { id: command.id, type: kind, value });
      const ok = await props.submit({ ...command, expectedRevision: props.state.revision });
      if (ok) pending.current.delete(key);
      else
        setMessage(
          "Could not save. Your draft is kept. Review any changed records before retrying.",
        );
      return ok;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save. Your draft is kept.");
      return false;
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }
  return { save, saving, message, clearMessage: () => setMessage("") };
}
function WealthEditor({
  editor,
  state,
  busy,
  writer,
  close,
  active,
}: {
  editor: Editor;
  state: State;
  busy: boolean;
  writer: ReturnType<typeof useWriter>;
  close: () => void;
  active: boolean;
}) {
  const [draft, setDraft] = useState<Record<string, unknown>>({ ...editor.initial });
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (active) heading.current?.focus();
  }, [active]);
  const referenceKind =
    "debtId" in editor.initial
      ? "wealth-debt"
      : "assetId" in editor.initial
        ? "wealth-asset"
        : null;
  const referenceId =
    "debtId" in editor.initial
      ? editor.initial.debtId
      : "assetId" in editor.initial
        ? editor.initial.assetId
        : "";
  const [referenceVersion] = useState(() =>
    referenceKind ? wealthVersion(state, referenceKind, referenceId) : null,
  );
  const stale =
    ("beforeVersion" in editor.initial &&
      wealthVersion(state, editor.kind, editor.initial.id) !== editor.initial.beforeVersion) ||
    (referenceKind && wealthVersion(state, referenceKind, referenceId) !== referenceVersion);
  const payment =
    editor.kind === "debt-payment"
      ? debtPaymentPreview(state, {
          debtId: referenceId,
          accountId: String(draft.accountId),
          date: String(draft.date),
          principal: String(draft.principal),
          interest: String(draft.interest),
          fees: String(draft.fees),
          total: String(draft.total),
        })
      : null;
  const remainingPrincipal = payment?.available ?? null;
  const difference = payment?.difference;
  const issue =
    payment?.dateError ||
    (payment && payment.after !== null && payment.after < 0n
      ? "Principal exceeds the balance on this date by " + money(-payment.after) + "."
      : payment?.overLimit && remainingPrincipal !== null
        ? `Principal would overpay the debt on ${payment.limitDate}. Enter at most ${money(remainingPrincipal)}.`
        : difference
          ? "Bank payment is " +
            money(difference < 0n ? -difference : difference) +
            (difference < 0n ? " below" : " above") +
            " the split total."
          : payment?.split === 0n && difference === 0n
            ? "Enter a positive bank payment."
            : "");
  const blocked = !!stale || !!issue || difference === null;
  return (
    <form
      className="portfolio-form wealth-editor"
      onChange={writer.clearMessage}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!blocked && (await writer.save(editor.kind, draft))) close();
      }}
    >
      <h3 ref={heading} tabIndex={-1}>
        {editor.kind === "wealth-debt"
          ? "beforeVersion" in editor.initial && editor.initial.beforeVersion
            ? "Edit debt"
            : "Add debt"
          : editor.kind === "wealth-asset"
            ? "beforeVersion" in editor.initial && editor.initial.beforeVersion
              ? "Edit asset"
              : "Add asset"
            : labels[editor.kind]}
      </h3>
      {referenceKind && (
        <p>
          {referenceKind === "wealth-debt"
            ? wealthData(state).debts.find((d) => d.id === referenceId)?.name
            : wealthData(state).assets.find((a) => a.id === referenceId)?.name}
        </p>
      )}
      {stale && (
        <p className="alert error" role="alert">
          This record or its definition changed while you were editing. Your draft is kept. Cancel
          and reopen to review the current details.
        </p>
      )}
      {editor.kind === "asset-contribution" && (
        <p className="planning-note">
          This records contribution history without moving cash. Contributions are separate from
          market value and do not copy paycheck benefits. Record any underlying bank movement
          separately, once.
        </p>
      )}
      <fieldset disabled={busy || writer.saving}>
        {specs(editor, state).map((field) =>
          field.type === "checkbox" ? (
            <label className="portfolio-check" key={field.key}>
              <input
                type="checkbox"
                checked={draft[field.key] === true}
                onChange={(e) => setDraft({ ...draft, [field.key]: e.target.checked })}
              />
              <span>
                {field.label}
                {field.hint && <small>{field.hint}</small>}
              </span>
            </label>
          ) : (
            <Field key={field.key} label={field.label} hint={field.hint}>
              {field.options ? (
                <select
                  required
                  value={String(draft[field.key])}
                  onChange={(e) => setDraft({ ...draft, [field.key]: e.target.value })}
                >
                  <option value="">Choose…</option>
                  {field.options.map((value) => (
                    <option key={value} value={value}>
                      {field.key === "accountId"
                        ? state.accounts.find((a) => a.id === value)?.name
                        : typeLabel(value)}
                    </option>
                  ))}
                </select>
              ) : field.type === "textarea" ? (
                <textarea
                  rows={3}
                  maxLength={2000}
                  value={String(draft[field.key])}
                  onChange={(e) => setDraft({ ...draft, [field.key]: e.target.value })}
                />
              ) : (
                <input
                  required={!field.optional}
                  readOnly={field.readonly}
                  type={field.type === "date" ? "date" : "text"}
                  inputMode={field.type === "money" ? "decimal" : undefined}
                  pattern={field.type === "money" ? "[0-9]+([.][0-9]{1,2})?" : undefined}
                  maxLength={field.type === "money" ? 30 : 140}
                  value={String(draft[field.key])}
                  onChange={(e) => setDraft({ ...draft, [field.key]: e.target.value })}
                />
              )}
            </Field>
          ),
        )}
        {remainingPrincipal !== null && (
          <div className="planning-actions">
            <button
              type="button"
              className="secondary"
              onClick={() => {
                writer.clearMessage();
                if (remainingPrincipal !== null)
                  setDraft({ ...draft, principal: decimal(remainingPrincipal) });
              }}
            >
              {payment?.limitDate ? "Use available principal" : "Use remaining principal"} ·{" "}
              {money(remainingPrincipal)}
            </button>
            <small>
              {payment?.limitDate
                ? `A recorded payment on ${payment.limitDate} limits the principal you can apply here.`
                : "Through the payment date. Confirm interest, fees and the actual bank total."}
            </small>
          </div>
        )}
        {payment && (
          <div className="wealth-payment-review" aria-live="polite">
            {payment.before !== null && (
              <span>
                Principal before payment <strong>{money(payment.before)}</strong>
              </span>
            )}
            {payment.split === null ? (
              <span>Enter principal, interest and fees to check the split total.</span>
            ) : (
              <span>
                Split total <strong>{money(payment.split)}</strong>
              </span>
            )}
            {payment.after !== null && payment.after >= 0n && (
              <span>
                Principal after payment <strong>{money(payment.after)}</strong>
              </span>
            )}
            {issue ? (
              <span className="inline-error">{issue}</span>
            ) : payment.split !== null && difference === null ? (
              <span>Enter a bank total with up to two decimal places.</span>
            ) : (
              difference === 0n && <span>Bank payment matches the split.</span>
            )}
          </div>
        )}
        {writer.message && (
          <p role="alert" className="inline-error">
            {writer.message}
          </p>
        )}
        <div className="portfolio-form-actions">
          <button type="button" className="secondary" onClick={close}>
            Cancel editing
          </button>
          <button type="submit" className="primary" disabled={blocked}>
            {writer.saving ? "Saving…" : labels[editor.kind]}
          </button>
        </div>
      </fieldset>
    </form>
  );
}

function AsOfFilter({ date, change }: { date: string; change: (date: string) => void }) {
  const [draft, setDraft] = useState(date);
  const [error, setError] = useState("");
  return (
    <form
      className="wealth-date-filter"
      onSubmit={(event) => {
        event.preventDefault();
        try {
          validDate(draft);
          change(draft);
          setError("");
        } catch {
          setError("Choose a valid date.");
        }
      }}
    >
      <Field label="As of">
        <input type="date" required value={draft} onChange={(e) => setDraft(e.target.value)} />
      </Field>
      <button className="secondary" disabled={draft === date}>
        Apply date
      </button>
      <button
        className="text-button"
        type="button"
        onClick={() => {
          setDraft(today());
          setError("");
          change(today());
        }}
      >
        Today
      </button>
      {error && (
        <p role="alert" className="alert error">
          {error}
        </p>
      )}
    </form>
  );
}

export function WealthPage(props: WealthPageProps) {
  const { state, busy, navigate } = props,
    writer = useWriter(props),
    data = useMemo(() => wealthData(state), [state]);
  const asOf = props.route.through || today();
  const section = props.route.wealthSection ?? "worth";
  const linkedId = section === "debts" ? props.route.record : undefined;
  const linkedDebt = data.debts.find((d) => d.id === linkedId);
  const linkedArticle = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!linkedId) return;
    const frame = requestAnimationFrame(() => {
      linkedArticle.current?.focus({ preventScroll: true });
      linkedArticle.current?.scrollIntoView({ block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [linkedId]);
  const context: Route = {
    page: "wealth",
    through: asOf,
    wealthSection: props.route.wealthSection,
  };
  const [editor, setEditor] = useState<Editor | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [voidTarget, setVoidTarget] = useState<string | null>(null);
  const [voidReason, setVoidReason] = useState(""),
    [voidMessage, setVoidMessage] = useState("");
  const voidPending = useRef<{ key: string; id: string; recordedAt: string } | null>(null),
    voidLock = useRef(false);
  const [voidSaving, setVoidSaving] = useState(false);
  const voidForm = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (voidTarget && section === "debts")
      voidForm.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus();
  }, [voidTarget, section]);
  const worth = useMemo(() => {
    try {
      return netWorth(state, asOf);
    } catch {
      /* Keep an incomplete date editable. */
      return null;
    }
  }, [state, asOf]);
  const voidedTargets = useMemo(() => new Set(state.voids.map((v) => v.targetId)), [state.voids]);
  const disabled = busy || writer.saving || voidSaving;
  const actionDisabled = disabled || !!editor || !!voidTarget;
  const debts = data.debts.filter((d) => showArchived || !d.archived || d === linkedDebt);
  const assets = data.assets.filter((a) => showArchived || !a.archived);
  const missingAssets = worth?.omittedAssets.filter(({ asset }) => asset.includeInNetWorth) ?? [];
  const excludedAssets = worth?.omittedAssets.filter(({ asset }) => !asset.includeInNetWorth) ?? [];
  function edit<K extends WealthKind>(kind: K, initial: WealthValues[K]) {
    setEditor({ kind, initial });
  }
  function editExisting<K extends WealthKind>(kind: K, value: WealthValues[K]) {
    edit(kind, { ...value, beforeVersion: wealthVersion(state, kind, value.id) });
  }
  const hasOpening = (debtId: string) =>
    data.openings.some((o) => o.debtId === debtId && !voidedTargets.has(o.id));
  async function saveVoid() {
    if (!voidTarget || disabled || voidLock.current) return;
    const key = JSON.stringify({ voidTarget, voidReason });
    if (voidPending.current?.key !== key)
      voidPending.current = { key, id: uid(), recordedAt: new Date().toISOString() };
    voidLock.current = true;
    setVoidSaving(true);
    setVoidMessage("");
    try {
      if (
        await props.submit({
          id: voidPending.current.id,
          expectedRevision: state.revision,
          type: "void",
          payload: {
            targetId: voidTarget,
            reason: voidReason,
            recordedAt: voidPending.current.recordedAt,
          },
        })
      ) {
        setVoidTarget(null);
        setVoidReason("");
        voidPending.current = null;
      } else
        setVoidMessage(
          "Could not void. Your reason is kept. Resolve dependent payments or reconciliations before retrying.",
        );
    } catch (error) {
      setVoidMessage(error instanceof Error ? error.message : "Could not void.");
    } finally {
      voidLock.current = false;
      setVoidSaving(false);
    }
  }
  return (
    <div className="planning-page portfolio-page wealth-page">
      <div className="page-heading">
        <PageTitle page="wealth">Debts &amp; net worth</PageTitle>
        <p className="quiet">What your household owns, owes and keeps in bank accounts.</p>
      </div>
      <AsOfFilter
        key={asOf}
        date={asOf}
        change={(date) => navigate({ ...context, through: date, record: linkedId })}
      />
      <nav className="wealth-nav" aria-label="Wealth sections">
        {(
          [
            { id: "worth", label: "Net worth", icon: "chart" },
            { id: "debts", label: "Debts", icon: "expense" },
            { id: "assets", label: "Assets", icon: "wealth" },
          ] as const
        ).map((tab) => (
          <RouteLink
            key={tab.id}
            route={{ ...context, wealthSection: tab.id === "worth" ? undefined : tab.id }}
            navigate={navigate}
            current={section === tab.id}
          >
            <Icon kind={tab.icon} size={18} />
            {tab.label}
          </RouteLink>
        ))}
      </nav>
      {((editor && editorSection(editor.kind) !== section) ||
        (voidTarget && section !== "debts")) && (
        <p className="wealth-draft-notice" role="status">
          Your unfinished {voidTarget ? "correction" : "entry"} is kept.{" "}
          <RouteLink
            route={{
              ...context,
              wealthSection: voidTarget ? "debts" : editorSection(editor!.kind),
            }}
            navigate={navigate}
          >
            Return to draft
          </RouteLink>
        </p>
      )}
      <section
        className="panel wealth-snapshot"
        aria-labelledby="wealth-worth-heading"
        hidden={section !== "worth"}
      >
        <div className="planning-heading">
          <h2 id="wealth-worth-heading">Estimated net worth</h2>
          <span className="quiet">{asOf} · USD</span>
        </div>
        {worth ? (
          <>
            <dl className="wealth-totals">
              <div className="wealth-total">
                <dt>Household estimate</dt>
                <dd>{money(worth.total)}</dd>
              </div>
              <div>
                <dt>In bank accounts</dt>
                <dd>{money(worth.bank)}</dd>
              </div>
              <div>
                <dt>{worth.cards < 0n ? "Credit card credit" : "Credit cards owed"}</dt>
                <dd>
                  {worth.cards < 0n ? "+" : "−"}{" "}
                  {money(worth.cards < 0n ? -worth.cards : worth.cards)}
                </dd>
              </div>
              <div>
                <dt>Included asset estimates</dt>
                <dd>+ {money(worth.assetTotal)}</dd>
              </div>
              <div>
                <dt>Debt principal owed</dt>
                <dd>− {money(worth.debtTotal)}</dd>
              </div>
            </dl>
            <div className="wealth-sources">
              <RouteLink
                route={{ page: "transactions", book: "household", through: asOf, activity: "all" }}
                navigate={navigate}
              >
                Household activity <Icon kind="arrow" size={16} />
              </RouteLink>
              <RouteLink route={{ ...context, wealthSection: "debts" }} navigate={navigate}>
                Manage debts <Icon kind="arrow" size={16} />
              </RouteLink>
              <RouteLink route={{ ...context, wealthSection: "assets" }} navigate={navigate}>
                Manage assets <Icon kind="arrow" size={16} />
              </RouteLink>
            </div>
            {(missingAssets.length > 0 || worth.pendingDebts.length > 0) && (
              <div className="alert">
                <strong>Missing information affects this estimate</strong>
                {missingAssets.map(({ asset }) => (
                  <p key={asset.id}>
                    {asset.name}: no estimate on or before {asOf}.{" "}
                    <RouteLink route={{ ...context, wealthSection: "assets" }} navigate={navigate}>
                      Review assets
                    </RouteLink>
                  </p>
                ))}
                {worth.pendingDebts.map(({ debt }) => (
                  <p key={debt.id}>
                    {debt.name}: opening balance has not been recorded for this date; this estimate
                    omits its opening principal.{" "}
                    <RouteLink route={{ ...context, wealthSection: "debts" }} navigate={navigate}>
                      Review debts
                    </RouteLink>
                  </p>
                ))}
              </div>
            )}
            <details>
              <summary>How this estimate works</summary>
              <p>
                Uses household bank and card balances through {asOf}, the latest included asset
                estimate on or before that date, and recorded debt principal. Current inclusion
                choices and corrections apply to historical dates. Archived items keep their
                balances. Contributions are separate history and never add to market value. Rates
                and planned payments do not calculate future interest.
              </p>
              <p>
                Business cash, ownership percentages, household owner-loan receivables, business
                assets, reimbursements due and other ledger assets are excluded unless you
                separately define and select an asset estimate. Avoid defining bank cash or the same
                property twice.
              </p>
              <ul>
                {excludedAssets.map(({ asset }) => (
                  <li key={asset.id}>{asset.name}: excluded by your selection.</li>
                ))}
                {worth.excludedAccounts
                  .filter((a) => a.kind === "asset" || a.kind === "liability")
                  .map((a) => (
                    <li key={a.id}>
                      {state.books.find((b) => b.id === a.bookId)?.name} · {a.name}:{" "}
                      {money(accountBalance(state, a.id, { through: asOf }))} excluded
                    </li>
                  ))}
              </ul>
            </details>
          </>
        ) : (
          <p role="status">Choose a valid date to calculate net worth.</p>
        )}
      </section>
      {editor && (
        <section
          className="panel"
          aria-label="Wealth editor"
          hidden={editorSection(editor.kind) !== section}
        >
          <WealthEditor
            key={`${editor.kind}:${editor.initial.id}`}
            editor={editor}
            state={state}
            busy={disabled}
            writer={writer}
            close={() => {
              writer.clearMessage();
              setEditor(null);
            }}
            active={editorSection(editor.kind) === section}
          />
        </section>
      )}
      <section
        className="panel"
        aria-labelledby="wealth-debts-heading"
        hidden={section !== "debts"}
      >
        <div className="planning-heading">
          <h2 id="wealth-debts-heading">Household debts</h2>
          <button
            className="secondary"
            disabled={actionDisabled}
            onClick={() =>
              edit("wealth-debt", {
                id: uid(),
                beforeVersion: null,
                name: "",
                kind: "mortgage",
                lender: "",
                openingDate: state.openingDate,
                openingPrincipal: "",
                ratePercent: "",
                termMonths: "",
                plannedPayment: "",
                notes: "",
                archived: false,
              })
            }
          >
            <Icon kind="plus" size={18} /> Add debt
          </button>
        </div>
        {linkedId && !linkedDebt && (
          <p role="alert" className="inline-error">
            The linked debt is unavailable in this workspace.
          </p>
        )}
        {data.debts.some((item) => item.archived) && (
          <label className="portfolio-check wealth-archive-filter">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
            />
            <span>
              Show archived ({data.debts.filter((item) => item.archived).length})
              <small>
                Archived balances stay in net worth.{" "}
                {linkedDebt?.archived && "The linked debt stays visible while you review it."}
              </small>
            </span>
          </label>
        )}
        {data.debts.length > 0 && !debts.length && (
          <p className="planning-empty">
            All debts are archived. Show archived to inspect or restore them.
          </p>
        )}
        {!data.debts.length && (
          <p className="planning-empty">
            Define a mortgage, vehicle, student or other loan, then record its opening principal.
            Draws and split payments will appear in household bank activity.
          </p>
        )}
        {debts.map((debt) => (
          <article
            className="portfolio-record"
            key={debt.id}
            ref={debt === linkedDebt ? linkedArticle : undefined}
            tabIndex={debt === linkedDebt ? -1 : undefined}
            aria-label={debt.name}
          >
            <div className="planning-heading">
              <h3>
                {debt.name}
                {debt.archived ? " · Archived" : ""}
              </h3>
              <strong>
                {worth ? money(debtBalance(state, debt.id, asOf)) : "—"} principal owed
              </strong>
            </div>
            <p className="wealth-record-subtitle">
              {typeLabel(debt.kind)} · {debt.lender}
            </p>
            {debt.openingDate > asOf && (
              <p className="quiet">Starts {debt.openingDate}, after the selected date.</p>
            )}
            {!hasOpening(debt.id) && (
              <p className="wealth-missing">Opening balance not recorded.</p>
            )}
            <div className="planning-actions">
              {!debt.archived &&
                (!hasOpening(debt.id) ? (
                  <button
                    className="primary"
                    disabled={actionDisabled}
                    onClick={() =>
                      edit("debt-opening", {
                        id: uid(),
                        debtId: debt.id,
                        date: debt.openingDate,
                        principal: debt.openingPrincipal,
                        memo: "",
                      })
                    }
                  >
                    Record opening balance
                  </button>
                ) : (
                  <>
                    <button
                      className="primary"
                      disabled={actionDisabled}
                      onClick={() =>
                        edit("debt-payment", {
                          id: uid(),
                          debtId: debt.id,
                          date: today() < debt.openingDate ? debt.openingDate : today(),
                          principal: "",
                          interest: "0",
                          fees: "0",
                          total: "",
                          accountId: paymentAccounts(state, "household", "bank")[0]?.id ?? "",
                          memo: "",
                        })
                      }
                    >
                      Record payment
                    </button>
                  </>
                ))}
              <button
                className="secondary"
                disabled={actionDisabled}
                onClick={() => editExisting("wealth-debt", debt)}
              >
                {debt.archived ? "Restore / edit" : "Edit details"}
              </button>
            </div>
            <details>
              <summary>Details &amp; activity</summary>
              <p>
                Opening principal {money(parseMoney(debt.openingPrincipal))} on {debt.openingDate}.
              </p>
              <p className="quiet">
                {debt.ratePercent ? `${debt.ratePercent}% annual rate` : "No rate entered"} ·{" "}
                {debt.termMonths ? `${debt.termMonths} month term` : "No term entered"} ·{" "}
                {debt.plannedPayment
                  ? `${money(parseMoney(debt.plannedPayment))} planned payment`
                  : "No payment plan entered"}
                . Planning only; no future interest is calculated.
              </p>
              {debt.notes && <p className="planning-notes">{debt.notes}</p>}
              {!debt.archived && hasOpening(debt.id) && (
                <div className="planning-actions">
                  <button
                    className="secondary"
                    disabled={actionDisabled}
                    onClick={() =>
                      edit("debt-draw", {
                        id: uid(),
                        debtId: debt.id,
                        date: today() < debt.openingDate ? debt.openingDate : today(),
                        amount: "",
                        accountId: paymentAccounts(state, "household", "bank")[0]?.id ?? "",
                        memo: "",
                      })
                    }
                  >
                    Record borrowing
                  </button>
                </div>
              )}

              <div className="table-wrap payment-table">
                <table>
                  <caption>
                    Complete recorded history for {debt.name}, including voided activity
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Date / kind</th>
                      <th scope="col">Principal</th>
                      <th scope="col">Interest / fees</th>
                      <th scope="col">Bank movement</th>
                      <th scope="col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {state.financeEvents
                      .filter(
                        (e) => e.value.debtId === debt.id && module.financialKinds.includes(e.type),
                      )
                      .map((e) => {
                        const reversal = state.voids.find((v) => v.targetId === e.id);
                        return (
                          <tr key={e.id}>
                            <th scope="row">
                              {String(e.value.date)}
                              <small>
                                {e.type === "debt-payment"
                                  ? "Payment"
                                  : e.type === "debt-draw"
                                    ? "Draw"
                                    : "Opening liability"}
                                {reversal && " · Voided"}
                              </small>
                              {String(e.value.memo).length > 160 ? (
                                <details className="wealth-memo">
                                  <summary>Memo</summary>
                                  <p>{String(e.value.memo)}</p>
                                </details>
                              ) : (
                                <small>{String(e.value.memo)}</small>
                              )}
                              <small>Record {e.id}</small>
                            </th>
                            <td data-label="Principal">
                              {money(parseMoney(String(e.value.principal ?? e.value.amount)))}
                            </td>
                            <td data-label="Interest / fees">
                              {e.type === "debt-payment"
                                ? `${money(parseMoney(String(e.value.interest)))} / ${money(parseMoney(String(e.value.fees)))}`
                                : "—"}
                            </td>
                            <td data-label="Bank movement">
                              {e.type === "debt-opening"
                                ? "No cash movement"
                                : `${e.type === "debt-payment" ? "Out " : "In "}${money(parseMoney(String(e.value.total ?? e.value.amount)))}`}
                              <small>
                                {state.accounts.find((a) => a.id === e.value.accountId)?.name}
                              </small>
                            </td>
                            <td>
                              <RouteLink
                                route={{ page: "transactions", record: e.id, activity: "all" }}
                                navigate={navigate}
                              >
                                Inspect postings
                              </RouteLink>
                              {reversal ? (
                                <small>Void reason: {reversal.reason}</small>
                              ) : (
                                <button
                                  className="text-button"
                                  disabled={actionDisabled}
                                  onClick={() => {
                                    setVoidTarget(e.id);
                                    setVoidReason("");
                                    setVoidMessage("");
                                  }}
                                >
                                  Void mistaken record
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </details>
          </article>
        ))}
      </section>
      {section === "debts" && <DebtPayoff state={state} asOf={asOf} />}
      {voidTarget && (
        <section className="panel" aria-label="Void debt activity" hidden={section !== "debts"}>
          <h2>Void debt record {voidTarget}</h2>
          <p>
            Reverses its postings on their original dates. Void dependent payments before their
            funding; reopen any reconciled statement first.
          </p>
          <form
            ref={voidForm}
            onSubmit={(e) => {
              e.preventDefault();
              void saveVoid();
            }}
          >
            <fieldset disabled={disabled}>
              <Field label="Correction reason">
                <textarea
                  required
                  maxLength={500}
                  value={voidReason}
                  onChange={(e) => setVoidReason(e.target.value)}
                />
              </Field>
              <p role="status">{voidMessage}</p>
              <div className="planning-actions">
                <button type="submit" className="primary">
                  {voidSaving ? "Voiding…" : "Void record"}
                </button>
                <button type="button" className="secondary" onClick={() => setVoidTarget(null)}>
                  Cancel
                </button>
              </div>
            </fieldset>
          </form>
        </section>
      )}
      <section
        className="panel"
        aria-labelledby="wealth-assets-heading"
        hidden={section !== "assets"}
      >
        <div className="planning-heading">
          <h2 id="wealth-assets-heading">Household assets</h2>
          <button
            className="secondary"
            disabled={actionDisabled}
            onClick={() =>
              edit("wealth-asset", {
                id: uid(),
                beforeVersion: null,
                name: "",
                kind: "retirement",
                acquiredDate: state.openingDate,
                includeInNetWorth: true,
                archived: false,
                notes: "",
              })
            }
          >
            <Icon kind="plus" size={18} /> Add asset
          </button>
        </div>
        {data.assets.some((item) => item.archived) && (
          <label className="portfolio-check wealth-archive-filter">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
            />
            <span>
              Show archived ({data.assets.filter((item) => item.archived).length})
              <small>Archived balances stay in net worth.</small>
            </span>
          </label>
        )}
        {data.assets.length > 0 && !assets.length && (
          <p className="planning-empty">
            All assets are archived. Show archived to inspect or restore them.
          </p>
        )}
        {!data.assets.length && (
          <p className="planning-empty">
            Add retirement, investment, property, vehicle or other assets. Net worth includes an
            asset only when it has a selected dated estimate.
          </p>
        )}
        {assets.map((asset) => {
          const valuation = worth ? valuationAt(state, asset.id, asOf) : undefined;
          const contributions = worth
            ? contributionBalance(state, asset.id, asOf)
            : { employee: 0n, employer: 0n };
          return (
            <article className="portfolio-record" key={asset.id}>
              <div className="planning-heading">
                <h3>
                  {asset.name}
                  {asset.archived ? " · Archived" : ""}
                </h3>
                <strong>
                  {valuation ? money(parseMoney(valuation.amount)) : "No dated estimate"}
                </strong>
              </div>
              <p>
                {typeLabel(asset.kind)} ·{" "}
                {asset.includeInNetWorth ? "Selected for net worth" : "Excluded from net worth"}
                {valuation && ` · Estimated ${valuation.date}`}
              </p>
              {asset.acquiredDate > asOf && (
                <p className="quiet">
                  History starts {asset.acquiredDate}, after the selected date.
                </p>
              )}
              <div className="planning-actions">
                {!asset.archived && (
                  <>
                    <button
                      className="primary"
                      disabled={actionDisabled}
                      onClick={() =>
                        edit("asset-valuation", {
                          id: uid(),
                          beforeVersion: null,
                          assetId: asset.id,
                          date: today() < asset.acquiredDate ? asset.acquiredDate : today(),
                          amount: "",
                          notes: "",
                          excluded: false,
                        })
                      }
                    >
                      Update value
                    </button>
                  </>
                )}
                <button
                  className="secondary"
                  disabled={actionDisabled}
                  onClick={() => editExisting("wealth-asset", asset)}
                >
                  {asset.archived ? "Restore / edit" : "Edit details"}
                </button>
              </div>
              <details>
                <summary>
                  {asset.kind === "investment" || asset.kind === "retirement"
                    ? "Contributions & history"
                    : "Details & history"}
                </summary>
                {(asset.kind === "retirement" || asset.kind === "investment") && (
                  <p className="planning-note">
                    Recorded contributions through {asOf || "the selected date"}: personal /
                    employee {money(contributions.employee)} · employer{" "}
                    {money(contributions.employer)}. These totals are separate from market value and
                    paycheck benefits.
                  </p>
                )}
                {asset.notes && <p className="planning-notes">{asset.notes}</p>}

                {!asset.archived && (
                  <div className="planning-actions">
                    {(asset.kind === "investment" || asset.kind === "retirement") && (
                      <button
                        className="secondary"
                        disabled={actionDisabled}
                        onClick={() =>
                          edit("asset-contribution", {
                            id: uid(),
                            beforeVersion: null,
                            assetId: asset.id,
                            date: today() < asset.acquiredDate ? asset.acquiredDate : today(),
                            employee: "",
                            employer: "0",
                            notes: "",
                            excluded: false,
                          })
                        }
                      >
                        Record contributions
                      </button>
                    )}
                  </div>
                )}

                <ul className="planning-list">
                  {data.valuations
                    .filter((v) => v.assetId === asset.id)
                    .sort((a, b) => b.date.localeCompare(a.date))
                    .map((v) => (
                      <li key={v.id}>
                        <span>
                          {v.date} · Valuation {money(parseMoney(v.amount))}
                          {v.excluded && " · Excluded"}
                          <small>{v.notes}</small>
                          <small>Snapshot {v.id}</small>
                        </span>
                        <button
                          className="text-button"
                          disabled={actionDisabled || asset.archived}
                          onClick={() => editExisting("asset-valuation", v)}
                        >
                          Edit / exclude estimate
                        </button>
                      </li>
                    ))}
                  {data.contributions
                    .filter((c) => c.assetId === asset.id)
                    .sort((a, b) => b.date.localeCompare(a.date))
                    .map((c) => (
                      <li key={c.id}>
                        <span>
                          {c.date} · Contribution metadata{c.excluded && " · Excluded"}
                          <small>
                            Personal / employee {money(parseMoney(c.employee))} · employer{" "}
                            {money(parseMoney(c.employer))}
                          </small>
                          <small>{c.notes}</small>
                          <small>Snapshot {c.id}</small>
                        </span>
                        <button
                          className="text-button"
                          disabled={actionDisabled || asset.archived}
                          onClick={() => editExisting("asset-contribution", c)}
                        >
                          Edit / exclude metadata
                        </button>
                      </li>
                    ))}
                </ul>
              </details>
            </article>
          );
        })}
      </section>
      <section className="panel" hidden={section === "worth"}>
        <details>
          <summary>All saved versions</summary>
          <p>
            Every saved version is retained. Valuations and contribution metadata create no ledger
            entries.
          </p>
          {state.financeEvents
            .filter((e) => module.kinds.includes(e.type) && !module.financialKinds.includes(e.type))
            .map((e) => (
              <details key={e.id}>
                <summary>
                  {e.type} · {String(e.value.name ?? e.value.id)} · operation {e.id}
                </summary>
                <dl className="wealth-audit">
                  {Object.entries(e.value).map(([key, value]) => (
                    <div key={key}>
                      <dt>{key}</dt>
                      <dd>{String(value ?? "New record")}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            ))}
        </details>
      </section>
    </div>
  );
}

import { useRef, useState } from "react";
import { workspaceData } from "../shared/workspace.js";
import type { DocumentReviewRule } from "../shared/document-review.js";
import type { State, Command } from "../shared/domain.js";
import { canonical } from "../shared/validation.js";
import { Field, type Submission } from "./ui.js";
export function ReviewRulesPanel({
  state,
  busy,
  submit,
}: {
  state: State;
  busy: boolean;
  submit: (c: Submission) => Promise<boolean>;
}) {
  const rules = workspaceData(state).reviewRules;
  const [draft, setDraft] = useState<DocumentReviewRule | null>(null),
    [message, setMessage] = useState(""),
    [saving, setSaving] = useState(false);
  const pending = useRef<{ key: string; command: Command } | null>(null),
    lock = useRef(false);
  async function save(rule: DocumentReviewRule, fromDraft: boolean) {
    if (lock.current) return;
    lock.current = true;
    setSaving(true);
    setMessage("");
    try {
      const normalized: DocumentReviewRule = {
        ...rule,
        match: rule.match.trim(),
        payee: rule.payee.trim(),
        category: rule.category.trim(),
      };
      const key = canonical(normalized);
      if (pending.current?.key !== key) {
        pending.current = {
          key,
          command: {
            id: crypto.randomUUID(),
            expectedRevision: state.revision,
            type: "workspace-change",
            payload: {
              kind: "review-rule",
              value: normalized,
            },
          },
        };
      }
      if (await submit({ ...pending.current.command, expectedRevision: state.revision })) {
        pending.current = null;
        if (fromDraft) setDraft(null);
        setMessage("Review rule saved.");
      } else setMessage("Could not save. Your rule is kept for retry.");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not save rule.");
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }
  const disabled = busy || saving;
  return (
    <details className="panel">
      <summary>Payee & category review rules ({rules.length})</summary>
      <p>
        Rules suggest changes when payee text contains a phrase. You choose when to apply them
        during document or bank CSV review. Rules never post transactions. Bank review requires an
        explicit transaction type and target account/book; only available categories are offered.
      </p>
      <button
        className="secondary"
        disabled={disabled || draft !== null}
        onClick={() => {
          pending.current = null;
          setDraft({
            id: crypto.randomUUID(),
            enabled: true,
            match: "",
            kind: "any",
            payee: "",
            category: "",
          });
        }}
      >
        Add review rule
      </button>
      {message && <p role="status">{message}</p>}
      {draft && (
        <form
          className="planning-editor"
          onSubmit={(e) => {
            e.preventDefault();
            void save(draft, true);
          }}
        >
          <fieldset disabled={disabled}>
            <div className="two-col">
              {(
                [
                  ["match", "Payee contains"],
                  ["payee", "Suggested payee (optional)"],
                  ["category", "Suggested category (optional)"],
                ] as const
              ).map(([key, label]) => (
                <Field key={key} label={label}>
                  <input
                    maxLength={key === "match" ? 200 : 140}
                    required={key === "match"}
                    value={draft[key]}
                    onChange={(e) => {
                      setDraft({ ...draft, [key]: e.target.value });
                    }}
                  />
                </Field>
              ))}
              <Field label="Applies to">
                <select
                  value={draft.kind}
                  onChange={(e) => {
                    setDraft({ ...draft, kind: e.target.value as DocumentReviewRule["kind"] });
                  }}
                >
                  <option value="any">Income and expenses</option>
                  <option value="expense">Expenses</option>
                  <option value="income">Income</option>
                </select>
              </Field>
            </div>
            <div className="planning-actions">
              <button className="primary">Save rule</button>
              <button
                type="button"
                className="secondary"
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
      <ul className="planning-list">
        {rules.map((r) => (
          <li key={r.id}>
            <span>
              <strong>{r.match}</strong>
              <small>
                {r.payee || "Keep source payee"} · {r.category || "Choose category during review"} ·{" "}
                {r.enabled ? "Enabled" : "Disabled"}
              </small>
            </span>
            <div className="planning-actions">
              <button
                className="secondary small"
                disabled={disabled || draft !== null}
                onClick={() => {
                  pending.current = null;
                  setDraft(r);
                }}
              >
                Edit<span className="sr-only"> rule {r.match}</span>
              </button>
              <button
                className="secondary small"
                disabled={disabled || draft !== null}
                onClick={() => {
                  void save({ ...r, enabled: !r.enabled }, false);
                }}
              >
                {r.enabled ? "Disable" : "Enable"}
                <span className="sr-only"> rule {r.match}</span>
              </button>
            </div>
          </li>
        ))}
      </ul>
    </details>
  );
}

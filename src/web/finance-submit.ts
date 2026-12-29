import { useEffect, useRef, useState } from "react";
import type { State } from "../shared/domain.js";
import type { FinanceCommand } from "../shared/finance-types.js";
import { canonical } from "../shared/validation.js";
import type { Submission } from "./ui.js";
import { useWorkspaceFormDraft } from "./workspace-form-drafts.js";

type SubmissionState = {
  pending: Map<string, FinanceCommand>;
  message: string;
  unconfirmed?: string;
};
const initialSubmission = (): SubmissionState => ({ pending: new Map(), message: "" });

export function useFinanceSubmit(state: State, submit: (command: Submission) => Promise<boolean>) {
  return useWriter(state, submit, useState(initialSubmission));
}

/** Retain the exact identity and payload across uncertain network outcomes. */
function useWriter(
  state: State,
  submit: (command: Submission) => Promise<boolean>,
  [feedback, setFeedback]: readonly [SubmissionState, (next: SubmissionState) => void],
) {
  const locked = useRef(false);
  async function save(
    kind: string,
    value: Record<string, unknown>,
    recordedAt = false,
  ): Promise<string | undefined> {
    if (locked.current) return;
    const key = canonical({ kind, value }),
      retained = feedback.pending.get(key),
      operationId = retained?.id ?? crypto.randomUUID();
    const command: FinanceCommand = retained ?? {
      id: operationId,
      expectedRevision: state.revision,
      type: "finance-change",
      payload: {
        kind,
        value: {
          id: operationId,
          ...value,
          ...(recordedAt ? { recordedAt: new Date().toISOString() } : {}),
        },
      },
    };
    const pending = new Map(feedback.pending).set(key, command);
    locked.current = true;
    setFeedback({ pending, message: "" });
    try {
      if (await submit({ ...command, expectedRevision: state.revision })) {
        const remaining = new Map(feedback.pending);
        remaining.delete(key);
        setFeedback({ pending: remaining, message: "Saved." });
        return command.id;
      }
      setFeedback({
        pending,
        unconfirmed: command.id,
        message: "Could not save. Your draft is kept. Retry when ready.",
      });
    } catch (error) {
      setFeedback({
        pending,
        unconfirmed: command.id,
        message: error instanceof Error ? error.message : "Could not save. Your draft is kept.",
      });
    } finally {
      locked.current = false;
    }
  }
  return { save, message: feedback.message, unconfirmed: feedback.unconfirmed };
}

/** A refresh can confirm a plan whose save response was lost. Only release
 * an unchanged draft when the latest version is our exact operation. */
export function usePlanDraft<T extends Record<string, unknown>>(
  kind: "household-plan" | "support-forecast",
  state: State,
  submit: (command: Submission) => Promise<boolean>,
  saved: { version: string; plan: T } | undefined,
) {
  const [draft, remember] = useWorkspaceFormDraft<T | null>(kind, () => null);
  const [attempts, setAttempts] = useWorkspaceFormDraft(kind + "-submission", initialSubmission);
  const { save, message, unconfirmed } = useWriter(state, submit, [attempts, setAttempts]);
  const confirmed = !!(
    draft &&
    saved &&
    saved.version === unconfirmed &&
    canonical(saved.plan) === canonical(draft)
  );
  function setDraft(next: T | null) {
    remember(next);
    if (!next) setAttempts(initialSubmission());
  }
  useEffect(() => {
    if (confirmed) {
      remember(null);
      setAttempts(initialSubmission());
    }
  }, [confirmed, remember, setAttempts]);
  return {
    draft: confirmed ? null : draft,
    setDraft,
    save: (plan: T) => save(kind, plan),
    message,
  };
}

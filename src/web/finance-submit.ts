import { useRef, useState } from "react";
import type { State } from "../shared/domain.js";
import type { FinanceCommand } from "../shared/finance-types.js";
import { canonical } from "../shared/validation.js";
import type { Submission } from "./ui.js";
/** Retain the exact identity and payload across uncertain network outcomes. */
export function useFinanceSubmit(state: State, submit: (command: Submission) => Promise<boolean>) {
  const pending = useRef(new Map<string, FinanceCommand>()),
    locked = useRef(false);
  const [feedback, setFeedback] = useState<{ message: string; unconfirmed?: string }>({
    message: "",
  });
  async function save(
    kind: string,
    value: Record<string, unknown>,
    recordedAt = false,
  ): Promise<string | undefined> {
    if (locked.current) return;
    const key = canonical({ kind, value }),
      retained = pending.current.get(key),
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
    pending.current.set(key, command);
    locked.current = true;
    setFeedback({ message: "" });
    try {
      if (await submit({ ...command, expectedRevision: state.revision })) {
        pending.current.delete(key);
        setFeedback({ message: "Saved." });
        return command.id;
      }
      setFeedback({
        unconfirmed: command.id,
        message: "Could not save. Your draft is kept. Retry when ready.",
      });
    } catch (error) {
      setFeedback({
        unconfirmed: command.id,
        message: error instanceof Error ? error.message : "Could not save. Your draft is kept.",
      });
    } finally {
      locked.current = false;
    }
  }
  return { save, ...feedback };
}

/** A refresh can confirm a plan whose save response was lost. Only release
 * an unchanged draft when the latest version is our exact operation. */
export function usePlanDraft<T extends Record<string, unknown>>(
  state: State,
  submit: (command: Submission) => Promise<boolean>,
  saved: { version: string; plan: T } | undefined,
) {
  const [draft, setDraft] = useState<T | null>(null);
  const { save, message, unconfirmed } = useFinanceSubmit(state, submit);
  const confirmed = saved && saved.version === unconfirmed;
  if (draft && confirmed && canonical(saved.plan) === canonical(draft)) setDraft(null);
  return { draft, setDraft, save, message: confirmed ? "Saved." : message };
}

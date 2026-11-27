import { useRef, useState } from "react";
import type { State } from "../shared/domain.js";
import type { FinanceCommand } from "../shared/finance-types.js";
import { canonical } from "../shared/validation.js";
import type { Submission } from "./ui.js";
/** Retain the exact identity and payload across uncertain network outcomes. */
export function useFinanceSubmit(state: State, submit: (command: Submission) => Promise<boolean>) {
  const pending = useRef(new Map<string, FinanceCommand>()),
    locked = useRef(false);
  const [message, setMessage] = useState("");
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
    setMessage("");
    try {
      if (await submit({ ...command, expectedRevision: state.revision })) {
        pending.current.delete(key);
        setMessage("Saved.");
        return command.id;
      }
      setMessage("Could not save. Your draft is kept; retry when ready.");
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not save. Your draft is kept; retry when ready.",
      );
    } finally {
      locked.current = false;
    }
  }
  return { save, message };
}

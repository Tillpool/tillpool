import { createContext, useContext, useState, type ReactNode, type SetStateAction } from "react";
import { useWorkspaceDraft } from "./workspace-draft.js";

const FormDrafts = createContext<{
  values: Record<string, unknown>;
  update: (key: string, change: (previous: unknown) => unknown) => void;
} | null>(null);

/** Unsent form state belongs to this open app and active workspace, never browser storage. */
export function WorkspaceFormDrafts({
  workspaceId,
  children,
}: {
  workspaceId: string | null;
  children: ReactNode;
}) {
  const [values, setValues] = useWorkspaceDraft<Record<string, unknown>>(workspaceId, () => ({}));
  return (
    <FormDrafts.Provider
      value={{
        values,
        update: (key, change) =>
          setValues((previous) => ({ ...previous, [key]: change(previous[key]) })),
      }}
    >
      {children}
    </FormDrafts.Provider>
  );
}

export function useWorkspaceFormDraft<T>(key: string, initial: () => T) {
  const memory = useContext(FormDrafts);
  const [local, setLocal] = useState(initial);
  const current = memory && Object.hasOwn(memory.values, key) ? (memory.values[key] as T) : local;
  function update(value: SetStateAction<T>) {
    if (!memory) return setLocal(value);
    memory.update(key, (previous) => {
      const current = previous === undefined ? local : (previous as T);
      return typeof value === "function" ? (value as (previous: T) => T)(current) : value;
    });
  }
  return [current, update] as const;
}

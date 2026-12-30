import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
  type SetStateAction,
} from "react";
import { useWorkspaceDraft } from "./workspace-draft.js";

type DraftUpdater = (key: string, change: (previous: unknown) => unknown) => void;

const FormDraftValues = createContext<Record<string, unknown> | null>(null);
const FormDraftUpdate = createContext<DraftUpdater | null>(null);

/** Unsent form state belongs to this open app and active workspace, never browser storage. */
export function WorkspaceFormDrafts({
  workspaceId,
  children,
}: {
  workspaceId: string | null;
  children: ReactNode;
}) {
  const [values, setValues] = useWorkspaceDraft<Record<string, unknown>>(workspaceId, () => ({}));
  const update = useCallback<DraftUpdater>(
    (key, change) => setValues((previous) => ({ ...previous, [key]: change(previous[key]) })),
    [setValues],
  );
  return (
    <FormDraftUpdate.Provider value={update}>
      <FormDraftValues.Provider value={values}>{children}</FormDraftValues.Provider>
    </FormDraftUpdate.Provider>
  );
}

export function useWorkspaceFormDraft<T>(key: string, initial: () => T) {
  const values = useContext(FormDraftValues);
  const updateDraft = useContext(FormDraftUpdate);
  const [local, setLocal] = useState(initial);
  const current = values && Object.hasOwn(values, key) ? (values[key] as T) : local;
  const update = useCallback(
    (value: SetStateAction<T>) => {
      if (!updateDraft) return setLocal(value);
      updateDraft(key, (previous) => {
        const current = previous === undefined ? local : (previous as T);
        return typeof value === "function" ? (value as (previous: T) => T)(current) : value;
      });
    },
    [updateDraft, key, local],
  );
  return [current, update] as const;
}

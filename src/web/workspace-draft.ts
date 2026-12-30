import { useMemo, useState, type SetStateAction } from "react";

/** Keep transient input separate from records in other active workspaces. */
export function useWorkspaceDraft<T>(workspaceId: string | null, empty: () => T) {
  const [saved, setSaved] = useState(() => ({ workspaceId, value: empty() }));
  let current = saved;
  if (saved.workspaceId !== workspaceId) {
    current = { workspaceId, value: empty() };
    // Reset during render so children never commit with another workspace's input.
    setSaved(current);
  }
  const update = useMemo(
    () => (value: SetStateAction<T>) =>
      setSaved((latest) =>
        latest.workspaceId === workspaceId
          ? {
              workspaceId,
              value:
                typeof value === "function" ? (value as (previous: T) => T)(latest.value) : value,
            }
          : latest,
      ),
    [workspaceId],
  );
  return [current.value, update] as const;
}

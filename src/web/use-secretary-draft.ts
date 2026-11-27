import { useEffect, useRef, useState } from "react";
import {
  readSecretaryDraft,
  writeSecretaryDraft,
  SecretaryDraftConflict,
} from "./secretary-draft-store.js";

/** Device-local drafts never become financial records or permission grants by being restored. */
export function useSecretaryDraft<T>(
  scope: string | undefined,
  name: string,
  empty: () => T,
  parse: (value: unknown) => T,
) {
  const key = JSON.stringify([scope, name]);
  const [snapshot, setSnapshot] = useState(() => ({
    key,
    value: empty(),
    ready: !scope,
    saving: false,
    saved: false,
    warning: "",
    conflict: false,
  }));
  const live = useRef({
    key,
    value: snapshot.value,
    version: undefined as string | undefined,
    sequence: 0,
  });
  let current = snapshot;
  if (snapshot.key !== key) {
    current = {
      key,
      value: empty(),
      ready: !scope,
      saving: false,
      saved: false,
      warning: "",
      conflict: false,
    };
    setSnapshot(current);
  }
  useEffect(() => {
    if (live.current.key !== key)
      live.current = { key, value: empty(), version: undefined, sequence: 0 };
    if (!scope) return;
    let cancelled = false;
    void readSecretaryDraft(scope, name)
      .then((record) => {
        if (cancelled || live.current.key !== key) return;
        const value = record?.value == null ? empty() : parse(record.value);
        live.current.value = value;
        live.current.version = record?.version;
        setSnapshot({
          key,
          value,
          ready: true,
          saving: false,
          saved: !!record?.value,
          warning: "",
          conflict: false,
        });
      })
      .catch(() => {
        if (!cancelled && live.current.key === key)
          setSnapshot((s) => ({
            ...s,
            ready: true,
            warning:
              "Saved drafts could not be read. Your input will stay in this tab; copy it before leaving.",
            conflict: false,
          }));
      });
    return () => {
      cancelled = true;
    };
  }, [key, scope, name, empty, parse]);

  function update(next: T | ((value: T) => T)): Promise<boolean> {
    if (live.current.key !== key || !current.ready) return Promise.resolve(false);
    const target = live.current;
    const value = typeof next === "function" ? (next as (value: T) => T)(target.value) : next;
    target.value = value;
    const sequence = ++target.sequence;
    setSnapshot((s) => (s.key === key ? { ...s, value, saving: !!scope, saved: false } : s));
    if (!scope) return Promise.resolve(true);
    return writeSecretaryDraft(scope, name, value, () => target.version)
      .then((record) => {
        target.version = record.version;
        if (live.current === target && target.sequence === sequence)
          setSnapshot((s) => ({ ...s, saving: false, saved: true, warning: "", conflict: false }));
        return true;
      })
      .catch((error: unknown) => {
        if (live.current === target && target.sequence === sequence)
          setSnapshot((s) => ({
            ...s,
            saving: false,
            saved: false,
            warning:
              error instanceof SecretaryDraftConflict
                ? error.message
                : "This draft could not be saved on this device. Your input is still here; copy it before leaving or retry saving.",
            conflict: error instanceof SecretaryDraftConflict,
          }));
        return false;
      });
  }
  async function resolveConflict(keepLocal: boolean) {
    if (!scope) return false;
    const target = live.current;
    try {
      const record = await readSecretaryDraft(scope, name);
      if (live.current !== target) return false;
      const value = keepLocal
        ? target.value
        : record?.value == null
          ? empty()
          : parse(record.value);
      target.version = record?.version;
      if (keepLocal) return await update(value);
      else {
        target.value = value;
        setSnapshot({
          key,
          value,
          ready: true,
          saving: false,
          saved: true,
          warning: "",
          conflict: false,
        });
        return true;
      }
    } catch {
      if (live.current === target)
        setSnapshot((s) => ({
          ...s,
          warning: "The saved draft is unavailable. Your current input is still here.",
        }));
      return false;
    }
  }
  return { ...current, update, retry: () => update((value) => value), resolveConflict };
}

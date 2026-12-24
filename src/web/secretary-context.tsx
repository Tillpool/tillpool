import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Workspace } from "../shared/domain.js";
import type { SecretaryStatus } from "../shared/secretary.js";
import { secretaryDraftScope } from "./secretary-draft-store.js";

export async function secretaryApi<T>(
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(`/api/secretary/${path}`, {
    credentials: "same-origin",
    cache: "no-store",
    signal,
    ...(body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Tillpool-Request": "1" },
          body: JSON.stringify(body),
        }),
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || "Secretary request failed.");
  return value;
}
export const queueSecretaryItem = (itemId: string) =>
  secretaryApi<SecretaryStatus>("retry", { itemId });
interface Controller {
  draftScope?: string;
  enabled: boolean;
  status?: SecretaryStatus;
  busy: boolean;
  error: string;
  message: string;
  clearFeedback: () => void;
  action: (
    path: string,
    body: unknown,
    success: string,
    options?: { onError?: (message: string) => void },
  ) => Promise<boolean>;
}
const Context = createContext<Controller>({
  enabled: false,
  busy: false,
  error: "",
  message: "",
  clearFeedback: () => {},
  action: async () => false,
});
export const useSecretary = () => useContext(Context);
function useScopedMessage(slot: string | undefined) {
  const [value, setValue] = useState<{ slot?: string; text: string }>();
  const update = useCallback((text: string) => setValue({ slot, text }), [slot]);
  return [value?.slot === slot ? (value?.text ?? "") : "", update] as const;
}
export function SecretaryProvider({
  local,
  workspace,
  unlocked,
  onRefresh,
  children,
}: {
  local: boolean;
  workspace: Workspace | null;
  unlocked: boolean;
  onRefresh: () => void;
  children: ReactNode;
}) {
  const slot = !local && unlocked ? workspace?.slotId : undefined;
  const [result, setResult] = useState<{ slot: string; status: SecretaryStatus }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useScopedMessage(slot),
    [connectionError, setConnectionError] = useScopedMessage(slot),
    [message, setMessage] = useScopedMessage(slot);
  const clearFeedback = useCallback(() => {
    setError("");
    setMessage("");
  }, [setError, setMessage]);
  const latest = useRef({ slot, revision: workspace?.state.revision, onRefresh });
  useEffect(() => {
    latest.current = { slot, revision: workspace?.state.revision, onRefresh };
  }, [slot, workspace?.state.revision, onRefresh]);
  const running = useRef(false),
    generation = useRef(0);
  useEffect(() => {
    if (!slot) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      const version = generation.current;
      try {
        if (running.current) return;
        const status = await secretaryApi<SecretaryStatus>("status", undefined, controller.signal);
        if (controller.signal.aborted || version !== generation.current) return;
        setResult({ slot: slot!, status });
        setConnectionError("");
        if (status.workspaceRevision !== latest.current.revision) latest.current.onRefresh();
      } catch (e) {
        if (!controller.signal.aborted) setConnectionError((e as Error).message);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(() => void poll(), 5000);
      }
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [slot, setConnectionError]);
  async function action(
    path: string,
    body: unknown,
    success: string,
    options?: { onError?: (message: string) => void },
  ) {
    if (!slot || running.current) return false;
    running.current = true;
    generation.current++;
    setBusy(true);
    if (!options?.onError) {
      setError("");
      setMessage("");
    }
    try {
      const status = await secretaryApi<SecretaryStatus>(path, body);
      if (latest.current.slot !== slot) return false;
      setResult({ slot, status });
      if (status.workspaceRevision !== latest.current.revision) latest.current.onRefresh();
      setConnectionError("");
      if (!options?.onError) setMessage(success);
      return true;
    } catch (e) {
      const text = (e as Error).message;
      if (latest.current.slot === slot) {
        if (options?.onError) options.onError(text);
        else setError(text);
      }
      return false;
    } finally {
      generation.current++;
      running.current = false;
      setBusy(false);
    }
  }
  const status = result?.slot === slot ? result?.status : undefined;
  return (
    <Context.Provider
      value={{
        draftScope:
          unlocked && workspace ? secretaryDraftScope(local, workspace.slotId) : undefined,
        enabled: !!status?.settings.enabled,
        status,
        busy,
        error: error || connectionError,
        message,
        clearFeedback,
        action,
      }}
    >
      {children}
    </Context.Provider>
  );
}

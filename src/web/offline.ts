import { useEffect, useRef, useState } from "react";
import type { OfflineStatus } from "./settings.js";

export function useOfflineApp(local: boolean) {
  const [registration, setRegistration] = useState<ServiceWorkerRegistration | null>(null);
  const [offline, setOffline] = useState<OfflineStatus>(() =>
    "serviceWorker" in navigator ? "checking" : "unsupported",
  );
  const [update, setUpdate] = useState<ServiceWorker | null>(null);
  const activation = useRef<{
    worker: ServiceWorker;
    reportError: (message: string) => void;
  } | null>(null);
  useEffect(() => {
    if (!local) return;
    if (!("serviceWorker" in navigator)) return;
    let disposed = false;
    void navigator.serviceWorker
      .register("./sw.js")
      .then((reg) => {
        if (!disposed) setRegistration(reg);
      })
      .catch(() => {
        if (!disposed) setOffline("unavailable");
      });
    return () => {
      disposed = true;
    };
  }, [local]);
  useEffect(() => {
    if (!registration) return;
    const reg = registration;
    const watched = new Set<ServiceWorker>();
    function read() {
      setUpdate(reg.waiting);
      setOffline(
        reg.active?.state === "activated"
          ? "ready"
          : reg.installing || reg.active?.state === "activating"
            ? "preparing"
            : "unavailable",
      );
      for (const worker of [reg.active, reg.installing, reg.waiting]) {
        if (worker && !watched.has(worker)) {
          watched.add(worker);
          worker.addEventListener("statechange", read);
        }
      }
    }
    function controllerChanged() {
      if (activation.current?.worker === navigator.serviceWorker.controller) {
        activation.current = null;
        location.reload();
      } else read();
    }
    function activationMessage(event: MessageEvent) {
      const request = activation.current;
      if (request && event.source === request.worker && event.data === "activation-blocked") {
        activation.current = null;
        request.reportError("Close other Tillpool tabs before applying the update.");
      }
    }
    registration.addEventListener("updatefound", read);
    navigator.serviceWorker.addEventListener("controllerchange", controllerChanged);
    navigator.serviceWorker.addEventListener("message", activationMessage);
    read();
    return () => {
      registration.removeEventListener("updatefound", read);
      navigator.serviceWorker.removeEventListener("controllerchange", controllerChanged);
      navigator.serviceWorker.removeEventListener("message", activationMessage);
      for (const worker of watched) worker.removeEventListener("statechange", read);
    };
  }, [registration]);
  async function checkUpdates(): Promise<string> {
    if (!("serviceWorker" in navigator))
      return "This browser does not support offline app updates.";
    try {
      const reg = registration ?? (await navigator.serviceWorker.register("./sw.js"));
      if (!registration) setRegistration(reg);
      await reg.update();
      setUpdate(reg.waiting);
      if (reg.waiting) return "A new version is ready. Choose Update app to apply it.";
      if (reg.installing)
        return "App files are downloading. An update will appear here when ready.";
      return "Update check completed. No new version is waiting.";
    } catch {
      return "Could not check for updates. Reconnect to the site and try again.";
    }
  }
  function activateUpdate(reportError: (message: string) => void) {
    if (!update || activation.current?.worker === update) return;
    activation.current = { worker: update, reportError };
    try {
      update.postMessage("activate");
    } catch {
      activation.current = null;
      reportError("Could not apply the update. Check for updates and try again.");
    }
  }
  return { offline, update, checkUpdates, activateUpdate };
}

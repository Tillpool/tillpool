import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { readRoute, routeHref, type Route } from "./routes.js";

export function useBrowserRoute(onTraverse: () => void, supportsSecretary: boolean) {
  const [route, setRoute] = useState(() =>
    readRoute(new URL(window.location.href), supportsSecretary),
  );
  const [visit, setVisit] = useState(0);
  const traversed = useEffectEvent(onTraverse);
  const current = useRef(route);
  useEffect(() => {
    const read = () => {
      const next = readRoute(new URL(window.location.href), supportsSecretary);
      // An anchor (including the skip link) does not reopen the current page.
      if (JSON.stringify(next) === JSON.stringify(current.current)) return;
      current.current = next;
      setRoute(next);
      setVisit((value) => value + 1);
      traversed();
    };
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, [supportsSecretary]);
  const change = useCallback(
    (next: Route, options: { replace?: boolean; update?: boolean } = {}) => {
      const href = routeHref(next);
      if (href !== window.location.pathname + window.location.search + window.location.hash) {
        if (options.replace) window.history.replaceState(null, "", href);
        else window.history.pushState(null, "", href);
      }
      current.current = next;
      setRoute(next);
      if (!options.update) setVisit((value) => value + 1);
    },
    [],
  );
  return { route, visit, change };
}

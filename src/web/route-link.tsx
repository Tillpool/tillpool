import { createContext, useContext, type ReactNode } from "react";
import { routeHref, type Route } from "./routes.js";

const RouteNavigationContext = createContext<((route: Route) => void) | undefined>(undefined);

export function RouteNavigationProvider({
  navigate,
  children,
}: {
  navigate: (route: Route) => void;
  children: ReactNode;
}) {
  return (
    <RouteNavigationContext.Provider value={navigate}>{children}</RouteNavigationContext.Provider>
  );
}

export function RouteLink({
  route,
  navigate,
  children,
  className,
  disabled,
  current,
}: {
  route: Route;
  navigate?: (route: Route) => void;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  current?: boolean;
}) {
  const contextNavigate = useContext(RouteNavigationContext);
  const go = navigate ?? contextNavigate;
  return (
    <a
      className={className ?? "text-button"}
      href={routeHref(route)}
      aria-disabled={disabled || undefined}
      aria-current={current ? "page" : undefined}
      onClick={(event) => {
        if (disabled) {
          event.preventDefault();
          return;
        }
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        if (!go) return;
        event.preventDefault();
        go(route);
      }}
    >
      {children}
    </a>
  );
}

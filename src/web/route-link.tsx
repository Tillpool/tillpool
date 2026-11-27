import type { ReactNode } from "react";
import { routeHref, type Route } from "./routes.js";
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
        if (!navigate) return;
        event.preventDefault();
        navigate(route);
      }}
    >
      {children}
    </a>
  );
}

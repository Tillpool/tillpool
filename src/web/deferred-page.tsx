import { createElement, useEffect, useState, type ComponentType } from "react";

/** Share module loads while keeping failures and retries local to an unopened page. */
export function deferredPage<P extends object>(
  load: () => Promise<ComponentType<P>>,
  /** Sections sit inside a page or form that is already usable. */
  kind: "page" | "section" = "page",
) {
  let component: ComponentType<P> | undefined;
  let pending: Promise<ComponentType<P>> | undefined;
  function read() {
    return (pending ??= Promise.resolve()
      .then(load)
      .then(
        (loaded) => (component = loaded),
        (error: unknown) => {
          pending = undefined;
          throw error;
        },
      ));
  }
  return function DeferredPage(props: P) {
    const [view, setView] = useState(() => ({ component, failed: false }));
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
      if (component) {
        // Another visit can finish the shared load after this one rendered without it.
        setView((view) => (view.component === component ? view : { component, failed: false }));
        return;
      }
      let active = true;
      void read().then(
        (loaded) => {
          if (active) setView({ component: loaded, failed: false });
        },
        () => {
          if (active) setView({ component: undefined, failed: true });
        },
      );
      return () => {
        active = false;
      };
    }, [attempt]);
    if (view.component) return createElement(view.component, props);
    if (kind === "section" && !view.failed) return null;
    return (
      <section
        className={kind === "page" ? "panel" : undefined}
        aria-label={kind === "page" ? "Opening page" : "Loading section"}
      >
        {view.failed ? (
          <>
            <p role="alert">Could not open this {kind}. Check your connection and try again.</p>
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setView({ component: undefined, failed: false });
                setAttempt((value) => value + 1);
              }}
            >
              Try opening {kind} again
            </button>
          </>
        ) : (
          <p role="status">Opening page…</p>
        )}
      </section>
    );
  };
}

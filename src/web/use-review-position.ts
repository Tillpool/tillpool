import { useEffect, useRef, useState } from "react";
import { reviewPositions, reviewListStates, type ReviewPosition } from "./review-loop.js";
const STORAGE_KEY = "tillpool.review-positions.v1";

/** Missing workspace identity means component-local memory only, never shared browser state. */
export function useReviewPosition(
  workspaceKey: string | undefined,
  routeKey: string,
  restore = true,
) {
  const positions = useRef<ReviewPosition[]>([]);
  useEffect(() => {
    let stored: ReviewPosition[] = [];
    if (workspaceKey) {
      try {
        stored = reviewPositions(
          JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "[]"),
          Date.now(),
        );
      } catch {
        // Browser storage is optional (private mode, quota or malformed data).
      }
    }
    const key = JSON.stringify([workspaceKey ?? "", routeKey]);
    const local = positions.current.find((entry) => entry.key === key);
    const saved = local ?? stored.find((entry) => entry.key === key);
    let y = saved?.y ?? 0;
    let ready = false;
    const frame = requestAnimationFrame(() => {
      if (saved && restore) window.scrollTo({ top: saved.y, behavior: "instant" });
      y = window.scrollY;
      ready = true;
    });
    const remember = () => {
      if (ready) y = window.scrollY;
    };
    const save = () => {
      positions.current = reviewPositions(
        [...positions.current.filter((entry) => entry.key !== key), { key, y, at: Date.now() }],
        Date.now(),
      );
      if (!workspaceKey) return;
      try {
        const latest = reviewPositions(
          JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "[]"),
          Date.now(),
        );
        sessionStorage.setItem(
          STORAGE_KEY,
          JSON.stringify(
            reviewPositions(
              [...latest.filter((entry) => entry.key !== key), { key, y, at: Date.now() }],
              Date.now(),
            ),
          ),
        );
      } catch {
        // Keep the local position even when storage is unavailable.
      }
    };
    window.addEventListener("scroll", remember, { passive: true });
    window.addEventListener("pagehide", save);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", remember);
      window.removeEventListener("pagehide", save);
      save();
    };
  }, [workspaceKey, routeKey, restore]);
}

const LIST_KEY = "tillpool.inbox-list.v1";
export function useInboxListState(workspaceKey: string | undefined, scope: string) {
  const key = JSON.stringify([workspaceKey ?? "", scope]);
  const [contexts, setContexts] = useState(() => {
    if (workspaceKey) {
      try {
        return reviewListStates(JSON.parse(sessionStorage.getItem(LIST_KEY) ?? "[]"), Date.now());
      } catch {
        /* Browser storage is optional. */
      }
    }
    return [];
  });
  const current = contexts.find((entry) => entry.key === key);
  const search = current?.search ?? "",
    count = current?.count ?? 25;
  useEffect(() => {
    if (!workspaceKey) return;
    try {
      const now = Date.now();
      const latest = reviewListStates(JSON.parse(sessionStorage.getItem(LIST_KEY) ?? "[]"), now);
      const keys = new Set(contexts.map((entry) => entry.key));
      sessionStorage.setItem(
        LIST_KEY,
        JSON.stringify(
          reviewListStates([...latest.filter((entry) => !keys.has(entry.key)), ...contexts], now),
        ),
      );
    } catch {
      /* Local context remains usable without storage. */
    }
  }, [workspaceKey, contexts]);
  function update(value: { search: string; count: number }) {
    const now = Date.now();
    setContexts((saved) =>
      reviewListStates(
        [...saved.filter((entry) => entry.key !== key), { key, ...value, y: 0, at: now }],
        now,
      ),
    );
  }
  return {
    search,
    count,
    setSearch: (value: string) => update({ search: value.slice(0, 500), count: 25 }),
    setCount: (value: number) => update({ search, count: Math.min(10000, value) }),
    reset: (nextScope = scope) => {
      const now = Date.now();
      const keys = new Set([key, JSON.stringify([workspaceKey ?? "", nextScope])]);
      setContexts((saved) =>
        reviewListStates(
          [
            ...saved.filter((entry) => !keys.has(entry.key)),
            ...Array.from(keys, (key) => ({ key, search: "", count: 25, y: 0, at: now })),
          ],
          now,
        ),
      );
    },
  };
}

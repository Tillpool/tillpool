import { useEffect, useState } from "react";
import { today } from "./ui.js";

/** Keep date-based summaries current without resetting entered transaction dates. */
export function useToday() {
  const [date, setDate] = useState(today);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      const now = new Date();
      setDate(now.toLocaleDateString("sv-SE"));
      clearTimeout(timer);
      const midnight = new Date(now);
      // Local calendar midnight can be 23 or 25 hours away across daylight saving.
      midnight.setHours(24, 0, 0, 0);
      timer = setTimeout(refresh, Math.max(1, midnight.getTime() - now.getTime()));
    };
    const visible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    refresh();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", visible);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", visible);
    };
  }, []);
  return date;
}

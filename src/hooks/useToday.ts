import { useEffect, useState } from "react";
import { todayStr } from "../lib/types";

/** One clock subscription for day-sensitive pages, including sleep/foreground recovery. */
export function useToday() {
  const [day, setDay] = useState(todayStr);
  useEffect(() => {
    const refresh = () => setDay(todayStr());
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  return day;
}

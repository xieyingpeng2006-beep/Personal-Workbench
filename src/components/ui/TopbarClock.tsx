import { useEffect, useState } from "react";
import { fmtCn, fmtDate } from "../../lib/types";
import { useLocale } from "../../lib/locale";

const englishDate = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", weekday: "short" });

export function TopbarClock() {
  const { locale } = useLocale();
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let timer: number;
    const tick = () => {
      window.clearTimeout(timer);
      if (document.hidden) return;
      const current = new Date();
      setNow(current);
      timer = window.setTimeout(tick, 1000 - current.getMilliseconds());
    };
    tick();
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", tick);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);

  const day = fmtDate(now);
  const date = locale === "en" ? englishDate.format(now) : fmtCn(day);
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map(value => String(value).padStart(2, "0")).join(":");
  return <span className="topbar-clock" title={`${date} ${time}`}>
    <time className="today-sub" dateTime={day}>{date}</time>
    <time className="topbar-time" dateTime={`${day}T${time}`}>{time}</time>
  </span>;
}

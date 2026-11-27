import { useLocale } from "../../lib/locale";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Icon } from "../../lib/icons";
import { VIEW_TITLES, type OpenModal } from "../../lib/constants";
import { addDays, fmtCn, fmtDate, parseDate, type ScheduleDraft, type ScheduleEvent } from "../../lib/types";
import { groupBy } from "../../lib/viewIndex";
import "../../styles/timeline.css";

const DAY_MINUTES = 1440;
const HOUR_HEIGHT = 72;
const SLOT_MINUTES = 30;
const MIN_BLOCK_MINUTES = 20;
const hours = Array.from({ length: 25 }, (_, hour) => hour * 60);
const slots = Array.from({ length: DAY_MINUTES / SLOT_MINUTES }, (_, slot) => slot * SLOT_MINUTES);
const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const pad = (value: number) => String(value).padStart(2, "0");
const clock = (minutes: number) => pad(Math.floor(minutes / 60)) + ":" + pad(minutes % 60);
const nowMinutes = (now: Date) => now.getHours() * 60 + now.getMinutes();
const pixels = (minutes: number) => minutes * HOUR_HEIGHT / 60;
const shortDate = (value: string) => fmtCn(value).split(" ")[0];
const setHorizontalScroll = (target: HTMLDivElement | null, left: number) => {
  if (target && target.scrollLeft !== left) target.scrollLeft = left;
};

function minutesOf(value: string, allowDayEnd = false) {
  const match = /^(\d{1,2}):([0-5]\d)(?::[0-5]\d)?$/.exec(value?.trim() ?? "");
  if (!match) return undefined;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 24 || (allowDayEnd && hour === 24 && minute === 0)) return hour * 60 + minute;
  return undefined;
}

function eventColor(title: string) {
  let hash = 0;
  for (const letter of title) hash = Math.imul(hash, 31) + letter.codePointAt(0)!;
  return (hash >>> 0) % 5;
}

interface TimedEvent {
  event: ScheduleEvent;
  start: number;
  end: number;
  height: number;
  lane: number;
  lanes: number;
}

function layoutDay(date: string, events: ScheduleEvent[], previous: ScheduleEvent[]) {
  const allDay: ScheduleEvent[] = [];
  const untimed: ScheduleEvent[] = [];
  const timed: TimedEvent[] = [];
  const addBlock = (event: ScheduleEvent, start: number, end: number) => {
    const height = Math.min(DAY_MINUTES - start, Math.max(end - start, MIN_BLOCK_MINUTES));
    timed.push({ event, start, end, height, lane: 0, lanes: 1 });
  };
  for (const event of previous) {
    if (event.全天) continue;
    const start = minutesOf(event.开始时间), end = minutesOf(event.结束时间, true);
    if (start !== undefined && end !== undefined && end > 0 && end <= start) addBlock(event, 0, end);
  }
  for (const event of events) {
    if (event.全天) {
      allDay.push(event);
      continue;
    }
    const start = minutesOf(event.开始时间);
    if (start === undefined) {
      untimed.push(event);
      continue;
    }
    const end = minutesOf(event.结束时间, true);
    addBlock(event, start, end === undefined ? start : end <= start ? DAY_MINUTES : end);
  }
  timed.sort((a, b) => a.start - b.start || b.end - a.end);
  // Events that overlap on screen share a column group. Reuse lanes when they free up.
  let groupStart = 0;
  let groupEnd = 0;
  let laneEnds: number[] = [];
  let maxLanes = 1;
  const closeGroup = (until: number) => {
    maxLanes = Math.max(maxLanes, laneEnds.length);
    for (let i = groupStart; i < until; i++) timed[i].lanes = laneEnds.length;
    groupStart = until;
    laneEnds = [];
  };
  timed.forEach((block, index) => {
    if (block.start >= groupEnd) closeGroup(index);
    const free = laneEnds.findIndex(end => end <= block.start);
    block.lane = free < 0 ? laneEnds.length : free;
    const end = block.start + block.height;
    laneEnds[block.lane] = end;
    groupEnd = Math.max(groupEnd, end);
  });
  closeGroup(timed.length);
  return { date, allDay, untimed, timed, maxLanes };
}

function DayButton({ date, selected, today, onSelectDate }: {
  date: string; selected: string; today: string; onSelectDate: (date: string) => void;
}) {
  const d = parseDate(date);
  return <button type="button" className="timeline-date" aria-label={fmtCn(date)}
    aria-current={date === today ? "date" : undefined} aria-pressed={date === selected} onClick={() => onSelectDate(date)}>
    <span>{weekdays[d.getDay()]}</span><strong>{d.getMonth() + 1}/{pad(d.getDate())}</strong>
  </button>;
}

export const TimelineView = memo(function TimelineView({ today, selected, events, onSelectDate, openModal, onCreate }: {
  today: string; selected: string; events: ScheduleEvent[];
  onSelectDate: (date: string) => void; openModal: OpenModal; onCreate: (draft: ScheduleDraft) => void;
}) {
  const { t: ui } = useLocale();
  const [mode, setMode] = useState<"day" | "week">("day");
  const [now, setNow] = useState(() => new Date());
  const headViewport = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const periodShown = useRef("");
  const weekStart = addDays(selected, -((parseDate(selected).getDay() + 6) % 7));
  const week = useMemo(() => Array.from({ length: 7 }, (_, index) => addDays(weekStart, index)), [weekStart]);
  const eventsByDate = useMemo(() => groupBy(events, event => event.日期), [events]);
  const days = useMemo(() => (mode === "week" ? week : [selected]).map(date => layoutDay(date, eventsByDate.get(date) ?? [], eventsByDate.get(addDays(date, -1)) ?? [])),
    [mode, selected, week, eventsByDate]);
  const period = mode === "week" ? weekStart : selected;
  const dayMinWidth = Math.max(mode === "week" ? 108 : 0, ...days.map(day => day.maxLanes * 48));
  const clockPosition = nowMinutes(now);
  const nowDate = fmtDate(now);
  const periodTitle = mode === "day"
    ? fmtCn(selected)
    : shortDate(week[0]) + " – " + shortDate(week[6]);

  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = window.setInterval(tick, 30_000);
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", tick);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);

  useLayoutEffect(() => {
    const head = headViewport.current;
    const grid = viewport.current;
    if (!head || !grid) return;
    const key = mode + ":" + period;
    if (periodShown.current !== key) {
      periodShown.current = key;
      setHorizontalScroll(head, 0);
      setHorizontalScroll(grid, 0);
    }
    if (mode === "week") {
      const active = head.querySelector<HTMLElement>('.timeline-date[aria-pressed="true"]');
      const gutter = head.querySelector<HTMLElement>(".timeline-gutter");
      if (active && gutter) {
        const frame = head.getBoundingClientRect();
        const bounds = active.getBoundingClientRect();
        const left = frame.left + gutter.offsetWidth;
        const right = frame.left + head.clientWidth;
        if (bounds.left < left) head.scrollLeft += bounds.left - left;
        else if (bounds.right > right) head.scrollLeft += bounds.right - right;
        setHorizontalScroll(grid, head.scrollLeft);
      }
    }
  }, [mode, period, selected, dayMinWidth]);

  const todayJump = () => {
    if (selected !== today) onSelectDate(today);
    if (viewport.current) viewport.current.scrollTop = pixels(Math.max(0, nowMinutes(new Date()) - 60));
  };
  const shift = (direction: number) => onSelectDate(addDays(selected, direction * (mode === "week" ? 7 : 1)));
  const edit = (event: ScheduleEvent) => openModal("schedule", event.id);
  const createAt = (date: string, start: number) => onCreate({
    date, start: clock(start), end: start + SLOT_MINUTES < DAY_MINUTES ? clock(start + SLOT_MINUTES) : undefined,
  });
  const renderUntimedRow = (name: string, kind: "allDay" | "untimed") => <>
    <div className="timeline-gutter timeline-row-name">{name}</div>
    {days.map(day => <div className="timeline-strip-cell" key={day.date} data-today={day.date === today}>
      {day[kind].map(event => <button type="button" key={event.id} className="timeline-chip" data-color={eventColor(event.标题)}
        title={event.标题 + (event.地点 ? " · " + event.地点 : "")} onClick={() => edit(event)}>{event.标题}</button>)}
    </div>)}
  </>;

  return <section className="timeline-view" aria-label={VIEW_TITLES.timeline}
    style={{ "--timeline-hour": HOUR_HEIGHT + "px", "--timeline-columns": days.length,
      "--timeline-columns-width": dayMinWidth * days.length + "px" } as CSSProperties}>
    <div className="timeline-sticky">
    <header className="timeline-toolbar">
      <div className="timeline-period">
        <div className="timeline-title"><span>{selected.slice(0, 4)} 年</span><h2>{periodTitle}</h2></div>
        <div className="timeline-nav" role="group" aria-label={ui("切换日期", "Change date")}>
          <button className="icon-btn" type="button" aria-label={mode === "week" ? ui("上一周", "Previous week") : ui("前一天", "Previous day")} onClick={() => shift(-1)}><Icon name="arrow-l" size={17} /></button>
          <button className="btn btn-ghost btn-sm" type="button" onClick={todayJump}>{ui("今天", "Today")}</button>
          <button className="icon-btn" type="button" aria-label={mode === "week" ? ui("下一周", "Next week") : ui("后一天", "Next day")} onClick={() => shift(1)}><Icon name="arrow-r" size={17} /></button>
        </div>
      </div>
      <div className="timeline-actions">
        <input className="input timeline-date-input" type="date" aria-label={ui("跳转日期", "Go to date")} value={selected}
          onChange={e => { if (e.target.value) onSelectDate(e.target.value); }} />
        <div className="seg" role="group" aria-label={ui("时间安排视图", "Schedule view")}>
          <button type="button" className={mode === "day" ? "on" : ""} aria-pressed={mode === "day"} onClick={() => setMode("day")}>{ui("日", "Day")}</button>
          <button type="button" className={mode === "week" ? "on" : ""} aria-pressed={mode === "week"} onClick={() => setMode("week")}>{ui("周", "Week")}</button>
        </div>
        <button className="btn btn-primary btn-sm" type="button" onClick={() => onCreate({ date: selected })}>
          <Icon name="plus" size={16} />{ui("新建日程", "New event")}
        </button>
      </div>
    </header>
    {mode === "day" && <nav className="timeline-week-strip" aria-label={ui("本周日期", "Dates this week")}>
      {week.map(date => <DayButton key={date} date={date} selected={selected} today={today} onSelectDate={onSelectDate} />)}
    </nav>}
    <div className="timeline-head-viewport" ref={headViewport}
      onScroll={e => setHorizontalScroll(viewport.current, e.currentTarget.scrollLeft)}>
        <div className="timeline-grid timeline-header">
          {mode === "week" && <>
            <div className="timeline-gutter timeline-row-name">{ui("日期", "Date")}</div>
            {days.map(day => <div className="timeline-week-head" key={day.date}>
              <DayButton date={day.date} selected={selected} today={today} onSelectDate={onSelectDate} />
            </div>)}
          </>}
          {renderUntimedRow("全天", "allDay")}
          {days.some(day => day.untimed.length > 0) && renderUntimedRow("未定时间", "untimed")}
        </div>
    </div>
    </div>
    <div className="timeline-scroll" ref={viewport} role="region" aria-label={ui("24 小时时间轴", "24-hour timeline")} tabIndex={0}
      onScroll={e => setHorizontalScroll(headViewport.current, e.currentTarget.scrollLeft)}>
      <div className="timeline-grid" data-mode={mode}>
        <div className="timeline-body">
          <div className="timeline-gutter timeline-hours" aria-hidden="true">
            {hours.map(minute => <span key={minute} style={{ top: pixels(minute) }}>{clock(minute)}</span>)}
          </div>
          {days.map(day => <div className="timeline-day" key={day.date} data-today={day.date === today} aria-label={fmtCn(day.date)}>
            <div className="timeline-slots">
              {slots.map(start => <button key={start} className="timeline-slot" type="button" tabIndex={-1}
                aria-label={fmtCn(day.date) + " " + clock(start) + " 新建日程"} onClick={() => createAt(day.date, start)} />)}
            </div>
            {day.timed.map(({ event, start, end, height, lane, lanes }) => {
              const time = end > start ? clock(start) + " – " + clock(end) : clock(start);
              const label = [event.标题, time, event.地点].filter(Boolean).join(" · ");
              return <button type="button" className="timeline-event" key={event.id} title={label} aria-label={label}
                data-color={eventColor(event.标题)} data-short={height < 29} style={{
                  top: pixels(start), height: pixels(height),
                  left: "calc(" + (lane / lanes * 100) + "% + 2px)", width: "calc(" + (100 / lanes) + "% - 4px)",
                }} onClick={() => edit(event)}>
                <strong>{event.标题}</strong><span className="timeline-event-time">{time}</span>
                {event.地点 && height >= 55 && <span className="timeline-event-location">{event.地点}</span>}
              </button>;
            })}
            {day.date === nowDate && <div className="timeline-now" style={{ top: pixels(clockPosition) }} aria-hidden="true">
              <span>{clock(clockPosition)}</span>
            </div>}
          </div>)}
        </div>
      </div>
    </div>
  </section>;
});

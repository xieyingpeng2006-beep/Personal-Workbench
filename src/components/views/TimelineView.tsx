import { useLocale } from "../../lib/locale";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Icon } from "../../lib/icons";
import { VIEW_TITLES, type OpenModal } from "../../lib/constants";
import { addDays, fmtCn, fmtDate, parseDate, type ScheduleDraft, type ScheduleEvent, type TodoDraft, type TodoItem } from "../../lib/types";
import { groupBy } from "../../lib/viewIndex";
import { resolveTodoTimeWindow, todoLocation, toScheduleDraftFromTodo, toTodoDraftFromSchedule } from "../../lib/todoTiming";
import { RecordDetailModal } from "../RecordDetailModal";
import "../../styles/timeline.css";

const DAY_MINUTES = 1440;
const HOUR_HEIGHT = 72;
const SLOT_MINUTES = 30;
const MIN_BLOCK_MINUTES = 22;
const ISOLATED_MIN_BLOCK_MINUTES = 34;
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

function minutesOf(value?: string, allowDayEnd = false) {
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

export type TimelineEntryItem =
  | { kind: "schedule"; id: string; title: string; location: string; schedule: ScheduleEvent }
  | { kind: "todo"; id: string; title: string; location: string; completed: boolean; todo: TodoItem };

interface TimedBlock {
  item: TimelineEntryItem;
  start: number;
  end: number;
  height: number;
  lane: number;
  lanes: number;
}

function layoutDay(
  date: string,
  events: ScheduleEvent[],
  previousEvents: ScheduleEvent[],
  todos: TodoItem[],
  previousTodos: TodoItem[],
  showTodos: boolean,
) {
  const allDay: TimelineEntryItem[] = [];
  const untimed: TimelineEntryItem[] = [];
  const timed: TimedBlock[] = [];

  const addBlock = (item: TimelineEntryItem, start: number, end: number) => {
    const rawHeight = Math.max(end - start, MIN_BLOCK_MINUTES);
    const height = Math.min(DAY_MINUTES - start, rawHeight);
    timed.push({ item, start, end, height, lane: 0, lanes: 1 });
  };

  for (const event of previousEvents) {
    if (event.全天) continue;
    const start = minutesOf(event.开始时间), end = minutesOf(event.结束时间, true);
    if (start !== undefined && end !== undefined && end > 0 && end <= start) {
      addBlock({ kind: "schedule", id: event.id, title: event.标题, location: event.地点, schedule: event }, 0, end);
    }
  }
  for (const event of events) {
    const wrapped: TimelineEntryItem = { kind: "schedule", id: event.id, title: event.标题, location: event.地点, schedule: event };
    if (event.全天) {
      allDay.push(wrapped);
      continue;
    }
    const start = minutesOf(event.开始时间);
    if (start === undefined) {
      untimed.push(wrapped);
      continue;
    }
    const end = minutesOf(event.结束时间, true);
    addBlock(wrapped, start, end === undefined ? start : end <= start ? DAY_MINUTES : end);
  }

  if (showTodos) {
    // 使用统一的 resolveTodoTimeWindow：开始段落在 startDate，跨午夜续段落在 endDate（兼容 start/end 两种锚点）。
    const seenIds = new Set<string>();
    const allCandidates = [...previousTodos, ...todos];
    for (const todo of allCandidates) {
      if (todo.状态 === "已取消" || !todo.截止日期 || seenIds.has(todo.id)) continue;
      seenIds.add(todo.id);
      const win = resolveTodoTimeWindow(todo.截止日期, todo.timing);
      const wrapped: TimelineEntryItem = {
        kind: "todo",
        id: todo.id,
        title: todo.标题,
        location: todoLocation(todo),
        completed: todo.状态 === "已完成",
        todo,
      };
      const start = minutesOf(win.startTime);
      const end = minutesOf(win.endTime, true);
      if (win.overnight && win.endDate === date && end !== undefined && end > 0) {
        addBlock(wrapped, 0, end);
      }
      if (win.startDate === date) {
        if (start === undefined && end === undefined) {
          allDay.push(wrapped);
        } else if (start !== undefined && end !== undefined) {
          addBlock(wrapped, start, win.overnight ? DAY_MINUTES : end);
        } else if (start !== undefined) {
          addBlock(wrapped, start, Math.min(DAY_MINUTES, start + 30));
        } else if (end !== undefined) {
          const pointStart = Math.max(0, end >= DAY_MINUTES ? DAY_MINUTES - 30 : end);
          addBlock(wrapped, pointStart, Math.min(DAY_MINUTES, pointStart + 30));
        }
      }
    }
  }

  timed.sort((a, b) => a.start - b.start || b.end - a.end);

  // 孤立短事项最小可读高度保护（避免文字裁切且不与后续事项碰撞）
  for (let i = 0; i < timed.length; i++) {
    const cur = timed[i];
    if (cur.height >= ISOLATED_MIN_BLOCK_MINUTES) continue;
    const nextStart = timed.slice(i + 1).find(b => b.start > cur.start)?.start ?? DAY_MINUTES;
    const maxSafe = Math.min(DAY_MINUTES - cur.start, Math.max(cur.height, nextStart - cur.start - 2));
    cur.height = Math.min(ISOLATED_MIN_BLOCK_MINUTES, maxSafe);
  }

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

function DayButton({ date, selected, today, hasEvents, hasTodos, onSelectDate }: {
  date: string; selected: string; today: string; hasEvents?: boolean; hasTodos?: boolean; onSelectDate: (date: string) => void;
}) {
  const d = parseDate(date);
  return <button type="button" className="timeline-date" aria-label={fmtCn(date)}
    aria-current={date === today ? "date" : undefined} aria-pressed={date === selected} onClick={() => onSelectDate(date)}>
    <span>{weekdays[d.getDay()]}</span><strong>{d.getMonth() + 1}/{pad(d.getDate())}</strong>
    {(hasEvents || hasTodos) && (
      <span className="timeline-date-dots" aria-hidden="true">
        {hasEvents && <i className="dot-schedule" />}
        {hasTodos && <i className="dot-todo" />}
      </span>
    )}
  </button>;
}

export const TimelineView = memo(function TimelineView({
  today,
  selected,
  events,
  todos = [],
  onSelectDate,
  openModal,
  onCreate,
  onCreateTodo,
  toggleTodo,
  removeRecord,
  onOpenCalendar,
  showToast,
}: {
  today: string;
  selected: string;
  events: ScheduleEvent[];
  todos?: TodoItem[];
  onSelectDate: (date: string) => void;
  openModal: OpenModal;
  onCreate: (draft: ScheduleDraft) => void;
  onCreateTodo?: (draft: TodoDraft) => void;
  toggleTodo?: (id: string) => void;
  removeRecord?: (kind: "schedule" | "todo", id: string) => void;
  onOpenCalendar?: (date: string) => void;
  showToast?: (m: string) => void;
}) {
  const { t: ui } = useLocale();
  const [mode, setMode] = useState<"day" | "week">("day");
  const [showTodos, setShowTodos] = useState(true);
  const [detailTarget, setDetailTarget] = useState<{ kind: "schedule" | "todo"; id: string } | null>(null);
  const [now, setNow] = useState(() => new Date());
  const headViewport = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const periodShown = useRef("");
  const weekStart = addDays(selected, -((parseDate(selected).getDay() + 6) % 7));
  const week = useMemo(() => Array.from({ length: 7 }, (_, index) => addDays(weekStart, index)), [weekStart]);
  const eventsByDate = useMemo(() => groupBy(events, event => event.日期), [events]);
  const todosByDate = useMemo(() => {
    const map = new Map<string, TodoItem[]>();
    const add = (day: string, item: TodoItem) => {
      if (!day) return;
      const list = map.get(day) ?? [];
      if (!list.some((x) => x.id === item.id)) list.push(item);
      map.set(day, list);
    };
    for (const t of todos) {
      if (!t.截止日期 || t.状态 === "已取消") continue;
      const win = resolveTodoTimeWindow(t.截止日期, t.timing);
      add(win.startDate, t);
      if (win.overnight && win.endDate !== win.startDate && (minutesOf(win.endTime, true) ?? 0) > 0) add(win.endDate, t);
    }
    return map;
  }, [todos]);
  const days = useMemo(
    () =>
      (mode === "week" ? week : [selected]).map(date =>
        layoutDay(
          date,
          eventsByDate.get(date) ?? [],
          eventsByDate.get(addDays(date, -1)) ?? [],
          todosByDate.get(date) ?? [],
          todosByDate.get(addDays(date, -1)) ?? [],
          showTodos,
        ),
      ),
    [mode, selected, week, eventsByDate, todosByDate, showTodos],
  );
  const period = mode === "week" ? weekStart : selected;
  const dayMinWidth = Math.max(mode === "week" ? 114 : 0, ...days.map(day => day.maxLanes * 52));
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
  const inspectEntry = (entry: TimelineEntryItem) => {
    if (removeRecord) setDetailTarget({ kind: entry.kind, id: entry.id });
    else openModal(entry.kind, entry.id);
  };
  const createAt = (date: string, start: number) => onCreate({
    date, start: clock(start), end: start + SLOT_MINUTES < DAY_MINUTES ? clock(start + SLOT_MINUTES) : undefined,
  });

  const renderUntimedRow = (name: string, kind: "allDay" | "untimed") => <>
    <div className="timeline-gutter timeline-row-name">{name}</div>
    {days.map(day => <div className="timeline-strip-cell" key={day.date} data-today={day.date === today}>
      {day[kind].map(entry => {
        const isTodo = entry.kind === "todo";
        const isCompleted = entry.kind === "todo" && entry.completed;
        const badge = isTodo ? (isCompleted ? ui("已完成", "Done") : ui("待办", "Task")) : null;
        return (
          <div
            key={`${entry.kind}-${entry.id}`}
            className={"timeline-chip" + (isTodo ? " is-todo" : "") + (isCompleted ? " is-completed" : "")}
            data-color={eventColor(entry.title)}
            title={[entry.title, entry.location, badge].filter(Boolean).join(" · ")}
            role="button"
            tabIndex={0}
            onClick={() => inspectEntry(entry)}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); inspectEntry(entry); } }}
          >
            {isTodo && toggleTodo && (
              <button
                type="button"
                className={"timeline-todo-check" + (isCompleted ? " done" : "")}
                aria-label={isCompleted ? `标为未完成：${entry.title}` : `完成待办：${entry.title}`}
                onClick={(e) => { e.stopPropagation(); toggleTodo(entry.id); }}
              >
                <Icon name="check" size={10} />
              </button>
            )}
            <span className="timeline-chip-title">{entry.title}</span>
            {badge && <span className={"timeline-badge" + (isCompleted ? " done" : "")}>{badge}</span>}
          </div>
        );
      })}
    </div>)}
  </>;

  const activeSchedule = detailTarget?.kind === "schedule" ? events.find(e => e.id === detailTarget.id) : undefined;
  const activeTodo = detailTarget?.kind === "todo" ? todos.find(t => t.id === detailTarget.id) : undefined;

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
        {onOpenCalendar && (
          <button className="btn btn-soft btn-sm" type="button" onClick={() => onOpenCalendar(selected)} title={ui("返回日历对应日期", "Back to calendar")}>
            <Icon name="cal" size={15} />{ui("日历", "Calendar")}
          </button>
        )}
        <button
          className={"btn btn-sm " + (showTodos ? "btn-soft" : "btn-ghost")}
          type="button"
          aria-pressed={showTodos}
          onClick={() => setShowTodos(v => !v)}
          title={showTodos ? ui("隐藏 24h 表中的待办", "Hide tasks on timeline") : ui("在 24h 表中显示待办", "Show tasks on timeline")}
        >
          <Icon name="check" size={14} />{showTodos ? ui("显示待办", "Tasks on") : ui("隐藏待办", "Tasks off")}
        </button>
        <input className="input timeline-date-input" type="date" aria-label={ui("跳转日期", "Go to date")} value={selected}
          onChange={e => { if (e.target.value) onSelectDate(e.target.value); }} />
        <div className="seg" role="group" aria-label={ui("时间安排视图", "Schedule view")}>
          <button type="button" className={mode === "day" ? "on" : ""} aria-pressed={mode === "day"} onClick={() => setMode("day")}>{ui("日", "Day")}</button>
          <button type="button" className={mode === "week" ? "on" : ""} aria-pressed={mode === "week"} onClick={() => setMode("week")}>{ui("周", "Week")}</button>
        </div>
        {onCreateTodo && (
          <button className="btn btn-soft btn-sm" type="button" onClick={() => onCreateTodo({ date: selected })}>
            <Icon name="plus" size={15} />{ui("待办", "Task")}
          </button>
        )}
        <button className="btn btn-primary btn-sm" type="button" onClick={() => onCreate({ date: selected })}>
          <Icon name="plus" size={16} />{ui("新建日程", "New event")}
        </button>
      </div>
    </header>
    {mode === "day" && <nav className="timeline-week-strip" aria-label={ui("本周日期", "Dates this week")}>
      {week.map(date => (
        <DayButton
          key={date}
          date={date}
          selected={selected}
          today={today}
          hasEvents={(eventsByDate.get(date)?.length ?? 0) > 0}
          hasTodos={showTodos && (todosByDate.get(date)?.length ?? 0) > 0}
          onSelectDate={onSelectDate}
        />
      ))}
    </nav>}
    <div className="timeline-head-viewport" ref={headViewport}
      onScroll={e => setHorizontalScroll(viewport.current, e.currentTarget.scrollLeft)}>
        <div className="timeline-grid timeline-header">
          {mode === "week" && <>
            <div className="timeline-gutter timeline-row-name">{ui("日期", "Date")}</div>
            {days.map(day => <div className="timeline-week-head" key={day.date}>
              <DayButton
                date={day.date}
                selected={selected}
                today={today}
                hasEvents={(eventsByDate.get(day.date)?.length ?? 0) > 0}
                hasTodos={showTodos && (todosByDate.get(day.date)?.length ?? 0) > 0}
                onSelectDate={onSelectDate}
              />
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
            {day.timed.map(({ item, start, end, height, lane, lanes }) => {
              const isTodo = item.kind === "todo";
              const isCompleted = item.kind === "todo" && item.completed;
              const badge = isTodo ? (isCompleted ? ui("已完成", "Done") : ui("待办", "Task")) : null;
              const time = end > start ? clock(start) + " – " + clock(end) : clock(start);
              const label = [item.title, badge, time, item.location].filter(Boolean).join(" · ");
              return (
                <div
                  role="button"
                  tabIndex={0}
                  className={"timeline-event" + (isTodo ? " is-todo" : "") + (isCompleted ? " is-completed" : "")}
                  key={`${item.kind}-${item.id}-${start}`}
                  title={label}
                  aria-label={label}
                  data-color={eventColor(item.title)}
                  data-short={height < 29}
                  style={{
                    top: pixels(start),
                    height: pixels(height),
                    left: "calc(" + (lane / lanes * 100) + "% + 2px)",
                    width: "calc(" + (100 / lanes) + "% - 4px)",
                  }}
                  onClick={() => inspectEntry(item)}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); inspectEntry(item); } }}
                >
                  <div className="timeline-event-head">
                    {isTodo && toggleTodo && (
                      <button
                        type="button"
                        className={"timeline-todo-check" + (isCompleted ? " done" : "")}
                        aria-label={isCompleted ? `标为未完成：${item.title}` : `完成待办：${item.title}`}
                        onClick={(e) => { e.stopPropagation(); toggleTodo(item.id); }}
                      >
                        <Icon name="check" size={10} />
                      </button>
                    )}
                    <strong>{item.title}</strong>
                    {badge && <span className={"timeline-badge" + (isCompleted ? " done" : "")}>{badge}</span>}
                  </div>
                  <span className="timeline-event-time">{time}</span>
                  {item.location && height >= 48 && <span className="timeline-event-location"><Icon name="map-pin" size={11} /> {item.location}</span>}
                </div>
              );
            })}
            {day.date === nowDate && <div className="timeline-now" style={{ top: pixels(clockPosition) }} aria-hidden="true">
              <span>{clock(clockPosition)}</span>
            </div>}
          </div>)}
        </div>
      </div>
    </div>

    {detailTarget && (activeSchedule || activeTodo) && (
      <RecordDetailModal
        kind={detailTarget.kind}
        schedule={activeSchedule}
        todo={activeTodo}
        subtasks={activeTodo ? todos.filter(t => t.parent_id === activeTodo.id) : []}
        onEdit={() => openModal(detailTarget.kind, detailTarget.id)}
        onDelete={() => removeRecord?.(detailTarget.kind, detailTarget.id)}
        onToggleTodo={activeTodo && toggleTodo ? () => toggleTodo(activeTodo.id) : undefined}
        onOpenCalendar={onOpenCalendar}
        onConvert={
          activeSchedule && onCreateTodo
            ? () => onCreateTodo(toTodoDraftFromSchedule(activeSchedule))
            : activeTodo
              ? () => onCreate(toScheduleDraftFromTodo(activeTodo))
              : undefined
        }
        onNotify={showToast}
        onClose={() => setDetailTarget(null)}
      />
    )}
  </section>;
});

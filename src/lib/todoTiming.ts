import { addDays, fmtDate, parseDate, todayStr, type AppState, type ScheduleDraft, type ScheduleEvent, type TodoDraft, type TodoItem } from "./types";
import { normalizeDate, validTime } from "./validation";

export const repeats = ["不重复", "每天", "工作日", "每周", "每月", "每年"] as const;
export const TODO_LOCATION_LIMIT = 100;
export const TODO_DURATION_PRESETS = [
  { minutes: 30, label: "30分钟" },
  { minutes: 60, label: "1小时" },
  { minutes: 90, label: "1.5小时" },
  { minutes: 120, label: "2小时" },
  { minutes: 180, label: "3小时" },
] as const;

export type Timing = {
  time: string;
  start?: string;
  remindAtStart?: boolean;
  /** 跨午夜待办的日期锚点：默认 "start"（开始日在截止日期，结束落在次日，与 24h 时间轴和日程一致）；"end" 仅用于显式兼容旧数据。 */
  overnightAnchor?: "start" | "end";
  advance: number | null;
  repeat: (typeof repeats)[number];
  anchor?: number;
  previous?: string;
  location?: string;
};

export interface TodoTimeWindow {
  hasWindow: boolean;
  overnight: boolean;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  reminderDate: string;
  reminderTime: string;
  reminderStamp: string;
}

/** 全天待办没有时分时，只在 09:00 支持“当天 / 提前 1 天 / 提前 1 周”三档日期提醒。 */
export const TODO_ALL_DAY_REMINDER_HOUR = "09:00";
export const ALL_DAY_REMINDER_ADVANCES = [0, 1440, 10080] as const;

export function isAllDayReminderAdvance(advance: unknown): advance is (typeof ALL_DAY_REMINDER_ADVANCES)[number] {
  return advance === 0 || advance === 1440 || advance === 10080;
}

/** 统一待办提醒基准时刻：有钟点时沿用起止/截止时间；全天日期提醒固定落在当天 09:00。 */
export function todoReminderStamp(dueDate: string, timing?: Timing): string {
  const window = resolveTodoTimeWindow(dueDate, timing);
  if (window.reminderStamp) return window.reminderStamp;
  if (!dueDate || !timing || timing.start || timing.time || timing.advance === null || timing.advance === undefined) return "";
  if (!isAllDayReminderAdvance(timing.advance)) return "";
  return `${normalizeDate(dueDate)}T${TODO_ALL_DAY_REMINDER_HOUR}`;
}

/**
 * 统一的待办起止日期与提醒基准计算函数（供 24h 时间轴、提醒器、日程互转和标签共用）。
 * - 默认（overnightAnchor 未设或为 "start"）：todo.截止日期 为开始日期；若为跨午夜时间段（start >= time），结束落于次日（截止日期 + 1）。
 * - 显式旧数据兼容（overnightAnchor === "end"）：todo.截止日期 为结束日期；跨午夜开始落于前日（截止日期 - 1）。
 */
export function resolveTodoTimeWindow(dueDate: string, t?: Timing): TodoTimeWindow {
  const baseDate = dueDate ? normalizeDate(dueDate) : "";
  const start = t?.start || "";
  const end = t?.time || "";
  if (!baseDate) {
    return {
      hasWindow: false,
      overnight: false,
      startDate: "",
      startTime: start,
      endDate: "",
      endTime: end,
      reminderDate: "",
      reminderTime: "",
      reminderStamp: "",
    };
  }
  const hasRange = !!(start && end);
  const overnight = hasRange && start >= end;
  const legacyEndAnchor = overnight && t?.overnightAnchor === "end";
  const startDate = legacyEndAnchor ? addDays(baseDate, -1) : baseDate;
  const endDate = overnight && !legacyEndAnchor ? addDays(baseDate, 1) : baseDate;

  let reminderDate = "";
  let reminderTime = "";
  if (hasRange) {
    if (t?.remindAtStart) {
      reminderDate = startDate;
      reminderTime = start;
    } else {
      reminderDate = endDate;
      reminderTime = end;
    }
  } else if (start) {
    reminderDate = startDate;
    reminderTime = start;
  } else if (end) {
    reminderDate = endDate;
    reminderTime = end;
  }

  return {
    hasWindow: !!(start || end),
    overnight,
    startDate,
    startTime: start,
    endDate,
    endTime: end,
    reminderDate,
    reminderTime,
    reminderStamp: reminderDate && reminderTime ? `${reminderDate}T${reminderTime}` : "",
  };
}

export type TodoTimeMode = "all_day" | "point" | "range";

export function cleanTodoLocation(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, TODO_LOCATION_LIMIT) : "";
}

export function todoLocation(item?: Pick<TodoItem, "timing"> | null): string {
  return cleanTodoLocation(item?.timing?.location);
}

export function parseClockMinutes(value?: string, allowDayEnd = false): number | null {
  if (!value) return null;
  const match = /^(\d{1,2}):([0-5]\d)(?::[0-5]\d)?$/.exec(value.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 24 || (allowDayEnd && hour === 24 && minute === 0)) return hour * 60 + minute;
  return null;
}

export function todoTimeMode(t?: Timing): TodoTimeMode {
  if (!t || (!t.start && !t.time)) return "all_day";
  if (t.start && t.time) return "range";
  return "point";
}

export function todoDurationMinutes(t?: Timing): number | null {
  if (!t?.start || !t.time) return null;
  const start = parseClockMinutes(t.start);
  const end = parseClockMinutes(t.time, true);
  if (start === null || end === null) return null;
  const diff = end > start ? end - start : 1440 - start + end;
  return diff > 0 ? diff : null;
}

export function formatTodoDuration(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return "";
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hours > 0 && mins > 0) return `${hours} 小时 ${mins} 分钟`;
  if (hours > 0) return `${hours} 小时`;
  return `${mins} 分钟`;
}

export function todoEndTimeForDuration(startClock: string, durationMinutes: number): string {
  const startMin = parseClockMinutes(startClock);
  if (startMin === null) return "";
  const clamped = Math.max(5, Math.min(1440, Math.round(durationMinutes)));
  const total = (startMin + clamped) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export function toScheduleDraftFromTodo(todo: TodoItem): ScheduleDraft {
  const t = todo.timing;
  const hasStart = !!t?.start;
  const hasTime = !!t?.time;
  const start = hasStart ? t!.start : hasTime ? t!.time : "";
  const end = hasStart && hasTime ? t!.time : "";
  const resolved = todo.截止日期 ? resolveTodoTimeWindow(todo.截止日期, t) : null;
  return {
    date: resolved?.startDate || todo.截止日期 || todayStr(),
    start,
    end,
    allDay: !start && !end,
    title: todo.标题,
    location: todoLocation(todo),
    note: todo.备注,
    attachments: todo.attachments,
  };
}

export function toTodoDraftFromSchedule(event: ScheduleEvent): TodoDraft {
  const allDay = event.全天 || (!event.开始时间 && !event.结束时间);
  const start = allDay ? "" : event.结束时间 ? event.开始时间 : "";
  const dueTime = allDay ? "" : event.结束时间 || event.开始时间 || "";
  return {
    date: event.日期 || todayStr(),
    start,
    dueTime,
    title: event.标题,
    location: cleanTodoLocation(event.地点),
    note: event.备注,
    priority: "P2",
    attachments: event.attachments,
  };
}

export function timing(value: unknown, due: string): Timing | undefined {
  if (value == null || value === "") return;
  const raw = typeof value === "string" ? (JSON.parse(value) as Timing) : (value as Timing);
  if (!raw || typeof raw !== "object") throw Error("请检查待办日期、时间和重复规则");
  const loc = raw.location === undefined ? undefined : cleanTodoLocation(raw.location);
  if (raw.location !== undefined && typeof raw.location !== "string") {
    throw Error("请检查待办地点格式");
  }
  const hasScheduleFields = !!(
    raw.time ||
    raw.start ||
    raw.remindAtStart ||
    raw.advance !== null ||
    (raw.repeat && raw.repeat !== "不重复") ||
    raw.anchor !== undefined ||
    raw.previous !== undefined
  );
  if (!hasScheduleFields) {
    if (!loc) return undefined;
    return { time: "", advance: null, repeat: "不重复", location: loc };
  }
  if (
    !due ||
    typeof raw.time !== "string" ||
    (raw.time && !validTime(raw.time)) ||
    (raw.start !== undefined && (typeof raw.start !== "string" || !validTime(raw.start))) ||
    (raw.remindAtStart !== undefined && typeof raw.remindAtStart !== "boolean") ||
    (raw.overnightAnchor !== undefined && raw.overnightAnchor !== "start" && raw.overnightAnchor !== "end") ||
    (raw.remindAtStart && !raw.start) ||
    !repeats.includes(raw.repeat) ||
    (raw.advance !== null &&
      (!Number.isInteger(raw.advance) ||
        raw.advance < 0 ||
        raw.advance > 10080 ||
        (!(raw.remindAtStart ? raw.start : raw.time) &&
          !(!raw.start && !raw.time && isAllDayReminderAdvance(raw.advance))))) ||
    (raw.anchor !== undefined && (!Number.isInteger(raw.anchor) || raw.anchor < 1 || raw.anchor > 31)) ||
    (raw.previous !== undefined && typeof raw.previous !== "string")
  ) {
    throw Error("请检查待办日期、时间和重复规则");
  }
  return loc ? { ...raw, location: loc } : { ...raw, location: undefined };
}

export function timingLabel(t?: Timing) {
  if (!t) return "";
  if (!t.start && !t.time && t.advance !== null && isAllDayReminderAdvance(t.advance)) {
    const reminder = t.advance === 0
      ? "当天 09:00 提醒"
      : t.advance === 1440
        ? "提前 1 天 09:00 提醒"
        : "提前 1 周 09:00 提醒";
    return ["全天", reminder, t.repeat === "不重复" ? "" : t.repeat].filter(Boolean).join(" · ");
  }
  const duration = todoDurationMinutes(t);
  const overnight = !!(t.start && t.time && t.start >= t.time);
  const rangeText = t.start
    ? t.time
      ? overnight
        ? t.overnightAnchor === "end"
          ? `前日 ${t.start}–${t.time}`
          : `${t.start}–次日 ${t.time}`
        : `${t.start}–${t.time}`
      : `${t.start} 开始`
    : t.time;
  return [
    rangeText,
    duration ? formatTodoDuration(duration) : "",
    t.advance !== null && t.start && t.time ? (t.remindAtStart ? "按开始" : "按截止") : "",
    t.advance === null ? "" : t.advance ? "提前" + t.advance + "分钟" : "到点提醒",
    t.repeat === "不重复" ? "" : t.repeat,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function nextDue(due: string, rule: Timing, today: string) {
  const d = parseDate(normalizeDate(due)),
    day = rule.anchor ?? d.getDate();
  if (rule.repeat === "不重复") return "";
  do {
    if (rule.repeat === "每月" || rule.repeat === "每年") {
      d.setDate(1);
      d.setMonth(d.getMonth() + (rule.repeat === "每月" ? 1 : 12));
      d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
    } else {
      d.setDate(d.getDate() + (rule.repeat === "每周" ? 7 : 1));
      while (rule.repeat === "工作日" && [0, 6].includes(d.getDay())) d.setDate(d.getDate() + 1);
    }
    if (d.getFullYear() > 9999) throw Error("下次重复日期超出范围");
  } while (fmtDate(d) < today);
  return fmtDate(d);
}

export function recurringSuccessor(
  before: TodoItem,
  item: TodoItem,
  all: TodoItem[],
  today = todayStr(),
): TodoItem | undefined {
  const t = item.timing;
  if (
    !t ||
    !item.截止日期 ||
    t.repeat === "不重复" ||
    before.状态 === "已完成" ||
    item.状态 !== "已完成" ||
    all.some((x) => x.timing?.previous === item.id)
  )
    return;
  return {
    ...item,
    id: crypto.randomUUID(),
    状态: "待办",
    focus: false,
    截止日期: nextDue(item.截止日期, t, today),
    timing: { ...t, previous: item.id, anchor: t.anchor ?? parseDate(item.截止日期).getDate() },
  };
}

export function changeTodo(s: AppState, item: TodoItem) {
  const cur = s.todo.find((t) => t.id === item.id);
  if (!cur) throw Error("待办不存在");
  const successor = recurringSuccessor(cur, item, s.todo);
  const todo = s.todo.map((t) => (t.id === item.id ? item : t));
  if (successor) todo.unshift(successor);
  return { next: { ...s, todo }, successor };
}

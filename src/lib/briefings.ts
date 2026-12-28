import { useEffect, useState } from "react";
import Database from "@tauri-apps/plugin-sql";
import { addDays, fmtCn, money, todayStr, type AppState, type ScheduleEvent, type TodoItem } from "./types";
import { memoryContentHash } from "./agentPermissions";
import { validTime } from "./validation";

export type BriefPeriod = "morning" | "evening";
export type BriefSource = "manual" | "scheduled" | "task_manual";
export type BriefDateRange = "all" | "today" | "last7" | "month" | "custom";

export interface BriefPreferences {
  morningTime: string;
  eveningTime: string;
  autoMorning: boolean;
  autoEvening: boolean;
  includeSchedule: boolean;
  includeTodo: boolean;
  includeFinance: boolean;
  includeApprovals: boolean;
}

export interface BriefRelatedSchedule {
  id: string;
  title: string;
  time: string;
}

export interface BriefRelatedTodo {
  id: string;
  title: string;
  due: string;
  overdue?: boolean;
}

export interface BriefRelatedApproval {
  id: string;
  title: string;
}

export interface BriefRelatedRef {
  scheduleDay: string;
  schedules: BriefRelatedSchedule[];
  todos: BriefRelatedTodo[];
  approvals: BriefRelatedApproval[];
}

export interface BriefReport {
  id: string;
  day: string;
  period: BriefPeriod;
  title: string;
  content: string;
  source: BriefSource;
  related: BriefRelatedRef;
  contentHash: string;
  createdAt: number;
}

export const BRIEF_PERIOD_LABELS: Record<BriefPeriod, string> = {
  morning: "早间简报",
  evening: "晚间简报",
};

export const BRIEF_SOURCE_LABELS: Record<BriefSource, string> = {
  manual: "手动生成",
  scheduled: "定时归档",
  task_manual: "任务手动运行",
};

const PREFS_STORAGE_KEY = "wb_brief_preferences_v1";
const PREFS_META_KEY = "brief_preferences";
export const BRIEFINGS_CHANGED_EVENT = "wb-briefings-changed";

export const DEFAULT_BRIEF_PREFERENCES: BriefPreferences = {
  morningTime: "08:30",
  eveningTime: "21:00",
  autoMorning: false,
  autoEvening: false,
  includeSchedule: true,
  includeTodo: true,
  includeFinance: true,
  includeApprovals: true,
};

export function parseBriefPreferences(raw: unknown): BriefPreferences {
  if (!raw) return { ...DEFAULT_BRIEF_PREFERENCES };
  try {
    const obj = (typeof raw === "string" ? JSON.parse(raw) : raw) as Record<string, unknown>;
    if (!obj || typeof obj !== "object") return { ...DEFAULT_BRIEF_PREFERENCES };
    return {
      morningTime: typeof obj.morningTime === "string" && validTime(obj.morningTime) ? obj.morningTime : DEFAULT_BRIEF_PREFERENCES.morningTime,
      eveningTime: typeof obj.eveningTime === "string" && validTime(obj.eveningTime) ? obj.eveningTime : DEFAULT_BRIEF_PREFERENCES.eveningTime,
      autoMorning: !!obj.autoMorning,
      autoEvening: !!obj.autoEvening,
      includeSchedule: obj.includeSchedule !== false,
      includeTodo: obj.includeTodo !== false,
      includeFinance: obj.includeFinance !== false,
      includeApprovals: obj.includeApprovals !== false,
    };
  } catch {
    return { ...DEFAULT_BRIEF_PREFERENCES };
  }
}

export function readStoredBriefPreferences(): BriefPreferences {
  try {
    return parseBriefPreferences(localStorage.getItem(PREFS_STORAGE_KEY));
  } catch {
    return { ...DEFAULT_BRIEF_PREFERENCES };
  }
}

export async function loadBriefPreferences(): Promise<BriefPreferences> {
  try {
    const db = Database.get("sqlite:workbench.db");
    const rows = await db.select<{ value: string }[]>("SELECT value FROM meta WHERE key=$1", [PREFS_META_KEY]);
    if (rows?.[0]?.value) {
      const parsed = parseBriefPreferences(rows[0].value);
      try { localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(parsed)); } catch { /* ignore */ }
      return parsed;
    }
  } catch {
    /* ignore when db unavailable in isolated test */
  }
  return readStoredBriefPreferences();
}

export async function saveBriefPreferences(next: BriefPreferences): Promise<BriefPreferences> {
  const normalized = parseBriefPreferences(next);
  const serialized = JSON.stringify(normalized);
  try {
    const db = Database.get("sqlite:workbench.db");
    if (db && typeof db.execute === "function") {
      await db.execute(
        "INSERT INTO meta(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=$2",
        [PREFS_META_KEY, serialized],
      );
    }
  } catch {
    /* ignore in unit tests */
  }
  try { localStorage.setItem(PREFS_STORAGE_KEY, serialized); } catch { /* ignore */ }
  notifyBriefingsChanged();
  return normalized;
}

export function notifyBriefingsChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(BRIEFINGS_CHANGED_EVENT));
  }
}

export function briefLabel(report: Pick<BriefReport, "day" | "period" | "title">): string {
  return `${report.day} · ${report.title || BRIEF_PERIOD_LABELS[report.period]}`;
}

export interface GeneratedBrief {
  day: string;
  period: BriefPeriod;
  title: string;
  content: string;
  related: BriefRelatedRef;
  contentHash: string;
}

export interface BriefCenterTaskLike {
  id: string;
  title: string;
  date: string;
  status: string;
  cycle?: string;
}

function todoTimeSuffix(t: TodoItem): string {
  const time = t.timing?.remindAtStart ? t.timing.start || t.timing.time : t.timing?.time || t.timing?.start;
  return time ? `(${time})` : "";
}

export interface BriefSnapshotOptions {
  /** 跨日补跑时标记实际补生成时刻（如 "2026-12-22 07:00"），以区分准点历史快照与补生成回溯。 */
  catchUpGeneratedAt?: string;
}

/** 纯本机生成指定日期与时段的早/晚简报快照。停用某来源只影响后续生成。 */
export function generateBriefSnapshot(
  state: AppState,
  day: string,
  period: BriefPeriod,
  prefs: BriefPreferences,
  pendingApprovals: { id: string; title: string }[] = [],
  centerTasks: readonly BriefCenterTaskLike[] = [],
  options?: BriefSnapshotOptions,
): GeneratedBrief {
  const scheduleDay = period === "evening" ? addDays(day, 1) : day;
  const month = day.slice(0, 7);
  const lines: string[] = [];
  const related: BriefRelatedRef = {
    scheduleDay,
    schedules: [],
    todos: [],
    approvals: [],
  };

  const catchUpTag = options?.catchUpGeneratedAt
    ? ` · 补生成（于 ${options.catchUpGeneratedAt} 基于当前本机记录回溯）`
    : "";
  lines.push(`${day}（${fmtCn(day)}）${BRIEF_PERIOD_LABELS[period]}${catchUpTag}`);

  if (prefs.includeSchedule) {
    const events = state.schedule
      .filter((e) => e.日期 === scheduleDay)
      .sort((a, b) => a.开始时间.localeCompare(b.开始时间));
    related.schedules = events.map((e) => ({
      id: e.id,
      title: e.标题,
      time: e.全天 ? "全天" : [e.开始时间, e.结束时间].filter(Boolean).join("-") || "全天",
    }));
    const prefix = period === "evening" ? "明日日程" : "今日日程";
    if (events.length) {
      lines.push(
        `${prefix}（${events.length} 项）：` +
          events
            .slice(0, 8)
            .map((e) => `${e.全天 ? "全天" : e.开始时间 || "全天"} ${e.标题}${e.地点 ? ` @${e.地点}` : ""}`)
            .join("；"),
      );
    } else {
      lines.push(`${prefix}：暂无安排。`);
    }
  }

  if (prefs.includeTodo) {
    const overdue = state.todo.filter(
      (t) => t.状态 !== "已完成" && t.状态 !== "已取消" && t.截止日期 && t.截止日期 < day,
    );
    const dueToday = state.todo.filter((t) => t.状态 !== "已取消" && t.截止日期 === day);
    const pendingToday = dueToday.filter((t) => t.状态 !== "已完成");
    const doneToday = dueToday.filter((t) => t.状态 === "已完成");
    const focused = state.todo.filter((t) => t.focus && t.状态 !== "已完成" && t.状态 !== "已取消");

    const seenTodoIds = new Set<string>();
    const addTodoRef = (t: TodoItem, isOverdue = false) => {
      if (seenTodoIds.has(t.id)) return;
      seenTodoIds.add(t.id);
      related.todos.push({ id: t.id, title: t.标题, due: t.截止日期, overdue: isOverdue });
    };
    overdue.forEach((t) => addTodoRef(t, true));
    pendingToday.forEach((t) => addTodoRef(t, false));
    focused.forEach((t) => addTodoRef(t, false));

    if (period === "morning") {
      const parts: string[] = [];
      if (overdue.length) parts.push(`逾期 ${overdue.length} 项（${overdue.slice(0, 5).map((t) => t.标题 + todoTimeSuffix(t)).join("、")}）`);
      if (pendingToday.length) parts.push(`今日到期 ${pendingToday.length} 项（${pendingToday.slice(0, 5).map((t) => t.标题 + todoTimeSuffix(t)).join("、")}）`);
      if (focused.length) parts.push(`聚焦 ${focused.length} 项`);
      lines.push(parts.length ? `待办事项：${parts.join("；")}。` : "待办事项：今日无逾期或到期未完成事项。");
    } else {
      const parts: string[] = [];
      parts.push(`今日到期已完成 ${doneToday.length} 项`);
      if (pendingToday.length) parts.push(`今日剩余未完成 ${pendingToday.length} 项（${pendingToday.slice(0, 5).map((t) => t.标题 + todoTimeSuffix(t)).join("、")}）`);
      if (overdue.length) parts.push(`累计逾期 ${overdue.length} 项`);
      lines.push(`待办进展：${parts.join("；")}。`);
    }

    // 融合 §7.2 任务中心的未完成普通任务（不含定时规则）
    const activeCenterTasks = centerTasks.filter(
      (t) =>
        !t.cycle &&
        t.status !== "已完成" &&
        t.status !== "已取消" &&
        (t.status === "进行中" || (!!t.date && t.date <= day)),
    );
    if (activeCenterTasks.length) {
      lines.push(
        `任务中心普通任务（${activeCenterTasks.length} 项）：` +
          activeCenterTasks
            .slice(0, 5)
            .map((t) => `${t.title}${t.status === "进行中" ? "[进行中]" : ""}`)
            .join("、") +
          "。",
      );
    }
  }

  if (prefs.includeFinance) {
    const dayTxns = state.txn.filter((t) => t.日期 === day);
    const dayExp = dayTxns.filter((t) => t.类型 === "支出").reduce((s, t) => s + (+t.金额 || 0), 0);
    const monthTxns = state.txn.filter((t) => (t.日期 || "").slice(0, 7) === month);
    const monthInc = monthTxns.filter((t) => t.类型 === "收入").reduce((s, t) => s + (+t.金额 || 0), 0);
    const monthExp = monthTxns.filter((t) => t.类型 === "支出").reduce((s, t) => s + (+t.金额 || 0), 0);
    const budget = +state.settings.budget || 0;
    const budgetText = budget > 0 ? `，预算 ${money(budget)}（已用 ${Math.round((monthExp / budget) * 100)}%）` : "";
    if (period === "evening") {
      lines.push(`财务收支：今日支出 ${money(dayExp)}；本月收入 ${money(monthInc)}、支出 ${money(monthExp)}${budgetText}。`);
    } else {
      lines.push(`财务预算：本月累计收入 ${money(monthInc)}、支出 ${money(monthExp)}${budgetText}。`);
    }
  }

  if (prefs.includeApprovals) {
    related.approvals = pendingApprovals.slice(0, 10);
    if (pendingApprovals.length) {
      lines.push(`待确认建议（${pendingApprovals.length} 项）：${pendingApprovals.slice(0, 5).map((a) => a.title).join("、")}。`);
    } else {
      lines.push("待确认建议：当前无待确认操作。");
    }
  }

  if (lines.length === 1) {
    lines.push("当前未启用任何简报资料来源，可在简报设置中开启日程、待办、财务或待确认来源。");
  }

  const content = lines.join("\n");
  const title = options?.catchUpGeneratedAt
    ? `${BRIEF_PERIOD_LABELS[period]}（补生成）`
    : BRIEF_PERIOD_LABELS[period];
  const contentHash = memoryContentHash(`${day}|${period}|${content}`);
  return { day, period, title, content, related, contentHash };
}

type DbRow = Record<string, unknown>;

function rowToBrief(r: DbRow): BriefReport {
  let related: BriefRelatedRef = { scheduleDay: String(r.day ?? ""), schedules: [], todos: [], approvals: [] };
  try {
    const parsed = JSON.parse(String(r.related_json ?? "{}")) as Partial<BriefRelatedRef>;
    if (parsed && typeof parsed === "object") {
      related = {
        scheduleDay: typeof parsed.scheduleDay === "string" ? parsed.scheduleDay : String(r.day ?? ""),
        schedules: Array.isArray(parsed.schedules) ? parsed.schedules : [],
        todos: Array.isArray(parsed.todos) ? parsed.todos : [],
        approvals: Array.isArray(parsed.approvals) ? parsed.approvals : [],
      };
    }
  } catch {
    /* ignore malformed related_json */
  }
  return {
    id: String(r.id),
    day: String(r.day ?? ""),
    period: r.period === "evening" ? "evening" : "morning",
    title: String(r.title ?? BRIEF_PERIOD_LABELS[r.period === "evening" ? "evening" : "morning"]),
    content: String(r.content ?? ""),
    source: r.source === "scheduled" || r.source === "task_manual" ? r.source : "manual",
    related,
    contentHash: String(r.content_hash ?? ""),
    createdAt: Number(r.created_at ?? 0),
  };
}

/** 归档简报：同一天早晚分开；同日同时段同内容哈希重复触发不产生多份。 */
export async function archiveBriefReport(
  draft: GeneratedBrief,
  source: BriefSource,
  now = Date.now(),
  expectedTaskRevision?: number,
): Promise<{ report: BriefReport; deduplicated: boolean }> {
  const db = Database.get("sqlite:workbench.db");
  const revision = expectedTaskRevision ??
    (await db.select<{ revision: number }[]>("SELECT revision FROM task_center WHERE id=1"))[0]?.revision;
  if (!Number.isSafeInteger(revision)) throw Error("无法核验任务版本，简报未写入");
  const existing = await db.select<DbRow[]>(
    "SELECT * FROM brief_report WHERE day=$1 AND period=$2 ORDER BY created_at DESC, id DESC LIMIT 1",
    [draft.day, draft.period],
  );
  if (existing.length) {
    const latest = rowToBrief(existing[0]);
    if (latest.contentHash === draft.contentHash && latest.content === draft.content) {
      return { report: latest, deduplicated: true };
    }
  }
  const report: BriefReport = {
    id: crypto.randomUUID(),
    day: draft.day,
    period: draft.period,
    title: draft.title,
    content: draft.content,
    source,
    related: draft.related,
    contentHash: draft.contentHash,
    createdAt: now,
  };
  // A clear/restore may commit while the deduplication SELECT is pending.
  // Check the revision in the INSERT itself so old data cannot reappear.
  const result = await db.execute(
    "INSERT INTO brief_report (id, day, period, title, content, source, related_json, content_hash, created_at) SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9" +
      " WHERE EXISTS (SELECT 1 FROM task_center WHERE id=1 AND revision=$10)",
    [
      report.id,
      report.day,
      report.period,
      report.title,
      report.content,
      report.source,
      JSON.stringify(report.related),
      report.contentHash,
      report.createdAt,
      revision,
    ],
  );
  if (result.rowsAffected !== 1) throw Error("任务已变化，简报未写入，请重新生成");
  notifyBriefingsChanged();
  return { report, deduplicated: false };
}

export async function listBriefReports(limit = 200): Promise<BriefReport[]> {
  try {
    const rows = await Database.get("sqlite:workbench.db").select<DbRow[]>(
      "SELECT * FROM brief_report ORDER BY day DESC, created_at DESC, id DESC LIMIT $1",
      [Math.max(1, Math.min(limit, 500))],
    );
    return rows.map(rowToBrief);
  } catch {
    return [];
  }
}

export async function getBriefReport(id: string): Promise<BriefReport | null> {
  try {
    const rows = await Database.get("sqlite:workbench.db").select<DbRow[]>(
      "SELECT * FROM brief_report WHERE id=$1",
      [id],
    );
    return rows.length ? rowToBrief(rows[0]) : null;
  } catch {
    return null;
  }
}

export async function deleteBriefReport(id: string): Promise<void> {
  await Database.get("sqlite:workbench.db").execute("DELETE FROM brief_report WHERE id=$1", [id]);
  notifyBriefingsChanged();
}

export function filterBriefReports(
  reports: readonly BriefReport[],
  period: "all" | BriefPeriod,
  range: BriefDateRange,
  customDay: string,
  today = todayStr(),
): BriefReport[] {
  const weekStart = addDays(today, -6);
  const monthPrefix = today.slice(0, 7);
  return reports.filter((r) => {
    if (period !== "all" && r.period !== period) return false;
    switch (range) {
      case "all":
        return true;
      case "today":
        return r.day === today;
      case "last7":
        return r.day >= weekStart && r.day <= today;
      case "month":
        return r.day.slice(0, 7) === monthPrefix;
      case "custom":
        return !customDay || r.day === customDay;
    }
  });
}

/** 仅按稳定 ID 精确匹配当前本机仍存在的原事项；已删除条目绝不跳到同名别项！ */
export function resolveBriefSchedule(state: AppState, saved: BriefRelatedSchedule): ScheduleEvent | null {
  return state.schedule.find((s) => s.id === saved.id) ?? null;
}

export function resolveBriefTodo(state: AppState, saved: BriefRelatedTodo): TodoItem | null {
  return state.todo.find((t) => t.id === saved.id) ?? null;
}

/** 纯本机基于指定历史简报快照回答追问（零外发）。 */
export function answerBriefLocally(report: BriefReport, prompt: string): string {
  const lines = report.content.split(/\r?\n/).filter(Boolean);
  const bodyLines = lines.slice(1);
  const picked: string[] = [];
  if (/日程|安排|会议|明天/.test(prompt)) {
    const match = bodyLines.find((l) => /^(?:今日日程|明日日程)/.test(l));
    picked.push(match ?? "这份简报没有记录日程来源。");
  }
  if (/待办|任务|逾期|完成/.test(prompt)) {
    const match = bodyLines.find((l) => /^(?:待办事项|待办进展)/.test(l));
    picked.push(match ?? "这份简报没有记录待办来源。");
  }
  if (/收支|支出|收入|预算|花|财务|账/.test(prompt)) {
    const match = bodyLines.find((l) => /^(?:财务收支|财务预算)/.test(l));
    picked.push(match ?? "这份简报没有记录财务来源。");
  }
  if (/确认|审批|建议/.test(prompt)) {
    const match = bodyLines.find((l) => /^待确认建议/.test(l));
    picked.push(match ?? "这份简报没有记录待确认建议。");
  }
  if (picked.length) {
    return `${briefLabel(report)}（保存时快照）\n${picked.join("\n")}`;
  }
  if (/全文|内容|查看|重看|总结|概括|简报|什么/.test(prompt) || !prompt.trim()) {
    return `${briefLabel(report)}（保存时快照）\n${report.content}`;
  }
  return `${briefLabel(report)}（保存时快照）\n${report.content}\n\n可继续问「这份简报的日程」「待办」「财务预算」或「全文总结」。`;
}

export function useBriefings(initializing = false) {
  const [reports, setReports] = useState<BriefReport[]>([]);
  const [prefs, setPrefs] = useState<BriefPreferences>(readStoredBriefPreferences);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (initializing) return;
    let active = true;
    void Promise.all([listBriefReports(), loadBriefPreferences()]).then(([list, loadedPrefs]) => {
      if (!active) return;
      setReports(list);
      setPrefs(loadedPrefs);
    });
    return () => { active = false; };
  }, [initializing, revision]);

  useEffect(() => {
    const refresh = () => setRevision((n) => n + 1);
    window.addEventListener(BRIEFINGS_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(BRIEFINGS_CHANGED_EVENT, refresh);
  }, []);

  return { reports, prefs, setPrefs: saveBriefPreferences, refresh: () => setRevision((n) => n + 1) };
}

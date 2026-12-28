import { useEffect, useRef } from "react";
import { listen } from "@tauri-apps/api/event";
import { sendNotification } from "@tauri-apps/plugin-notification";
import { AppState, type ScheduleEvent, todayStr } from "../lib/types";
import { record, transact } from "../lib/taskCenter";
import { ensureSharedNotificationPermission } from "../lib/notificationPermission";

export const SCHEDULE_NOTIFIED_STORAGE_KEY = "wb_schedule_notified_v1";
export const SCHEDULE_DENIED_LOG_KEY = "wb_schedule_notify_denied_day_v1";
export const OVERDUE_DENIED_LOG_KEY = "wb_overdue_notify_denied_day_v1";
/** 用户拒绝系统通知权限后，至少 30 分钟内不再主动 requestPermission；期间仍只读补检 isPermissionGranted。 */
export const SCHEDULE_PERMISSION_BACKOFF_KEY = "wb_schedule_notify_permission_backoff_v1";
export const SCHEDULE_PERMISSION_BACKOFF_MS = 30 * 60 * 1000;
/** 日程提醒短窗口补检：覆盖 30s 轮询漂移、锁屏或托盘唤醒错过的最近 15 分钟。 */
export const SCHEDULE_CATCHUP_WINDOW_MS = 15 * 60 * 1000;
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export function scheduleReminderKey(e: Pick<ScheduleEvent, "id" | "日期" | "开始时间">): string {
  return `schedule:${e.id}|${e.日期}|${e.开始时间}`;
}

export function loadPersistedScheduleNotified(nowMs = Date.now()): Record<string, number> {
  try {
    const raw = localStorage.getItem(SCHEDULE_NOTIFIED_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, number> = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (typeof val === "number" && Number.isFinite(val) && nowMs - val <= RETENTION_MS) {
        out[key] = val;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function savePersistedScheduleNotified(entries: Record<string, number>, nowMs = Date.now()): void {
  const pruned: Record<string, number> = {};
  for (const [key, val] of Object.entries(entries)) {
    if (typeof val === "number" && Number.isFinite(val) && nowMs - val <= RETENTION_MS) {
      pruned[key] = val;
    }
  }
  try {
    localStorage.setItem(SCHEDULE_NOTIFIED_STORAGE_KEY, JSON.stringify(pruned));
  } catch {
    /* ignore storage quota errors */
  }
}

/** 找出在补检窗口内已到点且尚未通知的日程（纯函数，支持跨分钟唤醒补检与持久去重）。 */
export function findDueSchedules(
  schedule: readonly ScheduleEvent[],
  now: Date,
  notified: Readonly<Record<string, number>>,
  windowMs = SCHEDULE_CATCHUP_WINDOW_MS,
): { event: ScheduleEvent; key: string; startMs: number }[] {
  const nowMs = now.getTime();
  const due: { event: ScheduleEvent; key: string; startMs: number }[] = [];
  for (const event of schedule) {
    if (!event.remind || event.全天 || !event.日期 || !event.开始时间) continue;
    const startMs = new Date(`${event.日期}T${event.开始时间}`).getTime();
    if (!Number.isFinite(startMs)) continue;
    if (startMs > nowMs || nowMs - startMs > windowMs) continue;
    const key = scheduleReminderKey(event);
    if (key in notified) continue;
    due.push({ event, key, startMs });
  }
  return due.sort((a, b) => a.startMs - b.startMs);
}

/** 构造默认脱敏的概括日程提醒文案，绝不外露日程标题或地点。 */
export function buildRedactedScheduleNotification(count: number): { title: string; body: string } {
  return {
    title: "时弦 · 日程提醒",
    body: count > 1
      ? `有 ${count} 项日程即将开始，请打开工作台查看。`
      : "有日程即将开始，请打开工作台查看。",
  };
}

async function logNotificationDenied(
  storageKey: string,
  source: string,
  detail: string,
  day: string,
  onNotice?: (msg: string) => void,
): Promise<void> {
  try {
    if (localStorage.getItem(storageKey) === day) return;
    localStorage.setItem(storageKey, day);
  } catch {
    /* ignore */
  }
  onNotice?.(detail);
  await transact((d) => {
    record(d, { id: source === "日程提醒" ? "schedule-notification" : "overdue-notification", title: "系统通知未送达", source }, detail);
  }).catch(() => {});
}

async function logScheduleNotificationDenied(day: string, onNotice?: (msg: string) => void): Promise<void> {
  const detail = "系统通知权限未授权，日程提醒未送达；请在系统设置开启通知（桌面提醒仅在应用运行或托盘驻留期间生效，完全退出后不触发）。";
  await logNotificationDenied(SCHEDULE_DENIED_LOG_KEY, "日程提醒", detail, day, onNotice);
}

async function logOverdueNotificationDenied(day: string, onNotice?: (msg: string) => void): Promise<void> {
  const detail = "系统通知权限未授权，逾期待办提醒未送达；请在系统设置开启通知。";
  await logNotificationDenied(OVERDUE_DENIED_LOG_KEY, "待办提醒", detail, day, onNotice);
}

export function useReminders(
  state: Pick<AppState, "schedule" | "todo">,
  onNotice?: (msg: string) => void,
  initializing = false,
) {
  const checkingRef = useRef(false);
  const recheckRef = useRef(false);
  const scheduleRef = useRef(state.schedule);
  const todoRef = useRef(state.todo);
  const onNoticeRef = useRef(onNotice);
  scheduleRef.current = state.schedule;
  todoRef.current = state.todo;
  onNoticeRef.current = onNotice;

  /* 日程提醒：每 30 秒轮询 + task-tick + focus/visibility 唤醒补检；默认脱敏文案、持久去重、拒绝留痕 */
  const hasRemindable = state.schedule.some((e) => e.remind);
  useEffect(() => {
    if (initializing || !hasRemindable) return;
    let active = true;
    const check = async () => {
      if (!active) return;
      if (checkingRef.current) {
        recheckRef.current = true;
        return;
      }
      if (!scheduleRef.current.some((e) => e.remind)) return;
      checkingRef.current = true;
      try {
        const now = new Date();
        const nowMs = now.getTime();
        const persisted = loadPersistedScheduleNotified(nowMs);
        const due = findDueSchedules(scheduleRef.current, now, persisted);
        if (!due.length) return;

        const perm = await ensureSharedNotificationPermission();
        if (!active) return;
        if (!perm) {
          await logScheduleNotificationDenied(todayStr(), onNoticeRef.current);
          return;
        }
        // 等待授权期间可能已删除/修改日程，发送前必须按最新状态重新核验。
        const liveNowMs = Date.now();
        const livePersisted = loadPersistedScheduleNotified(liveNowMs);
        const liveDue = findDueSchedules(scheduleRef.current, new Date(liveNowMs), livePersisted);
        if (!liveDue.length) return;

        const payload = buildRedactedScheduleNotification(liveDue.length);
        sendNotification(payload);
        for (const item of liveDue) {
          livePersisted[item.key] = liveNowMs;
        }
        savePersistedScheduleNotified(livePersisted, liveNowMs);
      } catch (err) {
        await transact((d) => {
          record(d, { id: "schedule-notification", title: "系统通知未送达", source: "日程提醒" }, String(err));
        }).catch(() => {});
      } finally {
        checkingRef.current = false;
        if (active && recheckRef.current) {
          recheckRef.current = false;
          void check();
        }
      }
    };
    void check();
    const timer = window.setInterval(() => void check(), 30_000);
    const onWake = () => {
      if (document.visibilityState !== "hidden") void check();
    };
    window.addEventListener("focus", onWake);
    document.addEventListener("visibilitychange", onWake);
    const offTick = listen("task-tick", () => void check()).catch(() => undefined);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", onWake);
      document.removeEventListener("visibilitychange", onWake);
      void offTick.then((f) => f?.());
    };
  }, [initializing, hasRemindable]);

  /* 变更时补检一次，不取消正在等待授权的流程。 */
  useEffect(() => {
    if (initializing) return;
    if (checkingRef.current) recheckRef.current = true;
  }, [initializing, state.schedule]);

  /* 主动提醒：启动及跨午夜检查逾期待办，每天弹一次概括通知 */
  const hasTodoDueDate = state.todo.some((x) => x.状态 !== "已完成" && x.状态 !== "已取消" && !!x.截止日期);
  useEffect(() => {
    if (initializing || !hasTodoDueDate) return;
    let active = true;
    const checkOverdue = async () => {
      if (!active) return;
      const today = todayStr();
      const overdue = todoRef.current.filter((x) => x.状态 !== "已完成" && x.状态 !== "已取消" && x.截止日期 && x.截止日期 < today);
      if (overdue.length === 0) return;
      const remindKey = "wb_overdue_remind_" + today;
      try {
        if (localStorage.getItem(remindKey) === "1") return;
      } catch { return; }
      try {
        const perm = await ensureSharedNotificationPermission();
        if (!active) return;
        if (!perm) {
          await logOverdueNotificationDenied(today, onNoticeRef.current);
          return;
        }
        const liveToday = todayStr();
        const liveKey = "wb_overdue_remind_" + liveToday;
        const liveOverdue = todoRef.current.filter((x) => x.状态 !== "已完成" && x.状态 !== "已取消" && x.截止日期 && x.截止日期 < liveToday);
        if (liveOverdue.length === 0) return;
        try {
          if (localStorage.getItem(liveKey) === "1") return;
        } catch { return; }
        sendNotification({ title: "时弦 · 待办提醒", body: `${liveOverdue.length} 项待办已逾期，请打开工作台查看。` });
        localStorage.setItem(liveKey, "1");
      } catch { /* ignore */ }
    };
    void checkOverdue();
    const timer = window.setInterval(() => void checkOverdue(), 60_000);
    const offTick = listen("task-tick", () => void checkOverdue()).catch(() => undefined);
    return () => {
      active = false;
      window.clearInterval(timer);
      void offTick.then((f) => f?.());
    };
  }, [initializing, hasTodoDueDate]);
}

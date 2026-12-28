import { useSyncExternalStore } from "react";
import type { CapabilityRuntimeInput } from "./agentCapabilities";

export type CalendarConnectionState = NonNullable<CapabilityRuntimeInput["systemCalendar"]>;
/** 连接/读取结果只在近期内可信：5 分钟后自动回到“未检测”，避免能力页展示过期状态。 */
export const CALENDAR_CONNECTION_TTL_MS = 5 * 60_000;
let status: CalendarConnectionState = "unchecked";
let updatedAt = 0;
let reset: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function reportCalendarConnection(value: CalendarConnectionState) {
  clearTimeout(reset);
  reset = undefined;
  status = value;
  updatedAt = value === "unchecked" ? 0 : Date.now();
  if (value !== "unchecked") reset = setTimeout(() => reportCalendarConnection("unchecked"), CALENDAR_CONNECTION_TTL_MS);
  listeners.forEach(listener => listener());
}
export function calendarConnectionStatus(): CalendarConnectionState {
  // 休眠唤醒后 setTimeout 可能尚未触发，读取时按墙钟复核 TTL。
  if (status !== "unchecked" && Date.now() - updatedAt >= CALENDAR_CONNECTION_TTL_MS) {
    status = "unchecked";
    updatedAt = 0;
    clearTimeout(reset);
    reset = undefined;
  }
  return status;
}
export const useCalendarConnection = () => useSyncExternalStore(subscribe, calendarConnectionStatus);
/** 把日历 IPC 错误归入能力页可执行的状态：权限/授权问题 → 需授权，其余 → 不可用。 */
export function classifyCalendarConnectionError(error: unknown): "need_auth" | "unavailable" {
  return /拒绝|denied|未授权|无权限|权限|授权|unauthorized|forbidden|access is denied|not authorized|read.?only/i.test(String(error))
    ? "need_auth"
    : "unavailable";
}

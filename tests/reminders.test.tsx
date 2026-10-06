import { StrictMode } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { useReminders } from "../src/hooks/useReminders";
import type { ScheduleEvent, TodoItem } from "../src/lib/types";

vi.mock("@tauri-apps/plugin-notification", () => ({ isPermissionGranted: vi.fn(), requestPermission: vi.fn(), sendNotification: vi.fn() }));
const event: ScheduleEvent = { id: "event", 标题: "提醒", 日期: "2026-10-06", 开始时间: "10:00", 结束时间: "", 全天: false, 地点: "", 备注: "", remind: true };
const todo: TodoItem = { id: "todo", 标题: "逾期", 优先级: "P2", 截止日期: "2026-10-05", 状态: "待办", 备注: "" };
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 9, 6, 10, 0)); vi.resetAllMocks(); localStorage.clear();
  vi.mocked(isPermissionGranted).mockResolvedValue(true);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

it("deduplicates reminders in StrictMode and clears the interval on unmount", async () => {
  const { unmount } = renderHook(() => useReminders({ schedule: [event], todo: [] }), { wrapper: StrictMode });
  await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
  expect(sendNotification).toHaveBeenCalledTimes(1);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
  await act(async () => { await vi.advanceTimersByTimeAsync(60000); });
  expect(sendNotification).toHaveBeenCalledTimes(1);
});

it("ignores permissions resolved after unmount for both reminder types", async () => {
  let resolve!: (value: string) => void;
  vi.mocked(isPermissionGranted).mockResolvedValue(false);
  vi.mocked(requestPermission).mockReturnValue(new Promise((done) => { resolve = done; }) as ReturnType<typeof requestPermission>);
  const { unmount } = renderHook(() => useReminders({ schedule: [event], todo: [todo] }));
  await act(async () => {});
  unmount();
  await act(async () => { resolve("granted"); });
  expect(sendNotification).not.toHaveBeenCalled();
  expect(localStorage.getItem("wb_overdue_remind_2026-10-06")).toBeNull();
});

it("discards pending checks for a schedule that has been removed", async () => {
  let resolve!: (value: boolean) => void;
  vi.mocked(isPermissionGranted).mockReturnValue(new Promise((done) => { resolve = done; }));
  const { rerender } = renderHook(({ schedule }) => useReminders({ schedule, todo: [] }), { initialProps: { schedule: [event] } });
  rerender({ schedule: [] });
  await act(async () => { resolve(true); });
  expect(sendNotification).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it("sends the overdue reminder only once a day across remounts", async () => {
  const first = renderHook(() => useReminders({ schedule: [], todo: [todo] }));
  await act(async () => {}); first.unmount();
  renderHook(() => useReminders({ schedule: [], todo: [todo] }));
  await act(async () => {});
  expect(sendNotification).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem("wb_overdue_remind_2026-10-06")).toBe("1");
});

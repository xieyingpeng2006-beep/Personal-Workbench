import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { transact } from "../src/lib/taskCenter";
import { FALLBACK_MODELS } from "../src/lib/agentModels";
import { defaultAgentPermissions } from "../src/lib/agentPermissions";
import { AgentCapabilitiesPanel } from "../src/components/AgentCapabilitiesPanel";
import { CalendarTools } from "../src/components/CalendarTools";
import { useCalendarConnection } from "../src/lib/calendarConnection";
import type { CapabilityRuntimeInput } from "../src/lib/agentCapabilities";
import type { AppState, ScheduleEvent, TodoItem } from "../src/lib/types";
import type { Song } from "../src/lib/player";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));
vi.mock("@tauri-apps/plugin-notification", () => ({
  isPermissionGranted: vi.fn(),
  requestPermission: vi.fn(),
  sendNotification: vi.fn(),
}));
vi.mock("../src/lib/taskCenter", () => ({
  record: vi.fn((draft: { history: { title: string; text: string }[] }, job: { title: string }, text: string) => {
    draft.history.unshift({ ...job, text });
  }),
  transact: vi.fn(async (fn: (draft: { tasks: unknown[]; history: { title: string; text: string }[]; seen: Record<string, string> }) => void) => {
    const draft = { tasks: [], history: [], seen: {} };
    fn(draft);
    return draft;
  }),
}));

function emptyState(): AppState {
  return {
    schedule: [],
    todo: [],
    txn: [],
    accounts: [],
    settings: { budget: 0, reduceTransparency: false, taskFile: "" },
  };
}

function reminderEvent(overrides: Partial<ScheduleEvent> = {}): ScheduleEvent {
  return {
    id: "ev-retry",
    标题: "绝密复诊",
    日期: "2026-12-21",
    开始时间: "10:00",
    结束时间: "11:00",
    全天: false,
    地点: "三甲医院",
    备注: "",
    remind: true,
    ...overrides,
  };
}

function baseRuntime(overrides: Partial<CapabilityRuntimeInput> = {}): CapabilityRuntimeInput {
  return {
    mode: "work",
    localOnly: false,
    localModelReady: true,
    hasRemoteKey: true,
    provider: "deepseek",
    options: { model: "deepseek-flash", effort: "low", preset: "default" },
    selectedModel: FALLBACK_MODELS[0],
    isOnline: true,
    permissions: defaultAgentPermissions(),
    profileMemoryEnabled: true,
    workspaceConnected: true,
    workspacePath: "D:\\Fixture",
    hasDesktop: true,
    availableTools: [],
    ...overrides,
  } as CapabilityRuntimeInput;
}

beforeEach(async () => {
  localStorage.clear();
  vi.clearAllMocks();
  vi.mocked(isPermissionGranted).mockReset();
  vi.mocked(isPermissionGranted).mockResolvedValue(true);
  vi.mocked(requestPermission).mockReset();
  vi.mocked(requestPermission).mockResolvedValue("granted");
  vi.mocked(sendNotification).mockReset();
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockResolvedValue(null as never);
  const { reportCalendarConnection } = await import("../src/lib/calendarConnection");
  reportCalendarConnection("unchecked");
});

afterEach(async () => {
  cleanup();
  const { reportCalendarConnection } = await import("../src/lib/calendarConnection");
  reportCalendarConnection("unchecked");
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("R07/R14 系统日历双向复制：全天、起止日期与转换损失", () => {
  it("边界纯函数：全天排他结束日、跨月/跨年多日、24h+、跨夜、end==start 与提示文案", async () => {
    const {
      externalAppointmentWindow,
      planExternalAppointmentCopy,
      formatExternalAppointmentRange,
    } = await import("../src/components/CalendarTools");
    const base = { id: "ext-1", title: "事项", removable: false, version: "1" };

    // 全天结束日是排他边界：次日 00:00 只是单日，不提示损失。
    expect(externalAppointmentWindow({ start: "2030-12-31T00:00:00", end: "2031-01-01T00:00:00", allDay: true }))
      .toMatchObject({ date: "2030-12-31", allDay: true, start: "", end: "", multiDay: false, lossReasons: [] });
    // 连续两天全天（跨年）：结束于 01-02 00:00 → 多日。
    expect(externalAppointmentWindow({ start: "2030-12-31T00:00:00", end: "2031-01-02T00:00:00", allDay: true }))
      .toMatchObject({ date: "2030-12-31", allDay: true, start: "", end: "", multiDay: true, lossReasons: ["跨多日"] });
    // 若来源按“结束日当天 23:59”的包含式约定返回，同样识别为多日。
    expect(externalAppointmentWindow({ start: "2030-12-30T00:00:00", end: "2030-12-31T23:59:00", allDay: true }))
      .toMatchObject({ allDay: true, multiDay: true });
    // 同日起止的全天仍是单日全天。
    expect(externalAppointmentWindow({ start: "2030-12-30T00:00:00", end: "2030-12-30T00:00:00", allDay: true }))
      .toMatchObject({ allDay: true, multiDay: false, lossReasons: [] });

    // 跨年全天多日 → 只复制首日，备注保留原时段。
    const allDayPlan = planExternalAppointmentCopy(
      { ...base, start: "2030-12-31T00:00:00", end: "2031-01-02T00:00:00", allDay: true },
      "outlook", "cal-2", "经典日历", "2030-12-31",
    );
    expect(allDayPlan.confirmText).toContain("跨多日");
    expect(allDayPlan.confirmText).toContain("备注");
    expect(allDayPlan.confirmText).toContain("2031-01-02");
    expect(allDayPlan.draft).toMatchObject({ date: "2030-12-31", allDay: true, start: "", end: "" });
    expect(allDayPlan.draft.note).toContain("原时段 2030-12-31T00:00:00 至 2031-01-02T00:00:00");
    expect(allDayPlan.draft.note).toContain("[系统日历副本 outlook:cal-2:ext-1:2030-12-31T00:00:00]");

    // 定时事项恰好 24h（次日同一时刻）或更长 → 无法用单日时段表达，按跨多日处理并截到 23:59。
    expect(externalAppointmentWindow({ start: "2030-12-30T10:00:00", end: "2030-12-31T10:00:00", allDay: false }))
      .toMatchObject({ date: "2030-12-30", allDay: false, start: "10:00", end: "23:59", multiDay: true, lossReasons: ["跨多日"] });
    expect(externalAppointmentWindow({ start: "2030-12-30T10:00:00", end: "2030-12-31T10:01:00", allDay: false }).multiDay).toBe(true);
    expect(externalAppointmentWindow({ start: "2030-12-30T10:00:00", end: "2031-01-02T12:00:00", allDay: false }))
      .toMatchObject({ date: "2030-12-30", start: "10:00", end: "23:59", multiDay: true });
    // 跨月跨年的普通跨夜（结束次日且结束时刻早于开始）仍能由本地跨夜完整表达。
    expect(externalAppointmentWindow({ start: "2030-12-31T23:00:00", end: "2031-01-01T01:00:00", allDay: false }))
      .toMatchObject({ date: "2030-12-31", start: "23:00", end: "01:00", multiDay: false, lossReasons: [] });
    expect(externalAppointmentWindow({ start: "2030-12-30T10:00:00", end: "2030-12-31T09:00:00", allDay: false }))
      .toMatchObject({ start: "10:00", end: "09:00", multiDay: false });
    expect(externalAppointmentWindow({ start: "2030-12-30T23:00:00", end: "2030-12-31T00:00:00", allDay: false }))
      .toMatchObject({ start: "23:00", end: "00:00", multiDay: false, lossReasons: [] });
    // 结束时刻与开始时刻相同是零时长，而不是本地“相同起止 = 24h”；按无结束时刻保留并提示。
    expect(externalAppointmentWindow({ start: "2030-12-30T10:00:00", end: "2030-12-30T10:00:00", allDay: false }))
      .toMatchObject({ start: "10:00", end: "", multiDay: false, lossReasons: ["结束时间与开始时间相同"] });
    // 跨日但结束时刻与开始相同 → 24h，仍按跨多日提示。
    expect(externalAppointmentWindow({ start: "2030-12-30T10:00:00", end: "2030-12-31T10:00:00", allDay: false }).multiDay).toBe(true);
    // 结束日期早于开始日期 → 不猜测 24h，按损失处理。
    expect(externalAppointmentWindow({ start: "2030-12-30T10:00:00", end: "2030-12-29T12:00:00", allDay: false }))
      .toMatchObject({ start: "10:00", end: "", lossReasons: ["结束日期早于开始日期"] });

    // 多日定时事项：仅复制首日到 23:59，原时段写入备注，并在确认文案明确说明损失。
    const multi = planExternalAppointmentCopy(
      { ...base, start: "2030-12-30T10:00:00", end: "2031-01-02T12:00:00", allDay: false },
      "windows", "cal-1", "演示日历", "2030-12-30",
    );
    expect(multi.confirmText).toContain("跨多日");
    expect(multi.confirmText).toContain("备注");
    expect(multi.confirmText).toContain("原始起止时间");
    expect(multi.draft).toMatchObject({ date: "2030-12-30", allDay: false, start: "10:00", end: "23:59" });
    expect(multi.draft.note).toContain("原时段 2030-12-30T10:00:00 至 2031-01-02T12:00:00");
    expect(multi.draft.note).toContain("仅保留开始日");
    expect(multi.draft.note).toContain("[系统日历副本 windows:cal-1:ext-1:2030-12-30T10:00:00]");

    const zero = planExternalAppointmentCopy(
      { ...base, start: "2030-12-30T10:00:00", end: "2030-12-30T10:00:00", allDay: false },
      "windows", "cal-1", "演示日历", "2030-12-30",
    );
    expect(zero.confirmText).toContain("结束时间与开始时间相同");
    expect(zero.confirmText).toContain("备注");
    expect(zero.draft).toMatchObject({ date: "2030-12-30", start: "10:00", end: "", allDay: false });
    expect(zero.draft.note).toContain("原时段");

    // 列表行文案：多日/跨夜/全天明确显示日期或“次日/跨多日”，不再只显示时分。
    expect(formatExternalAppointmentRange({ start: "2030-12-31T00:00:00", end: "2031-01-02T00:00:00", allDay: true })).toBe("全天 · 跨多日");
    expect(formatExternalAppointmentRange({ start: "2030-12-31T00:00:00", end: "2031-01-01T00:00:00", allDay: true })).toBe("全天");
    expect(formatExternalAppointmentRange({ start: "2030-12-31T23:00:00", end: "2031-01-01T01:00:00", allDay: false })).toBe("23:00 – 次日 01:00");
    expect(formatExternalAppointmentRange({ start: "2030-12-30T10:00:00", end: "2031-01-02T12:00:00", allDay: false })).toBe("12-30 10:00 – 01-02 12:00");
    expect(formatExternalAppointmentRange({ start: "2030-12-30T10:00:00", end: "2030-12-30T11:30:00", allDay: false })).toBe("10:00 – 11:30");
  });

  it("toScheduleDraftFromTodo 与 localCalendarCandidates：保留起止日期、全天整日与旧 end 锚点跨月/跨年窗口", async () => {
    const { toScheduleDraftFromTodo, resolveTodoTimeWindow, timingLabel } = await import("../src/lib/todoTiming");
    const { localCalendarCandidates } = await import("../src/components/CalendarTools");
    const state = emptyState();
    state.schedule = [
      { id: "s-all", 标题: "整天", 日期: "2030-12-31", 全天: true, 开始时间: "08:00", 结束时间: "09:00", 地点: "", 备注: "", remind: false },
      { id: "s-same", 标题: "等时", 日期: "2030-12-31", 全天: false, 开始时间: "09:00", 结束时间: "09:00", 地点: "", 备注: "", remind: false },
    ];
    state.todo = [
      { id: "t-legacy", 标题: "旧锚点跨年", 优先级: "P2", 截止日期: "2031-01-01", 状态: "待办", 备注: "", timing: { start: "23:00", time: "01:00", overnightAnchor: "end" } },
      { id: "t-default", 标题: "默认锚点跨月", 优先级: "P2", 截止日期: "2030-12-30", 状态: "待办", 备注: "", timing: { start: "23:00", time: "01:00" } },
      { id: "t-all", 标题: "全天待办", 优先级: "P2", 截止日期: "2031-01-01", 状态: "待办", 备注: "" },
    ];

    // 旧 end 锚点：截止日期为结束日 2031-01-01，实际开始于 2030-12-31 23:00（跨年）。
    expect(toScheduleDraftFromTodo(state.todo[0] as TodoItem)).toMatchObject({ date: "2030-12-31", start: "23:00", end: "01:00", allDay: false });
    // 默认 start 锚点：截止日期是开始日，跨月结束落在次日 2030-12-31 01:00。
    const defaultDraft = toScheduleDraftFromTodo(state.todo[1] as TodoItem);
    expect(defaultDraft).toMatchObject({ date: "2030-12-30", start: "23:00", end: "01:00", allDay: false });
    const defaultWindow = resolveTodoTimeWindow("2030-12-30", state.todo[1].timing);
    expect(defaultWindow).toMatchObject({ startDate: "2030-12-30", endDate: "2030-12-31", reminderStamp: "2030-12-31T01:00" });
    // 跨年旧 end 锚点的统一窗口：开始于前一年 12-31，按开始/按结束的提醒基准都落在正确日期。
    expect(resolveTodoTimeWindow("2031-01-01", { start: "23:00", time: "01:00", overnightAnchor: "end", remindAtStart: true }))
      .toMatchObject({ overnight: true, startDate: "2030-12-31", endDate: "2031-01-01", reminderStamp: "2030-12-31T23:00" });
    expect(resolveTodoTimeWindow("2031-01-01", { start: "23:00", time: "01:00", overnightAnchor: "end" }).reminderStamp)
      .toBe("2031-01-01T01:00");
    expect(timingLabel({ start: "23:00", time: "01:00", overnightAnchor: "end", advance: null, repeat: "不重复" })).toContain("前日 23:00–01:00");
    // 全天待办保持全天与日期。
    expect(toScheduleDraftFromTodo(state.todo[2] as TodoItem)).toMatchObject({ date: "2031-01-01", start: "", end: "", allDay: true });

    // 实际开始日（2030-12-31）聚合：全天日程整日、等时日程 24h、旧锚点跨夜只落在 12-31 且 120 分钟。
    expect(localCalendarCandidates(state, "2030-12-31")).toMatchObject([
      { key: "schedule:s-all", start: "00:00", duration: 1440, allDay: true },
      { key: "schedule:s-same", start: "09:00", duration: 1440, allDay: false },
      { key: "todo:t-legacy", start: "23:00", duration: 120, allDay: false },
    ]);
    // 旧 end 锚点不再把前夜开始时间写到结束日；2031-01-01 只保留全天待办。
    expect(localCalendarCandidates(state, "2031-01-01")).toMatchObject([
      { key: "todo:t-all", start: "00:00", duration: 1440, allDay: true },
    ]);
    // 默认锚点的跨月跨夜只出现在开始日 2030-12-30，不会写到结束日 12-31。
    expect(localCalendarCandidates(state, "2030-12-30")).toMatchObject([
      { key: "todo:t-default", start: "23:00", duration: 120, allDay: false },
    ]);
  });

  it("UI 复制到工作台：跨多日/跨年确认后才打开草稿，单日全天与跨夜保留原字段且不弹损失确认", async () => {
    const confirm = vi.fn().mockReturnValue(true);
    Object.defineProperty(window, "confirm", { configurable: true, value: confirm });
    const events = [
      { id: "ext-allday", title: "跨年全天", start: "2030-12-31T00:00:00", end: "2031-01-02T00:00:00", allDay: true, removable: false, version: "1" },
      { id: "ext-night", title: "跨夜值守", start: "2030-12-31T23:00:00", end: "2031-01-01T01:00:00", allDay: false, removable: false, version: "1" },
      { id: "ext-singleall", title: "单日全天", start: "2030-12-31T00:00:00", end: "2031-01-01T00:00:00", allDay: true, removable: false, version: "1" },
      { id: "ext-zero", title: "零时长", start: "2030-12-31T10:00:00", end: "2030-12-31T10:00:00", allDay: false, removable: false, version: "1" },
    ];
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command !== "calendar_request") return null as never;
      const input = (args as { input: Record<string, unknown> }).input;
      if (input.op === "list") return { calendars: [{ id: "cal-1", name: "演示日历" }] } as never;
      if (input.op === "read") return { events } as never;
      return { ok: true } as never;
    });
    const onOpenScheduleDraft = vi.fn();
    render(<><ConnectionProbe /><CalendarTools date="2030-12-31" state={emptyState()} onOpenScheduleDraft={onOpenScheduleDraft} /></>);
    fireEvent.click(screen.getByRole("button", { name: "系统日历" }));
    fireEvent.click(screen.getByRole("button", { name: "连接 Windows 日历" }));
    await screen.findByRole("option", { name: "演示日历" });
    fireEvent.change(screen.getByLabelText("选择日历"), { target: { value: "cal-1" } });
    await screen.findByText("跨年全天");
    expect(screen.getByTestId("cal-conn").textContent).toBe("ready");

    const copy = (title: string) => {
      const row = screen.getByText(title).closest(".tc-item") as HTMLElement;
      fireEvent.click(within(row).getByRole("button", { name: "复制到工作台" }));
    };
    // 列表行展示跨多日/跨夜的真实起止日期，不再只给时分。
    expect(screen.getByText("全天 · 跨多日")).toBeTruthy();
    expect(screen.getByText("23:00 – 次日 01:00")).toBeTruthy();

    // 1) 单日全天：保留全天；不弹损失确认；不写原时段。
    copy("单日全天");
    expect(confirm).not.toHaveBeenCalled();
    expect(onOpenScheduleDraft).toHaveBeenCalledTimes(1);
    const singleAll = onOpenScheduleDraft.mock.calls[0][0];
    expect(singleAll).toMatchObject({ title: "单日全天", date: "2030-12-31", allDay: true, start: "", end: "" });
    expect(singleAll.note).not.toContain("原时段");
    expect(singleAll.note).toContain("[系统日历副本 windows:cal-1:ext-singleall:2030-12-31T00:00:00]");

    // 2) 跨夜（结束次日且结束时刻早于开始）：本地可跨夜表达，不弹损失确认。
    copy("跨夜值守");
    expect(confirm).not.toHaveBeenCalled();
    expect(onOpenScheduleDraft).toHaveBeenCalledTimes(2);
    const night = onOpenScheduleDraft.mock.calls[1][0];
    expect(night).toMatchObject({ title: "跨夜值守", date: "2030-12-31", allDay: false, start: "23:00", end: "01:00" });
    expect(night.note).not.toContain("原时段");

    // 3) 跨年多日全天：先确认损失；取消则不打开草稿。
    confirm.mockReturnValueOnce(false);
    copy("跨年全天");
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(String(confirm.mock.calls[0][0])).toContain("跨多日");
    expect(String(confirm.mock.calls[0][0])).toContain("备注");
    expect(onOpenScheduleDraft).toHaveBeenCalledTimes(2);
    confirm.mockReturnValue(true);
    copy("跨年全天");
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(onOpenScheduleDraft).toHaveBeenCalledTimes(3);
    const multiAll = onOpenScheduleDraft.mock.calls[2][0];
    expect(multiAll).toMatchObject({ title: "跨年全天", date: "2030-12-31", allDay: true, start: "", end: "" });
    expect(multiAll.note).toContain("原时段 2030-12-31T00:00:00 至 2031-01-02T00:00:00");
    expect(multiAll.note).toContain("仅保留开始日");

    // 4) end==start：不把零时长悄悄变成 24h，明确确认并按无结束时刻保留。
    copy("零时长");
    expect(confirm).toHaveBeenCalledTimes(3);
    expect(String(confirm.mock.calls[2][0])).toContain("结束时间与开始时间相同");
    expect(onOpenScheduleDraft).toHaveBeenCalledTimes(4);
    const zero = onOpenScheduleDraft.mock.calls[3][0];
    expect(zero).toMatchObject({ title: "零时长", date: "2030-12-31", allDay: false, start: "10:00", end: "" });
    expect(zero.note).toContain("原时段 2030-12-31T10:00:00 至 2030-12-31T10:00:00");
  });

  it("UI 本地事项带入：全天写入 allDay/00:00/1440，跨夜与旧 end 锚点按统一窗口写入 duration", async () => {
    Object.defineProperty(window, "confirm", { configurable: true, value: vi.fn(() => true) });
    const state = emptyState();
    state.schedule = [
      { id: "s-all", 标题: "整天", 日期: "2030-12-31", 开始时间: "", 结束时间: "", 全天: true, 地点: "", 备注: "", remind: false },
    ];
    state.todo = [
      { id: "t-all", 标题: "全天待办", 优先级: "P2", 截止日期: "2030-12-31", 状态: "待办", 备注: "" },
      { id: "t-legacy", 标题: "旧锚点跨年", 优先级: "P2", 截止日期: "2031-01-01", 状态: "待办", 备注: "", timing: { start: "23:00", time: "01:00", overnightAnchor: "end" } },
    ];
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command !== "calendar_request") return null as never;
      const input = (args as { input: Record<string, unknown> }).input;
      if (input.op === "list") return { calendars: [{ id: "cal-1", name: "演示日历" }] } as never;
      if (input.op === "read") return { events: [] } as never;
      if (input.op === "add") return { ok: true } as never;
      return { ok: true } as never;
    });
    render(<><ConnectionProbe /><CalendarTools date="2030-12-31" state={state} onOpenScheduleDraft={vi.fn()} /></>);
    fireEvent.click(screen.getByRole("button", { name: "系统日历" }));
    fireEvent.click(screen.getByRole("button", { name: "连接 Windows 日历" }));
    await screen.findByRole("option", { name: "演示日历" });
    fireEvent.change(screen.getByLabelText("选择日历"), { target: { value: "cal-1" } });
    await screen.findByText("所选日历当天暂无安排");

    const selectSource = () => screen.getByLabelText("从本地事项带入") as HTMLSelectElement;
    const title = () => screen.getByLabelText("日程标题") as HTMLInputElement;
    const time = () => screen.getByLabelText("开始时间") as HTMLInputElement;
    const duration = () => screen.getByLabelText("持续分钟") as HTMLInputElement;
    const allDay = () => screen.getByRole("checkbox", { name: "全天" }) as HTMLInputElement;
    const add = async () => {
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "新增到所选日历" })); });
    };
    const addCalls = () => vi.mocked(invoke).mock.calls
      .filter(([command, args]) => command === "calendar_request" && (args as { input: { op?: string } }).input.op === "add")
      .map(([, args]) => (args as { input: Record<string, unknown> }).input);

    // 本地全天日程：选项显示全天；带入后为 全天 + 00:00 + 1440。
    await screen.findByRole("option", { name: "日程 · 全天 · 整天" });
    fireEvent.change(selectSource(), { target: { value: "schedule:s-all" } });
    expect(title().value).toBe("整天");
    expect(allDay().checked).toBe(true);
    expect(time().value).toBe("00:00");
    expect(time().disabled).toBe(true);
    expect(duration().value).toBe("1440");
    expect(duration().disabled).toBe(true);
    await add();
    await waitFor(() => expect(addCalls()).toHaveLength(1));
    expect(addCalls()[0]).toMatchObject({ op: "add", confirmed: true, date: "2030-12-31", title: "整天", time: "00:00", duration: 1440, allDay: true });

    // 全天待办：同样整日写入。
    fireEvent.change(selectSource(), { target: { value: "todo:t-all" } });
    expect(allDay().checked).toBe(true);
    expect(duration().value).toBe("1440");
    await add();
    await waitFor(() => expect(addCalls()).toHaveLength(2));
    expect(addCalls()[1]).toMatchObject({ title: "全天待办", time: "00:00", duration: 1440, allDay: true });

    // 旧 end 锚点跨年跨夜待办：只在 2030-12-31 出现，23:00 起 120 分钟（不是写到 2031-01-01）。
    expect(screen.queryByRole("option", { name: /旧锚点跨年/ })).toBeTruthy();
    fireEvent.change(selectSource(), { target: { value: "todo:t-legacy" } });
    expect(title().value).toBe("旧锚点跨年");
    expect(allDay().checked).toBe(false);
    expect(time().value).toBe("23:00");
    expect(duration().value).toBe("120");
    await add();
    await waitFor(() => expect(addCalls()).toHaveLength(3));
    expect(addCalls()[2]).toMatchObject({ date: "2030-12-31", title: "旧锚点跨年", time: "23:00", duration: 120, allDay: false });
  });
});

function ConnectionProbe() {
  const connection = useCalendarConnection();
  return <span data-testid="cal-conn">{connection}</span>;
}

describe("R11 通知权限拒绝退避与重新授权补检", () => {
  it("拒绝后 30s 轮询/focus/唤醒不再 requestPermission；15 分钟补检窗口内重新授权会补发一次并持久去重", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-21T10:00:00"));
    const {
      useReminders,
      SCHEDULE_NOTIFIED_STORAGE_KEY,
      SCHEDULE_PERMISSION_BACKOFF_KEY,
    } = await import("../src/hooks/useReminders");
    vi.mocked(isPermissionGranted).mockResolvedValue(false);
    vi.mocked(requestPermission).mockResolvedValue("denied");
    const onNotice = vi.fn();
    const hook = renderHook(() => useReminders({ schedule: [reminderEvent()], todo: [] }, onNotice));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(sendNotification).not.toHaveBeenCalled();
    expect(onNotice).toHaveBeenCalledTimes(1);
    expect(Number(localStorage.getItem(SCHEDULE_PERMISSION_BACKOFF_KEY))).toBe(Date.now());
    expect(vi.mocked(transact)).toHaveBeenCalledTimes(1);

    // 30s × 2 + focus + visibilitychange 唤醒：只读检查权限，不再次 requestPermission，也不重复回执。
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
    });
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(sendNotification).not.toHaveBeenCalled();
    expect(onNotice).toHaveBeenCalledTimes(1);
    expect(vi.mocked(transact)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(isPermissionGranted).mock.calls.length).toBeGreaterThan(1);

    // 仍在 15 分钟补检窗口内，用户到系统设置重新授权：下一次 30s 检查立即补发并持久去重。
    vi.mocked(isPermissionGranted).mockResolvedValue(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(sendNotification).toHaveBeenCalledTimes(1);
    const payload = JSON.stringify(vi.mocked(sendNotification).mock.calls[0][0]);
    expect(payload).not.toContain("绝密复诊");
    expect(payload).not.toContain("三甲医院");
    expect(localStorage.getItem(SCHEDULE_NOTIFIED_STORAGE_KEY)).toContain("ev-retry");
    expect(requestPermission).toHaveBeenCalledTimes(1);

    // 后续轮询、唤醒与重挂载（模拟重启）都不会重复发送。
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    await act(async () => { window.dispatchEvent(new Event("focus")); await Promise.resolve(); });
    hook.unmount();
    const remount = renderHook(() => useReminders({ schedule: [reminderEvent()], todo: [] }, onNotice));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(sendNotification).toHaveBeenCalledTimes(1);
    expect(requestPermission).toHaveBeenCalledTimes(1);
    remount.unmount();
  });

  it("30 分钟退避到期后，新的到期日程才允许再次请求权限；窗口外不补发", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-21T10:00:00"));
    const { useReminders, SCHEDULE_PERMISSION_BACKOFF_MS } = await import("../src/hooks/useReminders");
    expect(SCHEDULE_PERMISSION_BACKOFF_MS).toBe(30 * 60 * 1000);
    vi.mocked(isPermissionGranted).mockResolvedValue(false);
    vi.mocked(requestPermission).mockResolvedValueOnce("denied").mockResolvedValueOnce("granted");
    const onNotice = vi.fn();
    const first = reminderEvent();
    const later = reminderEvent({ id: "ev-later", 标题: "后来的日程", 开始时间: "10:29", 结束时间: "11:29" });
    const hook = renderHook(
      ({ schedule }: { schedule: ScheduleEvent[] }) => useReminders({ schedule, todo: [] }, onNotice),
      { initialProps: { schedule: [first] } },
    );
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(sendNotification).not.toHaveBeenCalled();

    // 29 分钟后，新日程到期：仍在退避期，只检查不弹权限请求。
    await act(async () => { await vi.advanceTimersByTimeAsync(29 * 60_000); });
    hook.rerender({ schedule: [first, later] });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(sendNotification).not.toHaveBeenCalled();

    // 满 30 分钟退避后，新的到期日程触发一次新的权限请求；授予后补发并持久去重。
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(requestPermission).toHaveBeenCalledTimes(2);
    expect(sendNotification).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("wb_schedule_notified_v1")).toContain("ev-later");
    expect(onNotice).toHaveBeenCalledTimes(1);
    hook.unmount();
  });

  it("超过 15 分钟补检窗口后，即使重新授权也不再补发过期日程", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-21T10:00:00"));
    const { useReminders, SCHEDULE_NOTIFIED_STORAGE_KEY } = await import("../src/hooks/useReminders");
    vi.mocked(isPermissionGranted).mockResolvedValue(false);
    vi.mocked(requestPermission).mockResolvedValue("denied");
    const hook = renderHook(() => useReminders({ schedule: [reminderEvent()], todo: [] }));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(requestPermission).toHaveBeenCalledTimes(1);

    // 到 10:17 已超过 15 分钟补检窗口；重新授权后只读检查也不会补发过期提醒。
    await act(async () => { await vi.advanceTimersByTimeAsync(17 * 60_000); });
    vi.mocked(isPermissionGranted).mockResolvedValue(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(sendNotification).not.toHaveBeenCalled();
    expect(localStorage.getItem(SCHEDULE_NOTIFIED_STORAGE_KEY)).toBeNull();
    expect(requestPermission).toHaveBeenCalledTimes(1);
    hook.unmount();
  });
});

describe("R16 系统日历连接结果接入能力页并标注 5 分钟时效", () => {
  it("calendarConnection：ready 5 分钟后自动回到 unchecked，重复上报刷新时效，状态订阅实时更新", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-22T10:00:00"));
    const {
      reportCalendarConnection,
      useCalendarConnection,
      calendarConnectionStatus,
      CALENDAR_CONNECTION_TTL_MS,
      classifyCalendarConnectionError,
    } = await import("../src/lib/calendarConnection");
    expect(CALENDAR_CONNECTION_TTL_MS).toBe(5 * 60_000);
    const connection = renderHook(() => useCalendarConnection());
    expect(connection.result.current).toBe("unchecked");
    expect(calendarConnectionStatus()).toBe("unchecked");

    act(() => reportCalendarConnection("ready"));
    expect(connection.result.current).toBe("ready");
    await act(async () => { vi.advanceTimersByTime(4 * 60_000); });
    expect(connection.result.current).toBe("ready");
    // 4 分钟时再次成功读取，刷新 5 分钟时效。
    act(() => reportCalendarConnection("ready"));
    await act(async () => { vi.advanceTimersByTime(4 * 60_000); });
    expect(connection.result.current).toBe("ready");
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(connection.result.current).toBe("unchecked");
    expect(calendarConnectionStatus()).toBe("unchecked");
    expect(vi.getTimerCount()).toBe(0);

    // 失败状态同样会被订阅者看到，并可被断开/未检测覆盖。
    act(() => reportCalendarConnection("need_auth"));
    expect(connection.result.current).toBe("need_auth");
    act(() => reportCalendarConnection("unavailable"));
    expect(connection.result.current).toBe("unavailable");
    act(() => reportCalendarConnection("need_setup"));
    expect(connection.result.current).toBe("need_setup");
    act(() => reportCalendarConnection("unchecked"));
    expect(connection.result.current).toBe("unchecked");
    expect(vi.getTimerCount()).toBe(0);

    // 权限/授权类错误归入 need_auth，其余为 unavailable。
    expect(classifyCalendarConnectionError("无法完成操作，请检查系统日历权限、经典 Outlook 配置或事项是否已变更，刷新后重试")).toBe("need_auth");
    expect(classifyCalendarConnectionError(new Error("access denied"))).toBe("need_auth");
    expect(classifyCalendarConnectionError("日历服务不可用")).toBe("unavailable");
    expect(classifyCalendarConnectionError("日历操作超时，请先刷新确认状态")).toBe("unavailable");
  });

  it("deriveAgentCapabilities：system_calendar 五种状态如实派生，可用/未检测文案标出 5 分钟时效", async () => {
    const { deriveAgentCapabilities, CAPABILITY_STATUS_LABELS } = await import("../src/lib/agentCapabilities");
    const calendarOf = (state?: CapabilityRuntimeInput["systemCalendar"]) =>
      deriveAgentCapabilities({ ...baseRuntime(), systemCalendar: state }).find((item) => item.id === "system_calendar")!;

    expect(calendarOf().status).toBe("unchecked");
    for (const [state, expected] of [
      ["ready", "ready"],
      ["need_auth", "need_auth"],
      ["need_setup", "need_setup"],
      ["unavailable", "unavailable"],
      ["unchecked", "unchecked"],
    ] as const) {
      const item = calendarOf(state);
      expect(item.status, state).toBe(expected);
      expect(item.statusLabel).toBe(CAPABILITY_STATUS_LABELS[expected]);
      expect(item.actionTarget).toBe("schedule");
    }
    expect(calendarOf("ready").detail).toContain("5 分钟");
    expect(calendarOf("ready").detail).toContain("自动失效");
    expect(calendarOf().detail).toContain("5 分钟");
    expect(calendarOf("need_auth").detail).toContain("授权");
    expect(calendarOf("need_setup").detail).toContain("Windows 日历");
    expect(calendarOf("unavailable").detail).toContain("连接器");
    // 日历状态与是否联网无关：断网不会把已检测到的连接伪造为可用或不可用。
    const offline = deriveAgentCapabilities({ ...baseRuntime({ isOnline: false }), systemCalendar: "ready" }).find((item) => item.id === "system_calendar")!;
    expect(offline.status).toBe("ready");
  });

  it("AgentCapabilitiesPanel：接入 calendarConnection，连接成功后显示可用与时效文案，5 分钟后自动回到未检测", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-22T10:00:00"));
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "offline_transcribe_status") return { available: false } as never;
      return null as never;
    });
    const { reportCalendarConnection } = await import("../src/lib/calendarConnection");
    const { isOnline: _isOnline, ...runtime } = baseRuntime();
    render(
      <AgentCapabilitiesPanel
        runtime={runtime}
        onFillDraft={vi.fn()}
        onNavigate={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const card = () => screen.getByText("系统日历连接（Windows 日历 / 经典 Outlook）").closest(".agent-cap-card") as HTMLElement;
    expect(card().dataset.status).toBe("unchecked");
    expect(card().textContent).toContain("5 分钟");
    expect(card().textContent).toContain("尚未检测");

    act(() => reportCalendarConnection("ready"));
    expect(card().dataset.status).toBe("ready");
    expect(card().textContent).toContain("可用");
    expect(card().textContent).toContain("最近 5 分钟内已连接");
    expect(card().textContent).toContain("自动失效");

    act(() => reportCalendarConnection("need_auth"));
    expect(card().dataset.status).toBe("need_auth");
    expect(card().textContent).toContain("需授权");

    act(() => reportCalendarConnection("ready"));
    await act(async () => { vi.advanceTimersByTime(5 * 60_000); });
    expect(card().dataset.status).toBe("unchecked");
    expect(card().textContent).toContain("尚未检测");
    expect(card().textContent).toContain("5 分钟");
  });

  it("CalendarTools：list 成功→ready，read 失败→need_auth，断开→unchecked，空列表→need_setup，普通失败→unavailable", async () => {
    let listMode: "ok" | "empty" | "error" = "ok";
    let readFail = false;
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command !== "calendar_request") return null as never;
      const input = (args as { input: { op?: string } }).input;
      if (input.op === "list") {
        if (listMode === "error") throw new Error("日历服务不可用");
        return { calendars: listMode === "empty" ? [] : [{ id: "cal-1", name: "演示日历" }] } as never;
      }
      if (input.op === "read") {
        if (readFail) throw new Error("无法完成操作，请检查系统日历权限、经典 Outlook 配置或事项是否已变更，刷新后重试");
        return { events: [] } as never;
      }
      return { ok: true } as never;
    });
    render(<><ConnectionProbe /><CalendarTools date="2030-12-31" state={emptyState()} onOpenScheduleDraft={vi.fn()} /></>);
    const connection = () => screen.getByTestId("cal-conn").textContent;
    expect(connection()).toBe("unchecked");
    fireEvent.click(screen.getByRole("button", { name: "系统日历" }));
    fireEvent.click(screen.getByRole("button", { name: "连接 Windows 日历" }));
    await screen.findByRole("option", { name: "演示日历" });
    expect(connection()).toBe("ready");

    fireEvent.change(screen.getByLabelText("选择日历"), { target: { value: "cal-1" } });
    await waitFor(() => {
      expect(vi.mocked(invoke).mock.calls.some(([cmd, args]) => cmd === "calendar_request"
        && (args as { input: { op?: string } }).input.op === "read")).toBe(true);
    });
    expect(connection()).toBe("ready");

    // read 失败（后端把权限/授权失败统一成带“权限”的文案）→ need_auth。
    readFail = true;
    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    await screen.findByText(/请检查系统日历权限/);
    expect(connection()).toBe("need_auth");

    // 断开连接 → 回到未检测，并清空日历列表。
    fireEvent.click(screen.getByRole("button", { name: "断开" }));
    expect(connection()).toBe("unchecked");
    expect(screen.getByRole("button", { name: "连接 Windows 日历" })).toBeTruthy();

    // list 成功但没有日历 → need_setup。
    listMode = "empty";
    fireEvent.click(screen.getByRole("button", { name: "连接 Windows 日历" }));
    await screen.findByText(/没有可用日历/);
    expect(connection()).toBe("need_setup");

    // list 普通失败 → unavailable。
    listMode = "error";
    fireEvent.click(screen.getByRole("button", { name: "连接 Windows 日历" }));
    await screen.findByText(/日历服务不可用/);
    expect(connection()).toBe("unavailable");
  });
});

class AudioStub extends EventTarget {
  src = ""; volume = 1; currentTime = 0; duration = 180; readyState = 1; paused = true; ended = false; error: { code: number } | null = null;
  removeAttribute(name: string) { if (name === "src") this.src = ""; }
  load() { this.currentTime = 0; this.ended = false; this.error = null; }
  play = vi.fn(async () => { this.paused = false; this.dispatchEvent(new Event("play")); });
  pause() { this.paused = true; this.dispatchEvent(new Event("pause")); }
}
const musicSong = (id: string, source = "netease"): Song => ({ id, source, name: id, artist: "artist", album: "", pic: "", durationMs: 0 });
const localSong = (id: string): Song => ({ ...musicSong(id, "local"), localUrl: `blob:${id}` });

describe("M01/M02 临时混播被覆盖后的恢复按钮与综合队列不变", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("Audio", AudioStub);
    vi.stubGlobal("PointerEvent", class extends MouseEvent {
      pointerId: number;
      pointerType = "mouse";
      constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
    });
    vi.mocked(invoke).mockImplementation((name: string) => Promise.resolve(name === "music_play_url" ? "queue-url" : "") as never);
    localStorage.clear();
  });

  afterEach(async () => {
    cleanup();
    try {
      const { player } = await import("../src/lib/player");
      player.dispose();
    } catch { /* the module may already be reset by the next test */ }
    vi.unstubAllGlobals();
  });

  it("含手工追加的前一临时混播被新队列覆盖后，队列抽屉可恢复 [L,N,M,manual]、暂停在原索引且综合队列 [A,B,C] 不变", async () => {
    const { player } = await import("../src/lib/player");
    await player.playPlaylist(["A", "B", "C"].map(localSong), 0, true);
    expect(player.queueFor("mixed").map((song) => song.id)).toEqual(["A", "B", "C"]);

    // 形成临时混播 [L,N,M]，播放 N（index=1），再手动追加 manual。
    await player.setQueue(["L", "M"].map(localSong), 0);
    player.queueTrack(musicSong("N"), "next", true);
    expect(player.queue.map((song) => song.id)).toEqual(["L", "N", "M"]);
    await player.playAt(1);
    player.queueTrack(musicSong("manual"), "end", true);
    expect(player.queue.map((song) => song.id)).toEqual(["L", "N", "M", "manual"]);
    expect(player.index).toBe(1);
    expect(player.song?.id).toBe("N");
    expect(player.previousMixSize).toBe(0);

    // 从另一队列形成 [X,Q,Y]，覆盖前一临时混播与手工追加项。
    await player.setQueue(["X", "Y"].map(localSong), 0);
    player.queueTrack(musicSong("Q"), "next", true);
    expect(player.queue.map((song) => song.id)).toEqual(["X", "Q", "Y"]);
    expect(player.previousMixSize).toBe(4);
    expect(player.activeSource).toBe("temporary");

    const { MusicQueue } = await import("../src/components/music/PlayerParts");
    const view = render(<MusicQueue open onClose={() => {}} source={player.queueSource} />);
    await act(async () => {});

    // 覆盖发生后按钮可见并带数量与“切换时暂停”文案。
    const restore4 = screen.getByRole("button", { name: "恢复上次临时混播（4 首，切换时暂停）" });
    expect(document.querySelector(".mp-list-body")?.textContent).toContain("X");
    expect(document.querySelector(".mp-list-body")?.textContent).not.toContain("manual");
    expect(player.audio.paused).toBe(false);

    // 点击恢复：临时队列换回 [L,N,M,manual]，索引回到 N，播放暂停，综合队列不动。
    fireEvent.click(restore4);
    await act(async () => {});
    expect(player.activeSource).toBe("temporary");
    expect(player.queue.map((song) => song.id)).toEqual(["L", "N", "M", "manual"]);
    expect(player.index).toBe(1);
    expect(player.song?.id).toBe("N");
    expect(player.playing).toBe(false);
    expect(player.audio.paused).toBe(true);
    expect(player.queueFor("mixed").map((song) => song.id)).toEqual(["A", "B", "C"]);
    expect(document.querySelector(".mp-list-body")?.textContent).toContain("manual");
    expect(document.querySelector(".mp-queue-item.on")?.textContent).toContain("N");
    expect(screen.getByText("临时混播 · 播放队列（4）")).toBeTruthy();
    expect(screen.getByRole("button", { name: "恢复上次临时混播（3 首，切换时暂停）" })).toBeTruthy();

    // 再点一次可切回 X/Q/Y（两层切换），综合队列始终未变。
    fireEvent.click(screen.getByRole("button", { name: "恢复上次临时混播（3 首，切换时暂停）" }));
    await act(async () => {});
    expect(player.queue.map((song) => song.id)).toEqual(["X", "Q", "Y"]);
    expect(player.index).toBe(0);
    expect(player.song?.id).toBe("X");
    expect(player.audio.paused).toBe(true);
    expect(player.queueFor("mixed").map((song) => song.id)).toEqual(["A", "B", "C"]);
    view.unmount();
  });

  it("只保留一层撤销；清空当前临时队列仍可取回上一份，清空后默认视图回落到综合队列", async () => {
    const { player } = await import("../src/lib/player");
    await player.playPlaylist(["A", "B"].map(localSong), 0, true);
    await player.setQueue(["L", "M"].map(localSong), 0);
    player.queueTrack(musicSong("N"), "next", true);
    player.addToCurrentQueue([localSong("manual")]);
    await player.setQueue(["X", "Y"].map(localSong), 0);
    player.queueTrack(musicSong("Q"), "next", true);
    // 第二次覆盖只保留最近一份（[X,Q,Y]），第一份需在覆盖前撤销；这是单槽撤销的已知边界。
    await player.setQueue(["P", "R"].map(localSong), 0);
    player.queueTrack(musicSong("S"), "next", true);
    expect(player.previousMixSize).toBe(3);
    expect(player.queueFor("mixed").map((song) => song.id)).toEqual(["A", "B"]);

    const { MusicQueue } = await import("../src/components/music/PlayerParts");
    const view = render(<MusicQueue open onClose={() => {}} source={player.queueSource} />);
    await act(async () => {});
    expect(screen.getByRole("button", { name: "恢复上次临时混播（3 首，切换时暂停）" })).toBeTruthy();

    // 清空当前临时队列：上一份撤销快照仍保留，视图不应停留在隐藏页签的空“临时混播”。
    act(() => { player.clearQueue("temporary"); });
    await act(async () => {});
    expect(player.queue).toEqual([]);
    expect(player.previousMixSize).toBe(3);
    expect(screen.getByText("综合 · 播放队列（2）")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "综合队列" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("button", { name: "恢复上次临时混播（3 首，切换时暂停）" })).toBeTruthy();

    // 清空后仍可恢复上一份 [X,Q,Y]；被清空的这份不进历史，按钮消失。
    fireEvent.click(screen.getByRole("button", { name: "恢复上次临时混播（3 首，切换时暂停）" }));
    await act(async () => {});
    expect(player.activeSource).toBe("temporary");
    expect(player.queue.map((song) => song.id)).toEqual(["X", "Q", "Y"]);
    expect(player.index).toBe(0);
    expect(player.song?.id).toBe("X");
    expect(player.audio.paused).toBe(true);
    expect(player.previousMixSize).toBe(0);
    expect(screen.queryByRole("button", { name: /恢复上次临时混播/ })).toBeNull();
    expect(player.queueFor("mixed").map((song) => song.id)).toEqual(["A", "B"]);
    view.unmount();
  });

  it("当前正在播放其他队列时恢复临时混播：临时页签换回上一份但不打断当前播放，文案如实说明", async () => {
    const { player } = await import("../src/lib/player");
    await player.playPlaylist(["A", "B"].map(localSong), 0, true);
    await player.setQueue(["L", "M"].map(localSong), 0);
    player.queueTrack(musicSong("N"), "next", true);
    player.addToCurrentQueue([localSong("manual")]);
    await player.setQueue(["X", "Y"].map(localSong), 0);
    player.queueTrack(musicSong("Q"), "next", true);
    // 覆盖发生后用户没有立即撤销，而是先播放另一个队列 [Z]。
    await player.setQueue(["Z"].map(localSong), 0);
    expect(player.activeSource).toBe("local");
    expect(player.previousMixSize).toBe(4);
    expect(player.audio.paused).toBe(false);

    const { MusicQueue } = await import("../src/components/music/PlayerParts");
    const view = render(<MusicQueue open onClose={() => {}} source={player.queueSource} />);
    await act(async () => {});
    expect(screen.getByText("本地 · 播放队列（1）")).toBeTruthy();
    // 非临时播放中按钮不承诺“切换时暂停”，而是如实说明不打断当前播放。
    const restore4 = screen.getByRole("button", { name: "恢复上次临时混播（4 首，不打断当前播放）" });
    fireEvent.click(restore4);
    await act(async () => {});
    expect(player.activeSource).toBe("local");
    expect(player.queue.map((song) => song.id)).toEqual(["Z"]);
    expect(player.song?.id).toBe("Z");
    expect(player.audio.paused).toBe(false);
    expect(player.playingIndexFor("temporary")).toBe(-1);
    // 抽屉切到临时混播页签，显示恢复的 [L,N,M,manual]；未激活所以没有当前项高亮。
    expect(screen.getByText("临时混播 · 播放队列（4）")).toBeTruthy();
    expect(document.querySelector(".mp-list-body")?.textContent).toContain("manual");
    expect(document.querySelector(".mp-queue-item.on")).toBeNull();
    expect(screen.getByText(/当前播放不受影响/)).toBeTruthy();
    expect(player.queueFor("temporary").map((song) => song.id)).toEqual(["L", "N", "M", "manual"]);
    expect(player.queueFor("mixed").map((song) => song.id)).toEqual(["A", "B"]);
    expect(player.previousMixSize).toBe(3);
    expect(screen.getByRole("button", { name: "恢复上次临时混播（3 首，不打断当前播放）" })).toBeTruthy();
    view.unmount();
  });
});

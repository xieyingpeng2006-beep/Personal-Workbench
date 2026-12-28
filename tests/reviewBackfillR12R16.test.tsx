import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { Modal } from "../src/components/Modal";
import { CalendarTools } from "../src/components/CalendarTools";
import { useCalendarWeather } from "../src/lib/calendarWeather";
import { dueItems, plainTaskDue, type Job } from "../src/lib/taskCenter";
import { timing, timingLabel } from "../src/lib/todoTiming";
import { parseAgentModels } from "../src/lib/agentModels";
import { hostedSearch, resolveWebSearchRoute } from "../src/lib/publicSearch";
import {
  LEGACY_WEB_SEARCH_SESSION_SOURCE_PREFIX,
  loadPublicSearchEngine,
  loadWebSearchSource,
  savePublicSearchEngine,
  saveWebSearchSource,
  WEB_SEARCH_SETTINGS_CHANGED_EVENT,
  WEB_SEARCH_SOURCE_KEY,
} from "../src/lib/webSearchSettings";
import type { AppState } from "../src/lib/types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

function emptyState(): AppState {
  return {
    schedule: [],
    todo: [],
    txn: [],
    accounts: [],
    settings: { budget: 0, reduceTransparency: false, taskFile: "" },
  };
}

function WeatherProbe() {
  const weather = useCalendarWeather();
  return <span data-testid="weather-probe">{weather.city.name}:{String(weather.pref.enabled)}</span>;
}

describe("R12–R16 审查补缺回归", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("R12：全天待办仅支持当天 / 提前 1 天 / 提前 1 周的 09:00 提醒，并有统一触发键", async () => {
    const parsed = timing({ time: "", advance: 1440, repeat: "不重复" }, "2026-12-22");
    expect(parsed).toMatchObject({ time: "", advance: 1440 });
    expect(timingLabel(parsed)).toContain("提前 1 天 09:00 提醒");
    const state = emptyState();
    state.todo = [{
      id: "all-day", 标题: "全天任务", 优先级: "P2", 状态: "待办", 截止日期: "2026-12-22",
      focus: false, parent_id: "", 备注: "", timing: parsed,
    }];
    expect(dueItems(state, new Date("2026-12-21T08:59"))).toEqual([]);
    expect(dueItems(state, new Date("2026-12-21T09:00"))[0].key).toBe("2026-12-22T09:00/1440");
    const week = timing({ time: "", advance: 10080, repeat: "不重复" }, "2026-12-22")!;
    expect(timingLabel(week)).toContain("提前 1 周 09:00 提醒");
    expect(() => timing({ time: "", advance: 15, repeat: "不重复" }, "2026-12-22")).toThrow(/待办日期、时间和重复规则/);

    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<Modal type="todo" state={emptyState()} onSave={onSave} onClose={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText("例如：写本周周报"), { target: { value: "全天写周报" } });
    // 默认全天模式：无需时间即可选择日级提前量
    const reminder = screen.getByRole("combobox", { name: "提醒" }) as HTMLSelectElement;
    expect(reminder.disabled).toBe(false);
    fireEvent.change(reminder, { target: { value: "1440" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "保存" })); });
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][2]).toMatchObject({
      timing: { time: "", start: undefined, advance: 1440, repeat: "不重复" },
    });
  });

  it("R12：普通任务只有到点通知才提醒，且 last 防止重复通知", () => {
    const job: Job = {
      id: "p", title: "普通任务", status: "待处理", date: "2026-12-22", time: "09:00",
      source: "手动", note: "", notify: true,
    };
    expect(plainTaskDue(job, new Date("2026-12-22T08:59"))).toBe("");
    expect(plainTaskDue(job, new Date("2026-12-22T09:00"))).toBe("2026-12-22T09:00");
    expect(plainTaskDue({ ...job, last: "2026-12-22T09:00" }, new Date("2026-12-22T09:01"))).toBe("");
    expect(plainTaskDue({ ...job, notify: false }, new Date("2026-12-22T09:01"))).toBe("");
    expect(plainTaskDue({ ...job, cycle: "每天" }, new Date("2026-12-22T09:01"))).toBe("");
    expect(plainTaskDue(job, new Date("2026-12-23T10:01"))).toBe("");
  });

  it("R14：全天写入保留整日，旧跨月待办归在实际开始日",async()=>{
    const { localCalendarCandidates }=await import("../src/components/CalendarTools");
    const state=emptyState();
    state.schedule=[{id:"s",标题:"整天",日期:"2030-10-31",全天:true,开始时间:"",结束时间:"",地点:"",备注:"",remind:false}];
    state.todo=[{id:"t",标题:"夜间",截止日期:"2030-11-01",优先级:"P2",状态:"待办",备注:"",focus:false,parent_id:"",
      timing:{start:"23:00",time:"01:00",overnightAnchor:"end"}}];
    expect(localCalendarCandidates(state,"2030-10-31")).toMatchObject([
      {start:"00:00",duration:1440,allDay:true},{start:"23:00",duration:120,allDay:false}]);
    expect(localCalendarCandidates(state,"2030-11-01")).toHaveLength(0);
  });

  it("R14：外部事项复制写入来源标记防重，本地事项带入记录来源并提示重复，原项可打开", async () => {
    const confirm = vi.fn().mockReturnValue(true);
    Object.defineProperty(window, "confirm", { configurable: true, value: confirm });
    const state = emptyState();
    state.schedule = [{
      id: "s-local", 标题: "本地评审", 日期: "2030-11-11", 开始时间: "09:00", 结束时间: "10:30",
      全天: false, 地点: "", 备注: "", remind: false,
    }];
    vi.mocked(invoke).mockImplementation(async (command: string, args?: unknown) => {
      if (command === "calendar_request") {
        const input = (args as { input: Record<string, unknown> }).input;
        if (input.op === "list") return { calendars: [{ id: "cal-1", name: "演示日历" }] };
        if (input.op === "read") return {
          events: [{
            id: "ext-1", title: "外部评审", start: "2030-11-11T15:00:00", end: "2030-11-11T16:00:00",
            allDay: false, removable: true, version: "1",
          }],
        };
        return { ok: true };
      }
      if (command === "cancel_request") return null;
      return null;
    });
    const onOpenScheduleDraft = vi.fn();
    render(<CalendarTools date="2030-11-11" state={state} onOpenScheduleDraft={onOpenScheduleDraft} />);
    fireEvent.click(screen.getByRole("button", { name: "系统日历" }));
    fireEvent.click(screen.getByRole("button", { name: "连接 Windows 日历" }));
    await screen.findByRole("option", { name: "演示日历" });
    fireEvent.change(screen.getByLabelText("选择日历"), { target: { value: "cal-1" } });
    await screen.findByText("外部评审");

    fireEvent.click(screen.getByRole("button", { name: "复制到工作台" }));
    expect(onOpenScheduleDraft).toHaveBeenCalledTimes(1);
    const draft = onOpenScheduleDraft.mock.calls[0][0];
    expect(draft).toMatchObject({ title: "外部评审", date: "2030-11-11", start: "15:00", end: "16:00" });
    expect(draft.note).toContain("[系统日历副本 windows:cal-1:ext-1:2030-11-11T15:00:00]");

    // 备注中的来源标记已存在时显示“已在工作台”，不再提供重复复制
    const withCopy = {
      ...state,
      schedule: [...state.schedule, {
        id: "copy-1", 标题: draft.title, 日期: draft.date, 开始时间: draft.start, 结束时间: draft.end,
        全天: false, 地点: "", 备注: draft.note, remind: false,
      }],
    };
    cleanup();
    render(<CalendarTools date="2030-11-11" state={withCopy} onOpenScheduleDraft={onOpenScheduleDraft} />);
    fireEvent.click(screen.getByRole("button", { name: "系统日历" }));
    fireEvent.click(screen.getByRole("button", { name: "连接 Windows 日历" }));
    await screen.findByRole("option", { name: "演示日历" });
    fireEvent.change(screen.getByLabelText("选择日历"), { target: { value: "cal-1" } });
    await screen.findByText("外部评审");
    expect(screen.getByText("已在工作台")).toBeTruthy();

    // 本地事项带入：预填标题、时间与时长；成功后记录防重链接
    fireEvent.change(screen.getByLabelText("从本地事项带入"), { target: { value: "schedule:s-local" } });
    expect((screen.getByLabelText("日程标题") as HTMLInputElement).value).toBe("本地评审");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "新增到所选日历" })); });
    await waitFor(() => {
      expect(vi.mocked(invoke).mock.calls.some(([cmd, args]) => cmd === "calendar_request"
        && (args as { input: { op?: string; title?: string; duration?: number; date?: string } }).input.op === "add"
        && (args as { input: { title?: string; duration?: number } }).input.title === "本地评审"
        && (args as { input: { duration?: number } }).input.duration === 90)).toBe(true);
    });
    expect(localStorage.getItem("wb_system_calendar_copy_links_v1")).toContain("windows|cal-1|2030-11-11|schedule:s-local");

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "打开原项" })); });
    await waitFor(() => {
      expect(vi.mocked(invoke).mock.calls.some(([cmd, args]) => cmd === "calendar_request"
        && (args as { input: { op?: string; id?: string } }).input.op === "open"
        && (args as { input: { id?: string } }).input.id === "ext-1")).toBe(true);
    });
  });

  it("R14：天气面板与月历共用城市和显示设置，任一侧修改会立即同步", async () => {
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "calendar_weather") return {
        city: "杭州", region: "浙江",
        daily: {
          time: ["2030-11-11"], weather_code: [1], temperature_2m_max: [22], temperature_2m_min: [13],
          precipitation_probability_max: [30],
        },
      };
      return null;
    });
    render(<><WeatherProbe /><CalendarTools date="2030-11-11" /></>);
    expect(screen.getByTestId("weather-probe").textContent).toBe("北京:true");
    fireEvent.click(screen.getByRole("button", { name: "城市天气" }));
    fireEvent.change(screen.getByLabelText("城市"), { target: { value: "杭州" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "查询天气" })); });
    await waitFor(() => expect(screen.getByTestId("weather-probe").textContent).toBe("杭州:true"));
    expect(localStorage.getItem("wb_calendar_weather_pref_v1")).toContain('"cityId":"hangzhou"');
    expect(JSON.stringify(vi.mocked(invoke).mock.calls)).toContain("杭州");
  });

  it("R15：全局搜索来源与公共检索服务可配置；模型不支持或断网时给出回退原因；OpenAI 搜索型号可被发现", () => {
    expect(hostedSearch({ provider: "openai", model: "gpt-5-search-api", effort: "none" })).toBe(true);
    expect(hostedSearch({ provider: "openai", model: "gpt-5.4-mini", effort: "none" })).toBe(false);
    const parsed = parseAgentModels([
      { id: "gpt-5.4-mini" }, { id: "gpt-5-search-api" }, { id: "gpt-4o-search-preview" },
    ], "openai");
    expect(parsed.some((model) => model.id === "gpt-5-search-api")).toBe(true);
    expect(parsed.some((model) => model.id === "gpt-4o-search-preview")).toBe(false);

    const base = { source: "auto" as const, searchRequested: true, hostedCapable: true, hostedConnected: true, online: true };
    expect(resolveWebSearchRoute(base).route).toBe("hosted");
    expect(resolveWebSearchRoute({ ...base, source: "public" }).route).toBe("public");
    const unsupported = resolveWebSearchRoute({ ...base, source: "hosted", hostedCapable: false });
    expect(unsupported.route).toBe("public");
    expect(unsupported.fallbackReason).toContain("不支持服务端联网");
    expect(resolveWebSearchRoute({ ...base, source: "hosted", online: false }).fallbackReason).toContain("离线");
    expect(resolveWebSearchRoute({ ...base, hostedConnected: false }).fallbackReason).toContain("回退公共搜索");

    expect(loadWebSearchSource()).toBe("auto");
    expect(loadPublicSearchEngine()).toBe("auto");
    // Legacy per-session source keys are ignored: every session now defaults to automatic routing.
    localStorage.setItem(LEGACY_WEB_SEARCH_SESSION_SOURCE_PREFIX + "s-1", "hosted");
    expect(loadWebSearchSource()).toBe("auto");

    const changed = vi.fn();
    window.addEventListener(WEB_SEARCH_SETTINGS_CHANGED_EVENT, changed);
    try {
      saveWebSearchSource("public");
      expect(localStorage.getItem(WEB_SEARCH_SOURCE_KEY)).toBe("public");
      expect(loadWebSearchSource()).toBe("public");
      expect(changed).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener(WEB_SEARCH_SETTINGS_CHANGED_EVENT, changed);
    }
    savePublicSearchEngine("bing");
    expect(loadPublicSearchEngine()).toBe("bing");
  });
});

import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AppState } from "../src/lib/types";
import { useAppDialogs } from "../src/hooks/useAppDialogs";
import { invoke } from "@tauri-apps/api/core";
import { readFileSync } from "node:fs";

const mocks = vi.hoisted(() => ({ createRecord: vi.fn(), updateRecord: vi.fn(), showToast: vi.fn(), pageRender: vi.fn(), toast: null as { msg: string } | null }));
const state: AppState = { schedule: [], todo: [], txn: [], accounts: [], settings: { budget: 0, reduceTransparency: false, taskFile: "" } };
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: vi.fn(async (command: string) => command === "music_account_status" ? {status:"unconfigured"} : false) }));
vi.mock("@tauri-apps/plugin-notification", () => ({ isPermissionGranted: vi.fn(async () => false), requestPermission: vi.fn(async () => "denied"), sendNotification: vi.fn() }));
vi.mock("../src/hooks/useAppState", () => ({ useAppState: () => ({ state, toast: mocks.toast, showToast: mocks.showToast, createRecord: mocks.createRecord, updateRecord: mocks.updateRecord }) }));
vi.mock("../src/components/views/TodayView", () => ({ TodayView: () => { mocks.pageRender(); return <div>今日内容</div>; } }));
vi.mock("../src/components/views/TodoView", () => ({ TodoView: () => <div>待办内容</div> }));
vi.mock("../src/components/views/FinanceView", () => ({ FinanceView: () => <div>资金内容</div> }));
vi.mock("../src/components/views/ScheduleView", () => ({ ScheduleView: () => null }));
vi.mock("../src/components/views/ReviewView", () => ({ ReviewView: () => null }));
vi.mock("../src/components/views/PlanView", () => ({ PlanView: () => null }));
vi.mock("../src/components/views/AgentView", () => ({ AgentView: () => null }));
vi.mock("../src/components/views/SettingsView", () => ({ SettingsView: () => null }));

class AudioStub extends EventTarget {
  static instances: AudioStub[] = [];
  src = ""; volume = 1; currentTime = 0; duration = 300; paused = true; error = null;
  ended = false;
  removeAttribute(name: string) { if (name === "src") this.src = ""; }
  load() { this.currentTime = 0; this.ended = false; }
  constructor() { super(); AudioStub.instances.push(this); }
  play = vi.fn(async () => { this.paused = false; this.dispatchEvent(new Event("play")); });
  pause = vi.fn(() => { this.paused = true; this.dispatchEvent(new Event("pause")); });
}
beforeEach(() => {
  vi.resetModules(); vi.clearAllMocks(); localStorage.clear(); localStorage.setItem("wb_agent_open", "0");
  AudioStub.instances = []; vi.stubGlobal("Audio", AudioStub);
  mocks.toast = null;
  state.schedule = [];
});
afterEach(async () => { cleanup(); (await import("../src/lib/player")).player.dispose(); vi.unstubAllGlobals(); });

it("keeps the current page out of global search, modal and toast renders", async () => {
  const { default: App } = await import("../src/App");
  const view = render(<App />); await act(async () => {});
  const before = mocks.pageRender.mock.calls.length;
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  fireEvent.change(screen.getByPlaceholderText("搜索日程 / 待办 / 资金…"), { target: { value: "查询" } });
  fireEvent.keyDown(window, { key: "Escape" });
  fireEvent.click(screen.getByTitle("快速添加待办"));
  mocks.toast = { msg: "性能回归" }; view.rerender(<App />);
  expect(screen.getByText("性能回归")).toBeTruthy();
  expect(mocks.pageRender.mock.calls.length).toBe(before);
});

it.each([false, true])("keeps the singleton audio and player panel mounted across views and closing (dark=%s)", async (dark) => {
  localStorage.setItem("wb_dark", dark ? "1" : "0");
  const { default: App } = await import("../src/App");
  const { player } = await import("../src/lib/player");
  render(<App />);
  await act(async () => {
    player.queue = [{ id: "local", source: "local", name: "本地歌", artist: "", album: "", pic: "", durationMs: 300000, localUrl: "blob:music" }];
    player.index = 0; await player.playSong(player.queue[0]);
    player.audio.currentTime = 42;
  });
  const panel = document.querySelector(".mp-mask");
  const audio = player.audio as unknown as AudioStub;
  const pauseCount = audio.pause.mock.calls.length;
  fireEvent.click(screen.getByText("音乐播放器"));
  fireEvent.click(screen.getByText("打开播放器"));
  expect(panel?.classList.contains("hidden")).toBe(false);
  fireEvent.click(screen.getByText("待办"));
  expect(screen.getByText("待办内容")).toBeTruthy();
  fireEvent.click(screen.getByText("资金"));
  expect(screen.getByText("资金内容")).toBeTruthy();
  await act(async () => { fireEvent.click(document.querySelector(".mp-close")!); });
  expect(document.querySelector(".mp-mask")).toBe(panel);
  expect(panel?.classList.contains("hidden")).toBe(true);
  expect(AudioStub.instances).toHaveLength(1);
  expect(player.audio).toBe(audio); expect(audio.src).toBe("blob:music");
  expect(audio.currentTime).toBe(42); expect(audio.paused).toBe(false);
  expect(audio.pause).toHaveBeenCalledTimes(pauseCount);
  expect(document.documentElement.dataset.theme).toBe(dark ? "dark" : "light");
});

it("preserves the real App dialog and inputs on failed save, then closes after retry", async () => {
  mocks.createRecord.mockRejectedValueOnce(new Error("disk full")).mockResolvedValueOnce("new-id");
  const { default: App } = await import("../src/App");
  render(<App />);
  fireEvent.click(screen.getByTitle("快速添加待办"));
  const input = screen.getByPlaceholderText("例如：写本周周报");
  fireEvent.change(input, { target: { value: "保留我的输入" } });
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  expect((await screen.findByRole("alert")).textContent).toContain("disk full");
  expect((input as HTMLInputElement).value).toBe("保留我的输入");
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "保存" })); });
  expect(screen.queryByRole("button", { name: "保存" })).toBeNull();
});

it("opens the 24-hour timetable and uses the existing schedule editor at the chosen time", async () => {
  const fixture = {
    日期: "2026-11-11", 开始时间: "09:15", 结束时间: "10:20", 全天: false,
    地点: "A4-204", 备注: "", remind: false,
  };
  state.schedule = [
    { ...fixture, id: "review", 标题: "项目评审" },
    { ...fixture, id: "overlap", 标题: "讨论", 开始时间: "09:45" },
    { ...fixture, id: "all-day", 标题: "全天安排", 全天: true },
    { ...fixture, id: "untimed", 标题: "时间待定", 开始时间: "" },
  ];
  mocks.createRecord.mockResolvedValueOnce("created");
  const { default: App } = await import("../src/App");
  render(<App />);
  fireEvent.click(screen.getByRole("button", { name: "24h时间安排" }));
  const timetable = within(screen.getByRole("region", { name: "24h时间安排" }));
  fireEvent.change(timetable.getByLabelText("跳转日期"), { target: { value: fixture.日期 } });
  expect(timetable.getByText("00:00")).toBeTruthy();
  expect(timetable.getByText("24:00")).toBeTruthy();
  expect(timetable.getByRole("button", { name: "全天安排" })).toBeTruthy();
  expect(timetable.getByRole("button", { name: "时间待定" })).toBeTruthy();
  const review = timetable.getByRole("button", { name: /项目评审 · 09:15/ });
  const overlap = timetable.getByRole("button", { name: /讨论 · 09:45/ });
  expect(review.style.top).toBe("666px");
  expect(review.style.left).not.toBe(overlap.style.left);
  fireEvent.click(review);
  expect(screen.getByRole("dialog", { name: "编辑日程" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "关闭编辑窗口" }));
  fireEvent.click(timetable.getByRole("button", { name: "周", exact: true }));
  expect(timetable.getAllByRole("button", { name: /新建日程$/ })).toHaveLength(7 * 48 + 1);
  fireEvent.click(timetable.getByRole("button", { name: "11月12日 周四 14:30 新建日程" }));
  const dialog = screen.getByRole("dialog", { name: "新建日程" });
  fireEvent.change(within(dialog).getByPlaceholderText("例如：项目评审会"), { target: { value: "复习" } });
  await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "保存" })); });
  expect(mocks.createRecord).toHaveBeenCalledWith("schedule", expect.objectContaining({
    标题: "复习", 日期: "2026-11-12", 开始时间: "14:30", 结束时间: "15:00",
  }));
});

it("cleans keyboard navigation on unmount and uses the current navigation callback", () => {
  const old = vi.fn(), next = vi.fn();
  const { rerender, unmount } = renderHook(({ navigate }) => useAppDialogs(state, navigate), { initialProps: { navigate: old } });
  rerender({ navigate: next });
  act(() => { fireEvent.keyDown(window, { key: "m", ctrlKey: true, shiftKey: true }); });
  expect(old).not.toHaveBeenCalled(); expect(next).toHaveBeenCalledWith("finance");
  unmount(); next.mockClear();
  fireEvent.keyDown(window, { key: "m", ctrlKey: true, shiftKey: true });
  expect(next).not.toHaveBeenCalled();
});

it.each([false,true])("account errors reach the App Toast above the portalled player (dark=%s)",async dark=>{
  localStorage.setItem("wb_dark",dark?"1":"0");
  const { default: App } = await import("../src/App");
  const { rerender }=render(<App />); await act(async()=>{});
  fireEvent.click(screen.getByText("音乐播放器")); fireEvent.click(screen.getByText("打开播放器"));
  fireEvent.click(screen.getByTitle("网易云账号配置"));
  const input=screen.getByPlaceholderText("网页版 Cookie 里的 MUSIC_U 值") as HTMLInputElement;
  fireEvent.change(input,{target:{value:"123456"}});
  vi.mocked(invoke).mockRejectedValueOnce("[auth_required] Cookie 无效，请检查账号凭证");
  await act(async()=>{fireEvent.click(screen.getAllByText("保存")[0]);});
  expect(input.value).toBe("123456"); expect(mocks.showToast).toHaveBeenCalledWith("账号保存失败：Cookie 无效，请检查账号凭证");
  mocks.toast={msg:mocks.showToast.mock.calls.at(-1)![0]}; rerender(<App />);
  const toast=screen.getAllByRole("status").find(node=>node.textContent===mocks.toast?.msg)!; expect(toast.parentElement).toBe(document.body);
  const style=document.createElement("style"); style.textContent=readFileSync("src/App.css","utf8"); document.head.appendChild(style);
  try {
    expect(Number(getComputedStyle(toast).zIndex)).toBeGreaterThan(Number(getComputedStyle(document.querySelector(".mp-mask")!).zIndex));
    expect(getComputedStyle(toast).opacity).toBe("1");
    expect(document.documentElement.dataset.theme).toBe(dark?"dark":"light");
  } finally {style.remove();}
});

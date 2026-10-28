import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { AgentView } from "../src/components/views/AgentView";
import { AgentUsage } from "../src/components/AgentUsage";
import { AGENT_OPTIONS_KEY, FALLBACK_MODELS, loadAgentOptions, parseAgentModels } from "../src/lib/agentModels";
import { fillUsageDays, usageWindow } from "../src/lib/agentUsage";
import { getUsageDashboard } from "../src/lib/db";
import type { ToolDoneResp } from "../src/lib/agentStream";
const stream = vi.hoisted(() => ({ start: vi.fn(), done: null as null | ((r: ToolDoneResp, current: () => boolean) => Promise<void>) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));
vi.mock("../src/lib/agentStream", () => ({ AgentStream: class {
  start(history: unknown, tools: unknown, callbacks: { done: typeof stream.done }, options: unknown) { stream.start(history, tools, options); stream.done = callbacks.done; }
  cancel() {} dispose() {}
} }));
vi.mock("../src/lib/db", () => ({ loadAgentSessions: vi.fn().mockResolvedValue([]), saveAgentSession: vi.fn().mockResolvedValue(undefined), listAgentActions: vi.fn().mockResolvedValue([]), listMemory: vi.fn().mockResolvedValue([]), getUsageDashboard: vi.fn() }));
vi.mock("../src/components/PetOverlay", () => ({ PetOverlay: () => null, PetMenuPanel: () => null, petAnim: () => "", WHISPERS: [] }));
const state = { schedule: [], todo: [], txn: [], accounts: [], settings: { budget: 0, reduceTransparency: false, taskFile: "" } };
const dashboard = () => ({ week: { calls: 2, token_in: 100, token_out: 20 }, month: { calls: 4, token_in: 300, token_out: 40 }, total: { calls: 9, token_in: 1000, token_out: 500 }, days: fillUsageDays([{ day: "2026-10-26", calls: 2, token_in: 100, token_out: 20 }], "2026-10-26") });
beforeEach(() => {
  localStorage.clear(); vi.clearAllMocks(); HTMLElement.prototype.scrollTo = vi.fn();
  vi.mocked(invoke).mockImplementation(async command => command === "deepseek_models" ? FALLBACK_MODELS : command === "has_api_key");
  vi.mocked(getUsageDashboard).mockResolvedValue(dashboard());
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
it("uses the stable Flash alias by default and rejects damaged saved preferences", () => {
  expect(loadAgentOptions()).toEqual({ model: "deepseek-flash", effort: "none" });
  localStorage.setItem(AGENT_OPTIONS_KEY, '{"model":"deepseek-flash","effort":"toString"}');
  expect(loadAgentOptions().effort).toBe("none");
  expect(() => parseAgentModels(true)).toThrow();
  expect(parseAgentModels([{ id: "deepseek-new-flash", name: "Next Flash", effort: { supported_levels: ["high", "invented"] }, input_modalities: ["text"] }])[0].effort.supported_levels).toEqual(["high"]);
});
it("uses local calendar days including today and fills missing dates across leap day", () => {
  const range = usageWindow(new Date(2024, 2, 1, 23, 59));
  expect(range.today).toBe("2024-03-01");
  expect(new Date(range.weekStart).getDate()).toBe(24);
  expect(new Date(range.monthStart).getDate()).toBe(1);
  expect(new Date(range.end).getDate()).toBe(2);
  const days = fillUsageDays([], range.today);
  expect(days).toHaveLength(30);
  expect(days.at(-2)?.day).toBe("2024-02-29");
  expect(days.every(d => !d.token_in && !d.token_out)).toBe(true);
});
it("shows exact period totals and 7/30 rectangular daily bars with accessible values", async () => {
  render(<AgentUsage revision={0} defaultOpen />);
  expect(await screen.findByText("1,500")).toBeTruthy();
  expect(screen.getByText("120")).toBeTruthy(); expect(screen.getByText("340")).toBeTruthy();
  expect(screen.getAllByRole("listitem")).toHaveLength(7);
  expect(screen.getByLabelText(/2026-10-26：输入 100/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "30 天" }));
  expect(screen.getAllByRole("listitem")).toHaveLength(30);
  expect(screen.getByText(/不代表账户账单/)).toBeTruthy();
});
it("reports unavailable statistics rather than presenting fabricated zero usage", async () => {
  vi.mocked(getUsageDashboard).mockRejectedValueOnce(Error("database unavailable"));
  render(<AgentUsage revision={0} defaultOpen />);
  expect((await screen.findByRole("status")).textContent).toContain("用量读取失败");
  expect(screen.getAllByText("—")).toHaveLength(3);
  fireEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(await screen.findByText("1,500")).toBeTruthy();
});
it("persists manual model/effort and preserves thinking context through a tool continuation", async () => {
  const toast = vi.fn();
  render(<AgentView state={state} createRecord={vi.fn()} removeRecord={vi.fn()} showToast={toast} runAgentAction={vi.fn()} undoAgentAction={vi.fn()} />);
  await screen.findByText("已连接");
  fireEvent.change(screen.getByLabelText("Agent 模型"), { target: { value: "deepseek-v4-pro" } });
  fireEvent.change(screen.getByLabelText("思考强度"), { target: { value: "high" } });
  expect(loadAgentOptions()).toEqual({ model: "deepseek-v4-pro", effort: "high" });
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "查询今天的安排" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "发送", exact: true })); });
  expect(stream.start.mock.calls[0][2]).toEqual({ model: "deepseek-v4-pro", effort: "high" });
  expect((screen.getByLabelText("Agent 模型") as HTMLSelectElement).disabled).toBe(true);
  await act(async () => { await stream.done!({ requestId: "one", content: "", reasoning_content: "provider reasoning context", tool_calls: [{ id: "call", function: { name: "query_schedule", arguments: "{}" } }], usage: { token_in: 100, token_out: 20 } }, () => true); });
  expect(stream.start).toHaveBeenCalledTimes(2);
  expect(stream.start.mock.calls[1][0]).toContainEqual(expect.objectContaining({ role: "assistant", reasoning_content: "provider reasoning context" }));
  expect(stream.start.mock.calls[1][2]).toEqual({ model: "deepseek-v4-pro", effort: "high" });
  await act(async () => { await stream.done!({ requestId: "two", content: "完成", tool_calls: [], usage: { token_in: 50, token_out: 10 } }, () => true); });
  expect((screen.getByLabelText("Agent 模型") as HTMLSelectElement).disabled).toBe(false);
});
it("keeps old model settings if saving fails and never executes truncated tool calls", async () => {
  const toast = vi.fn(), action = vi.fn();
  render(<AgentView state={state} createRecord={vi.fn()} removeRecord={vi.fn()} showToast={toast} runAgentAction={action} undoAgentAction={vi.fn()} />);
  await screen.findByText("已连接");
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw Error("quota"); });
  fireEvent.change(screen.getByLabelText("思考强度"), { target: { value: "max" } });
  expect((screen.getByLabelText("思考强度") as HTMLSelectElement).value).toBe("none");
  expect(toast).toHaveBeenCalledWith(expect.stringContaining("保留原设置"));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "测试" } }); await act(async () => { fireEvent.click(screen.getByRole("button", { name: "发送", exact: true })); });
  await act(async () => { await stream.done!({ requestId: "x", content: "", finish_reason: "length", tool_calls: [{ id: "cut", function: { name: "create_todo", arguments: "{" } }], usage: { token_in: 1, token_out: 2 } }, () => true); });
  expect(action).not.toHaveBeenCalled(); expect(screen.getByText(/已达到单次输出上限/)).toBeTruthy();
  await waitFor(() => expect((screen.getByRole("button", { name: "发送", exact: true }) as HTMLButtonElement).disabled).toBe(false));
});

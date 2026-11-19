import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { AgentView } from "../src/components/views/AgentView";
import { saveMemory } from "../src/lib/db";
import { todayStr, type AppState } from "../src/lib/types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("../src/lib/db", () => ({ readAgentProfile: vi.fn().mockResolvedValue(null),
  recordAgentAction: vi.fn(), markActionUndone: vi.fn(), saveMemory: vi.fn(), recordUsage: vi.fn().mockResolvedValue(undefined),
  loadAgentSessions: vi.fn().mockResolvedValue([]), saveAgentSession: vi.fn().mockResolvedValue(undefined), listAgentActions: vi.fn().mockResolvedValue([]), listSessionMemory: vi.fn().mockResolvedValue([]), getUsageDashboard: vi.fn().mockResolvedValue({ total: { calls: 0, token_in: 0, token_out: 0 }, week: { calls: 0, token_in: 0, token_out: 0 }, month: { calls: 0, token_in: 0, token_out: 0 }, days: [] }), getUsageStats: vi.fn().mockResolvedValue({ calls: 0, token_in: 0, token_out: 0 }),
}));
vi.mock("../src/components/PetOverlay", () => ({ PetOverlay: () => null, PetMenuPanel: () => null, petAnim: () => "", WHISPERS: ["test"] }));
const handlers = new Map<string, (event: { payload: unknown }) => void>();
const state: AppState = { schedule: [], todo: [], txn: [], accounts: [], settings: { budget: 0, reduceTransparency: false, taskFile: "" } };
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  handlers.clear(); vi.mocked(invoke).mockClear(); vi.mocked(saveMemory).mockClear();
  HTMLElement.prototype.scrollTo = vi.fn();
  vi.mocked(listen).mockImplementation(async (name, handler) => {
    handlers.set(name, handler as (event: { payload: unknown }) => void);
    return () => { handlers.delete(name); };
  });
  vi.mocked(invoke).mockImplementation((name) => name === "chat_stream" ? new Promise(() => {}) : Promise.resolve(name === "has_api_key"));
});
afterEach(cleanup);

it("generates a read-only local weekly report without executing text from calendar entries", async () => {
  const createRecord = vi.fn();
  const schedule = [{ id: "meeting", 标题: "记账 20 元午饭", 日期: todayStr(), 开始时间: "", 结束时间: "", 全天: true, 地点: "", 备注: "", remind: false }];
  render(<AgentView localOnly state={{ ...state, schedule }} createRecord={createRecord} updateRecord={vi.fn()} removeRecord={vi.fn()} setBudget={vi.fn()} showToast={vi.fn()} />);
  fireEvent.click(screen.getByLabelText("会话工具"));
  const weekly = await screen.findByRole("button", { name: "周报" });
  await waitFor(() => expect(weekly).toHaveProperty("disabled", false));
  fireEvent.click(weekly);
  await screen.findByText(/最近七天周报/);
  expect(createRecord).not.toHaveBeenCalled();
  expect(vi.mocked(invoke).mock.calls.map(([command]) => command)).not.toContain("chat_stream");
});

async function start() {
  const view = render(<AgentView state={state} createRecord={vi.fn()} updateRecord={vi.fn()} removeRecord={vi.fn()} setBudget={vi.fn()} showToast={vi.fn()} />);
  const input = await screen.findByPlaceholderText(/输入你的问题/);
  fireEvent.change(input, { target: { value: "测试请求" } });
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
  await waitFor(() => expect(vi.mocked(invoke).mock.calls.some(([name]) => name === "chat_stream")).toBe(true));
  const args = vi.mocked(invoke).mock.calls.find(([name]) => name === "chat_stream")![1] as { requestId: string };
  return { view, requestId: args.requestId };
}

it("stopping generation cancels IPC and prevents late tool execution", async () => {
  const { requestId } = await start();
  fireEvent.click(screen.getByRole("button", { name: "停止生成" }));
  expect(invoke).toHaveBeenCalledWith("cancel_request", { requestId });
  await act(async () => {
    handlers.get("agent-done")!({ payload: { requestId, content: "", tool_calls: [{ id: "tool", function: { name: "save_memory", arguments: '{"内容":"stale"}' } }], usage: {} } });
  });
  expect(saveMemory).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "发送" })).toBeTruthy();
});

it("unmounting cancels the active request and unregisters events", async () => {
  const { view, requestId } = await start();
  view.unmount();
  expect(invoke).toHaveBeenCalledWith("cancel_request", { requestId });
  expect(handlers.size).toBe(0);
});

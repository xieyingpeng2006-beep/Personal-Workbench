import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AgentView } from "../src/components/views/AgentView";
import type { ToolDoneResp } from "../src/lib/agentStream";
const stream = vi.hoisted(() => ({ start: vi.fn(), done: null as null | ((result: ToolDoneResp, current: () => boolean) => Promise<void>) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(true) }));
vi.mock("../src/lib/agentStream", () => ({ AgentStream: class {
  start(history: unknown, tools: unknown, callbacks: { done: typeof stream.done }) { stream.start(history, tools); stream.done = callbacks.done; }
  cancel() {} dispose() {}
} }));
vi.mock("../src/lib/db", () => ({ readAgentProfile:vi.fn().mockResolvedValue(null),
  loadAgentSessions: vi.fn().mockResolvedValue([]), saveAgentSession: vi.fn().mockResolvedValue(undefined), listAgentActions: vi.fn().mockResolvedValue([]), listSessionMemory: vi.fn().mockResolvedValue([]),
  getUsageDashboard: vi.fn().mockResolvedValue({ total: { calls: 0, token_in: 0, token_out: 0 }, week: { calls: 0, token_in: 0, token_out: 0 }, month: { calls: 0, token_in: 0, token_out: 0 }, days: [] }), getUsageStats: vi.fn().mockResolvedValue({ calls: 0, token_in: 0, token_out: 0 }), recordUsage: vi.fn().mockResolvedValue(undefined),
}));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
it("a partial Agent batch stops, reports committed operations, and completes tool history without retrying", async () => {
  HTMLElement.prototype.scrollTo = vi.fn();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const action = vi.fn().mockResolvedValueOnce({ result: "已创建第一项", undo_payload: { kind: "todo", op: "create", id: "one" }, actionId: "action" }).mockRejectedValueOnce(Error("disk full"));
  render(<AgentView state={{ schedule: [], todo: [], txn: [], accounts: [], settings: { budget: 0, reduceTransparency: false, taskFile: "" } }} createRecord={vi.fn()} removeRecord={vi.fn()} showToast={vi.fn()} runAgentAction={action} undoAgentAction={vi.fn()} />);
  await screen.findByText("已连接");
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "创建任务" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "发送", exact: true })); });
  const calls = ["one", "two", "three"].map(id => ({ id, function: { name: "create_todo", arguments: JSON.stringify({ 标题: id }) } }));
  await act(async () => { await stream.done!({ requestId: "request", content: "", tool_calls: calls, usage: { token_in: 0, token_out: 0 } }, () => true); });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "确认执行" })); });
  expect(action).toHaveBeenCalledTimes(2);
  expect(screen.getByText(/已完成 1 项：已创建第一项/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "确认执行" })).toBeNull();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "继续查询" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "发送", exact: true })); });
  const history = stream.start.mock.calls[1][0] as { role: string; tool_call_id?: string }[];
  expect(history.filter(message => message.role === "tool").map(message => message.tool_call_id)).toEqual(["one", "two", "three"]);
  expect(action).toHaveBeenCalledTimes(2);
});

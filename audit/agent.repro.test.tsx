import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { AgentView } from "../src/components/views/AgentView";
import type { AppState } from "../src/lib/types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("../src/lib/db", () => ({
  recordAgentAction: vi.fn(), markActionUndone: vi.fn(), saveMemory: vi.fn(), recordUsage: vi.fn().mockResolvedValue(undefined),
  listAgentActions: vi.fn().mockResolvedValue([]), listMemory: vi.fn().mockResolvedValue([]), getUsageStats: vi.fn().mockResolvedValue({ calls: 0, token_in: 0, token_out: 0 }),
}));
vi.mock("../src/components/PetOverlay", () => ({ PetOverlay: () => null, PetMenuPanel: () => null, petAnim: () => "", WHISPERS: ["test"] }));
const handlers = new Map<string, (event: { payload: unknown }) => void>();
const original = { id: "parent-id", 标题: "父任务", 优先级: "P2" as const, 截止日期: "", 状态: "待办" as const, 备注: "", parent_id: "", focus: false, attachments: [{ name: "sample.txt", dataUrl: "data:text/plain;base64,YQ==" }] };
const state: AppState = { schedule: [], todo: [original], txn: [], accounts: [], settings: { budget: 0, reduceTransparency: false, taskFile: "" } };
beforeEach(() => {
  handlers.clear(); vi.clearAllMocks(); HTMLElement.prototype.scrollTo = vi.fn();
  vi.mocked(listen).mockImplementation(async (name, handler) => { handlers.set(name, handler as never); return () => { handlers.delete(name); }; });
  vi.mocked(invoke).mockImplementation(name => name === "chat_stream" ? new Promise(() => {}) : Promise.resolve(name === "has_api_key"));
});
afterEach(cleanup);

it("A10: Agent delete undo should preserve the original ID and attachments", async () => {
  const create = vi.fn().mockResolvedValue("new-id"), update = vi.fn(), remove = vi.fn(), toast = vi.fn();
  render(<AgentView state={state} createRecord={create} updateRecord={update} removeRecord={remove} setBudget={vi.fn()} showToast={toast} />);
  const input = await screen.findByPlaceholderText(/输入你的问题/);
  fireEvent.change(input, { target: { value: "删除父任务" } });
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
  await waitFor(() => expect(vi.mocked(invoke).mock.calls.some(([name]) => name === "chat_stream")).toBe(true));
  const args = vi.mocked(invoke).mock.calls.find(([name]) => name === "chat_stream")![1] as { requestId: string };
  await act(async () => {
    handlers.get("agent-done")!({ payload: { requestId: args.requestId, content: "", tool_calls: [{ id: "tool", function: { name: "delete_todo", arguments: '{"标题":"父任务"}' } }], usage: {} } });
  });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: /确认执行/ })); });
  expect(remove).toHaveBeenCalledWith("todo", original.id);
  const undo = toast.mock.calls.find(([, callback]) => typeof callback === "function")?.[1];
  expect(undo).toBeTypeOf("function");
  await act(async () => { undo(); });
  // createRecord always allocates a new ID; its input is also missing attachments.
  expect.soft(create.mock.calls[0]?.[1]?.attachments).toEqual(original.attachments);
  expect(create.mock.calls[0]?.[1]?.id).toBe(original.id);
});

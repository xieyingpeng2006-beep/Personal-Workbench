import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useAppState } from "../src/hooks/useAppState";
import * as db from "../src/lib/db";
import type { AppState } from "../src/lib/types";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));
vi.mock("../src/lib/db", () => ({
  initDb: vi.fn(), loadAllFromDb: vi.fn(), hasStoredState: vi.fn(), bulkWrite: vi.fn(),
  saveSettingsToDb: vi.fn(), appendRecords: vi.fn(), clearAllDb: vi.fn(), commitStateChange: vi.fn(),
  upsertSchedule: vi.fn(), deleteSchedule: vi.fn(), upsertTodo: vi.fn(), deleteTodo: vi.fn(),
  upsertTxn: vi.fn(), deleteTxn: vi.fn(), upsertAccount: vi.fn(), deleteAccount: vi.fn(),
}));
const original = { id: "parent-id", 标题: "父任务", 优先级: "P2" as const, 截止日期: "", 状态: "待办" as const, 备注: "", parent_id: "", focus: false, attachments: [{ name: "sample.txt", dataUrl: "data:text/plain;base64,YQ==" }] };
const child = { ...original, id: "child", 标题: "子任务", parent_id: original.id };
const state: AppState = { schedule: [], todo: [original, child], txn: [], accounts: [], settings: { budget: 0, reduceTransparency: false, taskFile: "" } };
beforeEach(() => {
  vi.resetAllMocks(); localStorage.clear();
  vi.mocked(db.initDb).mockResolvedValue(true);
  vi.mocked(db.hasStoredState).mockResolvedValue(true);
  vi.mocked(db.loadAllFromDb).mockResolvedValue(structuredClone(state));
});
afterEach(cleanup);
async function setup() {
  const hook = renderHook(() => useAppState());
  await waitFor(() => expect(hook.result.current.state.todo[0]?.id).toBe(original.id));
  return hook;
}
it("requires an exact choice before changing same-title todos", async () => {
  const duplicate = { ...original, id: "another-id" };
  vi.mocked(db.loadAllFromDb).mockResolvedValue({ ...state, todo: [original, duplicate] });
  const hook = await setup();
  for (const name of ["complete_todo", "delete_todo"]) {
    await act(async () => { await expect(hook.result.current.runAgentAction(name, { 标题: original.标题 })).rejects.toThrow("2 条待办"); });
  }
  expect(db.commitStateChange).not.toHaveBeenCalled();
  await act(async () => { await hook.result.current.runAgentAction("complete_todo", { 标题: original.标题, id: duplicate.id }); });
  expect(hook.result.current.state.todo).toEqual([original, { ...duplicate, 状态: "已完成" }]);
});

it("A10: atomic Agent delete/undo preserves identity, attachment and child links", async () => {
  const hook = await setup();
  let result!: Awaited<ReturnType<typeof hook.result.current.runAgentAction>>;
  await act(async () => { result = await hook.result.current.runAgentAction("delete_todo", { 标题: original.标题 }); });
  expect(hook.result.current.state.todo).toEqual([{ ...child, parent_id: "" }]);
  expect(db.commitStateChange).toHaveBeenCalledWith(state, expect.anything(), expect.objectContaining({ id: result.actionId, tool: "delete_todo" }));
  await act(async () => { await hook.result.current.undoAgentAction(result.undo_payload!, result.actionId!); });
  expect(hook.result.current.state.todo).toEqual([original, child]);
  expect(vi.mocked(db.commitStateChange).mock.calls[1][3]).toBe(result.actionId);
});
it("R3: failed combined business/audit transaction preserves committed state", async () => {
  const hook = await setup();
  vi.mocked(db.commitStateChange).mockRejectedValueOnce(Error("audit disk failure"));
  await act(async () => { await expect(hook.result.current.runAgentAction("delete_todo", { 标题: original.标题 })).rejects.toThrow("audit disk failure"); });
  expect(hook.result.current.state).toEqual(state);
});

it("backup restore waits for disk and retains current state on a failed transaction", async () => {
  const hook = await setup();
  const next = { ...state, todo: [], accounts: [{ id: "a", name: "现金", type: "现金", balance: 30, archived: false }] };
  vi.mocked(db.bulkWrite).mockRejectedValueOnce(Error("restore disk failure"));
  await act(async () => { await expect(hook.result.current.restoreBackup(next)).rejects.toThrow("restore disk failure"); });
  expect(hook.result.current.state).toEqual(state);
  await act(async () => { await hook.result.current.restoreBackup(next); });
  expect(hook.result.current.state).toEqual(next);
});

it("old-data repair rejects a stale preview instead of overwriting newer edits", async () => {
  const hook = await setup(); const previewState = hook.result.current.state;
  await act(async () => { await hook.result.current.updateRecord("todo", original.id, { 标题: "新标题" }); });
  await act(async () => { await expect(hook.result.current.repairLegacyData(previewState)).rejects.toThrow("数据已变化"); });
  expect(hook.result.current.state.todo[0].标题).toBe("新标题");
  expect(db.commitStateChange).not.toHaveBeenCalled();
});

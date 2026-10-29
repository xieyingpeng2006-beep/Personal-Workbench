import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { useAppState } from "../src/hooks/useAppState";
import * as db from "../src/lib/db";
import { LS_KEY } from "../src/lib/constants";
import type { AppState, TodoItem } from "../src/lib/types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));
vi.mock("../src/lib/db", () => ({
  initDb: vi.fn(), loadAllFromDb: vi.fn(), hasStoredState: vi.fn(), bulkWrite: vi.fn(),
  saveSettingsToDb: vi.fn(), appendRecords: vi.fn(), clearAllDb: vi.fn(),
  upsertSchedule: vi.fn(), deleteSchedule: vi.fn(), upsertTodo: vi.fn(), deleteTodo: vi.fn(),
  upsertTxn: vi.fn(), deleteTxn: vi.fn(), upsertAccount: vi.fn(), deleteAccount: vi.fn(),
}));

const todo: TodoItem = { id: "old", 标题: "原待办", 优先级: "P2", 截止日期: "", 状态: "待办", 备注: "", parent_id: "", focus: false };
const original: AppState = {
  schedule: [], todo: [todo], txn: [], accounts: [{ id: "account", name: "现金", type: "现金", balance: 1, archived: false }],
  settings: { budget: 100, reduceTransparency: false, taskFile: "" },
};

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  localStorage.setItem(LS_KEY, JSON.stringify(original));
  vi.mocked(db.initDb).mockResolvedValue(true);
  vi.mocked(db.loadAllFromDb).mockResolvedValue(structuredClone(original));
  vi.mocked(db.hasStoredState).mockResolvedValue(true);
});
afterEach(cleanup);

async function setup() {
  const hook = renderHook(() => useAppState());
  await waitFor(() => expect(db.hasStoredState).toHaveBeenCalled());
  await act(async () => { await Promise.resolve(); });
  return hook;
}

describe("confirmed persistence", () => {
  it("keeps UI and cached data unchanged on create failure", async () => {
    const { result } = await setup();
    vi.mocked(db.upsertTodo).mockRejectedValueOnce(new Error("disk full"));
    const cache = localStorage.getItem(LS_KEY);
    await act(async () => {
      await expect(result.current.createRecord("todo", { ...todo, 标题: "新待办" })).rejects.toThrow("disk full");
    });
    expect(result.current.state).toEqual(original);
    expect(localStorage.getItem(LS_KEY)).toBe(cache);
    expect(result.current.toast?.msg).toContain("保存失败");
  });

  it("waits for save before updating state", async () => {
    const { result } = await setup();
    let resolve!: () => void;
    vi.mocked(db.upsertTodo).mockReturnValueOnce(new Promise<void>((done) => { resolve = done; }));
    let saving!: Promise<void>;
    await act(async () => { saving = result.current.updateRecord("todo", "old", { 标题: "已保存" }); });
    expect(result.current.state.todo[0].标题).toBe("原待办");
    await act(async () => { resolve(); await saving; });
    expect(result.current.state.todo[0].标题).toBe("已保存");
  });

  it.each([
    ["update", () => db.upsertTodo, (hook: ReturnType<typeof useAppState>) => hook.updateRecord("todo", "old", { 标题: "改动" })],
    ["delete", () => db.deleteTodo, (hook: ReturnType<typeof useAppState>) => hook.removeRecord("todo", "old")],
    ["toggle", () => db.upsertTodo, (hook: ReturnType<typeof useAppState>) => hook.toggleTodo("old")],
    ["focus", () => db.upsertTodo, (hook: ReturnType<typeof useAppState>) => hook.toggleFocus("old")],
    ["account create", () => db.upsertAccount, (hook: ReturnType<typeof useAppState>) => hook.createAccount({ name: "新", type: "现金", balance: 0, archived: false })],
    ["account update", () => db.upsertAccount, (hook: ReturnType<typeof useAppState>) => hook.updateAccount("account", { balance: 9 })],
    ["account delete", () => db.deleteAccount, (hook: ReturnType<typeof useAppState>) => hook.removeAccount("account")],
    ["budget", () => db.saveSettingsToDb, (hook: ReturnType<typeof useAppState>) => hook.setBudget(999)],
    ["transparency", () => db.saveSettingsToDb, (hook: ReturnType<typeof useAppState>) => hook.toggleReduce()],
  ] as const)("retains data when %s fails", async (_name, writer, operation) => {
    const { result } = await setup();
    vi.mocked(writer()).mockRejectedValueOnce(new Error("write failed"));
    await act(async () => { await expect(operation(result.current)).rejects.toThrow("write failed"); });
    expect(result.current.state).toEqual(original);
    expect(result.current.toast?.msg).toContain("保存失败");
  });

  it("retains original data when import fails", async () => {
    const { result } = await setup();
    vi.mocked(db.appendRecords).mockRejectedValueOnce(new Error("constraint violation"));
    await act(async () => {
      await expect(result.current.importRecords([{ kind: "todo", input: { ...todo, 标题: "导入" } }])).rejects.toThrow();
    });
    expect(result.current.state).toEqual(original);
    expect(JSON.parse(localStorage.getItem(LS_KEY)!)).toEqual(original);
  });

  it("retains data on failed clear", async () => {
    const { result } = await setup();
    vi.mocked(db.clearAllDb).mockRejectedValueOnce(new Error("locked"));
    await act(async () => { await expect(result.current.clearData()).rejects.toThrow("locked"); });
    expect(result.current.state).toEqual(original);
    expect(JSON.parse(localStorage.getItem(LS_KEY)!)).toEqual(original);
  });

  it("does not reseed an intentionally empty database", async () => {
    const empty = { ...original, todo: [], accounts: [] };
    vi.mocked(db.loadAllFromDb).mockResolvedValue(empty);
    const { result } = await setup();
    expect(db.bulkWrite).not.toHaveBeenCalled();
    expect(result.current.state).toEqual(empty);
  });

  it("blocks new writes during clearing, and updates cache only after commit", async () => {
    const { result } = await setup();
    let resolve!: () => void;
    vi.mocked(db.clearAllDb).mockReturnValueOnce(new Promise<void>((done) => { resolve = done; }));
    let clearing!: Promise<void>;
    await act(async () => { clearing = result.current.clearData(); });
    expect(result.current.state).toEqual(original);
    expect(JSON.parse(localStorage.getItem(LS_KEY)!)).toEqual(original);
    await act(async () => {
      await expect(result.current.createRecord("todo", todo)).rejects.toThrow("正在清空");
    });
    expect(db.upsertTodo).not.toHaveBeenCalled();
    await act(async () => { resolve(); await clearing; });
    expect(result.current.state.todo).toEqual([]);
    expect(result.current.state.accounts).toEqual([]);
    expect(JSON.parse(localStorage.getItem(LS_KEY)!).todo).toEqual([]);
  });

  it("allows retrying a write after clearing fails", async () => {
    const { result } = await setup();
    vi.mocked(db.clearAllDb).mockRejectedValueOnce(new Error("locked"));
    await act(async () => { await expect(result.current.clearData()).rejects.toThrow("locked"); });
    await act(async () => { await result.current.setBudget(200); });
    expect(result.current.state.settings.budget).toBe(200);
  });

  it("serializes rapid toggles against committed state and continues after errors", async () => {
    const { result } = await setup();
    vi.mocked(db.upsertTodo).mockRejectedValueOnce(new Error("temporary failure"));
    await act(async () => {
      const failed = result.current.toggleTodo("old");
      const first = result.current.toggleTodo("old");
      const second = result.current.toggleTodo("old");
      await expect(failed).rejects.toThrow();
      await first; await second;
    });
    expect(result.current.state.todo[0].状态).toBe("待办");
    expect(vi.mocked(db.upsertTodo).mock.calls.map(([record]) => record.状态)).toEqual(["已完成", "已完成", "待办"]);
  });
});
it("keeps startup pending until initialization settles, including real failure", async () => {
  let finish!:(value:boolean)=>void;
  vi.mocked(db.initDb).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  const hook=renderHook(()=>useAppState());
  expect(hook.result.current.initializing).toBe(true);
  expect(db.loadAllFromDb).not.toHaveBeenCalled();
  await act(async()=>{finish(true);});
  expect(hook.result.current.initializing).toBe(false);
  hook.unmount();
  vi.mocked(db.initDb).mockResolvedValueOnce(false);
  const failed=renderHook(()=>useAppState());
  await act(async()=>{});
  expect(failed.result.current.initializing).toBe(false);
  expect(failed.result.current.toast?.msg).toContain("初始化失败");
});

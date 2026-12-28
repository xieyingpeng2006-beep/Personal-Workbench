import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Modal } from "../src/components/Modal";
import { SettingsView } from "../src/components/views/SettingsView";
import type { AppState } from "../src/lib/types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(false) }));
vi.mock("../src/lib/db", () => ({ getUsageDashboard: vi.fn().mockResolvedValue({ total: { calls: 0, token_in: 0, token_out: 0 }, week: { calls: 0, token_in: 0, token_out: 0 }, month: { calls: 0, token_in: 0, token_out: 0 }, days: [] }), getUsageStats: vi.fn().mockResolvedValue({ calls: 0, token_in: 0, token_out: 0 }) }));
vi.mock("../src/components/LockScreen", () => ({ LockSettings: () => null }));

const state: AppState = { schedule: [], todo: [], txn: [], accounts: [], settings: { budget: 0, reduceTransparency: false, taskFile: "" } };
afterEach(cleanup);

it.each(["2031-07-14", ""])("preserves an existing todo deadline (%s) when only its title changes", async deadline => {
  const todo = { id: "task", 标题: "旧标题", 备注: "", 优先级: "P2" as const, 截止日期: deadline, 状态: "待办" as const, parent_id: "", focus: false };
  const save = vi.fn().mockResolvedValue(undefined);
  render(<Modal type="todo" id="task" state={{ ...state, todo: [todo] }} onSave={save} onClose={vi.fn()} />);
  fireEvent.change(screen.getByDisplayValue("旧标题"), { target: { value: "新标题" } });
  fireEvent.click(screen.getByText("保存"));
  await waitFor(() => expect(save).toHaveBeenCalledWith("todo", "task", expect.objectContaining({ 标题: "新标题", 截止日期: deadline })));
});

it("shows custom accounts and retains a historical transaction's account and category", async () => {
  const txn = { id: "row", 类型: "支出" as const, 账户: "已删除账户", 分类: "手工分类", 金额: 2, 日期: "2025-12-03", 备注: "" };
  const accounts = [{ id: "new", name: "饭卡", type: "现金", balance: 10, archived: false }];
  const save = vi.fn();
  render(<Modal type="txn" id="row" state={{ ...state, accounts, txn: [txn] }} onSave={save} onClose={vi.fn()} />);
  expect(screen.getByLabelText("分类")).toHaveProperty("value", txn.分类);
  expect(screen.getByLabelText("账户")).toHaveProperty("value", txn.账户);
  fireEvent.change(screen.getByLabelText("账户"), { target: { value: "饭卡" } });
  fireEvent.click(screen.getByText("保存"));
  await waitFor(() => expect(save).toHaveBeenCalledWith("txn", "row", expect.objectContaining({ 分类: txn.分类, 账户: "饭卡" })));
});

it("keeps the modal and entered values when saving fails", async () => {
  const close = vi.fn();
  const save = vi.fn().mockRejectedValue(new Error("disk full"));
  render(<Modal type="schedule" state={state} onSave={save} onClose={close} />);
  const title = screen.getByPlaceholderText("例如：项目评审会");
  fireEvent.change(title, { target: { value: "保留此输入" } });
  fireEvent.click(screen.getByText("保存"));
  await screen.findByRole("alert");
  expect(screen.getByRole("alert").textContent).toContain("保存失败");
  expect(close).not.toHaveBeenCalled();
  expect((title as HTMLInputElement).value).toBe("保留此输入");
});

it("closes the modal only after saving completes", async () => {
  let resolve!: () => void;
  const save = new Promise<void>((done) => { resolve = done; });
  const close = vi.fn();
  render(<Modal type="schedule" state={state} onSave={() => save} onClose={close} />);
  fireEvent.change(screen.getByPlaceholderText("例如：项目评审会"), { target: { value: "保存" } });
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  expect(close).not.toHaveBeenCalled();
  resolve();
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
});

it("does not announce import success when the batch fails", async () => {
  const toast = vi.fn();
  const importRecords = vi.fn().mockRejectedValue(new Error("locked"));
  const { container } = render(<SettingsView keepPlayerDock onChangePlayerDock={vi.fn()} rhythmMode="album" onChangeRhythmMode={vi.fn()} state={state} setBudget={() => {}} toggleReduce={() => {}}
    showToast={toast} importRecords={importRecords} clearData={vi.fn()} darkMode={false} setDarkMode={() => {}} restoreBackup={vi.fn()} repairLegacyData={vi.fn()} />);
  const file = { name: "bill.csv", text: async () => '日期,金额,类型\n2026-10-06,10,支出\n2026-10-06,20,收入' };
  fireEvent.change(container.querySelector("#csvImportFile")!, { target: { files: [file] } });
  const confirmBtn = await screen.findByRole("button", { name: /确认导入 2 条流水/ });
  fireEvent.click(confirmBtn);
  await waitFor(() => expect(toast).toHaveBeenCalled());
  expect(importRecords).toHaveBeenCalledOnce();
  expect(importRecords.mock.calls[0][0]).toHaveLength(2);
  expect(toast.mock.calls.every(([message]) => !message.startsWith("已导入"))).toBe(true);
  expect(toast.mock.calls[0][0]).toContain("原数据已保留");
});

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
  const file = { text: async () => '日期,金额,类型\n2026-10-06,10,支出\n2026-10-06,20,收入' };
  fireEvent.change(container.querySelector("#csvImportFile")!, { target: { files: [file] } });
  await waitFor(() => expect(toast).toHaveBeenCalled());
  expect(importRecords).toHaveBeenCalledOnce();
  expect(importRecords.mock.calls[0][0]).toHaveLength(2);
  expect(toast.mock.calls.every(([message]) => !message.startsWith("已导入"))).toBe(true);
  expect(toast.mock.calls[0][0]).toContain("原数据已保留");
});

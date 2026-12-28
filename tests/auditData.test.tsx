import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { useAppState } from "../src/hooks/useAppState";
import * as db from "../src/lib/db";
import { SettingsView } from "../src/components/views/SettingsView";
import { ReviewView } from "../src/components/views/ReviewView";
import { TodoView } from "../src/components/views/TodoView";
import { loadApps, saveApps } from "../src/lib/apps";
import { importCsvBill, importIcs } from "../src/lib/import";
import { decodeBackup } from "../src/lib/backup";
import { exportIcal } from "../src/lib/export";
import { saveAnniversaries } from "../src/lib/lunar";
import type { AppState, ScheduleInput, TxnInput } from "../src/lib/types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(false) }));
vi.mock("../src/components/Backgrounds", () => ({ BackgroundSettings: () => null }));
vi.mock("../src/components/LockScreen", () => ({ LockSettings: () => null }));
vi.mock("../src/lib/db", () => ({
  initDb: vi.fn(), loadAllFromDb: vi.fn(), hasStoredState: vi.fn(), bulkWrite: vi.fn(),
  saveSettingsToDb: vi.fn(), appendRecords: vi.fn(), clearAllDb: vi.fn(),
  upsertSchedule: vi.fn(), deleteSchedule: vi.fn(), upsertTodo: vi.fn(), deleteTodo: vi.fn(),
  upsertTxn: vi.fn(), deleteTxn: vi.fn(), upsertAccount: vi.fn(), deleteAccount: vi.fn(),
  getUsageDashboard: vi.fn().mockResolvedValue({ total: { calls: 0, token_in: 0, token_out: 0 }, week: { calls: 0, token_in: 0, token_out: 0 }, month: { calls: 0, token_in: 0, token_out: 0 }, days: [] }), getUsageStats: vi.fn().mockResolvedValue({ calls: 0, token_in: 0, token_out: 0 }),
  listReports: vi.fn(), saveReport: vi.fn(), updateReport: vi.fn(), deleteReport: vi.fn(),
  pendingJournalDeletes: vi.fn(async () => [] as string[]),
  retryJournalDeletes: vi.fn(async () => ({ deletedAudioFiles: 0, failedAudioFiles: 0 })),
}));
const state: AppState = {
  schedule: [{ id: "event", 标题: "全天事项", 日期: "2026-10-26", 开始时间: "", 结束时间: "", 全天: true, 地点: "", 备注: "", remind: false }],
  todo: [
    { id: "parent", 标题: "父任务", 优先级: "P2", 截止日期: "", 状态: "待办", 备注: "", parent_id: "", focus: false },
    { id: "child", 标题: "子任务", 优先级: "P2", 截止日期: "", 状态: "待办", 备注: "", parent_id: "parent", focus: false },
  ],
  txn: [], accounts: [{ id: "cash", name: "现金", type: "现金", balance: 123, archived: false }],
  settings: { budget: 100, reduceTransparency: false, taskFile: "" },
};
let exported: Blob;
beforeEach(() => {
  vi.clearAllMocks(); localStorage.clear();
  vi.mocked(db.initDb).mockResolvedValue(true);
  vi.mocked(db.loadAllFromDb).mockResolvedValue(structuredClone(state));
  vi.mocked(db.hasStoredState).mockResolvedValue(true);
  vi.stubGlobal("URL", { createObjectURL: (blob: Blob) => { exported = blob; return "blob:audit"; }, revokeObjectURL: vi.fn() });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const blobText = (blob: Blob) => new Promise<string>(resolve => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsText(blob); });
async function backup() {
  render(<SettingsView keepPlayerDock onChangePlayerDock={vi.fn()} rhythmMode="album" onChangeRhythmMode={vi.fn()} state={state} setBudget={vi.fn()} toggleReduce={vi.fn()} showToast={vi.fn()} importRecords={vi.fn()} clearData={vi.fn()} darkMode={false} setDarkMode={vi.fn()} restoreBackup={vi.fn()} repairLegacyData={vi.fn()} />);
  await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: "导出" })[0]); });
  return blobText(exported);
}

it("control: canonical positive CSV and timed iCal round trips work", async () => {
  const transactions: TxnInput[] = [];
  importCsvBill("日期,类型,金额\n2026-01-02,支出,100", (_k, input) => { transactions.push(input); return "id"; }, () => {});
  expect([transactions[0].日期, transactions[0].金额]).toEqual(["2026-01-02", 100]);
  exportIcal([{ ...state.schedule[0], 全天: false, 开始时间: "09:00", 结束时间: "10:00" }], "audit.ics");
  const events: ScheduleInput[] = [];
  importIcs(await blobText(exported), (_k, input) => { events.push(input); return "id"; }, () => {});
  expect([events[0].全天, events[0].开始时间, events[0].结束时间]).toEqual([false, "09:00", "10:00"]);
});

it("A01a: a complete JSON backup should include account balances", async () => {
  expect(JSON.parse(await backup()).accounts).toEqual(state.accounts);
});
it("A01b: the backup import path restores an exported backup", async () => {
  const decoded = decodeBackup(await backup(), state);
  expect(decoded.state).toEqual(state);
});
it("A03: deleting a parent should not leave retained children invisible", async () => {
  const hook = renderHook(() => useAppState());
  await waitFor(() => expect(db.hasStoredState).toHaveBeenCalled());
  await act(async () => { await hook.result.current.removeRecord("todo", "parent"); });
  const remaining = hook.result.current.state;
  expect(remaining.todo.some(t => t.id === "child")).toBe(true);
  render(<TodoView state={remaining} todoFilter="all" setTodoFilter={vi.fn()} openModal={vi.fn()} removeRecord={vi.fn()} toggleTodo={vi.fn()} setTodoStatus={vi.fn()} toggleFocus={vi.fn()} />);
  expect(screen.queryByText("子任务")).not.toBeNull();
});
it("A04: an intentionally empty application list should remain empty", () => {
  saveApps([]); expect(loadApps()).toEqual([]);
});
it("A04: damaged application data is retained before a new preference write", () => {
  const raw = '[{"name":42}]'; localStorage.setItem("wb_apps", raw);
  expect(loadApps().length).toBeGreaterThan(0);
  saveApps([]); expect(localStorage.getItem("wb_apps_recovery")).toBe(raw);
  expect(loadApps()).toEqual([]);
});
it("A07a: CSV dates should normalize to the YYYY-MM-DD storage format", () => {
  const rows: TxnInput[] = [];
  importCsvBill("日期,类型,金额\n2026/1/2,支出,100", (_k, input) => { rows.push(input); return "id"; }, () => {});
  expect(rows[0].日期).toBe("2026-01-02");
});
it("A07b: explicitly typed expense rows should store a positive magnitude", () => {
  const rows: TxnInput[] = [];
  importCsvBill("日期,类型,金额\n2026-01-02,支出,-100", (_k, input) => { rows.push(input); return "id"; }, () => {});
  expect(rows[0].金额).toBe(100);
});
it("A08: all-day events should survive an iCal export/import round trip", async () => {
  exportIcal(state.schedule, "audit.ics");
  const rows: ScheduleInput[] = [];
  importIcs(await blobText(exported), (_k, input) => { rows.push(input); return "id"; }, () => {});
  expect(rows[0].全天).toBe(true);
});
it("A08b: UTC and TZID encodings of the same instant should import identically", () => {
  const rows: ScheduleInput[] = [];
  importIcs("BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:UTC\nDTSTART:20261026T100000Z\nEND:VEVENT\nBEGIN:VEVENT\nSUMMARY:Shanghai\nDTSTART;TZID=Asia/Shanghai:20261026T180000\nEND:VEVENT\nEND:VCALENDAR", (_k, input) => { rows.push(input); return "id"; }, () => {});
  expect([rows[0].日期, rows[0].开始时间]).toEqual([rows[1].日期, rows[1].开始时间]);
});
it("A11b: anniversary storage failure must be reported before announcing success", () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota full"); });
  expect(() => saveAnniversaries([{ id: "ann", name: "synthetic", date: "10-26", remindDays: 3 }])).toThrow("quota full");
});
it("A09: deleting a report should refresh the list after the delete commits", async () => {
  let removed = false, finish!: () => void;
  const report = { id: "report", title: "审计报告样本", type: "week", content: "sample", created_at: 0 };
  vi.mocked(db.listReports).mockImplementation(async () => removed ? [] : [report] as never);
  vi.mocked(db.deleteReport).mockImplementation(() => new Promise<void>(resolve => { finish = () => { removed = true; resolve(); }; }));
  render(<ReviewView state={state} showToast={vi.fn()} />);
  await screen.findByText(report.title);
  await act(async () => { fireEvent.click(document.querySelector(".icon-btn.danger")!); });
  expect(db.deleteReport).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "确认删除" }));
  await act(async () => { finish(); });
  expect(screen.queryByText(report.title)).toBeNull();
});
it("sorts saved reports newest first and preserves the draft on a failed correction", async () => {
  vi.mocked(db.listReports).mockResolvedValue([
    { id: "older", title: "上周报告", type: "week", content: "旧的周报正文", created_at: 20 },
    { id: "newer", title: "本月报告", type: "month", content: "月报原文", created_at: 30 },
  ]);
  vi.mocked(db.updateReport).mockRejectedValueOnce(Error("写入失败")).mockResolvedValueOnce(undefined);
  render(<ReviewView state={state} showToast={vi.fn()} />);
  await screen.findByText("本月报告");
  expect(Array.from(document.querySelectorAll(".review-report .item-title"), node => node.textContent)).toEqual(["本月报告", "上周报告"]);
  fireEvent.click(screen.getByRole("button", { name: "更正本月报告" }));
  fireEvent.change(screen.getByLabelText("报告正文"), { target: { value: "已更正的月报正文" } });
  fireEvent.click(screen.getByRole("button", { name: "保存更正" }));
  await screen.findByRole("alert");
  expect(screen.getByLabelText("报告正文")).toHaveProperty("value", "已更正的月报正文");
  fireEvent.click(screen.getByRole("button", { name: "保存更正" }));
  await screen.findByText("已更正的月报正文", { selector: ".report-content" });
  expect(db.updateReport).toHaveBeenLastCalledWith("newer", { title: "本月报告", content: "已更正的月报正文" });
});
it("recovers from a report read failure without treating the archive as empty", async () => {
  vi.mocked(db.listReports).mockRejectedValueOnce(Error("busy")).mockResolvedValueOnce([]);
  render(<ReviewView state={state} showToast={vi.fn()} />);
  await screen.findByRole("alert");
  expect(screen.queryByText(/还没有复盘报告/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "重新读取" }));
  await screen.findByText(/还没有复盘报告/);
});

it("keeps generated week and month reports after reopening the view", async () => {
  localStorage.setItem("wb_agent_options_v1", JSON.stringify({ provider: "kimi", model: "kimi-k3.1-pro", effort: "low" }));
  const { defaultAgentPermissions, saveAgentPermissions, updateCategoryPermission } = await import("../src/lib/agentPermissions");
  const perms = updateCategoryPermission(
    defaultAgentPermissions(),
    "finance",
    { remote: true },
    { provider: "kimi", model: "kimi-k3.1-pro" },
  );
  await saveAgentPermissions(perms);
  const saved: db.Report[] = [];
  vi.mocked(db.listReports).mockImplementation(async () => [...saved]);
  vi.mocked(db.saveReport).mockImplementation(async draft => {
    const row = { ...draft, id: draft.type };
    saved.push(row);
    return row;
  });
  let chatCount = 0;
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "llm_provider_config") return null;
    if (cmd === "has_api_key") return true;
    if (cmd === "chat") return { content: chatCount++ === 0 ? "本周复盘正文" : "本月复盘正文" };
    return false;
  });
  const view = render(<ReviewView state={state} showToast={vi.fn()} />);
  await waitFor(() => expect(screen.getByRole("button", { name: "生成周报" })).toHaveProperty("disabled", false));
  fireEvent.click(screen.getByRole("button", { name: "生成周报" }));
  await screen.findByText("本周复盘正文");
  expect(invoke).toHaveBeenCalledWith("has_api_key", { provider: "kimi" });
  expect(invoke).toHaveBeenCalledWith("chat", expect.objectContaining({ options: expect.objectContaining({ provider: "kimi" }) }));
  fireEvent.click(screen.getByRole("button", { name: "生成月报" }));
  await screen.findByText(/^月报 · /, { selector: ".item-title" });
  view.unmount();
  render(<ReviewView state={state} showToast={vi.fn()} />);
  await screen.findByText(/^月报 · /, { selector: ".item-title" });
  expect([...document.querySelectorAll(".review-report .item-title")].map(node => node.textContent?.slice(0, 2))).toEqual(["月报", "周报"]);
});

it("R05: keeps pending audio cleanup visible for retry and clears it after a successful retry", async () => {
  const audio = "a".repeat(64);
  vi.mocked(db.pendingJournalDeletes).mockResolvedValueOnce([audio]);
  vi.mocked(db.retryJournalDeletes).mockResolvedValueOnce({ deletedAudioFiles: 1, failedAudioFiles: 0 });
  const toast = vi.fn();
  render(<SettingsView keepPlayerDock onChangePlayerDock={vi.fn()} rhythmMode="album" onChangeRhythmMode={vi.fn()} state={state} setBudget={vi.fn()} toggleReduce={vi.fn()} showToast={toast} importRecords={vi.fn()} clearData={vi.fn()} darkMode={false} setDarkMode={vi.fn()} restoreBackup={vi.fn()} repairLegacyData={vi.fn()} />);
  const retry = await screen.findByRole("button", { name: /重试清理录音（1）/ });
  fireEvent.click(retry);
  await waitFor(() => expect(db.retryJournalDeletes).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(toast).toHaveBeenCalledWith("清理完成，仍有引用的录音已保留"));
  await waitFor(() => expect(screen.queryByRole("button", { name: /重试清理录音/ })).toBeNull());
});

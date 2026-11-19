import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FinanceView } from "../src/components/views/FinanceView";
import { ScheduleView } from "../src/components/views/ScheduleView";
import { TimelineView } from "../src/components/views/TimelineView";
import { TodoView } from "../src/components/views/TodoView";
import { useAppDialogs } from "../src/hooks/useAppDialogs";
import { activeLyricIndex } from "../src/lib/music/lrc";
import { budgetUsage } from "../src/lib/finance";
import { todayStr, type AppState, type TodoItem } from "../src/lib/types";

afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });
const empty = (): AppState => ({ schedule: [], todo: [], txn: [], accounts: [], settings: { budget: 500, reduceTransparency: false, taskFile: "" } });
const todo = (id: string, parent_id = ""): TodoItem => ({ id, parent_id, 标题: id, 备注: "", 优先级: "P1", 截止日期: todayStr(), 状态: "待办", focus: false });

it("bounds lyric lookup and preserves intro, duplicate timestamp, backwards seek and empty semantics", () => {
  let reads = 0;
  const lines = Array.from({ length: 4096 }, (_, i) => ({ get time() { reads++; return Math.floor(i / 2); } }));
  for (const time of [-1, 0, .2, 80, 2047, 9999, 5, NaN]) {
    reads = 0;
    const expected = Number.isNaN(time) || time < 0 ? 0 : Math.min(4095, Math.floor(time) * 2 + 1);
    expect(activeLyricIndex(lines, time)).toBe(expected);
    expect(reads).toBeLessThanOrEqual(13);
  }
  expect(activeLyricIndex([], 10)).toBe(-1);
});

it("preserves the first forty global search results without reading the remaining matches", () => {
  const state = empty(); let reads = 0;
  state.todo = Array.from({ length: 5000 }, (_, i) => ({ ...todo(String(i)), get 标题() { reads++; return `match ${i}`; } }));
  const navigate = vi.fn();
  const { result, rerender } = renderHook(() => useAppDialogs(state, navigate));
  act(() => result.current.setSearchQuery("match"));
  expect(result.current.searchResults).toHaveLength(40);
  expect(result.current.searchResults[39].title).toBe("match 39");
  expect(reads).toBe(80);
  rerender(); expect(reads).toBe(80);
  act(() => result.current.searchResults[0].action());
  expect(navigate).toHaveBeenCalledWith("todo");
});

it("distinguishes rounded percentages from an exhausted or exceeded budget", () => {
  expect(budgetUsage(99.99, 100).label).toBe("接近上限");
  expect(budgetUsage(.1 + .2, .3).label).toBe("已用完");
  expect(budgetUsage(125, 100)).toMatchObject({ percent: 125, width: 100, label: "已超支" });
  expect(budgetUsage(1, 0).label).toBe("未设置预算");
});

it("submits the displayed income category and available account after returning to finance", async () => {
  const state = empty();
  state.accounts = [{ id: "1", name: "旧账户", balance: 20, type: "现金", archived: true }, { id: "2", name: "饭卡", balance: 10, type: "现金", archived: false }];
  const props = { state, qType: "收入" as const, setQType: vi.fn(), txnCat: "全部", setTxnCat: vi.fn(), createRecord: vi.fn(), removeRecord: vi.fn(), createAccount: vi.fn(), updateAccount: vi.fn(), removeAccount: vi.fn() };
  render(<FinanceView {...props} />);
  fireEvent.change(screen.getByPlaceholderText("金额 ¥"), { target: { value: "20" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "记账" })); });
  expect(props.createRecord).toHaveBeenCalledWith("txn", expect.objectContaining({ 类型: "收入", 分类: "工资", 账户: "饭卡" }));
  vi.spyOn(window, "prompt").mockReturnValue("误输入");
  vi.spyOn(window, "alert").mockImplementation(() => {});
  fireEvent.click(screen.getAllByRole("button", { name: "改余额" })[1]);
  expect(props.updateAccount).not.toHaveBeenCalled();
});

it("keeps finance totals fresh after a data change without scanning transactions while typing", () => {
  const state = empty(); let reads = 0;
  state.txn = Array.from({ length: 200 }, (_, i) => ({ id: String(i), 类型: "支出" as const, 金额: 2, 分类: "吃饭", 账户: "现金", 备注: "", get 日期() { reads++; return todayStr(); } }));
  const props = { state, qType: "支出" as const, setQType: vi.fn(), txnCat: "全部", setTxnCat: vi.fn(), createRecord: vi.fn(), removeRecord: vi.fn(), createAccount: vi.fn(), updateAccount: vi.fn(), removeAccount: vi.fn() };
  const view = render(<FinanceView {...props} />);
  const before = reads;
  fireEvent.change(screen.getByPlaceholderText("金额 ¥"), { target: { value: "12" } });
  expect(reads - before).toBe(0);
  view.rerender(<FinanceView {...props} state={{ ...state, txn: [] }} />);
  expect(screen.getByText("本月还没有支出记录")).toBeTruthy();
});

it("indexes child tasks once while retaining child actions and matching day counts", () => {
  const state = empty(); let reads = 0;
  state.todo = Array.from({ length: 50 }, (_, i) => ({ ...todo(`parent-${i}`), get parent_id() { reads++; return ""; } }));
  state.todo.push(todo("child", "parent-1"));
  const toggle = vi.fn();
  render(<TodoView state={state} todoFilter="all" setTodoFilter={vi.fn()} openModal={vi.fn()} removeRecord={vi.fn()} toggleTodo={toggle} setTodoStatus={vi.fn()} toggleFocus={vi.fn()} />);
  expect(reads).toBe(100); // one grouping pass + one top-level filter, rather than 50 scans
  expect(screen.getByText("1 子任务")).toBeTruthy();
  fireEvent.click(screen.getByText("child").closest(".item")!.querySelector("button")!);
  expect(toggle).toHaveBeenCalledWith("child");
});

it("splits overnight schedules at midnight and edits the original from either day", () => {
  const event = { id: "overnight", 标题: "夜班", 日期: "2026-12-31", 开始时间: "23:00", 结束时间: "01:00", 全天: false, 地点: "", 备注: "", remind: false };
  const props = { today: event.日期, selected: event.日期, events: [event, { ...event, id: "midnight", 标题: "跨年", 结束时间: "00:00" }], onSelectDate: vi.fn(), onCreate: vi.fn(), openModal: vi.fn() };
  const view = render(<TimelineView {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "夜班 · 23:00 – 24:00" }));
  view.rerender(<TimelineView {...props} selected="2027-01-01" />);
  fireEvent.click(screen.getByRole("button", { name: "夜班 · 00:00 – 01:00" }));
  expect(screen.queryByRole("button", { name: /跨年/ })).toBeNull();
  expect(props.openModal.mock.calls).toEqual([["schedule", event.id], ["schedule", event.id]]);
});

it("indexes cross-month dates once and preserves all nine months and date selection", () => {
  const state = empty(); let reads = 0;
  state.schedule = Array.from({ length: 300 }, (_, i) => ({ id: String(i), 标题: `event-${i}`, get 日期() { reads++; return "2026-10-25"; }, 开始时间: "10:00", 结束时间: "11:00", 全天: false, 地点: "", 备注: "", remind: false }));
  const select = vi.fn();
  render(<ScheduleView state={state} calCursor={new Date(2026, 9, 25)} calSelected="2026-10-25" setCalCursor={vi.fn()} setCalSelected={select} openModal={vi.fn()} removeRecord={vi.fn()} moveEvent={vi.fn()} showToast={vi.fn()} />);
  reads = 0;
  fireEvent.click(screen.getByText("跨月"));
  expect(reads).toBe(0);
  expect(document.querySelectorAll("[data-month]")).toHaveLength(9);
  fireEvent.click(document.querySelector('[data-month="2026-9"] .cal-day:not(.other)')!);
  expect(select).toHaveBeenCalledWith("2026-10-01");
});

import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FinanceView } from "../src/components/views/FinanceView";
import { ScheduleView } from "../src/components/views/ScheduleView";
import { TodoView } from "../src/components/views/TodoView";
import { useAppDialogs } from "../src/hooks/useAppDialogs";
import { activeLyricIndex } from "../src/lib/music/lrc";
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

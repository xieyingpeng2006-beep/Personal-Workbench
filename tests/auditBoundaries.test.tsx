import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { decodeBackup, encodeBackup } from "../src/lib/backup";
import { encodeIcal, parseIcal } from "../src/lib/ical";
import { importCsvBill, importJsonLd } from "../src/lib/import";
import { freeSlots } from "../src/lib/agentQueries";
import { planAgentMutation } from "../src/lib/agentMutations";
import { useToday } from "../src/hooks/useToday";
import { useTaskPlan } from "../src/hooks/useTaskPlan";
import { invoke } from "@tauri-apps/api/core";
import { previewLegacyRepair } from "../src/lib/legacyRepair";
import type { AppState } from "../src/lib/types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const event = { id: "event", 标题: "中文;逗号,换行\n斜杠\\".repeat(8), 日期: "2026-10-26", 开始时间: "23:00", 结束时间: "01:00", 全天: false, 地点: "会议室", 备注: "测试\n内容", remind: false };
const todo = { id: "todo", 标题: "待办", 截止日期: "", 优先级: "P2" as const, 状态: "待办" as const, 备注: "", parent_id: "", focus: false, attachments: [{ name: "a.txt", dataUrl: "data:text/plain;base64,YQ==" }] };
const state: AppState = { schedule: [event], todo: [todo], txn: [], accounts: [{ id: "cash", name: "现金", type: "现金", balance: -100, archived: false }], settings: { budget: 0, reduceTransparency: false, taskFile: "" } };
afterEach(() => { cleanup(); vi.useRealTimers(); vi.resetAllMocks(); });

it("legacy repair previews only unambiguous formats and imported signed amounts", () => {
  const original: AppState = { ...state, schedule: [{ ...event, 日期: "2026/1/2" }], txn: [
    { id: "t", 类型: "支出", 金额: -10, 日期: "2026-1-2", 账户: "导入", 分类: "测试", 备注: "" },
    { id: "t2", 类型: "支出", 金额: -20, 日期: "2026-02-30", 账户: "现金", 分类: "核对", 备注: "" },
  ] };
  const preview = previewLegacyRepair(original);
  expect(preview.changes).toHaveLength(3); expect(preview.issues).toHaveLength(2);
  expect(preview.next.txn[0]).toMatchObject({ 日期: "2026-01-02", 金额: 10 });
  expect(preview.next.txn[1]).toEqual(original.txn[1]);
  expect(original.txn[0].金额).toBe(-10);
});

it("backup preserves account liabilities, attachments, IDs and zero budget", () => {
  expect(decodeBackup(encodeBackup(state), state).state).toEqual(state);
});
it("legacy v1 backups preserve current accounts and explain the missing field", () => {
  const raw = { version: 1, ...state, accounts: undefined };
  const restored = decodeBackup(JSON.stringify(raw), state);
  expect(restored.state.accounts).toEqual(state.accounts);
  expect(restored.warning).toContain("保留当前账户");
});
it.each([
  { todo: [todo, todo] },
  { todo: [{ ...todo, parent_id: "missing" }] },
  { todo: [{ ...todo, parent_id: "todo" }] },
  { schedule: [{ ...event, 日期: "2026-02-30" }] },
  { settings: { ...state.settings, budget: -1 } },
])("rejects invalid backup structure before restoration: %j", patch => {
  expect(() => decodeBackup(encodeBackup({ ...state, ...patch }), state)).toThrow();
});
it("iCal preserves escaped text, folds at UTF-8 boundaries and round-trips overnight events", () => {
  const encoded = encodeIcal([event]);
  expect(encoded.split("\r\n").every(line => new TextEncoder().encode(line).length <= 75)).toBe(true);
  expect(encoded).toContain("DTEND:20261027T010000");
  const { id: _id, ...input } = event;
  expect(parseIcal(encoded)).toEqual([input]);
});
it("iCal all-day end is exclusive and missing end means one day", () => {
  expect(parseIcal("BEGIN:VEVENT\nSUMMARY:全天\nDTSTART;VALUE=DATE:20260228\nDTEND;VALUE=DATE:20260302\nEND:VEVENT").map(e => e.日期)).toEqual(["2026-02-28", "2026-03-01"]);
  expect(parseIcal("BEGIN:VEVENT\nSUMMARY:一天\nDTSTART;VALUE=DATE:20261026\nEND:VEVENT")[0].全天).toBe(true);
});
it("iCal resolves historical zone offsets and rejects DST gaps and recurrence", () => {
  const make = (start: string, extra = "") => `BEGIN:VEVENT\nSUMMARY:test\nDTSTART${start}\n${extra}END:VEVENT`;
  expect(parseIcal(make(";TZID=America/New_York:20260701T120000"))).toEqual(parseIcal(make(":20260701T160000Z")));
  expect(parseIcal(make(";TZID=America/New_York:20260101T120000"))).toEqual(parseIcal(make(":20260101T170000Z")));
  expect(() => parseIcal(make(";TZID=America/New_York:20260308T023000"))).toThrow("跳时");
  expect(() => parseIcal(make(":20260701T120000", "RRULE:FREQ=DAILY\n"))).toThrow("重复日程");
});
it.each(["日期,类型,金额\n2026-02-30,支出,10", "日期,类型,金额\n2026-01-01,支出,Infinity", '日期,类型,金额\n2026-01-01,支出,"10']) ("rejects malformed CSV: %s", text => {
  expect(() => importCsvBill(text, () => "", () => {})).toThrow();
});
it("JSON-LD preserves date-only all-day events and rejects malformed dates or amounts", () => {
  const collect = vi.fn().mockReturnValue("");
  importJsonLd(JSON.stringify({ events: [{ name: "全天", startDate: "2026-10-26" }] }), collect, () => {});
  expect(collect.mock.calls[0][1]).toMatchObject({ 全天: true, 日期: "2026-10-26" });
  expect(() => importJsonLd('{"payments":[{"amount":{"value":"NaN"}}]}', collect, () => {})).toThrow();
  expect(() => importJsonLd('{"events":[{"name":"x","startDate":"2026-02-30"}]}', collect, () => {})).toThrow();
});
it("free slots account for full duration, overnight and all-day occupancy", () => {
  const busy: AppState = { ...state, schedule: [{ ...event, 开始时间: "09:30", 结束时间: "10:00" }] };
  expect(freeSlots(busy, event.日期, 60)).not.toContain("09:00");
  expect(freeSlots(busy, event.日期, 30)).toContain("09:00");
  expect(freeSlots(busy, event.日期, 120)).not.toContain("20:00");
  expect(freeSlots({ ...busy, schedule: [{ ...event, 全天: true }] }, event.日期)).toEqual([]);
  expect(freeSlots({ ...busy, schedule: [{ ...event, 日期: "2026-10-25", 结束时间: "10:00" }] }, event.日期)).not.toContain("09:00");
  expect(() => freeSlots(busy, event.日期, NaN)).toThrow();
});
it("Agent mutation rejects invalid dates and times before committing", () => {
  expect(() => planAgentMutation(state, "create_todo", { 标题: "x", 截止日期: "2026-02-30" })).toThrow();
  expect(() => planAgentMutation(state, "create_schedule", { 标题: "x", 开始时间: "25:00" })).toThrow();
});
it("day token advances while idle and immediately after waking; timer is cleaned up", () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 9, 26, 23, 59, 50));
  const hook = renderHook(useToday);
  expect(hook.result.current).toBe("2026-10-26");
  act(() => { vi.advanceTimersByTime(30_000); });
  expect(hook.result.current).toBe("2026-10-27");
  act(() => { vi.setSystemTime(new Date(2026, 9, 29, 8)); window.dispatchEvent(new Event("focus")); });
  expect(hook.result.current).toBe("2026-10-29");
  hook.unmount(); expect(vi.getTimerCount()).toBe(0);
});
it("plan retains CRLF and refuses an external edit, then recovers after reloading", async () => {
  let disk = "# Tasks\r\n- [ ] first\r\n";
  vi.mocked(invoke).mockImplementation(async (name, args) => {
    if (name === "read_file") return disk;
    if (name === "write_file") {
      const { expectedContent, content } = args as { expectedContent: string; content: string };
      if (disk !== expectedContent) throw Error("external edit conflict");
      disk = content;
    }
  });
  const hook = renderHook(() => useTaskPlan("fixture.md", vi.fn()));
  await act(async () => {});
  await act(async () => { await hook.result.current.togglePlanTask(1); });
  expect(disk).toBe("# Tasks\r\n- [x] first\r\n");
  disk += "- [ ] external\r\n";
  await act(async () => { await hook.result.current.togglePlanTask(1); });
  expect(disk).toContain("[x] first");
  expect(hook.result.current.planNote).toContain("conflict");
  await act(async () => { hook.result.current.reloadPlan(); });
  expect(hook.result.current.plan?.tasks).toHaveLength(2);
  await act(async () => { await hook.result.current.togglePlanTask(2); });
  expect(disk).toContain("[x] external");
});

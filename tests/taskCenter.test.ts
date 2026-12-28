import { describe, expect, it, vi } from "vitest";
import { changeTodo, nextDue, timing, type Timing } from "../src/lib/todoTiming";
import {
  dueItems,
  latestSlot,
  parseJob,
  resolveTask,
  runJob,
  tick,
  type Center,
  type Job,
} from "../src/lib/taskCenter";
import { publicQuery, hostedSearch } from "../src/lib/publicSearch";
import { restoreUndo } from "../src/lib/recordChanges";
import type { AppState, TodoItem } from "../src/lib/types";
import { DEFAULT_AGENT_OPTIONS } from "../src/lib/agentModels";

const db = vi.hoisted(() => ({ payload: '{"tasks":[],"history":[],"seen":{}}', writes: 0, alert: vi.fn() }));
vi.mock("@tauri-apps/plugin-sql", () => ({
  default: {
    get: () => ({
      select: async () => [{ payload: db.payload, revision: db.writes }],
      execute: async (_: string, [payload]: string[]) => {
        db.payload = payload;
        db.writes++;
        return { rowsAffected: 1 };
      },
    }),
  },
}));
vi.mock("@tauri-apps/plugin-notification", () => ({
  sendNotification: db.alert,
  isPermissionGranted: async () => true,
}));
const t: Timing = { repeat: "每月", time: "08:00", advance: 15 };
const row: TodoItem = {
  id: "a",
  标题: "检查",
  优先级: "P2",
  状态: "待办",
  截止日期: "2028-01-31",
  focus: false,
  parent_id: "",
  备注: "",
  timing: t,
};
const state: AppState = {
  schedule: [],
  todo: [row],
  txn: [],
  accounts: [],
  settings: { taskFile: "", budget: 0, reduceTransparency: false },
};
const job: Job = {
  id: "j",
  title: "整理",
  status: "待处理",
  date: "2028-01-31",
  time: "08:00",
  cycle: "每天",
  source: "手动",
  note: "",
  notify: true,
};
describe("任务中心", () => {
  it("保留月末锚点、跨周末并跳过积压", () => {
    expect(nextDue("2028-01-31", t, "2028-02-01")).toBe("2028-02-29");
    expect(nextDue("2028-02-29", { ...t, anchor: 31 }, "2028-03-01")).toBe("2028-03-31");
    expect(nextDue("2026-12-18", { ...t, repeat: "工作日" }, "2026-12-19")).toBe("2026-12-21");
    expect(nextDue("2026-12-18", { ...t, repeat: "每周" }, "2027-01-01")).toBe("2027-01-01");
  });
  it("重复完成不重复创建，撤销时移除未改动的下一期", () => {
    const { next, successor } = changeTodo(state, { ...row, 状态: "已完成" });
    expect(successor?.timing?.previous).toBe("a");
    expect(changeTodo(changeTodo(next, row).next, { ...row, 状态: "已完成" }).next.todo).toHaveLength(2);
    expect(
      restoreUndo(next, { kind: "todo", op: "update", id: "a", before: { 状态: "待办" }, successor }).todo,
    ).toEqual(state.todo);
  });
  it("跨午夜统一以截止日期为开始日（次日结束），同时支持旧数据 end 锚点兼容", () => {
    const span = { ...t, start: "23:00", remindAtStart: true };
    const timed = { ...state, todo: [{ ...row, timing: timing(span, row.截止日期) }] };
    // 默认 start 锚点：2028-01-31 23:00 开始、次日 2028-02-01 08:00 结束
    expect(dueItems(timed, new Date("2028-01-31T22:44"))).toEqual([]);
    expect(dueItems(timed, new Date("2028-01-31T22:45"))[0].key).toBe("2028-01-31T23:00/15");
    // 切换按结束时间提醒：落在次月 2028-02-01 08:00
    const byEnd = { ...state, todo: [{ ...row, timing: { ...span, remindAtStart: false } }] };
    expect(dueItems(byEnd, new Date("2028-01-31T22:45"))).toEqual([]);
    expect(dueItems(byEnd, new Date("2028-02-01T07:45"))[0].key).toBe("2028-02-01T08:00/15");
    // 显式旧数据兼容标记 overnightAnchor: "end"：按前一日 2028-01-30 23:00 开始
    const legacy = { ...state, todo: [{ ...row, timing: timing({ ...span, overnightAnchor: "end" }, row.截止日期) }] };
    expect(dueItems(legacy, new Date("2028-01-30T22:45"))[0].key).toBe("2028-01-30T23:00/15");
    expect(timing({ ...span, time: "" }, row.截止日期)?.start).toBe("23:00");
    expect(() => timing({ ...span, start: undefined }, row.截止日期)).toThrow();
  });
  it("待办提醒提前触发并排除已完成记录", () => {
    expect(dueItems(state, new Date("2028-01-31T07:44"))).toHaveLength(0);
    expect(dueItems(state, new Date("2028-01-31T07:45"))).toHaveLength(1);
    expect(dueItems({ ...state, todo: [{ ...row, 状态: "已完成" }] }, new Date("2028-01-31T07:45"))).toHaveLength(
      0,
    );
  });
  it("定时规则等待起始日期，24 小时窗口内补最近一次、超窗与暂停期不补跑且不重入", () => {
    const now = new Date("2028-02-09T07:30");
    expect(latestSlot(job, new Date("2028-01-31T07:30"))).toBe("");
    // 2028-02-08T08:00 距今 23.5 小时（24 小时内），允许补跑
    expect(latestSlot(job, now)).toBe("2028-02-08T08:00");
    // 每周任务上次槽位为 2028-02-07T08:00（距今 47.5 小时 > 24 小时），超窗不补跑；在 2028-02-08T07:30（23.5 小时内）允许补跑
    expect(latestSlot({ ...job, cycle: "每周" }, now)).toBe("");
    expect(latestSlot({ ...job, cycle: "每周" }, new Date("2028-02-08T07:30"))).toBe("2028-02-07T08:00");
    // 激活时间晚于旧槽位（新建/恢复），禁止补跑暂停期槽位
    expect(latestSlot({ ...job, activatedAt: new Date("2028-02-08T09:00").getTime() }, now)).toBe("");
    expect(latestSlot({ ...job, last: "2028-02-08T08:00" }, now)).toBe("");
    expect(latestSlot({ ...job, status: "已暂停" }, now)).toBe("");
  });
  it("手动不消耗单次计划，按时运行后关闭", () => {
    const once = { ...job, cycle: "单次" as const },
      data: Center = { tasks: [once], history: [], seen: {} };
    const now = new Date("2028-01-31T08:30");
    runJob(data, once, state, now);
    expect(once.status).toBe("待处理");
    runJob(data, once, state, now, latestSlot(once, now));
    expect(once.status).toBe("已完成");
    expect(data.history).toHaveLength(2);
  });
  it("并发检查只写一次、只通知一次", async () => {
    db.payload = JSON.stringify({ tasks: [job], history: [], seen: {} });
    const now = new Date("2028-01-31T08:01");
    await Promise.all([tick(state, now), tick(state, now)]);
    expect(db.writes).toBe(1);
    expect(db.alert).toHaveBeenCalledTimes(1);
    expect(JSON.parse(db.payload).history).toHaveLength(2);
  });
  it("同名或状态不符时不会误改定时任务", () => {
    expect(resolveTask("暂停定时任务 整理", [job])).toMatchObject({ kind: "暂停", job });
    expect(resolveTask("恢复定时任务 整理", [job])).toMatch(/只能恢复/);
    expect(resolveTask("删除定时任务 整理", [job, { ...job, id: "j2" }])).toMatch(/同名/);
  });
  it("对话生成草案而不直接写入", () => {
    const now = new Date("2026-12-21T10:30");
    expect(parseJob("每天 09:00 提醒我整理资料", now)).toMatchObject({
      date: "2026-12-22",
      cycle: "每天",
      title: "整理资料",
    });
    expect(parseJob("每周三下午3点半提醒我开会", now)).toMatchObject({ date: "2026-12-23", time: "15:30" });
    expect(parseJob("每天 25:00 提醒我休息", now)).toBeUndefined();
  });
  it("R12：普通任务到点只提醒一次，暂停/完成/超窗/关闭通知均不触发", async () => {
    const plain: Job = {
      id: "plain-reminder",
      title: "普通提醒",
      status: "待处理",
      date: "2028-01-31",
      time: "09:00",
      source: "手动",
      note: "",
      notify: true,
    };
    const plainState: AppState = { ...state, todo: [] };
    db.payload = JSON.stringify({ tasks: [plain], history: [], seen: {} });
    db.writes = 0;
    db.alert.mockClear();
    await tick(plainState, new Date("2028-01-31T08:59"));
    expect(db.alert).not.toHaveBeenCalled();
    await tick(plainState, new Date("2028-01-31T09:01"));
    expect(db.alert).toHaveBeenCalledTimes(1);
    let payload = JSON.parse(db.payload);
    expect(payload.tasks[0].last).toBe("2028-01-31T09:00");
    expect(payload.history[0].text).toContain("提醒 普通提醒");
    await tick(plainState, new Date("2028-01-31T09:02"));
    expect(db.alert).toHaveBeenCalledTimes(1);
    // 已暂停 / 已完成 / 关闭通知都不进入普通任务提醒
    for (const variant of [
      { ...plain, last: undefined, status: "已暂停" as const },
      { ...plain, last: undefined, status: "已完成" as const },
      { ...plain, last: undefined, notify: false },
    ]) {
      db.payload = JSON.stringify({ tasks: [variant], history: [], seen: {} });
      await tick(plainState, new Date("2028-01-31T09:01"));
      expect(db.alert).toHaveBeenCalledTimes(1);
    }
    // 超过 24 小时窗口不补发
    db.payload = JSON.stringify({ tasks: [{ ...plain, last: undefined }], history: [], seen: {} });
    await tick(plainState, new Date("2028-02-01T10:00"));
    expect(db.alert).toHaveBeenCalledTimes(1);
  });
});
describe("联网路径", () => {
  it("离线优先，普通消息不走公共网络", () => {
    expect(publicQuery("不要联网 查新闻", true, false, false)).toBeUndefined();
    expect(publicQuery("私人内容", false, false, false)).toBeUndefined();
    expect(publicQuery("搜索天气", true, true, false)).toBeUndefined();
    expect(publicQuery("公共搜索 新技术", false, false, false)).toEqual({ mode: "search", query: "新技术" });
    expect(publicQuery("读取网页 https://example.org/news", false, false, false)).toEqual({
      mode: "read",
      query: "https://example.org/news",
    });
  });
  it("区分支持的服务端渠道", () => {
    expect(hostedSearch({ ...DEFAULT_AGENT_OPTIONS, provider: "qwen", model: "qwen-plus" })).toBe(true);
    expect(hostedSearch({ ...DEFAULT_AGENT_OPTIONS, provider: "qwen", model: "qwen3.8-flash" })).toBe(false);
    expect(hostedSearch({ ...DEFAULT_AGENT_OPTIONS, provider: "glm", model: "glm-5.3-flash" })).toBe(true);
    expect(hostedSearch({ ...DEFAULT_AGENT_OPTIONS, provider: "openai", model: "gpt-5-search-api" })).toBe(true);
    expect(hostedSearch({ ...DEFAULT_AGENT_OPTIONS, provider: "openai", model: "gpt-5.4-mini" })).toBe(false);
  });
});

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import Database from "@tauri-apps/plugin-sql";
import { invoke } from "@tauri-apps/api/core";
import {
  answerBriefLocally,
  archiveBriefReport,
  DEFAULT_BRIEF_PREFERENCES,
  filterBriefReports,
  generateBriefSnapshot,
  listBriefReports,
  resolveBriefSchedule,
  resolveBriefTodo,
} from "../src/lib/briefings";
import { BriefingPanel } from "../src/components/BriefingPanel";
import { AgentView } from "../src/components/views/AgentView";
import { FALLBACK_MODELS } from "../src/lib/agentModels";
import { defaultAgentPermissions, saveAgentPermissions, updateCategoryPermission } from "../src/lib/agentPermissions";
import type { AgentSession } from "../src/lib/agentConversation";
import type { ToolDoneResp } from "../src/lib/agentStream";
import type { AppState } from "../src/lib/types";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");

const fixture = vi.hoisted(() => ({
  sessions: new Map<string, AgentSession>(),
  start: vi.fn(),
  done: null as null | ((r: ToolDoneResp, c: () => boolean) => Promise<void>),
}));

vi.mock("@tauri-apps/plugin-sql", () => ({ default: { get: vi.fn() } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("@tauri-apps/plugin-notification", () => ({
  sendNotification: vi.fn(),
  isPermissionGranted: async () => true,
  requestPermission: async () => "granted",
}));
vi.mock("../src/lib/db", () => ({
  readAgentProfile: vi.fn().mockResolvedValue(JSON.stringify({ name: "鲸鱼娘", avatar: "", instructions: "", memoryEnabled: false })),
  writeAgentProfile: vi.fn().mockResolvedValue(undefined),
  loadAgentSessions: vi.fn(async () => [...fixture.sessions.values()]),
  loadAgentSession: vi.fn(async (id: string) => fixture.sessions.get(id)),
  saveAgentSession: vi.fn(async (s: AgentSession) => { fixture.sessions.set(s.id, structuredClone(s)); }),
  deleteAgentSessions: vi.fn(async (ids: string[]) => { ids.forEach(id => fixture.sessions.delete(id)); }),
  listSessionMemoriesByIds: vi.fn().mockResolvedValue([]),
  listAgentActions: vi.fn().mockResolvedValue([]),
  listSessionMemory: vi.fn().mockResolvedValue([]),
  saveMemory: vi.fn().mockResolvedValue("mem-id"),
  getUsageDashboard: vi.fn().mockResolvedValue({ total: {}, week: {}, month: {}, days: [] }),
}));
vi.mock("../src/lib/agentStream", () => ({
  AgentStream: class {
    start(history: unknown, tools: unknown, callbacks: { done: NonNullable<typeof fixture.done> }, options: unknown) {
      fixture.start(history, tools, options);
      fixture.done = callbacks.done;
    }
    async interruptStreaming() { return false; }
    cancel() {}
    dispose() {}
  },
}));
vi.mock("../src/components/PetOverlay", () => ({ PetOverlay: () => null, PetMenuPanel: () => null, petAnim: () => "", WHISPERS: [] }));

let sqlite: InstanceType<typeof DatabaseSync>;
const bindings = (values: unknown[]) => Object.fromEntries(values.map((v, i) => [String(i + 1), v]));

function sampleState(): AppState {
  return {
    schedule: [
      { id: "ev-orig", 标题: "季度复盘会", 日期: "2026-12-20", 开始时间: "10:00", 结束时间: "11:00", 全天: false, 地点: "A室", 备注: "", remind: false },
      { id: "ev-next", 标题: "次日站会", 日期: "2026-12-21", 开始时间: "09:30", 结束时间: "10:00", 全天: false, 地点: "", 备注: "", remind: false },
    ],
    todo: [
      { id: "td-orig", 标题: "整理需求文档", 优先级: "P1", 截止日期: "2026-12-20", 状态: "待办", 备注: "", parent_id: "", focus: true },
    ],
    txn: [
      { id: "fx-1", 类型: "支出", 金额: 88, 分类: "餐饮", 账户: "微信", 日期: "2026-12-20", 备注: "聚餐" },
    ],
    accounts: [{ id: "acc-1", name: "微信", type: "电子钱包", balance: 300, archived: false }],
    settings: { budget: 3000, reduceTransparency: false, taskFile: "" },
  };
}

describe("W4：早晚简报、去重归档、快照不可变、原事项防误跳与追问授权", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    HTMLElement.prototype.scrollTo = vi.fn();
    localStorage.clear();
    fixture.sessions.clear();
    fixture.start.mockClear();
    sqlite = new DatabaseSync(":memory:");
    sqlite.exec(`
      CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE task_center(id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, payload TEXT NOT NULL);
      INSERT INTO task_center VALUES(1,0,'{"tasks":[],"history":[],"seen":{}}');
      CREATE TABLE brief_report (
        id TEXT PRIMARY KEY NOT NULL,
        day TEXT NOT NULL,
        period TEXT NOT NULL CHECK(period IN ('morning','evening')),
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        source TEXT NOT NULL CHECK(source IN ('manual','scheduled','task_manual')),
        related_json TEXT NOT NULL DEFAULT '{}',
        content_hash TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      );
    `);
    vi.mocked(Database.get).mockReturnValue({
      select: async (sql: string, values: unknown[] = []) => sqlite.prepare(sql).all(bindings(values)),
      execute: async (sql: string, values: unknown[] = []) => ({
        rowsAffected: Number(sqlite.prepare(sql).run(bindings(values)).changes),
      }),
    } as unknown as Database);
    vi.mocked(invoke).mockImplementation(async (name) => {
      if (name === "has_api_key") return true;
      if (name === "deepseek_models") return FALLBACK_MODELS;
      return null;
    });
  });

  afterEach(async () => {
    cleanup();
    await act(async () => {});
    sqlite.close();
  });

  it("同日早晚分开存储，同内容重复触发去重，停用来源仅影响后续生成且不改历史快照", async () => {
    const state = sampleState();
    const morningDraft = generateBriefSnapshot(state, "2026-12-20", "morning", DEFAULT_BRIEF_PREFERENCES);
    const eveningDraft = generateBriefSnapshot(state, "2026-12-20", "evening", DEFAULT_BRIEF_PREFERENCES);

    expect(morningDraft.content).toContain("季度复盘会");
    expect(morningDraft.content).toContain("财务预算");
    expect(eveningDraft.content).toContain("次日站会");
    expect(eveningDraft.content).toContain("今日支出 ¥88.00");

    const m1 = await archiveBriefReport(morningDraft, "manual", 1000);
    const mDup = await archiveBriefReport(morningDraft, "scheduled", 2000);
    const e1 = await archiveBriefReport(eveningDraft, "manual", 3000);

    expect(m1.deduplicated).toBe(false);
    expect(mDup.deduplicated).toBe(true);
    expect(mDup.report.id).toBe(m1.report.id);
    expect(e1.deduplicated).toBe(false);

    const all = await listBriefReports();
    expect(all).toHaveLength(2);
    expect(filterBriefReports(all, "morning", "custom", "2026-12-20", "2026-12-21")).toHaveLength(1);
    expect(filterBriefReports(all, "evening", "custom", "2026-12-20", "2026-12-21")).toHaveLength(1);

    // 停用财务来源后重新生成，新简报不含财务，但旧快照内容保持不变
    const noFinPrefs = { ...DEFAULT_BRIEF_PREFERENCES, includeFinance: false };
    const nextDraft = generateBriefSnapshot(state, "2026-12-21", "morning", noFinPrefs);
    expect(nextDraft.content).not.toContain("财务");
    expect(answerBriefLocally(m1.report, "这份简报的财务预算")).toContain("3,000");

    // 融合 §7.2 待办到点时间与任务中心普通任务
    const timedState: AppState = {
      ...state,
      todo: [
        {
          ...state.todo[0],
          timing: { start: "17:30", time: "18:30", advance: 15, remindAtStart: false, repeat: "不重复" },
        },
      ],
    };
    const mergedDraft = generateBriefSnapshot(timedState, "2026-12-20", "morning", DEFAULT_BRIEF_PREFERENCES, [], [
      { id: "tc-1", title: "准备课程答辩材料", date: "2026-12-20", status: "进行中" },
      { id: "tc-cron", title: "每日打卡", date: "2026-12-20", status: "待处理", cycle: "每天" },
    ]);
    expect(mergedDraft.content).toContain("整理需求文档(18:30)");
    expect(mergedDraft.content).toContain("准备课程答辩材料[进行中]");
    expect(mergedDraft.content).not.toContain("每日打卡");
  });

  it("已删除原事项按 ID 判定失效，绝不跳转到同名别项", async () => {
    const state = sampleState();
    const draft = generateBriefSnapshot(state, "2026-12-20", "morning", DEFAULT_BRIEF_PREFERENCES);
    const { report } = await archiveBriefReport(draft, "manual", 1000);

    // 删除原日程 ev-orig 与原待办 td-orig，并新建同名但不同 ID 的新条目
    const mutatedState: AppState = {
      ...state,
      schedule: [
        { id: "ev-different-id", 标题: "季度复盘会", 日期: "2026-12-20", 开始时间: "10:00", 结束时间: "11:00", 全天: false, 地点: "B室", 备注: "", remind: false },
      ],
      todo: [
        { id: "td-different-id", 标题: "整理需求文档", 优先级: "P1", 截止日期: "2026-12-20", 状态: "待办", 备注: "", parent_id: "", focus: true },
      ],
    };
    expect(resolveBriefSchedule(mutatedState, report.related.schedules[0])).toBeNull();
    expect(resolveBriefTodo(mutatedState, report.related.todos[0])).toBeNull();

    // UI 渲染验证：显示原事项已删除，且点击不存在的跳转不会触发 openModal
    const openModal = vi.fn();
    render(<BriefingPanel state={mutatedState} openModal={openModal} />);
    fireEvent.click(screen.getByRole("button", { name: /历史/ }));
    fireEvent.click(await screen.findByText(/2026-12-20 · 早间简报/));
    expect(screen.getAllByText(/原事项已删除/).length).toBeGreaterThanOrEqual(2);
    expect(openModal).not.toHaveBeenCalled();
  });

  it("引用指定日期历史简报追问：未授权远程时纯本机回答，授权后走 W1 发往远程", async () => {
    const state = sampleState();
    const draft = generateBriefSnapshot(state, "2026-12-20", "morning", DEFAULT_BRIEF_PREFERENCES);
    const { report } = await archiveBriefReport(draft, "manual", 1000);

    // 1. 未授权 brief 远程共享：即使用远程 API 视图，也不外发，直接本机命中 2026-12-20 快照
    const view1 = render(
      <AgentView
        state={state}
        workOnly
        requireApi
        pinnedBrief={report}
        createRecord={vi.fn()}
        removeRecord={vi.fn()}
        runAgentAction={vi.fn()}
        undoAgentAction={vi.fn()}
        showToast={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("当前追问简报").textContent).toContain("2026-12-20");
    await waitFor(() => expect((screen.getByRole("button", { name: "发送", exact: true }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "这份简报有哪些日程？" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "发送", exact: true })); });
    expect(fixture.start).not.toHaveBeenCalled();
    expect(screen.getByText(/季度复盘会/)).toBeTruthy();
    view1.unmount();

    // 2. 开启 W1 brief 远程共享后：允许随该轮发往远程模型且携带指定日期快照
    const perms = updateCategoryPermission(
      defaultAgentPermissions(),
      "brief",
      { remote: true },
      { provider: "deepseek", model: "deepseek-flash" },
    );
    await saveAgentPermissions(perms);
    render(
      <AgentView
        state={state}
        workOnly
        requireApi
        pinnedBrief={report}
        createRecord={vi.fn()}
        removeRecord={vi.fn()}
        runAgentAction={vi.fn()}
        undoAgentAction={vi.fn()}
        showToast={vi.fn()}
      />,
    );
    await waitFor(() => expect((screen.getByRole("button", { name: "发送", exact: true }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "帮我规划这天日程优先级" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "发送", exact: true })); });
    expect(fixture.start).toHaveBeenCalledTimes(1);
    const payload = JSON.stringify(fixture.start.mock.calls[0][0]);
    expect(payload).toContain("2026-12-20");
    expect(payload).toContain("季度复盘会");
  });
});

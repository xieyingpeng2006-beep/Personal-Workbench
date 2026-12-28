import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { AgentView } from "../src/components/views/AgentView";
import { AgentPanel } from "../src/components/AgentPanel";
import { AgentPermissionsSettings } from "../src/components/AgentPermissionsSettings";
import { FALLBACK_MODELS, AGENT_OPTIONS_KEY } from "../src/lib/agentModels";
import type { AgentSession } from "../src/lib/agentConversation";
import type { ToolDoneResp } from "../src/lib/agentStream";
import { todayStr, addDays, type AppState } from "../src/lib/types";
import {
  defaultAgentPermissions,
  saveAgentPermissions,
  updateCategoryPermission,
  revokeAllRemotePermissions,
  createMemoryShareMeta,
} from "../src/lib/agentPermissions";
import { listSessionMemory } from "../src/lib/db";

const fixture = vi.hoisted(() => ({
  sessions: new Map<string, AgentSession>(),
  start: vi.fn(),
  done: null as null | ((r: ToolDoneResp, c: () => boolean) => Promise<void>),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("../src/lib/db", () => ({
  readAgentProfile: vi.fn().mockResolvedValue(JSON.stringify({ name: "鲸鱼娘", avatar: "", instructions: "", memoryEnabled: true })),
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

function syntheticState(overrides?: Partial<AppState>): AppState {
  const today = todayStr();
  const yesterday = addDays(today, -1);
  return {
    schedule: [{ id: "s1", 标题: "SCHED-MARKER-7788", 日期: today, 开始时间: "10:00", 结束时间: "11:00", 全天: false, 地点: "", 备注: "", remind: false }],
    todo: [{ id: "t1", 标题: "TODO-MARKER-9900", 优先级: "P1", 截止日期: yesterday, 状态: "待办", 备注: "", parent_id: "", focus: false }],
    txn: [{ id: "f1", 类型: "支出", 金额: 4321, 分类: "餐饮", 账户: "饭卡", 日期: today, 备注: "TXN-MARKER-5566" }],
    accounts: [{ id: "a1", name: "饭卡", type: "电子钱包", balance: 100, archived: false }],
    settings: { budget: 98765, reduceTransparency: false, taskFile: "" },
    ...overrides,
  };
}

const baseProps = {
  createRecord: vi.fn(),
  removeRecord: vi.fn(),
  runAgentAction: vi.fn(),
  undoAgentAction: vi.fn(),
  showToast: vi.fn(),
};

async function sendText(text: string) {
  await waitFor(() => expect((screen.getByRole("button", { name: "发送", exact: true }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: text } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "发送", exact: true })); });
}

describe("W1：本机授权与远程共享隔离", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    HTMLElement.prototype.scrollTo = vi.fn();
    fixture.sessions.clear();
    fixture.start.mockClear();
    localStorage.clear();
    vi.mocked(listSessionMemory).mockResolvedValue([]);
    vi.mocked(invoke).mockImplementation(async (name) => {
      if (name === "has_api_key") return true;
      if (name === "deepseek_models") return FALLBACK_MODELS;
      return null;
    });
  });

  afterEach(async () => {
    cleanup();
    await act(async () => {});
  });

  it("关闭远程共享时，Work API 普通请求与工具续轮均不含日程、逾期待办、预算或记忆标记", async () => {
    vi.mocked(listSessionMemory).mockResolvedValue([
      { id: "m1", content: "MEM-MARKER-1122", created_at: 1, share_remote: 0, share_meta: null },
    ]);
    render(<AgentView {...baseProps} state={syntheticState()} workOnly requireApi />);
    await sendText("帮我写一段快速排序伪代码");
    expect(fixture.start).toHaveBeenCalledTimes(1);
    const [messages, tools] = fixture.start.mock.calls[0];
    const payload = JSON.stringify(messages);
    expect(payload).not.toContain("SCHED-MARKER-7788");
    expect(payload).not.toContain("TODO-MARKER-9900");
    expect(payload).not.toContain("98,765");
    expect(payload).not.toContain("4,321");
    expect(payload).not.toContain("MEM-MARKER-1122");
    expect(JSON.stringify(tools)).not.toContain("query_schedule");
    expect(JSON.stringify(tools)).not.toContain("query_todo");
    expect(JSON.stringify(tools)).not.toContain("query_transactions");
    expect(JSON.stringify(tools)).not.toContain("search_memory");

    // 即使模型尝试强行请求未授权读取工具，也不会执行并泄露标记
    await act(async () => {
      await fixture.done!({
        requestId: "r1",
        content: "",
        tool_calls: [{ id: "tc1", function: { name: "query_schedule", arguments: "{}" } }],
        usage: { token_in: 10, token_out: 10 },
      }, () => true);
    });
    expect(fixture.start).toHaveBeenCalledTimes(2);
    const secondPayload = JSON.stringify(fixture.start.mock.calls[1][0]);
    expect(secondPayload).not.toContain("SCHED-MARKER-7788");
    expect(secondPayload).toContain("未启用");
  });

  it("单独授权日程远程共享后只发日程标记，绝不携带待办、预算和未授权记忆", async () => {
    const perms = updateCategoryPermission(
      defaultAgentPermissions(),
      "schedule",
      { remote: true },
      { provider: "deepseek", model: "deepseek-flash" },
    );
    await saveAgentPermissions(perms);
    render(<AgentView {...baseProps} state={syntheticState()} workOnly requireApi />);
    expect(screen.queryByLabelText("本轮数据发送范围")).toBeNull();
    await sendText("帮我安排今天日程");
    const [messages, tools] = fixture.start.mock.calls[0];
    const payload = JSON.stringify(messages);
    expect(payload).toContain("SCHED-MARKER-7788");
    expect(payload).not.toContain("TODO-MARKER-9900");
    expect(payload).not.toContain("98,765");
    expect(payload).not.toContain("4,321");
    expect(JSON.stringify(tools)).toContain("query_schedule");
    expect(JSON.stringify(tools)).not.toContain("query_todo");
    expect(JSON.stringify(tools)).not.toContain("query_transactions");
  });

  it("模型切换后原个人资料授权自动失效，不向新模型泄露旧授权数据", async () => {
    const perms = updateCategoryPermission(
      defaultAgentPermissions(),
      "schedule",
      { remote: true },
      { provider: "deepseek", model: "deepseek-flash" },
    );
    await saveAgentPermissions(perms);
    localStorage.setItem(AGENT_OPTIONS_KEY, JSON.stringify({ model: "deepseek-v4-pro", effort: "low" }));
    render(<AgentView {...baseProps} state={syntheticState()} workOnly requireApi />);
    await sendText("今天有什么安排");
    const payload = JSON.stringify(fixture.start.mock.calls[0][0]);
    expect(payload).not.toContain("SCHED-MARKER-7788");
  });

  it("中途撤权或已授权资料变更后，迟到的远程回复不会被提交", async () => {
    const perms = updateCategoryPermission(
      defaultAgentPermissions(),
      "schedule",
      { remote: true },
      { provider: "deepseek", model: "deepseek-flash" },
    );
    await saveAgentPermissions(perms);
    const { rerender } = render(<AgentView {...baseProps} state={syntheticState()} workOnly requireApi />);
    await sendText("梳理今天的会议");
    // 在远程结果返回前，用户撤销远程授权
    await act(async () => {
      await saveAgentPermissions(revokeAllRemotePermissions(perms));
    });
    await act(async () => {
      await fixture.done!({ requestId: "late", content: "迟到的远程回复内容", tool_calls: [], usage: { token_in: 10, token_out: 10 } }, () => true);
    });
    expect(screen.queryByText("迟到的远程回复内容")).toBeNull();
    expect(screen.getByText(/权限已变更或已撤销/)).toBeTruthy();

    // 再次验证：资料变更后迟到结果同样被拒绝
    await act(async () => { await saveAgentPermissions(perms); });
    await sendText("再看看今天会议");
    rerender(
      <AgentView
        {...baseProps}
        state={syntheticState({
          schedule: [{ id: "s1", 标题: "SCHED-UPDATED-NEW", 日期: todayStr(), 开始时间: "10:00", 结束时间: "11:00", 全天: false, 地点: "", 备注: "", remind: false }],
        })}
        workOnly
        requireApi
      />,
    );
    await act(async () => {
      await fixture.done!({ requestId: "late2", content: "基于旧日程的迟到答复", tool_calls: [], usage: { token_in: 10, token_out: 10 } }, () => true);
    });
    expect(screen.queryByText("基于旧日程的迟到答复")).toBeNull();
    expect(screen.getByText(/已授权共享的业务资料或记忆已变更/)).toBeTruthy();
  });

  it("逐条记忆授权仅放行已确认且非敏感条目，敏感记忆强制拦截", async () => {
    const target = { provider: "deepseek", model: "deepseek-flash" };
    const perms = updateCategoryPermission(defaultAgentPermissions(), "memory", { remote: true }, target);
    await saveAgentPermissions(perms);
    const okText = "SAFE-MEMORY-MARKER-3344";
    const secretText = "我的密钥 sk-1234567890abcdef123456";
    vi.mocked(listSessionMemory).mockResolvedValue([
      { id: "m-ok", content: okText, created_at: 2, share_remote: 1, share_meta: JSON.stringify(createMemoryShareMeta(okText, perms, target)) },
      { id: "m-sec", content: secretText, created_at: 3, share_remote: 1, share_meta: JSON.stringify(createMemoryShareMeta(secretText, perms, target)) },
      { id: "m-unauth", content: "UNAUTH-MEMORY-9999", created_at: 4, share_remote: 0, share_meta: null },
    ]);
    render(<AgentView {...baseProps} state={syntheticState()} workOnly requireApi />);
    await waitFor(() => expect(listSessionMemory).toHaveBeenCalled());
    await sendText("给我写个简介");
    const payload = JSON.stringify(fixture.start.mock.calls[0][0]);
    expect(payload).toContain(okText);
    expect(payload).not.toContain("sk-1234567890abcdef123456");
    expect(payload).not.toContain("UNAUTH-MEMORY-9999");
  });

  it("Chat、抽屉与侧栏不再渲染输入框上方范围条，权限移至设置页且默认不外发业务快照", async () => {
    localStorage.setItem("wb_chat_channel", "api");
    localStorage.setItem("wb_chat_drawer_channel", "api");
    // 抽屉模式：无输入框上方范围条
    const drawer = render(<AgentPanel {...baseProps} state={syntheticState()} chatOnly />);
    expect(screen.queryByLabelText("本轮数据发送范围")).toBeNull();
    drawer.unmount();
    // 设置页权限卡片完整承载本机读取 / 远程共享开关
    const settingsPerm = render(<AgentPermissionsSettings showToast={vi.fn()} />);
    expect(screen.getByRole("list", { name: "数据访问权限清单" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "撤销全部远程共享" })).toBeTruthy();
    settingsPerm.unmount();
    // 侧栏模式：无范围条且默认不外发业务快照
    render(<AgentPanel {...baseProps} state={syntheticState()} chatOnly surface="side" />);
    expect(screen.queryByLabelText("本轮数据发送范围")).toBeNull();
    await sendText("解释一下什么是闭包");
    const payload = JSON.stringify(fixture.start.mock.calls[0][0]);
    expect(payload).not.toContain("SCHED-MARKER-7788");
    expect(payload).not.toContain("TODO-MARKER-9900");
  });
});
